import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Loader2, RefreshCw, Upload } from 'lucide-react';
import { api } from '../../services/api';
import { usePulynStore } from '../../store/mockData';
import { numeroDoCheckpoint } from '../../utils/checkpoints';
import AdminSidebar from '../../components/layout/AdminSidebar';
import BuffetTopBar from '../../components/layout/BuffetTopBar';
import PageHeader from '../../components/layout/PageHeader';
import MapaAbas from '../../components/layout/MapaAbas';
import Card from '../../components/ui/Card';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';

interface CheckpointMapa3d {
  checkpointId: string;
  numCheck?: string | null;
  codigo?: string | null;
  nome?: string | null;
  mapa3dX?: number | null;
  mapa3dY?: number | null;
}

interface Posicao { x: number; y: number }

const TIPOS_ACEITOS = ['image/png', 'image/jpeg', 'image/webp'];
// O servidor aceita até 9 MB de texto (data URL); acima disso a imagem é reduzida antes de enviar
const LIMITE_ENVIO = 6 * 1024 * 1024;
const PROPORCAO_PADRAO = 891 / 1143;

const campo = 'rounded-lg border border-dark-border bg-dark-surface px-3 py-2 text-sm text-white focus:border-primary focus:outline-none';

const temPosicao = (cp: CheckpointMapa3d) =>
  cp.mapa3dX != null && cp.mapa3dY != null && Number.isFinite(Number(cp.mapa3dX)) && Number.isFinite(Number(cp.mapa3dY));

const arredondar = (valor: number) => Math.round(Math.min(100, Math.max(0, valor)) * 100) / 100;

function lerArquivo(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result || ''));
    leitor.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    leitor.readAsDataURL(arquivo);
  });
}

// Mantém a imagem como veio (a maquete tem transparência, então nada de converter para JPG). Só reduz quando passa do limite.
async function prepararImagem(arquivo: File): Promise<{ dataUrl: string; tipo: string }> {
  if (!TIPOS_ACEITOS.includes(arquivo.type)) throw new Error('Envie a maquete em PNG, JPG ou WEBP.');
  const original = await lerArquivo(arquivo);
  if (original.length <= LIMITE_ENVIO) return { dataUrl: original, tipo: arquivo.type };

  const imagem = await new Promise<HTMLImageElement>((resolve, reject) => {
    const elemento = new Image();
    elemento.onload = () => resolve(elemento);
    elemento.onerror = () => reject(new Error('Não foi possível processar a imagem da maquete.'));
    elemento.src = original;
  });
  const escala = Math.min(1, 2000 / Math.max(imagem.naturalWidth, imagem.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(imagem.naturalWidth * escala));
  canvas.height = Math.max(1, Math.round(imagem.naturalHeight * escala));
  const contexto = canvas.getContext('2d');
  if (!contexto) throw new Error('Seu navegador não conseguiu preparar a imagem.');
  contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
  let reduzida = canvas.toDataURL('image/webp', 0.85);
  if (reduzida.length > LIMITE_ENVIO) reduzida = canvas.toDataURL('image/webp', 0.6);
  if (reduzida.length > 8 * 1024 * 1024) throw new Error('A maquete ainda ficou muito grande. Use uma imagem menor.');
  return { dataUrl: reduzida, tipo: 'image/webp' };
}

export default function AdminMapa3d() {
  const { events, loadEventos } = usePulynStore();
  const palcoRef = useRef<HTMLDivElement>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const arrastandoRef = useRef<string | null>(null);
  const moveuRef = useRef(false);

  const [maquete, setMaquete] = useState<{ dataUrl: string; name: string | null } | null>(null);
  const [carregandoMaquete, setCarregandoMaquete] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [proporcao, setProporcao] = useState(PROPORCAO_PADRAO);
  const [eventoId, setEventoId] = useState('');
  const [checkpoints, setCheckpoints] = useState<CheckpointMapa3d[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [mostrarNomes, setMostrarNomes] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => { if (events.length === 0) loadEventos(); }, [events.length, loadEventos]);

  const carregarMaquete = useCallback(async () => {
    setCarregandoMaquete(true);
    try {
      const mapa = await api.getMapa3d();
      setMaquete(mapa ? { dataUrl: mapa.dataUrl, name: mapa.name } : null);
    } catch (e: any) {
      setErro(e.message || 'Não foi possível carregar a maquete 3D.');
    } finally {
      setCarregandoMaquete(false);
    }
  }, []);
  useEffect(() => { carregarMaquete(); }, [carregarMaquete]);

  // Proporção real da imagem, para o palco não distorcer
  useEffect(() => {
    if (!maquete) return undefined;
    let vivo = true;
    const imagem = new Image();
    imagem.onload = () => { if (vivo && imagem.naturalWidth > 0) setProporcao(imagem.naturalHeight / imagem.naturalWidth); };
    imagem.src = maquete.dataUrl;
    return () => { vivo = false; };
  }, [maquete]);

  // Evento que já está rolando (ou o único) vem escolhido
  useEffect(() => {
    if (eventoId || events.length === 0) return;
    const aberto = events.find((e: any) => ['active', 'ongoing'].includes(String(e.status || '').toLowerCase())) || events[0];
    if (aberto) setEventoId(aberto.eventoId);
  }, [events, eventoId]);

  const carregarCheckpoints = useCallback(async (id: string) => {
    if (!id) { setCheckpoints([]); return; }
    setCarregando(true);
    setErro('');
    try {
      const dados = await api.getCheckpoints(id);
      setCheckpoints(Array.isArray(dados) ? dados : []);
    } catch (e: any) {
      setCheckpoints([]);
      setErro(e.message || 'Não foi possível carregar os checkpoints deste evento.');
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => { setSelecionado(null); carregarCheckpoints(eventoId); }, [eventoId, carregarCheckpoints]);

  const ordenados = useMemo(
    () => [...checkpoints].sort((a, b) => numeroDoCheckpoint(a).localeCompare(numeroDoCheckpoint(b), 'pt-BR', { numeric: true })),
    [checkpoints],
  );
  const semPosicao = ordenados.filter((cp) => !temPosicao(cp));
  const comPosicao = ordenados.length - semPosicao.length;
  const checkpointSelecionado = ordenados.find((cp) => cp.checkpointId === selecionado);

  const gravar = useCallback(async (checkpointId: string, pos: Posicao | null) => {
    setSalvando(checkpointId);
    setErro('');
    try {
      await api.saveCheckpointConfig(checkpointId, { mapa3dX: pos ? pos.x : null, mapa3dY: pos ? pos.y : null }, eventoId);
    } catch (e: any) {
      setErro(e.message || 'Não foi possível salvar a posição do checkpoint.');
      await carregarCheckpoints(eventoId);
    } finally {
      setSalvando(null);
    }
  }, [eventoId, carregarCheckpoints]);

  const definirLocal = (checkpointId: string, pos: Posicao | null) => {
    setCheckpoints((atual) => atual.map((cp) => cp.checkpointId === checkpointId
      ? { ...cp, mapa3dX: pos ? pos.x : null, mapa3dY: pos ? pos.y : null }
      : cp));
  };

  const posicaoDoPonteiro = (evento: { clientX: number; clientY: number }): Posicao | null => {
    const caixa = palcoRef.current?.getBoundingClientRect();
    if (!caixa || caixa.width === 0 || caixa.height === 0) return null;
    return {
      x: arredondar(((evento.clientX - caixa.left) / caixa.width) * 100),
      y: arredondar(((evento.clientY - caixa.top) / caixa.height) * 100),
    };
  };

  const aoApertarMarcador = (evento: React.PointerEvent<HTMLButtonElement>, checkpointId: string) => {
    evento.preventDefault();
    evento.stopPropagation();
    arrastandoRef.current = checkpointId;
    moveuRef.current = false;
    setSelecionado(checkpointId);
    evento.currentTarget.setPointerCapture?.(evento.pointerId);
  };

  const aoMoverMarcador = (evento: React.PointerEvent<HTMLButtonElement>) => {
    const checkpointId = arrastandoRef.current;
    if (!checkpointId) return;
    const pos = posicaoDoPonteiro(evento);
    if (!pos) return;
    moveuRef.current = true;
    definirLocal(checkpointId, pos);
  };

  const aoSoltarMarcador = (evento: React.PointerEvent<HTMLButtonElement>) => {
    const checkpointId = arrastandoRef.current;
    arrastandoRef.current = null;
    if (!checkpointId || !moveuRef.current) return;
    const pos = posicaoDoPonteiro(evento);
    if (pos) { definirLocal(checkpointId, pos); void gravar(checkpointId, pos); }
  };

  // Clicar na maquete coloca o checkpoint escolhido na lista
  const aoClicarNoMapa = (evento: React.MouseEvent<HTMLDivElement>) => {
    if (!checkpointSelecionado || temPosicao(checkpointSelecionado)) return;
    const pos = posicaoDoPonteiro(evento);
    if (!pos) return;
    definirLocal(checkpointSelecionado.checkpointId, pos);
    void gravar(checkpointSelecionado.checkpointId, pos);
  };

  const enviarArquivo = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setEnviando(true);
    setErro('');
    try {
      const { dataUrl, tipo } = await prepararImagem(arquivo);
      await api.saveMapa3d({ dataUrl, nome: arquivo.name, type: tipo });
      await carregarMaquete();
    } catch (e: any) {
      setErro(e.message || 'Não foi possível enviar a maquete.');
    } finally {
      setEnviando(false);
      if (arquivoRef.current) arquivoRef.current.value = '';
    }
  };

  const removerMaquete = async (evento: React.MouseEvent) => {
    evento.stopPropagation();
    if (!window.confirm('Remover a maquete 3D? As posições dos checkpoints são mantidas, e o telão volta a mostrar só a planta 2D.')) return;
    setEnviando(true);
    setErro('');
    try {
      await api.deleteMapa3d();
      setMaquete(null);
    } catch (e: any) {
      setErro(e.message || 'Não foi possível remover a maquete.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="flex h-screen bg-dark text-white overflow-hidden">
      <AdminSidebar />

      <div className="flex-1 flex flex-col overflow-hidden">
        <BuffetTopBar subtitle="Maquete 3D" />
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <PageHeader
            title="Maquete 3D do buffet"
            description="A maquete é do buffet e vale para todos os eventos. Escolha um evento e arraste cada checkpoint até o lugar dele na maquete."
            icon={<Box size={28} />}
          />

          <MapaAbas />

          {erro && (
            <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-red-300" role="alert">{erro}</div>
          )}

          <Card
            className="cursor-pointer border-dashed border-2 transition-colors hover:border-primary/50"
            onClick={() => !enviando && arquivoRef.current?.click()}
          >
            <div className="flex items-center gap-4 p-4">
              <Upload size={30} className={maquete ? 'text-success' : 'text-gray-500'} />
              <div className="flex-1 min-w-0">
                <p className="font-display text-base text-white">{maquete ? 'Maquete 3D carregada' : 'Enviar a maquete 3D do buffet'}</p>
                <p className="text-xs text-gray-500 truncate">
                  {maquete?.name || 'PNG, JPG ou WEBP. De preferência uma imagem com fundo transparente. Vale para todos os eventos do buffet.'}
                </p>
              </div>
              {enviando ? (
                <Loader2 size={18} className="animate-spin text-primary" />
              ) : (
                <>
                  <span className="text-xs text-primary">{maquete ? 'Trocar' : 'Selecionar'}</span>
                  {maquete && <Button variant="ghost" size="sm" onClick={removerMaquete}>Remover</Button>}
                </>
              )}
              <input
                ref={arquivoRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => { void enviarArquivo(e.target.files?.[0]); }}
              />
            </div>
          </Card>

          {carregandoMaquete ? (
            <Card><p className="flex items-center gap-2 text-sm text-gray-400"><Loader2 size={16} className="animate-spin" /> Carregando a maquete...</p></Card>
          ) : !maquete ? (
            <Card><p className="text-sm text-gray-400">Envie a maquete acima para posicionar os checkpoints sobre ela.</p></Card>
          ) : (
            <>
              <Card>
                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                  <label htmlFor="evento-mapa3d" className="text-sm font-semibold text-gray-300">Checkpoints do evento:</label>
                  <select id="evento-mapa3d" value={eventoId} onChange={(e) => setEventoId(e.target.value)} className={`${campo} flex-1`}>
                    <option value="">Selecione um evento</option>
                    {events.map((evento: any) => (
                      <option key={evento.eventoId} value={evento.eventoId}>
                        {evento.nome} - {evento.data ? new Date(evento.data).toLocaleDateString('pt-BR') : 'sem data'}
                      </option>
                    ))}
                  </select>
                  <Button variant="ghost" size="sm" onClick={() => carregarCheckpoints(eventoId)} disabled={!eventoId || carregando}>
                    {carregando ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <RefreshCw size={15} className="mr-1.5" />}
                    Atualizar
                  </Button>
                </div>
              </Card>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-lg text-white">Posicionar na maquete</h3>
                      <p className="text-xs text-gray-500">Arraste os marcadores. A posição é salva ao soltar.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={mostrarNomes}
                        onClick={() => setMostrarNomes((v) => !v)}
                        className={`min-h-9 rounded-lg border px-3 text-xs font-semibold ${mostrarNomes ? 'border-primary-400/60 bg-primary-500/20 text-white' : 'border-dark-border text-gray-300 hover:border-white/30'}`}
                      >
                        Mostrar nomes
                      </button>
                      <Badge variant="secondary">{comPosicao} de {ordenados.length} posicionados</Badge>
                    </div>
                  </div>

                  <div
                    ref={palcoRef}
                    onClick={aoClicarNoMapa}
                    className={`relative w-full select-none overflow-hidden rounded-lg bg-[radial-gradient(ellipse_at_50%_45%,#16325a_0%,#0d2040_45%,#08142a_100%)] ${checkpointSelecionado && !temPosicao(checkpointSelecionado) ? 'cursor-crosshair' : ''}`}
                    style={{ aspectRatio: `1 / ${proporcao}` }}
                  >
                    <img src={maquete.dataUrl} alt="Maquete 3D do buffet" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
                    {ordenados.filter(temPosicao).map((cp) => {
                      const ativo = cp.checkpointId === selecionado;
                      return (
                        <button
                          key={cp.checkpointId}
                          type="button"
                          aria-label={`Checkpoint ${numeroDoCheckpoint(cp)}`}
                          onPointerDown={(e) => aoApertarMarcador(e, cp.checkpointId)}
                          onPointerMove={aoMoverMarcador}
                          onPointerUp={aoSoltarMarcador}
                          onPointerCancel={aoSoltarMarcador}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute -translate-x-1/2 -translate-y-1/2 touch-none"
                          style={{ left: `${cp.mapa3dX}%`, top: `${cp.mapa3dY}%`, zIndex: ativo ? 20 : 10 }}
                        >
                          <span
                            className={`grid h-7 w-7 place-items-center rounded-full border-[2.5px] text-[11px] font-bold text-white shadow-lg shadow-black/50 ${
                              ativo ? 'border-yellow-300 bg-yellow-500/70' : 'border-green-500 bg-[#0a1730]/90'
                            } ${salvando === cp.checkpointId ? 'animate-pulse' : ''} cursor-grab active:cursor-grabbing`}
                          >
                            {numeroDoCheckpoint(cp)}
                          </span>
                          {mostrarNomes && (
                            <span className="pointer-events-none absolute left-full top-1/2 ml-1.5 -translate-y-1/2 whitespace-nowrap rounded-md border border-white/15 bg-[#0a1730]/90 px-1.5 py-0.5 text-[11px] text-gray-100">
                              {cp.nome || `Checkpoint ${numeroDoCheckpoint(cp)}`}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </Card>

                <Card>
                  <h3 className="font-display text-lg text-white">Sem posição na maquete</h3>
                  <p className="mb-3 text-xs text-gray-500">
                    Toque em um checkpoint da lista e depois no lugar dele na maquete. Enquanto não tiver posição, o telão o coloca numa grade.
                  </p>
                  {!eventoId ? (
                    <p className="text-sm text-gray-400">Selecione um evento.</p>
                  ) : semPosicao.length === 0 ? (
                    <p className="text-sm text-success">{ordenados.length === 0 ? 'Este evento não tem checkpoints.' : 'Todos os checkpoints estão posicionados.'}</p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {semPosicao.map((cp) => {
                        const ativo = cp.checkpointId === selecionado;
                        return (
                          <li key={cp.checkpointId}>
                            <button
                              type="button"
                              aria-pressed={ativo}
                              onClick={() => setSelecionado(ativo ? null : cp.checkpointId)}
                              className={`min-h-9 rounded-lg border px-3 text-sm font-semibold ${ativo ? 'border-yellow-300 bg-yellow-500/20 text-white' : 'border-dark-border text-gray-300 hover:border-white/30'}`}
                            >
                              {numeroDoCheckpoint(cp)}{cp.nome ? ` · ${cp.nome}` : ''}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {checkpointSelecionado && temPosicao(checkpointSelecionado) && (
                    <div className="mt-4 rounded-lg border border-dark-border bg-dark-surface p-3">
                      <p className="text-sm text-white">
                        Checkpoint {numeroDoCheckpoint(checkpointSelecionado)}
                        {checkpointSelecionado.nome ? ` · ${checkpointSelecionado.nome}` : ''}
                      </p>
                      <p className="mb-2 text-xs text-gray-500">
                        {Number(checkpointSelecionado.mapa3dX).toFixed(1)}% × {Number(checkpointSelecionado.mapa3dY).toFixed(1)}%
                      </p>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => { definirLocal(checkpointSelecionado.checkpointId, null); void gravar(checkpointSelecionado.checkpointId, null); }}
                      >
                        Tirar da maquete
                      </Button>
                    </div>
                  )}
                </Card>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
