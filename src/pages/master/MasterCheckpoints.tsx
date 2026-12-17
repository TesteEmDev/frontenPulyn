import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Cpu,
  Plus,
  Send,
  Pencil,
  Trash2,
  Download,
  Upload,
  Radar,
  Server,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  api,
  type BuffetOpcao,
  type CheckpointMaster,
  type LinhaImportacaoCheckpoint,
  type PedidoDeTrocaDeServidor,
  type ResultadoImportacaoCheckpoints,
} from '../../services/api';
import { downloadCsv, parseCsv, toCsv } from '../../utils/csv';
import { useAutoRefresh } from '../../hooks/useAutoRefresh';
import { digitarEpc, epcCompleto, macCompleto, mascaraEpc, mascaraMac } from '../../utils/mascaras';
import Sidebar from '../../components/layout/Sidebar';
import PageHeader from '../../components/layout/PageHeader';
import Card from '../../components/ui/Card';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import StatusDot from '../../components/ui/StatusDot';
import SeletorDeBuffet from './SeletorDeBuffet';
import { masterNavItems } from './masterNav';
import { confirmar } from '../../components/ui/dialogo';


type Situacao = CheckpointMaster['statusTransferencia'];
// 'devolvido': em estoque e com o aviso de devolução/recusa de um buffet
type Filtro = 'todos' | 'online' | Situacao | 'devolvido';

const FILTROS: { valor: Filtro; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'online', rotulo: 'Online agora' },
  { valor: 'estoque', rotulo: 'Em estoque' },
  { valor: 'aceito', rotulo: 'Com buffets' },
  { valor: 'devolvido', rotulo: 'Devolvidos' },
];

// Valores do seletor de buffet que não são o id de um buffet.
const TODOS_BUFFETS = '';
const SEM_BUFFET = '__sem-buffet';

const SELECT_CLASSES =
  'w-full px-3 py-2 bg-gray-900 border border-gray-600 rounded-lg text-white font-body text-sm cursor-pointer';
const OPTION_STYLE = { backgroundColor: '#1a1a2e', color: '#fff' };

// O heartbeat chega a cada 60 s; sem sinal há mais de 3 minutos o aparelho está offline.
const ONLINE_ATE_MS = 3 * 60 * 1000;

// Em estoque com o aviso de que um buffet devolveu (ou recusou) o checkpoint
const foiDevolvido = (cp: CheckpointMaster) => cp.statusTransferencia === 'estoque' && Boolean(cp.devolvidoEm);

// O EPC do checkpoint guarda só os 6 últimos dígitos (colar o EPC inteiro também funciona)
const ultimos6 = mascaraEpc;

const TAMANHOS_DE_PAGINA = [15, 30, 50, 100];

// Só letras e números, em minúsculas: "8C:94:df" e "8c94DF" ficam iguais
const soAlfanumerico = (texto: string) => texto.toLowerCase().replace(/[^0-9a-z]/g, '');

const estaOnline = (cp: CheckpointMaster) =>
  Boolean(cp.ultimoVisto) && Date.now() - new Date(cp.ultimoVisto as string).getTime() < ONLINE_ATE_MS;

interface Formulario {
  macAddress: string;
  ip: string;
  epc: string;
  nome: string;
  tipo: string;
  proposito: string;
}

const FORM_VAZIO: Formulario = { macAddress: '', ip: '', epc: '', nome: '', tipo: 'NFC', proposito: 'game' };

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const ipValido = (ip: string) => {
  const m = IPV4.exec(ip.trim());
  return Boolean(m) && m!.slice(1).every((p) => Number(p) <= 255);
};

// Colunas da planilha de importação/exportação. Na importação os cabeçalhos são reconhecidos sem acento, maiúsculas
// ou espaços; as colunas que não estão aqui (ID, Número, Situação...) são só informativas e ficam de fora.
const CABECALHOS_IMPORTACAO: Record<string, keyof LinhaImportacaoCheckpoint> = {
  mac: 'macAddress', macaddress: 'macAddress',
  ip: 'ip', enderecoip: 'ip', ipaddress: 'ip',
  nome: 'nome', name: 'nome',
  tipo: 'tipo', type: 'tipo',
  finalidade: 'proposito', proposito: 'proposito',
  epc: 'epc',
};
const chaveDoCabecalho = (texto: string) =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Excel salva "CSV" em Windows-1252 (acentos quebram se lido como UTF-8). Tenta UTF-8 e, se não for válido, usa 1252.
async function lerTextoDoArquivo(arquivo: File): Promise<string> {
  const bytes = await arquivo.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// Buffet a que o checkpoint pertence (só os transferidos têm um).
const buffetIdDe = (cp: CheckpointMaster) => (cp.statusTransferencia === 'aceito' ? cp.empresaId : null);

function BadgeSituacao({ situacao }: { situacao: Situacao }) {
  if (situacao === 'aceito') return <Badge variant="success">Com o buffet</Badge>;
  return <Badge variant="muted">Em estoque</Badge>;
}

export default function MasterCheckpoints() {
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [lista, setLista] = useState<CheckpointMaster[]>([]);
  const [buffets, setBuffets] = useState<BuffetOpcao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [buffetFiltro, setBuffetFiltro] = useState(TODOS_BUFFETS);
  const [busca, setBusca] = useState('');
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(15);
  const [ocupado, setOcupado] = useState(false);

  // Cadastro/edição
  const [formAberto, setFormAberto] = useState(false);
  const [editando, setEditando] = useState<CheckpointMaster | null>(null);
  const [form, setForm] = useState<Formulario>(FORM_VAZIO);

  // Importação de planilha
  const [importAberto, setImportAberto] = useState(false);
  const [arquivoImport, setArquivoImport] = useState('');
  const [linhasImport, setLinhasImport] = useState<LinhaImportacaoCheckpoint[]>([]);
  const [resultadoImport, setResultadoImport] = useState<ResultadoImportacaoCheckpoints | null>(null);

  // Transferência
  // Um ou vários checkpoints indo para o mesmo buffet
  const [transferindo, setTransferindo] = useState<CheckpointMaster[] | null>(null);
  const [destino, setDestino] = useState('');
  // Marcados na lista (só os que estão em estoque podem ser enviados)
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());

  // Troca em massa do endereço do servidor dos checkpoints online
  const [servidorAberto, setServidorAberto] = useState(false);
  const [servidorNovo, setServidorNovo] = useState('');
  const [servidorBuffet, setServidorBuffet] = useState(TODOS_BUFFETS);
  const [pedidosServidor, setPedidosServidor] = useState<PedidoDeTrocaDeServidor[]>([]);

  const carregar = useCallback(async (silencioso = false) => {
    try {
      const [checkpoints, destinos] = await Promise.all([api.masterGetCheckpoints(), api.masterGetBuffets()]);
      setLista(checkpoints);
      setBuffets(destinos);
    } catch (err) {
      if (!silencioso) toast.error(err instanceof Error ? err.message : 'Não foi possível carregar os checkpoints');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);
  // Com o formulário ou a transferência aberta não atualiza (a lista mexendo atrapalha quem está digitando)
  useAutoRefresh(() => carregar(true), { topicos: ['checkpoints'], pausado: formAberto || importAberto || Boolean(transferindo) });

  const totalPorBuffet = useMemo(() => {
    const total = new Map<string, number>();
    for (const cp of lista) {
      const id = buffetIdDe(cp) ?? SEM_BUFFET;
      total.set(id, (total.get(id) ?? 0) + 1);
    }
    return total;
  }, [lista]);

  const doBuffet = useMemo(
    () => (buffetFiltro === TODOS_BUFFETS ? lista : lista.filter((c) => (buffetIdDe(c) ?? SEM_BUFFET) === buffetFiltro)),
    [lista, buffetFiltro]
  );

  // Busca: o MAC vale com ou sem ":" (ex.: "94df61" acha 8C:94:DF:61:FE:3C); também acha por nome, IP, número, EPC e buffet
  const daBusca = useMemo(() => {
    const texto = busca.trim().toLowerCase();
    const compacto = soAlfanumerico(texto);
    if (!texto) return doBuffet;
    return doBuffet.filter((c) =>
      (compacto !== '' && (soAlfanumerico(c.macAddress ?? '').includes(compacto) || soAlfanumerico(c.epc ?? '').includes(compacto)))
      || [c.nome, c.ip, c.numCheck, c.empresaNome].some((campo) => String(campo ?? '').toLowerCase().includes(texto))
    );
  }, [doBuffet, busca]);

  const contagem = useMemo(() => ({
    online: daBusca.filter(estaOnline).length,
    estoque: daBusca.filter((c) => c.statusTransferencia === 'estoque').length,
    aceito: daBusca.filter((c) => c.statusTransferencia === 'aceito').length,
    devolvido: daBusca.filter(foiDevolvido).length,
  }), [daBusca]);

  const visiveis = useMemo(
    () => {
      if (filtro === 'todos') return daBusca;
      if (filtro === 'devolvido') return daBusca.filter(foiDevolvido);
      if (filtro === 'online') return daBusca.filter(estaOnline);
      return daBusca.filter((c) => c.statusTransferencia === filtro);
    },
    [daBusca, filtro]
  );

  // Paginação: voltar à primeira página quando muda o filtro, a busca ou o tamanho da página
  const totalPaginas = Math.max(1, Math.ceil(visiveis.length / porPagina));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const daPagina = useMemo(
    () => visiveis.slice((paginaAtual - 1) * porPagina, paginaAtual * porPagina),
    [visiveis, paginaAtual, porPagina]
  );
  useEffect(() => { setPagina(1); }, [filtro, buffetFiltro, busca, porPagina]);

  // Roda uma ação com o botão travado, avisa o resultado e recarrega a lista.
  const executar = async (acao: () => Promise<unknown>, sucesso: string): Promise<boolean> => {
    setOcupado(true);
    try {
      await acao();
      toast.success(sucesso);
      await carregar();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível concluir');
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const abrirCadastro = () => {
    setEditando(null);
    setForm(FORM_VAZIO);
    setFormAberto(true);
  };

  const abrirEdicao = (cp: CheckpointMaster) => {
    setEditando(cp);
    setForm({
      macAddress: cp.macAddress ?? '',
      ip: cp.ip ?? '',
      epc: cp.epc ?? '',
      nome: cp.nome,
      tipo: cp.tipo || 'NFC',
      proposito: cp.proposito || 'game',
    });
    setFormAberto(true);
  };

  const salvar = async () => {
    if (!macCompleto(form.macAddress)) {
      toast.error('Informe o MAC completo do aparelho: 12 dígitos (aparece no Serial Monitor e na página /config da placa)');
      return;
    }
    if (form.epc && !epcCompleto(form.epc)) {
      toast.error('O EPC precisa ter os 6 últimos dígitos (0-9 e A-F)');
      return;
    }
    if (form.ip.trim() && !ipValido(form.ip)) {
      toast.error('IP inválido. Use o formato 192.168.0.50');
      return;
    }
    const feito = editando
      ? await executar(() => {
          // Só manda o que mudou. O número do checkpoint não é do master: o admin do buffet o define depois de receber.
          const dados: Parameters<typeof api.masterEditarCheckpoint>[1] = {};
          if (form.macAddress.trim().toUpperCase() !== (editando.macAddress ?? '')) dados.macAddress = form.macAddress.trim();
          if (ultimos6(form.epc) !== (editando.epc ?? '')) dados.epc = ultimos6(form.epc);
          if (form.ip.trim() !== (editando.ip ?? '')) dados.ip = form.ip.trim();
          if (form.nome.trim() !== editando.nome) dados.nome = form.nome.trim();
          if (form.tipo !== editando.tipo) dados.tipo = form.tipo;
          if (form.proposito !== (editando.proposito || 'game')) dados.proposito = form.proposito;
          if (Object.keys(dados).length === 0) return Promise.reject(new Error('Nada mudou'));
          return api.masterEditarCheckpoint(editando.id, dados);
        }, 'Checkpoint atualizado')
      : await executar(() => api.masterCriarCheckpoint({
          macAddress: form.macAddress.trim(),
          ip: form.ip.trim() || undefined,
          epc: ultimos6(form.epc) || undefined,
          nome: form.nome.trim() || undefined,
          tipo: form.tipo,
          proposito: form.proposito,
        }), 'Checkpoint cadastrado no estoque');
    if (feito) setFormAberto(false);
  };

  // Exporta o que está na tela (respeita o filtro e o buffet escolhidos). O arquivo serve de modelo para importar de volta.
  const exportar = () => {
    if (visiveis.length === 0) {
      toast.error('Não há checkpoints para exportar');
      return;
    }
    const csv = toCsv(
      ['ID', 'Nome', 'MAC', 'IP', 'Tipo', 'Finalidade', 'EPC', 'Número', 'Situação', 'Buffet', 'Último sinal'],
      visiveis.map((cp) => [
        cp.id, cp.nome, cp.macAddress ?? '', cp.ip ?? '', cp.tipo, cp.proposito ?? 'game', cp.epc ?? '', cp.numCheck ?? '',
        cp.statusTransferencia === 'aceito' ? 'Com o buffet' : 'Em estoque', buffetDe(cp) === '—' ? '' : buffetDe(cp),
        cp.ultimoVisto ? new Date(cp.ultimoVisto).toLocaleString('pt-BR') : '',
      ])
    );
    downloadCsv(`checkpoints-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    toast.success(`${visiveis.length} checkpoint(s) exportado(s)`);
  };

  // O servidor procura o MAC na rede dele (ARP) e grava o IP. Um checkpoint, ou todos os que têm MAC.
  const descobrirIp = (cp: CheckpointMaster) =>
    void executar(() => api.masterDescobrirIp(cp.id), `IP de ${cp.nome} atualizado`);

  const descobrirTodos = async () => {
    setOcupado(true);
    try {
      const r = await api.masterDescobrirIps();
      toast.success(
        r.encontrados === 0
          ? 'Nenhum checkpoint foi encontrado na rede'
          : `${r.encontrados} de ${r.procurados} encontrado(s) na rede, ${r.atualizados} com IP atualizado`
      );
      await carregar(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível procurar na rede');
    } finally {
      setOcupado(false);
    }
  };

  const baixarModelo = () => {
    downloadCsv(
      'modelo-importar-checkpoints.csv',
      toCsv(['MAC', 'IP', 'Nome', 'Tipo', 'Finalidade', 'EPC'], [['AA:BB:CC:DD:EE:FF', '192.168.0.50', 'Entrada principal', 'NFC', 'game', '']])
    );
  };

  const abrirImportacao = () => {
    setArquivoImport('');
    setLinhasImport([]);
    setResultadoImport(null);
    setImportAberto(true);
  };

  const escolherArquivo = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    try {
      const tabela = parseCsv(await lerTextoDoArquivo(arquivo));
      const colunas = (tabela[0] ?? []).map((c) => CABECALHOS_IMPORTACAO[chaveDoCabecalho(c)]);
      if (!colunas.includes('macAddress')) {
        toast.error('Não achei a coluna MAC na primeira linha do arquivo. Use o botão "Baixar modelo".');
        return;
      }
      const linhas = tabela.slice(1).map((celulas) => {
        const linha: LinhaImportacaoCheckpoint = { macAddress: '' };
        colunas.forEach((campo, i) => { if (campo) linha[campo] = (celulas[i] ?? '').trim(); });
        return linha;
      });
      if (linhas.length === 0) {
        toast.error('O arquivo não tem nenhuma linha abaixo do cabeçalho');
        return;
      }
      setArquivoImport(arquivo.name);
      setLinhasImport(linhas);
      setResultadoImport(null);
    } catch {
      toast.error('Não foi possível ler o arquivo');
    }
  };

  const importar = async () => {
    if (linhasImport.length === 0) return;
    setOcupado(true);
    try {
      const resultado = await api.masterImportarCheckpoints(linhasImport);
      setResultadoImport(resultado);
      await carregar(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível importar');
    } finally {
      setOcupado(false);
    }
  };

  const transferir = async () => {
    if (!transferindo || transferindo.length === 0 || !destino) return;
    const nomeBuffet = buffets.find((b) => b.empresaId === destino)?.nome ?? 'o buffet';
    const feito = transferindo.length === 1
      ? await executar(() => api.masterTransferirCheckpoint(transferindo[0].id, destino), `Transferido para ${nomeBuffet}`)
      : await executar(async () => {
          const r = await api.masterTransferirCheckpointsLote(transferindo.map((cp) => cp.id), destino);
          if (r.ignorados.length > 0) toast(`${r.ignorados.length} checkpoint(s) já não estavam em estoque e foram ignorados`);
        }, `${transferindo.length} checkpoints transferidos para ${nomeBuffet}`);
    if (feito) {
      setTransferindo(null);
      setSelecionados(new Set());
    }
  };

  const excluir = async (cp: CheckpointMaster) => {
    if (!(await confirmar(`Excluir "${cp.nome}" (${cp.macAddress ?? 'sem MAC'})? Só é possível enquanto está em estoque.`, { titulo: 'Excluir o checkpoint', confirmar: 'Excluir' }))) return;
    void executar(() => api.masterExcluirCheckpoint(cp.id), 'Checkpoint excluído');
  };

  // Seleção para envio em lote: só checkpoints em estoque. Some da seleção o que deixou de estar à vista.
  const enviaveis = useMemo(() => visiveis.filter((c) => c.statusTransferencia === 'estoque'), [visiveis]);
  const marcados = useMemo(() => enviaveis.filter((c) => selecionados.has(c.id)), [enviaveis, selecionados]);
  const todosMarcados = enviaveis.length > 0 && marcados.length === enviaveis.length;
  const alternarUm = (id: number) => setSelecionados((atual) => {
    const novo = new Set(atual);
    if (novo.has(id)) novo.delete(id); else novo.add(id);
    return novo;
  });
  const alternarTodos = () => setSelecionados(todosMarcados ? new Set() : new Set(enviaveis.map((c) => c.id)));
  const abrirEnvio = (cps: CheckpointMaster[]) => { setTransferindo(cps); setDestino(''); };

  const buffetDe = (cp: CheckpointMaster) =>
    (cp.statusTransferencia === 'aceito' ? cp.empresaNome : null) || '—';

  // ---- Trocar o servidor dos checkpoints online ----
  // Só entram os que já são de um buffet e estão online agora (a placa busca o pedido no heartbeat, a cada 60 s).
  const alvosDoServidor = useMemo(
    () => lista.filter((c) => c.statusTransferencia === 'aceito' && estaOnline(c)
      && (servidorBuffet === TODOS_BUFFETS || buffetIdDe(c) === servidorBuffet)),
    [lista, servidorBuffet]
  );
  const enderecoNovo = servidorNovo.trim().replace(/\/+$/, '');
  const enderecoValido = /^https:\/\/[^\s"'\\<>]{4,112}$/.test(enderecoNovo);

  const carregarPedidosServidor = useCallback(async () => {
    try { setPedidosServidor(await api.masterSituacaoDaTrocaDeServidor()); } catch { /* o resto da tela segue */ }
  }, []);

  // Com a janela aberta, acompanha cada placa (aguardando, trocado ou falhou)
  useEffect(() => {
    if (!servidorAberto) return undefined;
    void carregarPedidosServidor();
    const intervalo = window.setInterval(() => { void carregarPedidosServidor(); }, 8000);
    return () => window.clearInterval(intervalo);
  }, [servidorAberto, carregarPedidosServidor]);

  const trocarServidor = async () => {
    if (!enderecoValido || alvosDoServidor.length === 0) return;
    const aviso = `Trocar o servidor de ${alvosDoServidor.length} checkpoint(s) online para ${enderecoNovo}?\n\n`
      + 'Cada placa testa o endereço novo antes de trocar: se não conseguir falar com ele (ou se o cadastro dela não existir lá), '
      + 'ela continua no endereço atual. Mesmo assim, confira o endereço: placas que trocarem só voltam a ser alcançadas por ele.';
    if (!(await confirmar(aviso, { titulo: 'Trocar o servidor dos checkpoints', confirmar: 'Trocar', perigo: true }))) return;
    setOcupado(true);
    try {
      const r = await api.masterTrocarServidor({ servidor: enderecoNovo, ...(servidorBuffet ? { empresaId: servidorBuffet } : {}) });
      toast.success(`Pedido enviado a ${r.agendados.length} checkpoint(s). Cada um troca em até ${r.esperaSegundos} s.`);
      if (r.ignorados.length > 0) toast(`${r.ignorados.length} estavam offline e ficaram de fora`);
      await carregarPedidosServidor();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível pedir a troca');
    } finally {
      setOcupado(false);
    }
  };

  const cancelarTrocaServidor = async () => {
    try {
      const r = await api.masterCancelarTrocaDeServidor();
      toast.success(r.cancelados > 0 ? `${r.cancelados} pedido(s) cancelado(s)` : 'Não havia pedido aguardando');
      await carregarPedidosServidor();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível cancelar');
    }
  };

  const resumoPedidos = useMemo(() => ({
    aguardando: pedidosServidor.filter((p) => p.estado === 'aguardando').length,
    trocado: pedidosServidor.filter((p) => p.estado === 'trocado').length,
    falhou: pedidosServidor.filter((p) => p.estado === 'falhou').length,
  }), [pedidosServidor]);

  return (
    <div className="flex h-screen bg-dark text-white overflow-hidden">
      <Sidebar
        items={masterNavItems}
        activePath={location.pathname}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        accentColor="#1E9BD7"
      />

      <main className="flex-1 overflow-y-auto p-6">
        <div className="max-w-7xl mx-auto space-y-6">
          <PageHeader
            title="Checkpoints"
            description="Cadastre os aparelhos pelo MAC e envie cada um para o buffet que vai usá-lo"
            icon={<Cpu size={28} />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" onClick={descobrirTodos} disabled={ocupado}>
                  <Radar size={16} className="mr-1.5" />
                  Buscar IPs
                </Button>
                <Button variant="ghost" onClick={() => setServidorAberto(true)}>
                  <Server size={16} className="mr-1.5" />
                  Trocar servidor
                </Button>
                <Button variant="ghost" onClick={abrirImportacao}>
                  <Upload size={16} className="mr-1.5" />
                  Importar
                </Button>
                <Button variant="ghost" onClick={exportar}>
                  <Download size={16} className="mr-1.5" />
                  Exportar
                </Button>
                <Button variant="primary" onClick={abrirCadastro}>
                  <Plus size={16} className="mr-1.5" />
                  Cadastrar checkpoint
                </Button>
              </div>
            }
          />

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {FILTROS.map((f) => {
                  const total = f.valor === 'todos' ? daBusca.length : contagem[f.valor];
                  const ativo = filtro === f.valor;
                  return (
                    <button
                      key={f.valor}
                      onClick={() => setFiltro(f.valor)}
                      aria-pressed={ativo}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-body transition-colors ${
                        ativo
                          ? 'border-primary-400/60 bg-primary-500/15 text-white'
                          : 'border-white/10 text-gray-400 hover:text-white hover:bg-white/[0.04]'
                      }`}
                    >
                      {f.rotulo} <span className="ml-1 font-semibold">{total}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
                  <input
                    type="search"
                    id="mc-busca"
                    aria-label="Buscar checkpoint"
                    placeholder="Buscar por MAC, nome ou IP"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-60 rounded-lg border border-gray-600 bg-gray-900 py-1.5 pl-8 pr-2 font-body text-sm text-white placeholder-gray-500 focus:border-primary-400 focus:outline-none"
                  />
                </div>
                <select
                  id="mc-buffet"
                  aria-label="Buffet"
                  title="Ver os checkpoints de qual buffet"
                  value={buffetFiltro}
                  onChange={(e) => setBuffetFiltro(e.target.value)}
                  className="w-48 px-2 py-1.5 bg-gray-900 border border-gray-600 rounded-lg text-white font-body text-sm cursor-pointer"
                >
                  <option value={TODOS_BUFFETS} style={OPTION_STYLE}>Todos os buffets ({lista.length})</option>
                  <option value={SEM_BUFFET} style={OPTION_STYLE}>Sem buffet ({totalPorBuffet.get(SEM_BUFFET) ?? 0})</option>
                  {buffets.map((b) => (
                    <option key={b.empresaId} value={b.empresaId} style={OPTION_STYLE}>
                      {b.nome} ({totalPorBuffet.get(b.empresaId) ?? 0})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </Card>

          {marcados.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-400/40 bg-primary-500/10 px-4 py-3" role="status">
              <p className="text-sm text-white">
                <strong>{marcados.length}</strong> checkpoint{marcados.length > 1 ? 's' : ''} selecionado{marcados.length > 1 ? 's' : ''}
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setSelecionados(new Set())}>Limpar</Button>
                <Button variant="primary" onClick={() => abrirEnvio(marcados)}>
                  <Send size={16} className="mr-1.5" />
                  Enviar para um buffet
                </Button>
              </div>
            </div>
          )}

          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border">
                    <th className="w-10 pb-3 pr-2">
                      {enviaveis.length > 0 && (
                        <input
                          type="checkbox"
                          checked={todosMarcados}
                          onChange={alternarTodos}
                          aria-label="Selecionar todos os checkpoints em estoque"
                          title="Selecionar todos os que estão em estoque (de todas as páginas)"
                          className="h-4 w-4 cursor-pointer accent-primary"
                        />
                      )}
                    </th>
                    {['Aparelho', 'IP', 'Número', 'Situação', 'Buffet', 'Sinal', 'Ações'].map((titulo) => (
                      <th key={titulo} className="pb-3 pr-4 text-sm font-body font-semibold text-gray-400">{titulo}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {carregando ? (
                    <tr><td colSpan={8} className="py-8 text-center text-gray-500">Carregando checkpoints...</td></tr>
                  ) : visiveis.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-gray-500">
                        {lista.length === 0
                          ? 'Nenhum checkpoint cadastrado. Clique em "Cadastrar checkpoint" e informe o MAC da placa.'
                          : doBuffet.length === 0
                            ? 'Este buffet ainda não tem checkpoints. Transfira um do estoque para ele.'
                            : busca.trim() !== ''
                              ? `Nenhum checkpoint encontrado para "${busca.trim()}".`
                              : 'Nenhum checkpoint nesta situação.'}
                      </td>
                    </tr>
                  ) : daPagina.map((cp) => (
                    <tr key={cp.id} className="hover:bg-surface/50 transition-colors">
                      <td className="py-3 pr-2">
                        {cp.statusTransferencia === 'estoque' && (
                          <input
                            type="checkbox"
                            checked={selecionados.has(cp.id)}
                            onChange={() => alternarUm(cp.id)}
                            aria-label={`Selecionar ${cp.nome}`}
                            className="h-4 w-4 cursor-pointer accent-primary"
                          />
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="text-sm font-semibold text-white">{cp.nome}</p>
                        <p className="text-xs text-gray-400">
                          <span className="font-mono">{cp.macAddress ?? 'sem MAC'}</span>
                          {cp.epc && <>{' · EPC '}<span className="font-mono" title="Só o super admin vê o EPC">{cp.epc}</span></>}
                          {' · '}{cp.tipo}{cp.proposito === 'reception' ? ' · recepção' : cp.proposito === 'score' ? ' · pontuação' : ''}
                        </p>
                      </td>
                      <td className="py-3 pr-4 text-sm font-mono text-gray-300">
                        {cp.ip ? (
                          <a
                            href={`http://${cp.ip}/config`}
                            target="_blank"
                            rel="noreferrer"
                            title="Abrir a página de configuração da placa (precisa estar na mesma rede)"
                            className="text-primary hover:underline"
                          >
                            {cp.ip}
                          </a>
                        ) : '—'}
                      </td>
                      <td className="py-3 pr-4 text-sm font-mono text-gray-300">{cp.numCheck ?? '—'}</td>
                      <td className="py-3 pr-4">
                        <BadgeSituacao situacao={cp.statusTransferencia} />
                        {foiDevolvido(cp) && cp.devolvidoEm && (
                          <div className="mt-1.5">
                            <Badge variant="warning">{cp.devolvidoMotivo === 'recusado' ? 'Recusado' : 'Devolvido'}</Badge>
                            <p className="mt-1 text-xs text-gray-400">
                              {cp.devolvidoMotivo === 'recusado' ? 'Recusado' : 'Devolvido'} por {cp.devolvidoPorNome ?? 'um buffet'}
                              {cp.devolvidoMotivo === 'cliente_excluido' ? ' (cliente excluído)' : ''}
                              {' · '}{new Date(cp.devolvidoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-sm text-gray-300">{buffetDe(cp)}</td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2">
                          <StatusDot status={estaOnline(cp) ? 'online' : 'offline'} />
                          <span className="text-sm text-gray-300">{estaOnline(cp) ? 'Online' : 'Offline'}</span>
                        </div>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-1">
                          {cp.macAddress && (
                            <button
                              onClick={() => descobrirIp(cp)}
                              disabled={ocupado}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-surface transition-colors disabled:opacity-50"
                              title="Descobrir o IP pelo MAC (procura na rede do servidor)" aria-label={`Descobrir o IP de ${cp.nome}`}
                            >
                              <Radar size={16} />
                            </button>
                          )}
                          {cp.statusTransferencia === 'estoque' && (
                            <button
                              onClick={() => abrirEnvio([cp])}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-surface transition-colors"
                              title="Transferir para um buffet" aria-label={`Transferir ${cp.nome}`}
                            >
                              <Send size={16} />
                            </button>
                          )}
                          <button
                            onClick={() => abrirEdicao(cp)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-surface transition-colors"
                            title="Editar" aria-label={`Editar ${cp.nome}`}
                          >
                            <Pencil size={16} />
                          </button>
                          {cp.statusTransferencia === 'estoque' && (
                            <button
                              onClick={() => excluir(cp)}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-danger hover:bg-surface transition-colors"
                              title="Excluir" aria-label={`Excluir ${cp.nome}`}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {visiveis.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <p className="text-sm text-gray-400" role="status">
                  Mostrando <strong className="text-white">{(paginaAtual - 1) * porPagina + 1}</strong>
                  {' a '}<strong className="text-white">{Math.min(paginaAtual * porPagina, visiveis.length)}</strong>
                  {' de '}<strong className="text-white">{visiveis.length}</strong>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="mc-por-pagina" className="text-sm text-gray-400">Por página</label>
                  <select
                    id="mc-por-pagina"
                    value={porPagina}
                    onChange={(e) => setPorPagina(Number(e.target.value))}
                    className="rounded-lg border border-gray-600 bg-gray-900 px-2 py-1.5 font-body text-sm text-white cursor-pointer"
                  >
                    {TAMANHOS_DE_PAGINA.map((n) => <option key={n} value={n} style={OPTION_STYLE}>{n}</option>)}
                  </select>
                  <Button variant="ghost" className="border border-border" disabled={paginaAtual <= 1} onClick={() => setPagina(paginaAtual - 1)} aria-label="Página anterior">
                    <ChevronLeft size={16} />
                  </Button>
                  <span className="text-sm text-gray-300">Página {paginaAtual} de {totalPaginas}</span>
                  <Button variant="ghost" className="border border-border" disabled={paginaAtual >= totalPaginas} onClick={() => setPagina(paginaAtual + 1)} aria-label="Próxima página">
                    <ChevronRight size={16} />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      </main>

      <Modal
        isOpen={formAberto}
        onClose={() => setFormAberto(false)}
        title={editando ? `Editar checkpoint: ${editando.nome}` : 'Cadastrar checkpoint'}
        size="lg"
      >
        <div className="space-y-4">
          <Input
            label="MAC do aparelho"
            placeholder="AA:BB:CC:DD:EE:FF"
            value={form.macAddress}
            onChange={(e) => setForm({ ...form, macAddress: mascaraMac(e.target.value) })}
            maxLength={17}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            error={form.macAddress && !macCompleto(form.macAddress) ? 'Faltam dígitos: o MAC tem 12 (6 pares)' : undefined}
            required
          />
          <p className="-mt-2 text-xs text-gray-500">
            Aparece no Serial Monitor ao ligar a placa e na página /config dela. Digite só 0-9 e A-F: os dois-pontos entram sozinhos. Pode colar com dois-pontos, hífen ou sem separador.
          </p>
          <Input
            label="Endereço IP (opcional)"
            placeholder="192.168.0.50"
            value={form.ip}
            onChange={(e) => setForm({ ...form, ip: e.target.value.replace(/[^0-9.]/g, '') })}
            maxLength={15}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            error={form.ip.trim() && !ipValido(form.ip) ? 'IP incompleto ou inválido. Exemplo: 192.168.0.50' : undefined}
          />
          <p className="-mt-2 text-xs text-gray-500">
            A placa informa o próprio IP a cada sinal que envia (a cada minuto), então este campo se atualiza sozinho quando ela está ligada na rede. Digite só se quiser deixar anotado antes.
          </p>
          <Input
            label="EPC - últimos 6 dígitos (opcional)"
            placeholder="Ex: 3B1C2D"
            value={form.epc}
            onChange={(e) => setForm({ ...form, epc: digitarEpc(e.target.value) })}
            onPaste={(e) => {
              e.preventDefault();
              setForm({ ...form, epc: mascaraEpc(e.clipboardData.getData('text')) });
            }}
            maxLength={6}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            error={form.epc && !epcCompleto(form.epc) ? 'Faltam dígitos: são 6' : undefined}
          />
          <p className="-mt-2 text-xs text-gray-500">
            Informe só os 6 últimos dígitos do EPC da tag que identifica o checkpoint (0-9 e A-F). Se colar o EPC inteiro, ficam só os 6 últimos. Só o super admin vê este dado: os buffets não o recebem.
          </p>
          <Input
            label="Nome (opcional)"
            placeholder="Ex: Entrada principal"
            value={form.nome}
            onChange={(e) => setForm({ ...form, nome: e.target.value })}
          />
          <p className="-mt-2 text-xs text-gray-500">
            O ID é gerado automaticamente. O número do checkpoint é definido pelo admin do buffet, depois de receber.
          </p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="mc-tipo" className="mb-1.5 block text-sm font-body font-semibold text-gray-300">Tipo</label>
              <select id="mc-tipo" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })} className={SELECT_CLASSES}>
                <option value="NFC" style={OPTION_STYLE}>NFC/RFID</option>
                <option value="UHF" style={OPTION_STYLE}>UHF longa distância</option>
              </select>
            </div>
            <div>
              <label htmlFor="mc-proposito" className="mb-1.5 block text-sm font-body font-semibold text-gray-300">Finalidade</label>
              <select id="mc-proposito" value={form.proposito} onChange={(e) => setForm({ ...form, proposito: e.target.value })} className={SELECT_CLASSES}>
                <option value="game" style={OPTION_STYLE}>Jogos</option>
                <option value="reception" style={OPTION_STYLE}>Recepção</option>
                <option value="score" style={OPTION_STYLE}>Pontuação (consulta de pontos)</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-4">
            <Button variant="ghost" onClick={() => setFormAberto(false)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} disabled={ocupado}>
              {ocupado ? 'Salvando...' : editando ? 'Atualizar' : 'Cadastrar'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={importAberto}
        onClose={() => setImportAberto(false)}
        title="Importar lista de checkpoints"
        size="lg"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-400">
            Envie um arquivo CSV (o Excel salva assim: "CSV delimitado por vírgulas" ou "CSV UTF-8"). A primeira linha precisa ter os
            cabeçalhos; só <strong className="text-white">MAC</strong> é obrigatório. Colunas aceitas: MAC, IP, Nome, Tipo, Finalidade e EPC.
            O arquivo do botão <strong className="text-white">Exportar</strong> também serve.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-gray-500">
            <li>MAC que ainda não existe: entra no estoque como checkpoint novo.</li>
            <li>MAC que já existe: só atualiza o que vier preenchido (por exemplo o IP). Célula vazia não apaga nada.</li>
            <li>Finalidade: game, reception ou score (também aceita Jogos, Recepção e Pontuação).</li>
          </ul>

          {!resultadoImport && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".csv,.txt,text/csv"
                  onChange={(e) => { void escolherArquivo(e.target.files?.[0]); e.target.value = ''; }}
                  aria-label="Arquivo CSV com os checkpoints"
                  className="text-sm text-gray-300 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-primary-500/20 file:px-3 file:py-1.5 file:text-sm file:text-white"
                />
                <button type="button" onClick={baixarModelo} className="text-sm text-primary hover:underline">
                  Baixar modelo
                </button>
              </div>
              {arquivoImport && (
                <p className="text-sm text-gray-300">
                  <span className="font-mono">{arquivoImport}</span>: {linhasImport.length} linha{linhasImport.length > 1 ? 's' : ''} para importar.
                </p>
              )}
            </>
          )}

          {resultadoImport && (
            <div className="space-y-3" role="status">
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">{resultadoImport.criados} novo{resultadoImport.criados === 1 ? '' : 's'}</Badge>
                <Badge variant="muted">{resultadoImport.atualizados} atualizado{resultadoImport.atualizados === 1 ? '' : 's'}</Badge>
                <Badge variant="muted">{resultadoImport.semMudanca} sem mudança</Badge>
                {resultadoImport.erros.length > 0 && <Badge variant="warning">{resultadoImport.erros.length} com erro</Badge>}
              </div>
              {resultadoImport.erros.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-white/10 p-3 text-xs text-gray-300">
                  {resultadoImport.erros.map((e) => (
                    <p key={`${e.linha}-${e.mac}`}>
                      <span className="text-gray-500">Linha {e.linha}</span>{e.mac && <> · <span className="font-mono">{e.mac}</span></>}: {e.erro}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setImportAberto(false)}>{resultadoImport ? 'Fechar' : 'Cancelar'}</Button>
            {!resultadoImport && (
              <Button variant="primary" onClick={importar} disabled={ocupado || linhasImport.length === 0}>
                {ocupado ? 'Importando...' : 'Importar'}
              </Button>
            )}
          </div>
        </div>
      </Modal>

      <Modal isOpen={servidorAberto} onClose={() => setServidorAberto(false)} title="Trocar o servidor dos checkpoints" size="lg">
        <div className="space-y-4">
          <p className="text-sm text-gray-400">
            Digite o endereço que os checkpoints devem passar a usar. Os que estão <strong className="text-white">online</strong> recebem o pedido no
            próximo sinal (até 1 minuto), testam o endereço novo e, se der certo, salvam e reiniciam sozinhos.
          </p>

          <Input
            label="Endereço do servidor"
            placeholder="https://192.168.0.60"
            value={servidorNovo}
            onChange={(e) => setServidorNovo(e.target.value)}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            error={servidorNovo.trim() !== '' && !enderecoValido ? 'Use https:// e o endereço, sem espaços (ex.: https://192.168.0.60)' : undefined}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="border border-border" onClick={() => setServidorNovo(window.location.origin)}>
              Usar o endereço deste site ({window.location.origin})
            </Button>
          </div>

          <div>
            <label htmlFor="mc-servidor-buffet" className="mb-1.5 block text-sm font-body font-semibold text-gray-300">Quais checkpoints</label>
            <select
              id="mc-servidor-buffet"
              value={servidorBuffet}
              onChange={(e) => setServidorBuffet(e.target.value)}
              className={SELECT_CLASSES}
            >
              <option value={TODOS_BUFFETS} style={OPTION_STYLE}>Todos os buffets</option>
              {buffets.map((b) => <option key={b.empresaId} value={b.empresaId} style={OPTION_STYLE}>{b.nome}</option>)}
            </select>
            <p className="mt-1.5 text-sm text-gray-400" role="status">
              <strong className="text-white">{alvosDoServidor.length}</strong> checkpoint{alvosDoServidor.length === 1 ? '' : 's'} online
              {alvosDoServidor.length === 0 ? ' (nenhum recebe o pedido agora)' : ' vão receber o pedido'}.
            </p>
          </div>

          <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            Placas com firmware antigo não entendem este pedido e ficam em &quot;aguardando&quot;. É preciso gravar o firmware novo nelas uma vez.
            O pedido fica guardado por 24 h neste servidor.
          </div>

          {pedidosServidor.length > 0 && (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-300">
                  <span className="text-warning">{resumoPedidos.aguardando} aguardando</span> ·{' '}
                  <span className="text-success">{resumoPedidos.trocado} trocado{resumoPedidos.trocado === 1 ? '' : 's'}</span> ·{' '}
                  <span className="text-danger">{resumoPedidos.falhou} falhou</span>
                </p>
                {resumoPedidos.aguardando > 0 && (
                  <Button variant="ghost" className="border border-border" onClick={cancelarTrocaServidor}>Cancelar os que aguardam</Button>
                )}
              </div>
              <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                {pedidosServidor.map((p) => (
                  <li key={p.checkpointId} className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-sm">
                    <Badge variant={p.estado === 'trocado' ? 'success' : p.estado === 'falhou' ? 'danger' : 'warning'}>
                      {p.estado === 'trocado' ? 'Trocado' : p.estado === 'falhou' ? 'Falhou' : 'Aguardando'}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-white">{p.nome}</span>
                    <span className="min-w-0 max-w-[55%] truncate text-xs text-gray-400" title={p.detalhe ?? p.servidor}>
                      {p.estado === 'falhou' ? p.detalhe : p.servidor}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setServidorAberto(false)}>Fechar</Button>
            <Button variant="primary" onClick={trocarServidor} disabled={ocupado || !enderecoValido || alvosDoServidor.length === 0}>
              {ocupado ? 'Enviando...' : `Trocar em ${alvosDoServidor.length}`}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={transferindo !== null}
        onClose={() => setTransferindo(null)}
        title={transferindo ? (transferindo.length === 1 ? `Transferir: ${transferindo[0].nome}` : `Transferir ${transferindo.length} checkpoints`) : 'Transferir'}
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-400">
            {transferindo && transferindo.length > 1 ? 'Os checkpoints passam' : 'O checkpoint passa'} a ser do buffet escolhido na hora. O admin do buffet define o número e o evento depois.
          </p>
          <SeletorDeBuffet id="mc-destino" buffets={buffets} valor={destino} onChange={setDestino} />
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setTransferindo(null)}>Cancelar</Button>
            <Button variant="primary" onClick={transferir} disabled={ocupado || !destino}>
              {ocupado ? 'Transferindo...' : transferindo && transferindo.length > 1 ? `Transferir ${transferindo.length}` : 'Transferir'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
