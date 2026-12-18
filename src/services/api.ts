// src/services/api.ts
import { lerToken } from '../utils/sessao';
import { useAuth } from '../hooks/useAuth';

const LOCAL_API_URL = `${window.location.protocol === 'https:' ? 'https' : 'http'}://${window.location.hostname}:3001/api`;
const PRODUCTION_API_URL = 'https://backendpulyn.onrender.com/api';
const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

function hasRepeatedHost(hostname: string) {
  const host = hostname.toLowerCase();
  for (let partLength = 1; partLength <= host.length / 2; partLength += 1) {
    if (host.length % partLength !== 0) continue;
    const repetitions = host.length / partLength;
    if (repetitions > 1 && host === host.slice(0, partLength).repeat(repetitions)) {
      return true;
    }
  }
  return false;
}

function isLocalNetworkUrl(value: string | undefined | null) {
  try {
    const hostname = new URL(String(value || '')).hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname.endsWith('.local')) {
      return true;
    }

    const octets = hostname.split('.').map(Number);
    if (octets.length !== 4 || octets.some(Number.isNaN)) return false;
    return octets[0] === 10
      || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
      || (octets[0] === 192 && octets[1] === 168);
  } catch {
    return false;
  }
}

function normalizeApiUrl(value: string | undefined | null) {
  const rawValue = String(value || '').trim();
  if (!rawValue) return null;

  // Caminho relativo (ex.: "/api"): usa a mesma origem da página (site servido pelo nginx).
  if (rawValue.startsWith('/')) {
    if (typeof window === 'undefined') return null;
    return `${window.location.origin}${rawValue}`.replace(/\/+$/, '');
  }

  try {
    // "/api" (API no mesmo endereco do site, como no IIS): resolve contra o endereco da pagina. Sem isso o "https:///api"
    // viraria o servidor "api".
    const parsed = rawValue.startsWith('/') && !rawValue.startsWith('//')
      ? new URL(rawValue, window.location.origin)
      : new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(rawValue) ? rawValue : `https://${rawValue}`);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || hasRepeatedHost(parsed.hostname)) {
      return null;
    }

    const pathParts = parsed.pathname.split('/').filter(Boolean);
    const apiIndex = pathParts.findIndex(part => part.toLowerCase() === 'api');
    const apiPath = apiIndex >= 0 ? `/${pathParts.slice(0, apiIndex + 1).join('/')}` : '/api';
    return `${parsed.protocol}//${parsed.host}${apiPath}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const normalizedConfiguredApiUrl = normalizeApiUrl(configuredApiUrl);
const isLocalConfiguredUrl = isLocalNetworkUrl(normalizedConfiguredApiUrl);
const isLocalPage = isLocalNetworkUrl(window.location.origin);
const fallbackApiUrl = isLocalPage ? LOCAL_API_URL : PRODUCTION_API_URL;

// Em produção hospedada na LAN, HTTP local continua válido. Em páginas públicas,
// uma configuração HTTP remota é elevada para HTTPS automaticamente.
const configuredForProduction = import.meta.env.PROD
  ? (isLocalConfiguredUrl
      ? normalizedConfiguredApiUrl
      : normalizedConfiguredApiUrl?.replace(/^http:\/\//i, 'https://'))
  : normalizedConfiguredApiUrl;

export const API_URL = (configuredForProduction || fallbackApiUrl).replace(/\/+$/, '');

// Helper para obter headers com autenticação
function getAuthHeaders() {
  try {
    const token = lerToken() || useAuth.getState().token;
    if (!token) {
      throw new Error('Sessão expirada. Faça login novamente.');
    }

    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    };
  } catch (err) {
    console.error('❌ Erro ao obter headers de autenticação:', err);
    throw err;
  }
}

// Checkpoint que o super admin transferiu para este buffet (rotas de recebimento).
// Pontos ganhos numa partida (soma das leituras dela), por equipe e por participante
export interface PontosDaPartida {
  sessionId: string | null;
  equipes: { id: string; nome: string; cor: string | null; pontos: number }[];
  participantes: { id: string; nome: string; cor: string | null; avatar: string | null; pontos: number }[];
}

export interface CheckpointRecebido {
  checkpointId: string;
  nome: string;
  tipo: string;
  proposito?: string;
  macAddress: string | null;
  numCheck: string | null;
  statusTransferencia?: 'estoque' | 'aceito';
  eventoId?: string | null;
  eventoNome?: string | null;
  // Último evento em que esteve (livre agora, entra no próximo evento que começar se estiver ligado)
  ultimoEventoNome?: string | null;
  transferidoEm?: string | null;
  zona?: string | null;
  pontos?: number | null;
  status?: string | null;
}

// Checkpoint visto pelo super admin (estoque, transferido para um buffet, ou já aceito por ele).
export interface PedidoDeTrocaDeServidor {
  checkpointId: string;
  id: number | null;
  nome: string;
  servidor: string;
  // aguardando: a placa ainda não buscou o pedido (ou é de firmware antigo); trocado: já usa o endereço novo;
  // falhou: a placa não conseguiu usar o endereço novo e ficou no atual (o motivo vem em `detalhe`)
  estado: 'aguardando' | 'trocado' | 'falhou';
  detalhe: string | null;
  pedidoEm: string;
  atualizadoEm: string;
}

export interface CheckpointMaster {
  id: number;
  numCheck: string | null;
  macAddress: string | null;
  // Último IP que a placa informou no heartbeat (ou o que o master digitou)
  ip: string | null;
  nome: string;
  tipo: string;
  proposito: string | null;
  status: string | null;
  ultimoVisto: string | null;
  statusTransferencia: 'estoque' | 'aceito';
  empresaId: string | null;
  empresaNome: string | null;
  empresaDestinoId: string | null;
  empresaDestinoNome: string | null;
  eventoId: string | null;
  transferidoEm: string | null;
  criadoEm: string | null;
  // Aviso de devolução: preenchido quando o buffet devolve/recusa e some quando o master transfere de novo
  devolvidoEm: string | null;
  devolvidoMotivo: 'devolvido' | 'recusado' | 'cliente_excluido' | null;
  devolvidoPorNome: string | null;
  // Só o master recebe este dado (as rotas dos buffets não o devolvem)
  epc: string | null;
}

export interface LinhaImportacaoCheckpoint {
  macAddress: string;
  ip?: string;
  nome?: string;
  tipo?: string;
  proposito?: string;
  epc?: string;
}

export interface ResultadoImportacaoCheckpoints {
  criados: number;
  atualizados: number;
  semMudanca: number;
  // `linha` é a posição na planilha (o cabeçalho é a linha 1)
  erros: { linha: number; mac: string; erro: string }[];
}

export interface BuffetOpcao {
  empresaId: string;
  nome: string;
  cidade?: string | null;
  estado?: string | null;
}

// Chamada às rotas do super admin (/master/checkpoints): devolve o JSON ou lança o erro com a mensagem da API.
async function pedirMasterCheckpoints<T>(caminho: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}/master/checkpoints${caminho}`, { ...init, headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  return data as T;
}

// Pulseiras: estoque do master e envio aos buffets (/master/pulseiras), aceite e devolução pelo admin (/pulseiras/recebimento)
export interface PulseiraDoEstoque {
  codigo: string;
  statusTransferencia: 'estoque' | 'pendente';
  empresaDestinoId: string | null;
  empresaDestinoNome: string | null;
  enviadoEm: string | null;
  criadoEm: string;
}
export interface ResumoDePulseiras {
  estoque: number;
  pendentes: number;
  buffets: { empresaId: string; nome: string; enviadas: number; aceitas: number; recusadas: number; devolvidas: number; pendentes: number; emPosse: number }[];
}
export interface PulseiraDoBuffet {
  codigo: string;
  status: 'disponivel' | 'em_uso' | 'perdida' | 'bloqueada' | string;
  empresaId: string;
  buffetNome: string;
  criancaNome: string | null;
  criadoEm: string | null;
  // true = veio do envio da Pulyn; false = o próprio buffet cadastrou
  doMaster: boolean;
}
export interface PulseirasPorBuffet {
  empresaId: string;
  nome: string;
  total: number;
  disponiveis: number;
  emUso: number;
  perdidas: number;
  bloqueadas: number;
  daPulyn: number;
}
export interface MovimentoDePulseira {
  codigo: string;
  tipo: 'enviada' | 'aceita' | 'recusada' | 'devolvida';
  criadoEm: string;
  porNome: string | null;
  buffetNome: string | null;
}
export interface PulseiraRecebida {
  codigo: string;
  status: string;
  recebidoDoMasterEm: string;
  emUso: boolean;
}

async function pedirJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  return data as T;
}
const enviarCodigos = (codigos: string[], extra: Record<string, unknown> = {}): RequestInit => ({
  method: 'POST',
  body: JSON.stringify({ codigos, ...extra }),
});

// Chamada às rotas de recebimento: devolve o JSON ou lança o erro com a mensagem que a API mandou.
async function pedirRecebimento<T>(caminho: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}/pontoVerificacao/recebimento${caminho}`, { ...init, headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  return data as T;
}

// Mensagens do telão: a API devolve "texto"; as telas leem "text".
export function mensagemParaTela(mensagem: any) {
  if (!mensagem || typeof mensagem !== 'object') return mensagem;
  return { ...mensagem, text: mensagem.text ?? mensagem.texto };
}

// A API de suporte devolve "cliente" e "atribuidoPara"; as telas do master usam client / assignee.
function ticketParaTela(ticket: any) {
  if (!ticket || typeof ticket !== 'object') return ticket;
  return { ...ticket, client: ticket.client ?? ticket.cliente, assignee: ticket.assignee ?? ticket.atribuidoPara };
}

async function analyticsRequest(path: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: getAuthHeaders() });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || `Erro ao carregar analytics (${res.status})`);
  return data;
}

// Relatório geral (todos os eventos do buffet), devolvido por GET /reports/overview.
// ---- Conquistar e Destruir (PulynBall) ----
export interface BombaTime { timeId: string; nome?: string; cor?: string; vitorias?: number }
export interface BombaJogador {
  criancaId: string; nome: string; apelido?: string | null; avatar?: string | null;
  timeId: string; numeroJogador: number | null;
}
export interface BombaConfig {
  vitoriasParaVencer: number; roundsPorLado: number; duracaoRoundSeg: number;
  plantarMs: number; desarmarMs: number; bombaSeg: number;
}
// Local da bomba (checkpoint marcado no jogo): o primeiro é o A, o segundo o B...
export interface BombaLocal { checkpointId: string; letra: string; nome: string; online: boolean }

export interface BombaRound {
  roundId: string; numero: number; status: 'aguardando' | 'em_andamento' | 'bomba_plantada' | 'finalizado';
  timeTr: BombaTime | null; timeCt: BombaTime | null;
  portadorCriancaId: string | null; portadorNumero: number | null; localCheckpointId: string | null;
  local: BombaLocal | null;
  restanteRoundMs: number | null; restanteBombaMs: number | null;
  vencedorTimeId: string | null; motivo: string | null;
}
export interface BombaEstado {
  agora: string;
  ativa: boolean;
  partida: {
    partidaId: string; status: string; timeA: BombaTime; timeB: BombaTime;
    timeTrInicialId: string | null; vencedorTimeId: string | null; config: BombaConfig;
  } | null;
  round: BombaRound | null;
  ultimoResultado: { numero: number; vencedorTimeId: string; vencedorLado: 'tr' | 'ct'; motivo: string; finalizadoEm: string; local: BombaLocal | null } | null;
  locais: BombaLocal[];
  jogadores: BombaJogador[];
  emAndamento: { checkpointId: string; tipo: 'plantar' | 'desarmar'; criancaId: string; progressoMs: number; totalMs: number }[];
}

// Jogo PulynBall com as regras que o cliente editou (tela /admin/pulynball).
export interface BombaJogo {
  brincadeiraId: string; eventoId: string; nome: string; descricao: string; regras: string; status: string;
  config: BombaConfig;
}

async function partidaRequest<T>(jogo: 'bomba' | 'refem', path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/${jogo}${path}`, {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Erro na partida (${res.status})`);
  return data as T;
}

const bombaRequest = (path: string, method = 'GET', body?: unknown) => partidaRequest<BombaEstado>('bomba', path, method, body);
const refemRequest = (path: string, method = 'GET', body?: unknown) => partidaRequest<RefemEstado>('refem', path, method, body);

// ---- Leitores UHF (Chainway UR4) e mapa de calor ----
export interface UhfAntena {
  antenaId: string; leitorId: string; porta: number; nome: string | null;
  mapaX: number | null; mapaY: number | null; direcaoGraus: number | null; raioMetros: number;
  rssi1m: number | null; expoente: number; ativa: boolean; ultimaAmostraEm: string | null;
}
export interface UhfLeitor {
  leitorId: string; moduleId: string; nome: string; potenciaDbm: number; rssiMin: number; ativo: boolean;
  ultimoLoteEm: string | null; ultimoSeq: number; fw: string | null; ultimasPortas: string | null; online: boolean;
  antenas: UhfAntena[];
}
export interface UhfConfig { escalaMetrosPorUnidade: number | null; leitores: UhfLeitor[] }
export interface UhfLeituraAntena { balde: string; codigo: string; n: number; ciclos: number; rssiMed: number; rssiMax: number }
export interface UhfMapaAntena {
  antenaId: string; leitorId: string; leitorNome: string; moduleId: string; porta: number; nome: string | null;
  mapaX: number | null; mapaY: number | null; direcaoGraus: number | null; raioMetros: number; ativa: boolean; online: boolean;
}
export interface UhfMapaCrianca {
  codigo: string; tag?: string; criancaId: string | null; nome: string | null; avatar: string | null; timeId: string | null; eventoId: string | null;
  x: number; y: number; metodo: 'antena' | 'centroide' | 'trilateracao'; confianca: number; antenas: number;
}
// 'agora' = onde as pulseiras estão; '5min', '30min' e 'evento' = tempo somado no período (fica o rastro por onde
// passaram, mais fraco quanto mais antigo). 'evento' vai do início do evento escolhido (ou das últimas 12 h).
export type ModoUhfMapa = 'agora' | '5min' | '30min' | 'evento';
export interface UhfMapa {
  geradoEm: string; balde: string; janelaSeg: number; modo: ModoUhfMapa; acumulado?: boolean; proximaAtualizacaoEm: string;
  largura: number; altura: number; escalaMetrosPorUnidade: number; escalaPadrao: boolean;
  celulaUnidades: number; valorMax: number; celulas: { x: number; y: number; valor: number }[];
  antenas: UhfMapaAntena[]; criancas: UhfMapaCrianca[];
  regioes: { x: number; y: number; largura: number; altura: number; total: number }[];
  totais: { pulseirasVistas: number; porMetodo: Record<string, number> };
}

export interface UhfTagVista {
  tag: string; epc: string; ultimaVez: string; rssiMax: number; n: number; antenas: string[];
  // extra = esta tag é a tag extra da pulseira
  pulseira: { codigo: string; nome: string | null; extra?: boolean } | null;
  // tag da própria pulseira que está usando a tag extra: é dela, mas não vale no mapa
  substituida?: { codigo: string; nome: string | null } | null;
}
export interface UhfPulseira {
  codigo: string; epc: string | null; epcExtra: string | null; emUso: 'extra' | 'pulseira'; status: string; crianca: string | null;
}
// Situação das duas tags de uma pulseira (a da própria pulseira e a extra): qual vale no mapa e quando foi lida.
export interface UhfTagsDaPulseira {
  codigo: string; crianca: string | null; temLeitores: boolean; epcEmUso: string | null;
  pulseira: { epc: string | null; vinculado: boolean; emUso: boolean; vistaEm: string | null };
  extra: { epc: string; emUso: boolean; vistaEm: string | null } | null;
}
export interface UhfTagsExtra { temLeitores: boolean; pulseiras: { codigo: string; epcExtra: string }[] }

async function uhfRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/uhf${path}`, {
    method,
    headers: getAuthHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.error || `Erro nos leitores UHF (${res.status})`);
  return data as T;
}

// ---- Resgate do Refém (PulynBall) ----
export interface RefemConfig { vitoriasParaVencer: number; roundsPorLado: number; duracaoRoundSeg: number; protecaoSeg: number }
export interface RefemCheckpoint { checkpointId: string; ordem: number; nome: string; online: boolean }
export interface RefemRound {
  roundId: string; numero: number; status: 'aguardando' | 'em_andamento' | 'finalizado';
  timeTr: BombaTime | null; timeCt: BombaTime | null;
  refem: { criancaId: string; numero: number | null; nome: string | null; avatar: string | null } | null;
  posicao: number; total: number;
  atualCheckpointId: string | null; proximoCheckpointId: string | null;
  recuperacoes: number; protegidoMs: number; restanteRoundMs: number | null;
  vencedorTimeId: string | null; motivo: string | null;
}
export interface RefemEstado {
  agora: string;
  ativa: boolean;
  partida: {
    partidaId: string; status: string; timeA: BombaTime; timeB: BombaTime;
    timeTrInicialId: string | null; vencedorTimeId: string | null; config: RefemConfig;
  } | null;
  round: RefemRound | null;
  ultimoResultado: { numero: number; vencedorTimeId: string; vencedorLado: 'tr' | 'ct'; motivo: string; finalizadoEm: string } | null;
  sequencia: RefemCheckpoint[];
  jogadores: BombaJogador[];
}
export interface RefemJogo {
  brincadeiraId: string; eventoId: string; nome: string; descricao: string; regras: string; status: string; config: RefemConfig;
}

// ---- Zona (Domínio total, PulynBall): vence quem domina todos os checkpoints ----
export interface DominioEquipe { timeId: string; nome: string; cor: string; pontos: number; checkpointsLidos: number; checkpoints: number }
export interface DominioCheckpoint {
  checkpointId: string; codigo: string; nome: string; dono: { timeId: string; nome: string; cor: string } | null;
}
export interface DominioEstado {
  ativo: boolean;
  partidaStatus?: 'em_andamento' | 'finalizada';
  totalCheckpoints?: number;
  checkpoints?: DominioCheckpoint[];
  equipes?: DominioEquipe[];
  vencedor?: { timeId: string; nome: string; cor: string } | null;
}

// Cadastro permanente da criança e os pontos dela em cada evento em que participou.
export interface PerfilCrianca {
  perfilCriancaId: string;
  nome: string;
  apelido: string | null;
  idade: number | null;
  avatar: string | null;
  ultimoEventoId: string | null;
  pontosTotais: number;
  eventos: { criancaId: string; eventoId: string; eventoNome: string; eventoData: string; pontos: number }[];
}

// Um checkpoint do evento com o que ele realmente registrou.
export interface CheckpointEngagement {
  checkpointId: string;
  nome: string;
  zona: string | null;
  leituras: number;
  participantes: number;
  pontos: number;
}

export interface GeneralReportData {
  totals: {
    events: number;
    finishedEvents: number;
    runningEvents: number;
    participants: number;
    teams: number;
    totalPoints: number;
    avgPoints: number;
    scorings: number;
  };
  events: Array<{
    id: string; name: string; date: string; status: string;
    participants: number; teams: number; totalPoints: number; avgPoints: number; scorings: number;
  }>;
  byMonth: Array<{ month: string; events: number; participants: number }>;
  topParticipants: Array<{
    id: string; name: string; nickname: string; age: number | null; scores: number; braceletCode: string;
    eventName: string; teamName: string; teamColor: string;
  }>;
  topTeams: Array<{ id: string; name: string; color: string; points: number; eventName: string }>;
  topCheckpoints: Array<{ id: string; name: string; zone: string; eventName: string; readings: number }>;
  topGames: Array<{ id: string; name: string; plays: number }>;
}

// Cadastro do buffet logado: nome, e-mail, telefone, endereço e backup vêm de `clientes`; cnpj de `empresas`.
export interface EmpresaProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  backupFrequency: string;
  cnpj: string;
  // Domínio dos e-mails dos usuários do buffet, derivado do nome (ex.: "buffetadv.com").
  emailDomain: string | null;
}

export interface ResumoExclusaoCliente {
  eventos: number; eventosEmAndamento: number; participantes: number; times: number; pulseiras: number;
  brincadeiras: number; leituras: number; pontuacoes: number; checkpointsParaEstoque: number; checkpointsApagados: number;
  usuarios: number;
}

export const api = {
  // ==================== AUTENTICAÇÃO ====================
  async login(email: string, password: string) {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, senha: password }),
    });
    return res.json();
  },

  // Troca a senha da conta logada (também a troca obrigatória do primeiro acesso). Devolve o token novo da sessão.
  async alterarSenha(senhaAtual: string, novaSenha: string): Promise<{ success: boolean; token: string }> {
    const res = await fetch(`${API_URL}/auth/alterar-senha`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ senhaAtual, novaSenha }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao trocar a senha (${res.status})`);
    return data;
  },

  // Master edita o próprio nome e e-mail de login. Trocar o e-mail exige a senha atual. Devolve o token novo da sessão.
  async atualizarPerfil(dados: { nome?: string; email?: string; senhaAtual?: string }): Promise<{ success: boolean; token: string; user: { nome: string; name: string; email: string } }> {
    const res = await fetch(`${API_URL}/auth/perfil`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(dados),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar o perfil (${res.status})`);
    return body;
  },

  // Troca de área: a mesma conta pede um token para outro papel que ela já tem (ver routes/auth.js).
  async trocarPapel(role: string): Promise<any> {
    const res = await fetch(`${API_URL}/auth/papel`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ role }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao trocar de área (${res.status})`);
    return data;
  },

  // Telão sem login: troca o código do link (/telao/<código>) por uma sessão do perfil display (ver routes/auth.js).
  async entrarTelao(codigo: string): Promise<any> {
    let res: Response;
    try {
      res = await fetch(`${API_URL}/auth/telao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo }),
      });
    } catch {
      throw Object.assign(new Error('Sem conexão com o servidor'), { semConexao: true });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao abrir o telão (${res.status})`);
    return data;
  },

  // Telão aberto pela equipe logada: pede a sessão de telão do próprio buffet (ver routes/auth.js).
  async abrirTelaoDaEquipe(): Promise<any> {
    const res = await fetch(`${API_URL}/auth/telao-da-equipe`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao abrir o telão (${res.status})`);
    return data;
  },

  // Código do link do telão deste buffet (o admin vê e pode trocar; ver routes/telao.js).
  async getCodigoTelao(): Promise<string> {
    const res = await fetch(`${API_URL}/telao/codigo`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao buscar o link do telão (${res.status})`);
    return data.codigo;
  },

  async renovarCodigoTelao(): Promise<string> {
    const res = await fetch(`${API_URL}/telao/codigo/renovar`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao gerar um novo link do telão (${res.status})`);
    return data.codigo;
  },

  // Define as áreas extras de uma conta da equipe (ver routes/logins.js, montado em /acessos).
  async definirPapeisLogin(loginId: string, papeis: string[]): Promise<any> {
    const res = await fetch(`${API_URL}/acessos/${encodeURIComponent(loginId)}/papeis`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ papeis }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao salvar as áreas da conta (${res.status})`);
    return data;
  },

  async logout() {
    const res = await fetch(`${API_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    return res.json();
  },

  // ==================== FAMÍLIAS E CONVITES ====================
  async getFamilyInvite(token: string) {
    const res = await fetch(`${API_URL}/familias/invites/${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao validar convite (${res.status})`);
    return data;
  },

  async registerFamily(token: string, data: any) {
    const res = await fetch(`${API_URL}/familias/invites/${encodeURIComponent(token)}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao cadastrar família (${res.status})`);
    return response;
  },

  async createFamilyInvite(data: { eventoId: string; criancaId?: string; email?: string }) {
    const res = await fetch(`${API_URL}/familias/invites`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao criar convite (${res.status})`);
    return response;
  },

  // Código fixo do evento: o mesmo para todas as famílias, até o evento terminar (nasce na primeira consulta)
  async getFamilyEventCode(eventoId: string): Promise<{ eventoId: string; codigo: string; inviteUrl: string; encerrado: boolean }> {
    const res = await fetch(`${API_URL}/familias/eventos/${encodeURIComponent(eventoId)}/codigo`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar o código do evento (${res.status})`);
    return data;
  },

  // Troca o código do evento: o antigo para de valer na hora
  async renewFamilyEventCode(eventoId: string): Promise<{ eventoId: string; codigo: string; inviteUrl: string; encerrado: boolean }> {
    const res = await fetch(`${API_URL}/familias/eventos/${encodeURIComponent(eventoId)}/codigo/renovar`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao gerar novo código (${res.status})`);
    return data;
  },

  async getPendingFamilyLinks(eventoId?: string) {
    const query = eventoId ? `?eventoId=${encodeURIComponent(eventoId)}` : '';
    const res = await fetch(`${API_URL}/familias/pending${query}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar aprovações familiares (${res.status})`);
    return data;
  },

  async getApprovedFamilyLinks(eventoId?: string) {
    const query = eventoId ? `?eventoId=${encodeURIComponent(eventoId)}` : '';
    const res = await fetch(`${API_URL}/familias/approved${query}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar famílias aprovadas (${res.status})`);
    return data;
  },

  // Todas as vinculações (aprovadas, pendentes, desvinculadas e rejeitadas), com criança e responsável.
  async getFamilyLinks(eventoId?: string) {
    const query = eventoId ? `?eventoId=${encodeURIComponent(eventoId)}` : '';
    const res = await fetch(`${API_URL}/familias/links${query}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar vinculações (${res.status})`);
    return data;
  },

  async unlinkFamilyLink(linkId: string) {
    const res = await fetch(`${API_URL}/familias/links/${linkId}/unlink`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao desvincular');
    return data;
  },

  async approveFamilyLink(linkId: string) {
    const res = await fetch(`${API_URL}/familias/links/${linkId}/approve`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao aprovar família');
    return data;
  },

  async rejectFamilyLink(linkId: string) {
    const res = await fetch(`${API_URL}/familias/links/${linkId}/reject`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao rejeitar família');
    return data;
  },

  async getFamilyMe() {
    const res = await fetch(`${API_URL}/familias/me`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar perfil familiar (${res.status})`);
    return res.json();
  },

  async getFamilyChildren() {
    const res = await fetch(`${API_URL}/familias/children`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar crianças da família (${res.status})`);
    return res.json();
  },

  async getFamilyChildScores(childId: string) {
    const res = await fetch(`${API_URL}/familias/children/${encodeURIComponent(childId)}/scores`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar pontuação da criança (${res.status})`);
    return res.json();
  },

  // Eventos anteriores da criança, com pontos e checkpoints visitados (ver routes/familias.js).
  async getFamilyChildHistory(childId: string): Promise<any> {
    const res = await fetch(`${API_URL}/familias/children/${encodeURIComponent(childId)}/history`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar histórico da criança (${res.status})`);
    return res.json();
  },

  // ==================== CLIENTES ====================
  async getClientes() {
    const res = await fetch(`${API_URL}/clientes`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  // Detalhes completos de um cliente (somente master): cadastro, plano e uso, usuários, eventos e suporte
  async getClienteDetalhes(id: string) {
    const res = await fetch(`${API_URL}/clientes/${encodeURIComponent(id)}/detalhes`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar detalhes do cliente (${res.status})`);
    return data;
  },

  async createCliente(data: any) {
    try {
      const res = await fetch(`${API_URL}/clientes`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        console.error('Resposta do servidor:', errorText);
        throw new Error(`Erro ${res.status}: ${errorText}`);
      }
      
      return res.json();
    } catch (error) {
      console.error('Erro ao criar cliente:', error);
      throw error;
    }
  },

  async updateCliente(id: string, data: any) {
    try {
      const res = await fetch(`${API_URL}/clientes/${id}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        console.error('Resposta do servidor:', errorText);
        throw new Error(`Erro ${res.status}: ${errorText}`);
      }
      
      return res.json();
    } catch (error) {
      console.error('Erro ao atualizar cliente:', error);
      throw error;
    }
  },

  // O que será apagado junto com o cliente (aviso antes de confirmar a exclusão)
  async getResumoExclusaoCliente(id: string) {
    const res = await fetch(`${API_URL}/clientes/${encodeURIComponent(id)}/resumo-exclusao`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Não foi possível consultar o que será apagado (erro ${res.status})`);
    return res.json() as Promise<ResumoExclusaoCliente>;
  },

  async deleteCliente(id: string) {
    try {
      const res = await fetch(`${API_URL}/clientes/${id}`, { 
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        console.error('Resposta do servidor:', errorText);
        let mensagem = `Erro ${res.status}: ${errorText}`;
        try { mensagem = JSON.parse(errorText).error || mensagem; } catch { /* resposta que não é JSON */ }
        throw new Error(mensagem);
      }
      
      return res.json() as Promise<{ deleted: boolean; message?: string; checkpointsDevolvidos?: number }>;
    } catch (error) {
      console.error('Erro ao deletar cliente:', error);
      throw error;
    }
  },

  // ==================== PLANOS ====================
  async getPlanos() {
    const res = await fetch(`${API_URL}/planos`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar planos (${res.status})`);
    return res.json();
  },

  async getClientesByPlano(plano: string) {
    const res = await fetch(`${API_URL}/planos/${plano}/clients`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar clientes do plano (${res.status})`);
    return res.json();
  },

  async getTotalRevenue() {
    const res = await fetch(`${API_URL}/planos/revenue`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar receita (${res.status})`);
    return res.json();
  },

  // ==================== ANALYTICS ====================
  // ==================== MASTER DASHBOARD ====================
  
  async getMasterDashboard() {
    try {
      const res = await fetch(`${API_URL}/master/dashboard`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return {};
      return res.json();
    } catch (err) {
      console.error('Erro ao buscar dados do dashboard:', err);
      return {};
    }
  },

  async getMasterClients() {
    try {
      const res = await fetch(`${API_URL}/master/clients`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return [];
      return res.json();
    } catch (err) {
      console.error('Erro ao buscar clientes:', err);
      return [];
    }
  },

  async getMasterActiveEvents() {
    try {
      const res = await fetch(`${API_URL}/master/active-events`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return [];
      const eventos = await res.json();
      return Array.isArray(eventos) ? eventos.map((evento: any) => ({ ...evento, client: evento.client ?? evento.cliente })) : eventos;
    } catch (err) {
      console.error('Erro ao buscar eventos ativos:', err);
      return [];
    }
  },

  async getMasterAlerts() {
    try {
      const res = await fetch(`${API_URL}/master/alerts`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return [];
      return res.json();
    } catch (err) {
      console.error('Erro ao buscar alertas:', err);
      return [];
    }
  },

  // Analytics do master: falha de rede ou da API vira erro (a tela mostra o motivo em vez de
  // exibir gráficos vazios como se não houvesse dados).
  async getMetricsAnalytics() {
    return analyticsRequest('/analytics/metrics');
  },

  async getMRR() {
    return analyticsRequest('/analytics/mrr');
  },

  async getClientGrowth() {
    return analyticsRequest('/analytics/cliente-growth');
  },

  async getEventsPerMonth() {
    return analyticsRequest('/analytics/events-per-month');
  },

  async getCheckpointsOverTime() {
    return analyticsRequest('/analytics/pontoVerificacao-over-time');
  },

  async getRevenueByPlan() {
    return analyticsRequest('/analytics/revenue-by-plan');
  },

  // ==================== LOGS ====================
  async getLogs(limit = 100) {
    const res = await fetch(`${API_URL}/logs?limit=${limit}`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  // todosOsJogos: inclui também as leituras dos jogos novos (Tesouro, Monstro, Conquista...), não só a pontuação do jogo de zona antigo.
  async getScoreHistory(eventoId: string, limit = 100, sessionId?: string, todosOsJogos = false) {
    let url = `${API_URL}/leituras/evento/${encodeURIComponent(eventoId)}/historico?limit=${limit}`;
    if (todosOsJogos) url += '&allGames=1';

    // 🆕 Adicionar sessionId como query param se fornecido — o backend filtra
    // leituras.sessaoId por esse valor (routes/leituras.js), não por
    // brincadeira_id, então esse é o único parâmetro que ele reconhece.
    if (sessionId) {
      url += `&sessionId=${encodeURIComponent(sessionId)}`;
    }

    const res = await fetch(url, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Erro ao carregar histórico do evento (${res.status})`);
    }
    return res.json();
  },

  // Pontos ganhos só na partida (não o total do evento). sessionId omitido = a em andamento, ou a última que terminou.
  async getPontosDaPartida(eventoId: string, sessionId = 'atual'): Promise<PontosDaPartida> {
    const res = await fetch(
      `${API_URL}/leituras/evento/${encodeURIComponent(eventoId)}/pontos-da-partida?sessionId=${encodeURIComponent(sessionId)}`,
      { headers: getAuthHeaders() },
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Erro ao carregar os pontos da partida (${res.status})`);
    }
    return res.json();
  },

  async createLog(data: any) {
    const res = await fetch(`${API_URL}/logs`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    return res.json();
  },

  // ==================== MONITORAMENTO ====================
  async getMonitoringUnits() {
    const res = await fetch(`${API_URL}/monitoring/units`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar monitoramento (${res.status})`);
    return res.json();
  },

  async getMonitoringUnitById(id: string) {
    const res = await fetch(`${API_URL}/monitoring/units/${id}`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar unidade (${res.status})`);
    return res.json();
  },

  async getSystemStatus() {
    const res = await fetch(`${API_URL}/monitoring/status`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar status do sistema (${res.status})`);
    return res.json();
  },

  // ==================== SUPORTE ====================
  async getTickets(limit = 100) {
    const res = await fetch(`${API_URL}/support?limit=${limit}`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar tickets (${res.status})`);
    const tickets = await res.json();
    return Array.isArray(tickets) ? tickets.map(ticketParaTela) : tickets;
  },

  async createTicket(data: any) {
    const res = await fetch(`${API_URL}/support`, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cliente: data.client,
        subject: data.subject,
        priority: data.priority,
        description: data.description,
        atribuidoPara: data.assignee,
      }),
    });
    if (!res.ok) throw new Error(`Erro ao criar ticket (${res.status})`);
    return ticketParaTela(await res.json());
  },

  // Admin do buffet pede checkpoints ao master (aparece na central de suporte dele)
  async solicitarCheckpoints(itens: Array<{ tipo: string; finalidade: string; quantidade: number }>, observacao: string) {
    const res = await fetch(`${API_URL}/support/solicitar-checkpoints`, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ itens, observacao }),
    });
    if (!res.ok) {
      const corpo = await res.json().catch(() => null);
      throw new Error(corpo?.error || `Erro ao enviar a solicitação (${res.status})`);
    }
    return ticketParaTela(await res.json());
  },

  // Admin do buffet pede pulseiras ao master (chamado do tipo 'pulseira' na central de suporte dele)
  async solicitarPulseiras(quantidade: number, observacao: string) {
    const res = await fetch(`${API_URL}/support/solicitar-pulseiras`, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantidade, observacao }),
    });
    if (!res.ok) {
      const corpo = await res.json().catch(() => null);
      throw new Error(corpo?.error || `Erro ao enviar a solicitação (${res.status})`);
    }
    return ticketParaTela(await res.json());
  },

  async updateTicketStatus(id: string, status: string) {
    const res = await fetch(`${API_URL}/support/${id}/status`, {
      method: 'PUT',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error(`Erro ao atualizar ticket (${res.status})`);
    return ticketParaTela(await res.json());
  },

  async getTicketStats() {
    const res = await fetch(`${API_URL}/support/stats`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`Erro ao carregar estatísticas de suporte (${res.status})`);
    return res.json();
  },

  // Troca só os checkpoints de um jogo (vale também com a partida em andamento).
  async updateGameCheckpoints(gameId: string, data: { checkpoints: string[]; specialCheckpointId?: string }) {
    const res = await fetch(`${API_URL}/brincadeiras/${encodeURIComponent(gameId)}/checkpoints`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar os checkpoints (${res.status})`);
    return body;
  },

  // ==================== BRINCADEIRA PARALELA (recreacionista) ====================
  async getParallelGame(eventoId: string) {
    const res = await fetch(`${API_URL}/parallel-games/eventos/${encodeURIComponent(eventoId)}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar a brincadeira paralela (${res.status})`);
    return data;
  },

  async startParallelGame(eventoId: string, checkpointId: string) {
    const res = await fetch(`${API_URL}/parallel-games/eventos/${encodeURIComponent(eventoId)}/start`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ checkpointId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao iniciar a brincadeira paralela (${res.status})`);
    return data;
  },

  // Lista de objetos da brincadeira "Ache o objeto" (por empresa).
  async getParallelObjects(): Promise<Array<{ id: string; name: string }>> {
    const res = await fetch(`${API_URL}/parallel-games/objects`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any).error || `Erro ao carregar os objetos (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async addParallelObject(name: string): Promise<{ id: string; name: string }> {
    const res = await fetch(`${API_URL}/parallel-games/objects`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ name }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any).error || `Erro ao adicionar o objeto (${res.status})`);
    return data as { id: string; name: string };
  },

  async renameParallelObject(id: string, name: string): Promise<{ id: string; name: string }> {
    const res = await fetch(`${API_URL}/parallel-games/objects/${encodeURIComponent(id)}`, { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ name }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any).error || `Erro ao renomear o objeto (${res.status})`);
    return data as { id: string; name: string };
  },

  async deleteParallelObject(id: string) {
    const res = await fetch(`${API_URL}/parallel-games/objects/${encodeURIComponent(id)}`, { method: 'DELETE', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any).error || `Erro ao remover o objeto (${res.status})`);
    return data;
  },

  async stopParallelGame(eventoId: string) {
    const res = await fetch(`${API_URL}/parallel-games/eventos/${encodeURIComponent(eventoId)}/stop`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao encerrar a brincadeira paralela (${res.status})`);
    return data;
  },

  // ==================== MENSAGENS DO DISPLAY ====================
  async getDisplayMessages(eventoId: string, limit = 50) {
    const res = await fetch(`${API_URL}/messages/evento/${eventoId}?limit=${limit}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(`Erro ao carregar mensagens (${res.status})`);
    const mensagens = await res.json();
    return Array.isArray(mensagens) ? mensagens.map(mensagemParaTela) : mensagens;
  },

  async createDisplayMessage(eventoId: string, data: { texto: string; type: 'preset' | 'custom' }) {
    const res = await fetch(`${API_URL}/messages/evento/${eventoId}`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(`Erro ao enviar mensagem (${res.status})`);
    return mensagemParaTela(await res.json());
  },

  // ==================== EVENTOS ====================
  async getEventos() {
    try {
      console.log('🔍 [api.getEventos] Fazendo fetch para:', `${API_URL}/eventos`);
      const res = await fetch(`${API_URL}/eventos`, {
        headers: getAuthHeaders()
      });
      console.log('📡 [api.getEventos] Status:', res.status);
      if (!res.ok) {
        const errorText = await res.text();
        const message = `Erro ao buscar eventos (${res.status})`;
        console.error(`❌ ${message}:`, errorText);
        throw new Error(message);
      }
      const data = await res.json();
      console.log('📊 [api.getEventos] Dados brutos recebidos:', data);
      
      // ✅ Extrai array do wrapper object se necessário
      if (Array.isArray(data)) {
        console.log('✅ [api.getEventos] Data é um array direto. Retornando:', data);
        return data;
      }
      
      // Tenta extrair de diferentes possíveis estruturas
      if (data?.eventos && Array.isArray(data.eventos)) {
        console.log('✅ [api.getEventos] Data tem .eventos. Retornando:', data.eventos);
        return data.eventos;
      }
      if (data?.data && Array.isArray(data.data)) {
        console.log('✅ [api.getEventos] Data tem .data. Retornando:', data.data);
        return data.data;
      }
      if (data?.payload && Array.isArray(data.payload)) {
        console.log('✅ [api.getEventos] Data tem .payload. Retornando:', data.payload);
        return data.payload;
      }
      if (data?.events && Array.isArray(data.events)) {
        console.log('✅ [api.getEventos] Data tem .events. Retornando:', data.events);
        return data.events;
      }
      
      console.warn('⚠️ [api.getEventos] Resposta inesperada:', data);
      return [];
    } catch (err) {
      console.error('❌ [api.getEventos] Erro ao buscar eventos:', err);
      throw err;
    }
  },

  async getActiveEventControl() {
    const res = await fetch(`${API_URL}/event-control/active`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar evento selecionado (${res.status})`);
    return data;
  },

  async setActiveEventControl(eventId: string | null) {
    const res = await fetch(`${API_URL}/event-control/active`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ eventId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao selecionar evento (${res.status})`);
    return data;
  },

  // ==================== AUTOATENDIMENTO / KIOSK ====================
  async getKioskEvents() {
    const res = await fetch(`${API_URL}/kiosk/events`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar eventos (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async getScoreKioskEvents() {
    const res = await fetch(`${API_URL}/score-kiosk/events`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar eventos (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async getScoreKioskScore(eventId: string, code: string) {
    const res = await fetch(`${API_URL}/score-kiosk/events/${encodeURIComponent(eventId)}/bracelets/${encodeURIComponent(code)}/score`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao consultar pontuação (${res.status})`);
    return data;
  },

  async getKioskTeams(eventId: string) {
    const res = await fetch(`${API_URL}/kiosk/events/${encodeURIComponent(eventId)}/teams`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar times (${res.status})`);
    
    // ✅ Extrai array do wrapper object se necessário
    if (Array.isArray(data)) {
      return data;
    }
    
    // Tenta extrair de diferentes possíveis estruturas
    if (data?.teams && Array.isArray(data.teams)) {
      return data.teams;
    }
    if (data?.data && Array.isArray(data.data)) {
      return data.data;
    }
    if (data?.payload && Array.isArray(data.payload)) {
      return data.payload;
    }
    
    console.warn('⚠️ getKioskTeams: Resposta inesperada:', data);
    return [];
  },

  async getKioskBracelet(code: string) {
    const res = await fetch(`${API_URL}/kiosk/bracelets/${encodeURIComponent(code)}`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao verificar pulseira (${res.status})`);
    return data;
  },

  // Tela PulynBall (admin): jogos do evento com as regras editáveis.
  async getBombaJogos(eventoId: string): Promise<{
    jogos: BombaJogo[]; padroes: BombaConfig; limites: Record<keyof BombaConfig, [number, number]>;
  }> {
    const res = await fetch(`${API_URL}/bomba/jogos?eventoId=${encodeURIComponent(eventoId)}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || `Erro ao carregar os jogos (${res.status})`);
    return data as any;
  },
  async salvarBombaJogo(brincadeiraId: string, dados: { nome: string; descricao: string; regras: string; config: BombaConfig }): Promise<BombaJogo> {
    const res = await fetch(`${API_URL}/bomba/jogos/${encodeURIComponent(brincadeiraId)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(dados),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || `Erro ao salvar o jogo (${res.status})`);
    return data as BombaJogo;
  },

  // Resgate do Refém: estado da partida e controles do recreacionista.
  getRefemEstado(eventoId: string) { return refemRequest(`/evento/${encodeURIComponent(eventoId)}`); },
  numerarRefem(eventoId: string) { return refemRequest(`/evento/${encodeURIComponent(eventoId)}/numerar`, 'POST'); },
  definirNumeroRefem(eventoId: string, criancaId: string, numero: number | null) {
    return refemRequest(`/evento/${encodeURIComponent(eventoId)}/jogador/${encodeURIComponent(criancaId)}`, 'PUT', { numero });
  },
  configurarRefem(eventoId: string, dados: { timeAId?: string; timeBId?: string; timeTrInicialId?: string; config?: Partial<RefemConfig> }) {
    return refemRequest(`/evento/${encodeURIComponent(eventoId)}/partida/configurar`, 'POST', dados);
  },
  iniciarRoundRefem(eventoId: string) { return refemRequest(`/evento/${encodeURIComponent(eventoId)}/round/iniciar`, 'POST'); },
  encerrarRoundRefem(eventoId: string, vencedor: 'tr' | 'ct') {
    return refemRequest(`/evento/${encodeURIComponent(eventoId)}/round/encerrar`, 'POST', { vencedor });
  },
  async getRefemJogos(eventoId: string): Promise<{
    jogos: RefemJogo[]; padroes: RefemConfig; limites: Record<keyof RefemConfig, [number, number]>;
  }> {
    return partidaRequest('refem', `/jogos?eventoId=${encodeURIComponent(eventoId)}`);
  },
  salvarRefemJogo(brincadeiraId: string, dados: { nome: string; descricao: string; regras: string; config: RefemConfig }) {
    return partidaRequest<RefemJogo>('refem', `/jogos/${encodeURIComponent(brincadeiraId)}`, 'PUT', dados);
  },

  // Zona (Domínio total): zonas, placar das equipes e vencedor.
  async getDominioEstado(eventoId: string): Promise<DominioEstado> {
    const res = await fetch(`${API_URL}/zonaDominio/evento/${encodeURIComponent(eventoId)}/estado`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as any)?.error || `Erro ao carregar o jogo (${res.status})`);
    return data as DominioEstado;
  },

  // Conquistar e Destruir: estado da partida e controles do recreacionista.
  getBombaEstado(eventoId: string) { return bombaRequest(`/evento/${encodeURIComponent(eventoId)}`); },
  numerarBomba(eventoId: string) { return bombaRequest(`/evento/${encodeURIComponent(eventoId)}/numerar`, 'POST'); },
  definirNumeroBomba(eventoId: string, criancaId: string, numero: number | null) {
    return bombaRequest(`/evento/${encodeURIComponent(eventoId)}/jogador/${encodeURIComponent(criancaId)}`, 'PUT', { numero });
  },
  configurarBomba(eventoId: string, dados: { timeAId?: string; timeBId?: string; timeTrInicialId?: string; config?: Partial<BombaConfig> }) {
    return bombaRequest(`/evento/${encodeURIComponent(eventoId)}/partida/configurar`, 'POST', dados);
  },
  iniciarRoundBomba(eventoId: string) { return bombaRequest(`/evento/${encodeURIComponent(eventoId)}/round/iniciar`, 'POST'); },
  encerrarRoundBomba(eventoId: string, vencedor: 'tr' | 'ct') {
    return bombaRequest(`/evento/${encodeURIComponent(eventoId)}/round/encerrar`, 'POST', { vencedor });
  },

  // Cadastro permanente da criança: pontos totais (todos os eventos) e pontos por evento.
  async getPerfilCrianca(perfilCriancaId: string): Promise<PerfilCrianca> {
    const res = await fetch(`${API_URL}/criancas/perfil/${encodeURIComponent(perfilCriancaId)}`, { headers: getAuthHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as any)?.error || `Erro ao carregar o cadastro da criança (${res.status})`);
    return body as PerfilCrianca;
  },

  // Leitores de pontuação cadastrados (P1, P2...): um para cada tela de pontuação (/score-kiosk/<número>).
  async getLeitoresDePontuacao(): Promise<{ numero: number; numCheck: string; nome: string; online: boolean }[]> {
    const res = await fetch(`${API_URL}/score-kiosk/readers`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => []);
    if (!res.ok) throw new Error((data as any).error || `Erro ao listar os leitores de pontuação (${res.status})`);
    return data;
  },

  // Leitores de recepção cadastrados (R1, R2...): um para cada tela de autoatendimento (/reception/kiosk/<número>).
  async getLeitoresDeRecepcao(): Promise<{ numero: number; numCheck: string; nome: string; online: boolean }[]> {
    const res = await fetch(`${API_URL}/kiosk/receptions`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => []);
    if (!res.ok) throw new Error((data as any).error || `Erro ao listar os leitores de recepção (${res.status})`);
    return data;
  },

  // Procura cadastros de crianças que já participaram de outros eventos da empresa.
  // Só aparece o cadastro com o nome da criança e o nome do responsável iguais (a data de nascimento não é pedida).
  async searchKioskProfiles(eventId: string, busca: string, nomeResponsavel: string) {
    const res = await fetch(`${API_URL}/kiosk/profiles?eventId=${encodeURIComponent(eventId)}&busca=${encodeURIComponent(busca)}&nomeResponsavel=${encodeURIComponent(nomeResponsavel)}`, {
      headers: getAuthHeaders(),
    });
    const response = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((response as any)?.error || `Erro ao buscar cadastro (${res.status})`);
    return response;
  },

  // Avatares que os participantes do evento já usam (o kiosk e a recepção os mostram indisponíveis)
  async getKioskAvatarsInUse(eventId: string): Promise<{ avatares: string[]; cores: string[] }> {
    const res = await fetch(`${API_URL}/kiosk/events/${encodeURIComponent(eventId)}/avatars-in-use`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar os avatares (${res.status})`);
    return { avatares: Array.isArray(data.avatares) ? data.avatares : [], cores: Array.isArray(data.cores) ? data.cores : [] };
  },

  async getAvataresEmUso(eventoId: string): Promise<{ avatares: string[]; cores: string[] }> {
    const res = await fetch(`${API_URL}/criancas/evento/${encodeURIComponent(eventoId)}/avatares-em-uso`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar os avatares (${res.status})`);
    return { avatares: Array.isArray(data.avatares) ? data.avatares : [], cores: Array.isArray(data.cores) ? data.cores : [] };
  },

  async createKioskParticipant(eventId: string, data: any) {
    const res = await fetch(`${API_URL}/kiosk/participants`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ eventId, ...data }),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao cadastrar participante (${res.status})`);
    return response;
  },

  // Checkpoints que o evento usa agora e os que já passaram por ele (saem do evento quando ele termina)
  async getCheckpointsUsadosDoEvento(eventoId: string): Promise<{ checkpointId: string; numero: string | number | null; nome: string; zona: string | null; noEvento: boolean }[]> {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(eventoId)}/checkpoints-usados`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((data as any).error || `Erro ao carregar os checkpoints do evento (${res.status})`);
    return data;
  },

  async getEvento(id: string) {
    const res = await fetch(`${API_URL}/eventos/${id}`, {
      headers: getAuthHeaders()
    });
    return res.json();
  },

  // Planta do buffet: fica ligada à empresa (não ao evento), já que o espaço
  // físico não muda de uma festa para outra.
  async getFloorPlan() {
    const res = await fetch(`${API_URL}/company-map/floor-plan`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar planta (${res.status})`);
    return data.floorPlan || null;
  },

  // ---- Leitores UHF e mapa de calor ----
  getUhfConfig() { return uhfRequest<UhfConfig>('/config'); },
  salvarUhfEscala(metrosPorUnidade: number) { return uhfRequest<{ ok: boolean; escalaMetrosPorUnidade: number }>('/escala', 'PUT', { metrosPorUnidade }); },
  criarUhfLeitor(dados: { moduleId: string; nome?: string; potenciaDbm?: number; rssiMin?: number }) {
    return uhfRequest<{ leitor: UhfLeitor; chave: string }>('/leitores', 'POST', dados);
  },
  atualizarUhfLeitor(leitorId: string, dados: Partial<Pick<UhfLeitor, 'moduleId' | 'nome' | 'potenciaDbm' | 'rssiMin' | 'ativo'>>) {
    return uhfRequest<UhfLeitor>(`/leitores/${encodeURIComponent(leitorId)}`, 'PUT', dados);
  },
  gerarUhfChave(leitorId: string) { return uhfRequest<{ chave: string }>(`/leitores/${encodeURIComponent(leitorId)}/chave`, 'POST'); },
  removerUhfLeitor(leitorId: string) { return uhfRequest<{ ok: boolean }>(`/leitores/${encodeURIComponent(leitorId)}`, 'DELETE'); },
  atualizarUhfAntena(antenaId: string, dados: Partial<Pick<UhfAntena, 'nome' | 'mapaX' | 'mapaY' | 'direcaoGraus' | 'raioMetros' | 'ativa'>>) {
    return uhfRequest<UhfAntena>(`/antenas/${encodeURIComponent(antenaId)}`, 'PUT', dados);
  },
  getUhfLeiturasAntena(antenaId: string) { return uhfRequest<UhfLeituraAntena[]>(`/antenas/${encodeURIComponent(antenaId)}/leituras`); },
  calibrarUhfAntena(antenaId: string, medicoes: { distancia: number; rssi: number }[] | null) {
    return uhfRequest<{ rssi1m: number | null; expoente: number }>(
      `/antenas/${encodeURIComponent(antenaId)}/calibrar`, 'POST', medicoes ? { medicoes } : { limpar: true }
    );
  },
  getUhfMapa(filtros: { modo?: ModoUhfMapa; balde?: string; eventoId?: string; timeId?: string } = {}) {
    const params = new URLSearchParams();
    Object.entries(filtros).forEach(([chave, valor]) => { if (valor) params.set(chave, String(valor)); });
    const query = params.toString();
    return uhfRequest<UhfMapa>(`/mapa-calor${query ? `?${query}` : ''}`);
  },
  getUhfTagsVistas() { return uhfRequest<UhfTagVista[]>('/tags-vistas'); },
  getUhfPulseiras() { return uhfRequest<UhfPulseira[]>('/pulseiras'); },
  vincularUhfEpc(codigo: string, epc: string | null) {
    return uhfRequest<{ codigo: string; epc: string | null }>(`/pulseiras/${encodeURIComponent(codigo)}/epc`, 'PUT', { epc });
  },
  // Tag extra (recepção): epc null retira (volta a valer a tag da pulseira).
  getUhfTagsExtra() { return uhfRequest<UhfTagsExtra>('/tags-extra'); },
  getUhfTagsDaPulseira(codigo: string) { return uhfRequest<UhfTagsDaPulseira>(`/pulseiras/${encodeURIComponent(codigo)}/tags`); },
  vincularUhfTagExtra(codigo: string, epc: string | null) {
    return uhfRequest<UhfTagsDaPulseira>(`/pulseiras/${encodeURIComponent(codigo)}/epc-extra`, 'PUT', { epc });
  },

  async saveFloorPlan(data: { dataUrl: string; nome: string; type: string }) {
    const res = await fetch(`${API_URL}/company-map/floor-plan`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao salvar planta (${res.status})`);
    return response;
  },

  async deleteFloorPlan() {
    const res = await fetch(`${API_URL}/company-map/floor-plan`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao remover planta (${res.status})`);
    return response;
  },

  // Maquete 3D do buffet (imagem única por empresa; a posição de cada checkpoint sobre ela vai em mapa3dX/mapa3dY, em %).
  async getMapa3d() {
    const res = await fetch(`${API_URL}/company-map/map-3d`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar a maquete 3D (${res.status})`);
    return (data.mapa3d || null) as { dataUrl: string; name: string | null; type: string | null } | null;
  },

  async saveMapa3d(data: { dataUrl: string; nome: string; type: string }) {
    const res = await fetch(`${API_URL}/company-map/map-3d`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao salvar a maquete 3D (${res.status})`);
    return response;
  },

  async deleteMapa3d() {
    const res = await fetch(`${API_URL}/company-map/map-3d`, { method: 'DELETE', headers: getAuthHeaders() });
    const response = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(response.error || `Erro ao remover a maquete 3D (${res.status})`);
    return response;
  },

  async createEvento(data: any) {
    const res = await fetch(`${API_URL}/eventos`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao criar evento (${res.status})`);
    return body;
  },

  async updateEvento(id: string, data: any) {
    const res = await fetch(`${API_URL}/eventos/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao atualizar evento (${res.status})`);
    return body;
  },

  // Ciclo de vida do evento: agendado -> ativo -> encerrado
  async startEvento(id: string) {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao iniciar evento (${res.status})`);
    return body;
  },

  async rescheduleEvento(id: string, data: { date: string; time: string; duration?: number | null }) {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(id)}/reschedule`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao reagendar evento (${res.status})`);
    return body;
  },

  // Reabre um evento encerrado: volta a "agendado" numa nova data e horário (no futuro)
  async reopenEvento(id: string, data: { date: string; time: string; duration?: number | null }) {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(id)}/reopen`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao reabrir evento (${res.status})`);
    return body;
  },

  async finishEvento(id: string) {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(id)}/finish`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao encerrar evento (${res.status})`);
    return body;
  },

  // Apaga o evento e o que é só dele (participantes, times, pontos...). Lança o erro com a mensagem da API.
  async deleteEvento(id: string) {
    const res = await fetch(`${API_URL}/eventos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao excluir evento (${res.status})`);
    return body as {
      deleted: true;
      resumo: { participantesApagados: number; timesApagados: number; pulseirasLiberadas: number; checkpointsLiberados: number };
    };
  },

  // ==================== BRINCADEIRAS / JOGOS ====================
  async getBrincadeiras(eventoId?: string) {
    const query = eventoId ? `?eventoId=${encodeURIComponent(eventoId)}` : '';
    const res = await fetch(`${API_URL}/brincadeiras${query}`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Erro ao carregar jogos (${res.status})`);
    }
    return Array.isArray(data) ? data : [];
  },

  // Tipos de jogo que o plano da empresa permite criar (a lista vem do servidor, que também confere ao salvar).
  async getTiposDeJogo(): Promise<{ value: string; label: string }[]> {
    const res = await fetch(`${API_URL}/brincadeiras/tipos`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((data as any)?.error || `Erro ao carregar os tipos de jogo (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async createBrincadeira(data: any) {
    const res = await fetch(`${API_URL}/brincadeiras`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as any)?.error || `Erro ao criar o jogo (${res.status})`);
    return body;
  },

  async updateBrincadeira(id: string, data: any) {
    const res = await fetch(`${API_URL}/brincadeiras/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as any)?.error || `Erro ao salvar o jogo (${res.status})`);
    return body;
  },

  // Ativa ou desativa um jogo (só o status)
  async setBrincadeiraStatus(id: string, status: 'active' | 'inactive') {
    const res = await fetch(`${API_URL}/brincadeiras/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: getAuthHeaders(),
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao alterar o status do jogo (${res.status})`);
    return data;
  },

  async deleteBrincadeira(id: string) {
    const res = await fetch(`${API_URL}/brincadeiras/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || `Erro ao excluir jogo (${res.status})`) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }
    return data;
  },

  // ==================== CAÇA AO TESOURO ====================
  async getTreasureEventStatus(eventoId: string) {
    const res = await fetch(`${API_URL}/treasure/evento/${eventoId}/status`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Erro ao consultar Caça ao Tesouro (${res.status})`);
    }
    return res.json();
  },

  async getMonsterEventStatus(eventoId: string) {
    const res = await fetch(`${API_URL}/monster/evento/${eventoId}/status`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Erro ao consultar Caça ao Monstro (${res.status})`);
    }
    return res.json();
  },

  async getZoneConquestStatus(eventoId: string) {
    const res = await fetch(`${API_URL}/leituras/${encodeURIComponent(eventoId)}/zone-conquest/status`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Erro ao consultar Zone Conquest (${res.status})`);
    }
    return res.json();
  },

  async getGameState(eventoId: string) {
    const res = await fetch(`${API_URL}/debug/game-state/${encodeURIComponent(eventoId)}`, {
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao consultar estado do jogo (${res.status})`);
    return data;
  },

  async selectGame(gameId: string, eventoId: string) {
    const res = await fetch(`${API_URL}/debug/select-game`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ gameId, eventoId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao selecionar jogo');
    return data;
  },

  // "Sem jogos": tira a escolha do jogo e deixa o mapa livre no telão (ver routes/gameSelection.js).
  async clearGameSelection(eventoId: string) {
    const res = await fetch(`${API_URL}/debug/clear-game-selection`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ eventoId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao tirar a seleção do jogo');
    return data;
  },

  // O modo equipe/individual do Zone Conquest não é mais enviado pelo
  // cliente: o backend deriva isso de brincadeiras.type (escolhido no
  // AdminGameForm ao criar o jogo), que é a fonte de verdade persistida.
  // quantidadeCheckpoints: só o Caça ao Tesouro usa (quantos checkpoints entram na partida; vazio = todos)
  async startGame(gameId: string, gameName: string, eventoId: string, quantidadeCheckpoints?: number | null, checkpointFinalId?: string | null) {
    const res = await fetch(`${API_URL}/debug/start-game`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ gameId, gameName, eventoId, ...(quantidadeCheckpoints ? { quantidadeCheckpoints } : {}), ...(checkpointFinalId ? { checkpointFinalId } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao iniciar jogo');
    return data;
  },

  // Quantos checkpoints o Caça ao Tesouro pode usar neste evento (os do jogo que estão online): o máximo da escolha
  async getTreasureAvailableCheckpoints(eventoId: string, brincadeiraId: string): Promise<{ total: number; minimo: number; checkpoints: Array<{ id: string; nome: string }> }> {
    const res = await fetch(`${API_URL}/treasure/evento/${encodeURIComponent(eventoId)}/checkpoints-disponiveis?brincadeiraId=${encodeURIComponent(brincadeiraId)}`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao contar os checkpoints do jogo');
    return {
      total: Number(data.total) || 0,
      minimo: Number(data.minimo) || 2,
      checkpoints: Array.isArray(data.checkpoints) ? data.checkpoints : [],
    };
  },

  async stopGame(eventoId: string) {
    const res = await fetch(`${API_URL}/debug/stop-game`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ eventoId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao finalizar jogo');
    return data;
  },

  async resetScores(eventoId: string) {
    const res = await fetch(`${API_URL}/debug/reset-scores/${encodeURIComponent(eventoId)}`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao resetar pontos (${res.status})`);
    return data;
  },

  // ==================== TIMES ====================
  async getTimes(eventoId?: string) {
    try {
      const url = eventoId 
        ? `${API_URL}/times/evento/${eventoId}/time`
        : `${API_URL}/times`;
      
      const res = await fetch(url, {
        headers: getAuthHeaders()
      });
      
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Erro ao carregar times (${res.status})`);
      }
      
      const data = await res.json();
      
      // ✅ Extrai array do wrapper object se necessário
      if (Array.isArray(data)) {
        return data;
      }
      
      // Tenta extrair de diferentes possíveis estruturas
      if (data?.times && Array.isArray(data.times)) {
        return data.times;
      }
      if (data?.data && Array.isArray(data.data)) {
        return data.data;
      }
      if (data?.payload && Array.isArray(data.payload)) {
        return data.payload;
      }
      
      console.warn('⚠️ getTimes: Resposta inesperada:', data);
      return [];
    } catch (err) {
      console.error('❌ Erro ao buscar times:', err);
      throw err;
    }
  },

  async createTime(eventoIdOrData: string | any, maybeData?: any) {
    const data = maybeData
      ? { ...maybeData, eventoId: eventoIdOrData }
      : eventoIdOrData;
    const res = await fetch(`${API_URL}/times`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(`Erro ao criar time (${res.status})`);
    return res.json();
  },

  // Times padrão da empresa (modelos sem evento) e cópia deles para um evento.
  async getDefaultTimes() {
    const res = await fetch(`${API_URL}/times/padrao`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((data as any).error || `Erro ao carregar times padrão (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async applyDefaultTimes(eventoId: string) {
    const res = await fetch(`${API_URL}/times/evento/${encodeURIComponent(eventoId)}/aplicar-padrao`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao aplicar times padrão (${res.status})`);
    return data as { created: number; skipped: number };
  },

  // Sorteia as crianças do evento entre os times. 'unassigned' = só quem está sem time.
  async distributeChildrenRandomly(eventoId: string, mode: 'unassigned' | 'all') {
    const res = await fetch(`${API_URL}/times/evento/${encodeURIComponent(eventoId)}/distribuir-aleatorio`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao distribuir participantes (${res.status})`);
    return data as {
      mode: 'unassigned' | 'all';
      distributed: number;
      totalChildren: number;
      teams: Array<{ id: string; name: string; members: number }>;
    };
  },

  // Coloca um participante em um time (ou tira do time, com timeId nulo). Muda só o time.
  async assignChildToTeam(eventoId: string, criancaId: string, timeId: string | null) {
    const res = await fetch(
      `${API_URL}/times/evento/${encodeURIComponent(eventoId)}/crianca/${encodeURIComponent(criancaId)}/time`,
      { method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ timeId }) },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao mudar o time do participante (${res.status})`);
    return data as { ok: boolean; criancaId: string; timeId: string | null };
  },

  async updateTime(id: string, data: any) {
    const res = await fetch(`${API_URL}/times/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    // Antes um erro do servidor passava como se tivesse salvo
    if (!res.ok) throw new Error(body.error || `Erro ao atualizar o time (${res.status})`);
    return body;
  },

  async deleteTime(id: string) {
    const res = await fetch(`${API_URL}/times/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  // ==================== CRIANÇAS ====================
  // Crianças de todos os eventos do buffet (com evento e time já resolvidos)
  async getAllCriancas() {
    const res = await fetch(`${API_URL}/criancas`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar crianças (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  async getCriancas(eventoId: string) {
    try {
      const res = await fetch(`${API_URL}/criancas/evento/${eventoId}/crianca`, {
        headers: getAuthHeaders()
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Erro ao carregar crianças (${res.status})`);
      }
      return res.json();
    } catch (err) {
      console.error('Erro ao carregar crianças:', err);
      throw err;
    }
  },

  async createCrianca(eventoId: string, data: any) {
    try {
      const res = await fetch(`${API_URL}/criancas/evento/${eventoId}/crianca`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }
      
      return res.json();
    } catch (err) {
      console.error('❌ Erro ao criar criança:', err);
      throw err;
    }
  },

  // Cadastros permanentes das crianças do buffet, com o último evento de cada uma (participacoes = 0: sem evento)
  async getCadastrosCriancas() {
    const res = await fetch(`${API_URL}/criancas/cadastros`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // Edita / exclui um cadastro que ainda não entrou em nenhum evento
  async updatePerfilCrianca(perfilCriancaId: string, data: any) {
    const res = await fetch(`${API_URL}/criancas/perfil/${encodeURIComponent(perfilCriancaId)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async deletePerfilCrianca(perfilCriancaId: string) {
    const res = await fetch(`${API_URL}/criancas/perfil/${encodeURIComponent(perfilCriancaId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // Check-in sem evento aberto: só o cadastro permanente da criança (vincula ao evento depois, pelo autoatendimento)
  async createPerfilCrianca(data: any) {
    const res = await fetch(`${API_URL}/criancas/perfil`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async getCriancaByBracelet(code: string) {
    const res = await fetch(`${API_URL}/criancas/crianca/by-bracelet/${encodeURIComponent(code)}`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  async updateCrianca(eventoId: string, criancaId: string, data: any) {
    try {
      const res = await fetch(`${API_URL}/criancas/evento/${eventoId}/crianca/${criancaId}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify(data),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }
      
      return res.json();
    } catch (err) {
      console.error('❌ Erro ao atualizar criança:', err);
      throw err;
    }
  },

  async deleteCrianca(eventoId: string, criancaId: string) {
    try {
      const res = await fetch(`${API_URL}/criancas/evento/${eventoId}/crianca/${criancaId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }

      return res.json();
    } catch (err) {
      console.error('❌ Erro ao excluir criança:', err);
      throw err;
    }
  },

  async unassignBracelet(criancaId: string) {
    try {
      const res = await fetch(`${API_URL}/criancas/${criancaId}/unassign-bracelet`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }
      
      return res.json();
    } catch (err) {
      console.error('❌ Erro ao desvincular pulseira:', err);
      throw err;
    }
  },

  // ==================== PULSEIRAS ====================
  async getPulseiras() {
    try {
      const res = await fetch(`${API_URL}/pulseiras`, {
        headers: getAuthHeaders()
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Erro ao carregar pulseiras (${res.status}): ${errorText}`);
      }
      
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.error('Erro ao buscar pulseiras:', err);
      throw err;
    }
  },

  async createPulseira(code: string) {
    const res = await fetch(`${API_URL}/pulseiras`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ codigo: code }),
    });
    
    if (!res.ok) {
      const error = await res.text();
      // O servidor responde {"error": "..."}: mostra só a mensagem (ex.: pulseira não fornecida pelo master)
      let mensagem = error;
      try { mensagem = JSON.parse(error)?.error || error; } catch { /* texto puro */ }
      throw new Error(mensagem);
    }
    
    return res.json();
  },

  async updatePulseiraStatus(code: string, status: string) {
    try {
      const res = await fetch(`${API_URL}/pulseiras/${code}/status`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status }),
      });
      
      if (!res.ok) {
        const error = await res.text();
        throw new Error(error);
      }
      
      return res.json();
    } catch (error) {
      console.error('Erro ao atualizar status:', error);
      throw error;
    }
  },

  // ==================== CHECKPOINTS ====================
  // Contagem de checkpoints por evento (cadastrados e online) de todos os eventos do buffet
  // Endereço do servidor na rede local (para o QR code de instalação do checkpoint)
  async getEnderecoInstalacao(): Promise<{ servidor: string | null; ips: string[] }> {
    const res = await fetch(`${API_URL}/pontoVerificacao/instalacao`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao obter o endereço do servidor (${res.status})`);
    return { servidor: data.servidor ?? null, ips: Array.isArray(data.ips) ? data.ips : [] };
  },

  async getCheckpointsSummary() {
    const res = await fetch(`${API_URL}/pontoVerificacao/resumo`, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ao carregar resumo de checkpoints (${res.status})`);
    return Array.isArray(data) ? data : [];
  },

  // Por padrão só os checkpoints de jogo (as telas de jogo e de mapa não querem os de recepção); `todos` traz também os de recepção.
  async getCheckpoints(eventoId: string, { todos = false }: { todos?: boolean } = {}) {
    try {
      const res = await fetch(`${API_URL}/pontoVerificacao/evento/${eventoId}${todos ? '?proposito=todos' : ''}`, {
        headers: getAuthHeaders()
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data)
        ? (todos ? data : data.filter(checkpoint => String(checkpoint?.proposito || 'game').toLowerCase() === 'game'))
        : [];
    } catch (err) {
      console.error('Erro ao carregar checkpoints:', err);
      return [];
    }
  },

  async saveCheckpointConfig(checkpointId: string, config: any, eventoId?: string) {
    try {
      // Se eventoId for fornecido, usar rota com contexto de evento
      const url = eventoId 
        ? `${API_URL}/pontoVerificacao/evento/${eventoId}/config/${checkpointId}`
        : `${API_URL}/pontoVerificacao/${checkpointId}/config`;
      
      const res = await fetch(url, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(config),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }
      
      return res.json();
    } catch (err) {
      console.error('Erro ao salvar configuração do checkpoint:', err);
      throw err;
    }
  },

  async getCheckpointConfig(checkpointId: string) {
    const res = await fetch(`${API_URL}/pontoVerificacao/${checkpointId}/config`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  // ---- Super admin: cadastra checkpoints (pelo MAC) e os transfere para os buffets ----
  masterGetCheckpoints() {
    return pedirMasterCheckpoints<CheckpointMaster[]>('');
  },

  masterGetBuffets() {
    return pedirMasterCheckpoints<BuffetOpcao[]>('/buffets');
  },

  masterCriarCheckpoint(dados: { macAddress: string; nome?: string; tipo?: string; proposito?: string; epc?: string; ip?: string }) {
    return pedirMasterCheckpoints<CheckpointMaster>('', { method: 'POST', body: JSON.stringify(dados) });
  },

  masterEditarCheckpoint(id: number, dados: { macAddress?: string; nome?: string; tipo?: string; proposito?: string; epc?: string; ip?: string }) {
    return pedirMasterCheckpoints<CheckpointMaster>(`/${id}`, { method: 'PATCH', body: JSON.stringify(dados) });
  },

  // O servidor procura o MAC na rede dele e grava o IP. Só funciona no servidor local (mesma rede das placas).
  masterDescobrirIp(id: number) {
    return pedirMasterCheckpoints<CheckpointMaster>(`/${id}/descobrir-ip`, { method: 'POST' });
  },

  // Troca em massa do endereço do servidor dos checkpoints online. Sem `empresaId` vale para todos os buffets.
  masterTrocarServidor(dados: { servidor: string; empresaId?: string }) {
    return pedirMasterCheckpoints<{
      servidor: string;
      agendados: { id: number; checkpointId: string; nome: string }[];
      ignorados: { id: number; nome: string }[];
      esperaSegundos: number;
    }>('/trocar-servidor', { method: 'POST', body: JSON.stringify(dados) });
  },
  masterSituacaoDaTrocaDeServidor() {
    return pedirMasterCheckpoints<PedidoDeTrocaDeServidor[]>('/trocar-servidor');
  },
  masterCancelarTrocaDeServidor() {
    return pedirMasterCheckpoints<{ cancelados: number }>('/trocar-servidor/cancelar', { method: 'POST', body: JSON.stringify({}) });
  },

  masterDescobrirIps() {
    return pedirMasterCheckpoints<{ procurados: number; encontrados: number; atualizados: number }>('/descobrir-ips', { method: 'POST', body: JSON.stringify({}) });
  },

  // Importa a lista lida da planilha: cria os MACs novos e atualiza os que já existem (só o que veio preenchido)
  masterImportarCheckpoints(linhas: LinhaImportacaoCheckpoint[]) {
    return pedirMasterCheckpoints<ResultadoImportacaoCheckpoints>('/importar', { method: 'POST', body: JSON.stringify({ linhas }) });
  },

  masterTransferirCheckpoint(id: number, empresaId: string) {
    return pedirMasterCheckpoints<CheckpointMaster>(`/${id}/transferir`, { method: 'POST', body: JSON.stringify({ empresaId }) });
  },

  masterTransferirCheckpointsLote(ids: number[], empresaId: string) {
    return pedirMasterCheckpoints<{ transferidos: number[]; ignorados: number[]; empresaNome: string }>(
      '/transferir-lote', { method: 'POST', body: JSON.stringify({ ids, empresaId }) });
  },

  // ---- Pulseiras do master ----
  masterGetPulseiras() {
    return pedirJson<PulseiraDoEstoque[]>(`${API_URL}/master/pulseiras`);
  },
  masterAdicionarPulseiras(codigos: string[]) {
    return pedirJson<{ adicionadas: string[]; jaNoEstoque: string[]; invalidos: string[]; jaComBuffet: string[] }>(
      `${API_URL}/master/pulseiras`, enviarCodigos(codigos));
  },
  masterEnviarPulseiras(codigos: string[], empresaId: string) {
    return pedirJson<{ enviadas: string[]; ignoradas: string[]; empresaNome: string }>(
      `${API_URL}/master/pulseiras/enviar`, enviarCodigos(codigos, { empresaId }));
  },
  masterCancelarEnvioDePulseiras(codigos: string[]) {
    return pedirJson<{ canceladas: string[] }>(`${API_URL}/master/pulseiras/cancelar-envio`, enviarCodigos(codigos));
  },
  masterRemoverPulseiras(codigos: string[]) {
    return pedirJson<{ removidas: string[] }>(`${API_URL}/master/pulseiras/remover`, enviarCodigos(codigos));
  },
  masterExcluirPulseiras(itens: { empresaId: string; codigo: string }[]) {
    return pedirJson<{ apagadas: string[]; emUso: string[]; naoEncontradas: string[] }>(
      `${API_URL}/master/pulseiras/excluir`,
      { method: 'POST', body: JSON.stringify({ itens }) },
    );
  },
  masterPulseirasNosBuffets(filtros: { empresaId?: string; status?: string; q?: string; limit?: number; offset?: number } = {}) {
    const parametros = new URLSearchParams();
    for (const [chave, valor] of Object.entries(filtros)) if (valor !== undefined && valor !== '') parametros.set(chave, String(valor));
    return pedirJson<{ total: number; itens: PulseiraDoBuffet[] }>(`${API_URL}/master/pulseiras/nos-buffets?${parametros.toString()}`);
  },
  masterPulseirasPorBuffet() {
    return pedirJson<PulseirasPorBuffet[]>(`${API_URL}/master/pulseiras/por-buffet`);
  },
  masterResumoDePulseiras() {
    return pedirJson<ResumoDePulseiras>(`${API_URL}/master/pulseiras/resumo`);
  },
  masterHistoricoDePulseiras() {
    return pedirJson<MovimentoDePulseira[]>(`${API_URL}/master/pulseiras/historico?limit=100`);
  },

  // ---- Pulseiras recebidas do master (admin do buffet) ----
  pulseirasPendentes() {
    return pedirJson<{ codigo: string; enviadoEm: string }[]>(`${API_URL}/pulseiras/recebimento/pendentes`);
  },
  pulseirasRecebidasDoMaster() {
    return pedirJson<PulseiraRecebida[]>(`${API_URL}/pulseiras/recebimento/recebidas`);
  },
  aceitarPulseiras(codigos: string[]) {
    return pedirJson<{ aceitas: string[]; ignoradas: string[] }>(`${API_URL}/pulseiras/recebimento/aceitar`, enviarCodigos(codigos));
  },
  recusarPulseiras(codigos: string[]) {
    return pedirJson<{ recusadas: string[] }>(`${API_URL}/pulseiras/recebimento/recusar`, enviarCodigos(codigos));
  },
  devolverPulseiras(codigos: string[]) {
    return pedirJson<{ devolvidas: string[]; ignoradas: string[] }>(`${API_URL}/pulseiras/recebimento/devolver`, enviarCodigos(codigos));
  },

  masterExcluirCheckpoint(id: number) {
    return pedirMasterCheckpoints<{ success: boolean }>(`/${id}`, { method: 'DELETE' });
  },

  // ---- Checkpoints transferidos pelo super admin: chegam direto ao buffet, que define o número e o evento ----
  getCheckpointsSemNumero() {
    return pedirRecebimento<CheckpointRecebido[]>('/sem-numero');
  },

  getCheckpointsSemEvento() {
    return pedirRecebimento<CheckpointRecebido[]>('/sem-evento');
  },

  devolverCheckpoint(checkpointId: string) {
    return pedirRecebimento<{ success: boolean }>(`/${encodeURIComponent(checkpointId)}/devolver`, { method: 'POST' });
  },

  alterarNumeroCheckpoint(checkpointId: string, numCheck: string) {
    return pedirRecebimento<CheckpointRecebido>(`/${encodeURIComponent(checkpointId)}/numero`, {
      method: 'PATCH',
      body: JSON.stringify({ numCheck }),
    });
  },

  alterarEventoCheckpoint(checkpointId: string, eventoId: string | null) {
    return pedirRecebimento<CheckpointRecebido>(`/${encodeURIComponent(checkpointId)}/evento`, {
      method: 'PATCH',
      body: JSON.stringify({ eventoId: eventoId || null }),
    });
  },

  // Manda a placa acender o LED ou tocar o som (ela busca o comando sozinha; esperaSegundos é o prazo). Lança o erro com a mensagem da API.
  async testarCheckpoint(checkpointId: string, tipo: 'led' | 'som') {
    const res = await fetch(`${API_URL}/pontoVerificacao/${encodeURIComponent(checkpointId)}/testar`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ tipo }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
    return data as { ok: true; tipo: 'led' | 'som'; esperaSegundos: number };
  },

  atribuirEventoCheckpoint(checkpointId: string, eventoId: string | null) {
    return pedirRecebimento<CheckpointRecebido>(`/${encodeURIComponent(checkpointId)}/evento`, {
      method: 'PATCH',
      body: JSON.stringify({ eventoId }),
    });
  },

  async deleteCheckpoint(eventoId: string, checkpointId: string) {
    try {
      const res = await fetch(`${API_URL}/pontoVerificacao/evento/${eventoId}/${checkpointId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText);
      }
      
      return res.json();
    } catch (err) {
      console.error('Erro ao deletar checkpoint:', err);
      throw err;
    }
  },

  // ==================== LEITURAS ====================
  async sendLeitura(data: any) {
    const res = await fetch(`${API_URL}/leituras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return res.json();
  },

  // ==================== RANKING ====================
  async getRankingCriancas(eventoId: string) {
    const res = await fetch(`${API_URL}/ranking/evento/${eventoId}/ranking/crianca`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  async getRankingTimes(eventoId: string) {
    const res = await fetch(`${API_URL}/ranking/evento/${eventoId}/ranking/time`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  // ==================== EMPRESA (dados do próprio buffet) ====================
  async getEmpresa() {
    const res = await fetch(`${API_URL}/empresa/me`, { headers: getAuthHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao carregar dados do buffet (${res.status})`);
    return body as EmpresaProfile;
  },

  // Atualiza só os campos enviados. O cadastro fica em `clientes` e o CNPJ em `empresas`.
  async updateEmpresa(data: Partial<Pick<EmpresaProfile, 'name' | 'email' | 'phone' | 'address' | 'backupFrequency' | 'cnpj'>>): Promise<EmpresaProfile> {
    const res = await fetch(`${API_URL}/empresa/me`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar dados do buffet (${res.status})`);
    return body as EmpresaProfile;
  },

  // Relatório geral: totais, resumo por evento e destaques de todos os eventos do buffet.
  async getGeneralReport(): Promise<GeneralReportData> {
    const res = await fetch(`${API_URL}/reports/overview`, { headers: getAuthHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao carregar o relatório geral (${res.status})`);
    return body as GeneralReportData;
  },

  // Engajamento por checkpoint de um evento, calculado das leituras reais.
  async getCheckpointEngagement(eventoId: string): Promise<CheckpointEngagement[]> {
    const res = await fetch(`${API_URL}/reports/evento/${encodeURIComponent(eventoId)}/checkpoints`, { headers: getAuthHeaders() });
    const body = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((body as any)?.error || `Erro ao carregar o engajamento por checkpoint (${res.status})`);
    return Array.isArray(body) ? body : [];
  },

  // Logo/foto da unidade (guardada em `clientes`, como data URL).
  async getEmpresaLogo(): Promise<{ dataUrl: string; name: string; type: string } | null> {
    const res = await fetch(`${API_URL}/empresa/me/logo`, { headers: getAuthHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao carregar a logo (${res.status})`);
    return body.logo || null;
  },

  async saveEmpresaLogo(data: { dataUrl: string; name: string }) {
    const res = await fetch(`${API_URL}/empresa/me/logo`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar a logo (${res.status})`);
    return body;
  },

  async deleteEmpresaLogo() {
    const res = await fetch(`${API_URL}/empresa/me/logo`, { method: 'DELETE', headers: getAuthHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao remover a logo (${res.status})`);
    return body;
  },

  // ==================== SETTINGS ====================
  // Retorna as configurações do buffet como objeto { chave: valor }.
  async getSettings(): Promise<Record<string, string>> {
    const res = await fetch(`${API_URL}/configuracoes`, {
      headers: getAuthHeaders(),
    });
    const body = await res.json().catch(() => ([]));
    if (!res.ok) throw new Error((body as any).error || `Erro ao carregar configurações (${res.status})`);
    const rows: Array<{ chave: string; valor: string | null }> = Array.isArray(body) ? body : [];
    return Object.fromEntries(rows.map(row => [row.chave, row.valor ?? '']));
  },

  async getSetting(key: string) {
    const res = await fetch(`${API_URL}/configuracoes/${key}`, {
      headers: getAuthHeaders(),
    });
    return res.json();
  },

  async updateSetting(key: string, value: string) {
    const res = await fetch(`${API_URL}/configuracoes/${key}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ value }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar configuração (${res.status})`);
    return body;
  },

  async updateSettings(settings: Record<string, string>) {
    const res = await fetch(`${API_URL}/configuracoes`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(settings),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Erro ao salvar configurações (${res.status})`);
    return body;
  },

  // ==================== USUÁRIOS (LOGINS) ====================
  async getUsers(empresaId: string) {
    try {
      const res = await fetch(`${API_URL}/acessos/empresa/${empresaId}`, {
        headers: getAuthHeaders()
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        console.error('Erro ao carregar usuários:', errorText);
        return [];
      }
      
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.error('❌ Erro ao buscar usuários:', err);
      return [];
    }
  },

  async createUser(userData: any) {
    try {
      const res = await fetch(`${API_URL}/acessos`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(userData),
      });
      
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Erro ao criar usuário');
      }
      
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao criar usuário:', error);
      throw error;
    }
  },

  async deleteUser(userId: string) {
    try {
      const res = await fetch(`${API_URL}/acessos/${userId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Erro ao deletar usuário');
      }
      
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao deletar usuário:', error);
      throw error;
    }
  },

  // ==================== QR CODE ====================
  async generateQRCode(criancaId: string) {
    try {
      const res = await fetch(`${API_URL}/qrcode/generate/${encodeURIComponent(criancaId)}`, {
        method: 'GET',
        headers: getAuthHeaders(),
      });
      
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao gerar QR Code (${res.status})`);
      }
      
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao gerar QR Code:', error);
      throw error;
    }
  },

  async getQRCode(criancaId: string) {
    try {
      const res = await fetch(`${API_URL}/qrcode/${encodeURIComponent(criancaId)}`, {
        method: 'GET',
        headers: getAuthHeaders(),
      });
      
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao buscar QR Code (${res.status})`);
      }
      
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao buscar QR Code:', error);
      throw error;
    }
  },

  // ==================== ZONAS DO MAPA (por buffet, não por evento) ====================
  async getZones() {
    try {
      const res = await fetch(`${API_URL}/company-map/zones`, {
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar zonas (${res.status})`);
      }

      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar zonas:', error);
      throw error;
    }
  },

  async saveZones(zones: any[]) {
    try {
      const res = await fetch(`${API_URL}/company-map/zones`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ zones }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao salvar zonas (${res.status})`);
      }

      return res.json();
    } catch (error) {
      console.error('❌ Erro ao salvar zonas:', error);
      throw error;
    }
  },

  // ==================== ZONE CONQUEST STATE ====================
  
  /**
   * Inicializa os estados de checkpoint e zona para uma nova partida
   */
  async initializeZoneConquestState(
    eventoId: string,
    partidaId: string,
    empresaId: string,
    gameType: 'team' | 'individual' = 'team'
  ) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/initialize/${encodeURIComponent(eventoId)}/${encodeURIComponent(partidaId)}?gameType=${gameType}`,
        {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ empresaId }),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao inicializar zone conquest state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao inicializar zone conquest state:', error);
      throw error;
    }
  },

  /**
   * Recupera todos os estados de checkpoint para uma partida
   */
  async getCheckpointStates(eventoId: string, partidaId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/checkpoint-estados/${encodeURIComponent(eventoId)}/${encodeURIComponent(partidaId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar checkpoint states (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar checkpoint states:', error);
      throw error;
    }
  },

  /**
   * Recupera estado de um checkpoint específico
   */
  async getCheckpointState(eventoId: string, checkpointId: string, partidaId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/checkpoint-estado/${encodeURIComponent(eventoId)}/${encodeURIComponent(checkpointId)}/${encodeURIComponent(partidaId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar checkpoint state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar checkpoint state:', error);
      throw error;
    }
  },

  /**
   * Atualiza o estado de um checkpoint
   */
  async updateCheckpointState(stateId: string, updates: any) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/checkpoint-estado/${encodeURIComponent(stateId)}`,
        {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(updates),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao atualizar checkpoint state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao atualizar checkpoint state:', error);
      throw error;
    }
  },

  /**
   * Recupera todos os estados de zona para uma partida
   */
  async getZoneStates(eventoId: string, partidaId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/zone-estados/${encodeURIComponent(eventoId)}/${encodeURIComponent(partidaId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar zone states (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar zone states:', error);
      throw error;
    }
  },

  /**
   * Recupera estado de uma zona específica
   */
  async getZoneState(eventoId: string, zoneId: string, partidaId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/zone-estado/${encodeURIComponent(eventoId)}/${encodeURIComponent(zoneId)}/${encodeURIComponent(partidaId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar zone state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar zone state:', error);
      throw error;
    }
  },

  /**
   * Atualiza o estado de uma zona
   */
  async updateZoneState(stateId: string, updates: any) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/zone-estado/${encodeURIComponent(stateId)}`,
        {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(updates),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao atualizar zone state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao atualizar zone state:', error);
      throw error;
    }
  },

  /**
   * Recupera todas as partidas TEAM para um evento
   */
  async getZoneConquestTeamPartidas(eventoId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/team-partidas/${encodeURIComponent(eventoId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar partidas TEAM (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar partidas TEAM:', error);
      throw error;
    }
  },

  /**
   * Recupera todas as partidas INDIVIDUAL para um evento
   */
  async getZoneConquestIndividualPartidas(eventoId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/individual-partidas/${encodeURIComponent(eventoId)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao carregar partidas INDIVIDUAL (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao carregar partidas INDIVIDUAL:', error);
      throw error;
    }
  },

  /**
   * Limpa todos os estados de uma partida
   */
  async clearZoneConquestState(eventoId: string, partidaId: string) {
    try {
      const res = await fetch(
        `${API_URL}/zone-conquest/clear/${encodeURIComponent(eventoId)}/${encodeURIComponent(partidaId)}`,
        {
          method: 'DELETE',
          headers: getAuthHeaders(),
        }
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ao limpar zone conquest state (${res.status})`);
      }
      return res.json();
    } catch (error) {
      console.error('❌ Erro ao limpar zone conquest state:', error);
      throw error;
    }
  },
};

// ==================== NOMES DOS CAMPOS DA API ====================
// A API devolve as linhas do banco com os nomes novos (eventoId, timeId, criancaId, nome, cor,
// pontos...). Telas ainda escritas com os nomes antigos (id, name, color, points...) continuam
// funcionando porque cada linha ganha também esses apelidos de LEITURA, apontando para o valor
// novo. Os nomes novos são a fonte da verdade: ao migrar uma tela, passe a ler os novos e o
// apelido correspondente deixa de ser usado. Um apelido nunca sobrescreve um campo existente.
type TipoLinha = 'evento' | 'time' | 'crianca' | 'checkpoint' | 'brincadeira' | 'pulseira' | 'login';

const APELIDOS_DE_LEITURA: Record<TipoLinha, Record<string, string>> = {
  evento: { id: 'eventoId', name: 'nome', description: 'descricao', date: 'data', time: 'hora', duration: 'duracao' },
  time: { id: 'timeId', name: 'nome', color: 'cor', points: 'pontos', score: 'pontos' },
  crianca: { id: 'criancaId', name: 'nome', nickname: 'apelido', age: 'idade', scores: 'pontos', score: 'pontos', points: 'pontos' },
  checkpoint: { id: 'checkpointId', name: 'nome', type: 'tipo', zone: 'zona', location: 'localizacao', points: 'pontos' },
  brincadeira: { id: 'brincadeiraId', name: 'nome', description: 'descricao', rules: 'regras', type: 'tipo', duration: 'duracao' },
  pulseira: { code: 'codigo' },
  login: { id: 'loginId', role: 'perfil' },
};

function comApelidos(linha: any, tipo: TipoLinha): any {
  if (!linha || typeof linha !== 'object' || Array.isArray(linha)) return linha;
  const copia = { ...linha };
  for (const [apelido, campo] of Object.entries(APELIDOS_DE_LEITURA[tipo])) {
    if (!(apelido in copia) && campo in copia) copia[apelido] = copia[campo];
  }
  return copia;
}

function listaComApelidos(dados: any, tipo: TipoLinha): any {
  return Array.isArray(dados) ? dados.map((linha) => comApelidos(linha, tipo)) : comApelidos(dados, tipo);
}

const METODOS_QUE_DEVOLVEM_LINHAS: Record<string, TipoLinha> = {
  getEventos: 'evento',
  getEvento: 'evento',
  getBrincadeiras: 'brincadeira',
  getTimes: 'time',
  getRankingTimes: 'time',
  getAllCriancas: 'crianca',
  getCriancas: 'crianca',
  getRankingCriancas: 'crianca',
  getPulseiras: 'pulseira',
  getCheckpoints: 'checkpoint',
  getUsers: 'login',
};

for (const [metodo, tipo] of Object.entries(METODOS_QUE_DEVOLVEM_LINHAS)) {
  const original = (api as any)[metodo];
  if (typeof original !== 'function') continue;
  (api as any)[metodo] = async (...args: unknown[]) => listaComApelidos(await original.apply(api, args), tipo);
}
