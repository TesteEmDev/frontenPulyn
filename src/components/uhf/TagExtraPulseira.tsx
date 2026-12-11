import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link2, Loader2, Radio, Tag, Unlink } from 'lucide-react';
import { api, type UhfTagsDaPulseira, type UhfTagVista } from '../../services/api';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import { confirmar } from '../ui/dialogo';

const campo = 'w-full rounded-lg border border-dark-border bg-dark-surface px-3 py-2 text-sm text-white focus:border-primary focus:outline-none';
const hexDe = (valor: string) => valor.toUpperCase().replace(/[^0-9A-F]/g, '');
const semZeros = (valor: string) => hexDe(valor).replace(/^0+/, '');

function lidaHa(data: string | null) {
  if (!data) return 'nunca lida pelas antenas';
  const segundos = Math.max(0, Math.round((Date.now() - new Date(data).getTime()) / 1000));
  if (segundos < 60) return `lida há ${segundos} s`;
  if (segundos < 3600) return `lida há ${Math.round(segundos / 60)} min`;
  if (segundos < 86400) return `lida há ${Math.round(segundos / 3600)} h`;
  return `lida há ${Math.round(segundos / 86400)} dia(s)`;
}

// Uma linha da separação "pulseira x tag extra": qual EPC, se está em uso no mapa de calor e quando foi lida.
function LinhaDaTag({ titulo, epc, detalhe, emUso, vistaEm, acao }: {
  titulo: string; epc: string | null; detalhe?: string; emUso: boolean; vistaEm: string | null; acao?: ReactNode;
}) {
  return (
    <div className={`flex items-center gap-3 rounded-lg border p-3 ${emUso ? 'border-success/40 bg-success/5' : 'border-white/5 bg-surface/50'}`}>
      <Tag size={16} className={`shrink-0 ${emUso ? 'text-success-300' : 'text-gray-500'}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-white">{titulo}</span>
          {epc && <Badge variant={emUso ? 'success' : 'muted'}>{emUso ? 'Em uso' : 'Não usada'}</Badge>}
        </div>
        <p className="truncate font-mono text-xs text-gray-400">{epc || 'nenhuma'}{detalhe ? <span className="ml-1 font-sans">{detalhe}</span> : null}</p>
        {epc && <p className="text-xs text-gray-500">{lidaHa(vistaEm)}</p>}
      </div>
      {acao}
    </div>
  );
}

// Tag UHF extra de uma pulseira (recepção). A tag extra tem alcance maior: quando existe, é ela que vale no mapa de calor
// e a tag da própria pulseira deixa de ser usada. Para vincular, deixe só a tag extra perto de uma antena e escolha-a
// em "Tags lidas agora" (ou digite o EPC).
export default function TagExtraPulseira({ codigo, onAlterado }: { codigo: string; onAlterado?: () => void }) {
  const [situacao, setSituacao] = useState<UhfTagsDaPulseira | null>(null);
  const [tags, setTags] = useState<UhfTagVista[]>([]);
  const [epc, setEpc] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  const carregarSituacao = useCallback(async () => {
    try { setSituacao(await api.getUhfTagsDaPulseira(codigo)); }
    catch (err) { setErro(err instanceof Error ? err.message : 'Não foi possível carregar as tags da pulseira.'); }
  }, [codigo]);

  const carregarTags = useCallback(async () => {
    try { setTags(await api.getUhfTagsVistas()); } catch { /* tenta de novo no próximo ciclo */ }
  }, []);

  useEffect(() => {
    carregarSituacao();
    const intervalo = setInterval(carregarSituacao, 5000);   // atualiza o "lida há"
    return () => clearInterval(intervalo);
  }, [carregarSituacao]);

  const vinculando = Boolean(situacao?.temLeitores) && !situacao?.extra;
  useEffect(() => {
    if (!vinculando) return undefined;
    carregarTags();
    const intervalo = setInterval(carregarTags, 2000);   // o leitor manda um lote por segundo
    return () => clearInterval(intervalo);
  }, [vinculando, carregarTags]);

  const salvar = async (novo: string | null) => {
    setSalvando(true);
    setErro('');
    setAviso('');
    try {
      setSituacao(await api.vincularUhfTagExtra(codigo, novo));
      setAviso(novo ? 'Tag extra vinculada: agora é ela que vale no mapa de calor.' : 'Tag extra retirada: voltou a valer a tag da pulseira.');
      setEpc('');
      onAlterado?.();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível salvar a tag extra.');
    } finally {
      setSalvando(false);
    }
  };

  const retirar = async () => {
    if (!(await confirmar(`Retirar a tag extra da pulseira ${codigo}? Volta a valer a tag da própria pulseira.`, { titulo: 'Retirar a tag extra', confirmar: 'Retirar' }))) return;
    salvar(null);
  };

  if (!situacao) {
    return erro
      ? <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-red-300">{erro}</p>
      : <p className="py-6 text-center text-gray-400"><Loader2 className="mr-2 inline animate-spin" size={16} />Carregando...</p>;
  }

  const epcValido = hexDe(epc).length > 0 && hexDe(epc).length <= 24;
  const escolhida = tags.find((t) => t.tag === semZeros(epc));
  const ocupada = escolhida && (escolhida.pulseira || escolhida.substituida)
    ? (escolhida.pulseira?.codigo === codigo || escolhida.substituida?.codigo === codigo
      ? 'Esta é a tag da própria pulseira, não uma tag extra.'
      : `Esta tag já é da pulseira ${(escolhida.pulseira || escolhida.substituida)!.codigo}.`)
    : '';

  return (
    <div className="space-y-4">
      {erro && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-red-300">{erro}</p>}
      {aviso && !erro && <p className="rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-green-300">{aviso}</p>}

      {/* Separação: a tag da pulseira e a tag extra, e qual vale no mapa de calor */}
      <div className="space-y-2">
        <LinhaDaTag
          titulo="Pulseira"
          epc={situacao.pulseira.epc}
          detalhe={situacao.pulseira.vinculado ? undefined : '(código NFC)'}
          emUso={situacao.pulseira.emUso}
          vistaEm={situacao.pulseira.vistaEm}
        />
        <LinhaDaTag
          titulo="Tag extra"
          epc={situacao.extra?.epc || null}
          emUso={Boolean(situacao.extra)}
          vistaEm={situacao.extra?.vistaEm || null}
          acao={situacao.extra ? (
            <Button size="sm" variant="ghost" disabled={salvando} onClick={retirar} aria-label="Retirar a tag extra">
              <Unlink size={14} className="mr-1" />Retirar
            </Button>
          ) : undefined}
        />
        <p className="text-xs text-gray-500">
          Só uma tag vale no mapa de calor: a tag extra, quando a pulseira tem uma; senão, a tag da própria pulseira.
        </p>
      </div>

      {!situacao.temLeitores && (
        <p className="rounded-lg bg-surface/50 p-3 text-center text-sm text-gray-400">
          Este buffet não tem leitor UHF cadastrado: a tag extra só é usada com os leitores UHF do mapa de calor.
        </p>
      )}

      {vinculando && (
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">Vincular tag extra</p>
          <p className="mb-2 text-xs text-gray-500">
            Deixe só a tag extra perto de uma antena: em poucos segundos ela aparece abaixo. Toque nela e confirme.
          </p>
          {tags.length === 0 ? (
            <p className="rounded-lg bg-surface/50 p-4 text-center text-sm text-gray-500">
              <Radio size={14} className="mr-1 inline" />Nenhuma tag lida agora. Aproxime a tag extra de uma antena.
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {tags.map((t) => {
                const dona = t.pulseira || t.substituida;
                return (
                  <button
                    key={t.tag}
                    type="button"
                    onClick={() => setEpc(t.epc)}
                    className={`flex w-full items-center gap-3 rounded-lg border p-2.5 text-left text-sm transition-colors ${
                      semZeros(epc) === t.tag ? 'border-primary bg-primary/10' : 'border-white/5 bg-surface/50 hover:border-primary/40'
                    }`}
                  >
                    <Tag size={14} className="shrink-0 text-gray-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs text-white">{t.epc}</p>
                      <p className="truncate text-xs text-gray-500">{t.antenas.join(', ')} · {t.rssiMax.toFixed(1)} dBm · {lidaHa(t.ultimaVez)}</p>
                    </div>
                    {dona
                      ? <Badge variant="muted">{dona.codigo === codigo ? 'desta pulseira' : `pulseira ${dona.codigo}`}</Badge>
                      : <Badge variant="warning">Livre</Badge>}
                  </button>
                );
              })}
            </div>
          )}
          <label className="mt-3 block text-sm text-gray-300">EPC da tag extra (escolhido acima ou digitado)
            <input
              className={`${campo} mt-1 font-mono`}
              value={epc}
              onChange={(e) => setEpc(e.target.value)}
              placeholder="E28011700000020F1A2B3C4D"
              maxLength={30}
            />
          </label>
          {epc && !epcValido && <p className="mt-1 text-xs text-red-300">Use até 24 caracteres hexadecimais (0-9, A-F).</p>}
          {ocupada && <p className="mt-1 text-xs text-yellow-300">{ocupada}</p>}
          <div className="mt-3 flex justify-end">
            <Button size="sm" variant="secondary" disabled={salvando || !epcValido || Boolean(ocupada)} onClick={() => salvar(hexDe(epc))}>
              {salvando ? <Loader2 size={14} className="mr-1 animate-spin" /> : <Link2 size={14} className="mr-1" />}Vincular tag extra
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
