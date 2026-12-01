import { lerToken } from '../utils/sessao';
import { API_URL } from './api';
import { createAuthenticatedWebSocket, getWebSocketServerUrl } from './websocket';

// Conexão em tempo real ÚNICA da aba. Antes cada parte da tela (controle do evento, eventos do jogo, canal de dados,
// leitor de pulseiras) abria o próprio WebSocket: 3 a 4 por aba. No IIS do Windows 10/11 só cabem 10 pedidos ao mesmo
// tempo e cada WebSocket ocupa um lugar enquanto a aba fica aberta, então 3 ou 4 abas lotavam o IIS e o site parava.
// Agora todas as partes assinam aqui e dividem uma conexão só (?scope=multi no backend, utils/conexaoUnica.js).
//
// - A conexão pede ao servidor a soma do que as partes querem (eventos, controle da empresa, canal de dados).
// - Se uma parte nova pede algo que a conexão atual não tem (outro evento, por exemplo), ela é refeita com tudo junto.
//   Quando uma parte sai, a conexão continua como está (receber um pouco a mais não atrapalha ninguém).
// - Sem nenhuma parte assinando, a conexão fecha depois de alguns segundos (troca de página não derruba e religa).
// - Se cair, reconecta sozinha com espera crescente (1 s, 2 s, 4 s... até 30 s).
// - No servidor local, conecta DIRETO no backend (porta própria, utils/tempoRealDireto.js), sem ocupar o IIS. Se a porta
//   direta não responder (bloqueada, certificado não confiável neste aparelho), volta sozinha para o caminho pelo IIS e
//   só tenta a direta de novo depois de alguns minutos.

export type EstadoTempoReal = 'offline' | 'connecting' | 'connected' | 'reconnecting';

export interface MensagemTempoReal {
  type: string;
  payload?: any;
  timestamp?: string;
  [chave: string]: any;
}

export interface AssinaturaTempoReal {
  /** Eventos do jogo deste evento (as mensagens com eventoId de outro evento não chegam a esta parte) */
  eventoId?: string | null;
  /** Controle do evento da empresa: ao conectar chega EVENT_SELECTED com o evento escolhido */
  empresa?: boolean;
  /** Canal de dados: avisos DADOS_ALTERADOS ("o assunto X mudou") */
  dados?: boolean;
  aoReceber: (mensagem: MensagemTempoReal) => void;
  /** Avisa o estado da conexão (e quantas tentativas de reconexão já houve) */
  aoMudarEstado?: (estado: EstadoTempoReal, tentativas: number) => void;
}

interface Pedido {
  chaveToken: string;
  eventos: Map<string, string>;   // minúsculo -> como veio
  empresa: boolean;
  dados: boolean;
}

const FECHAR_SEM_ASSINANTES_MS = 3000;
const AGRUPAR_MUDANCAS_MS = 30;

const assinaturas = new Set<AssinaturaTempoReal>();
let socket: WebSocket | null = null;
let pedidoAtual: Pedido | null = null;
let estado: EstadoTempoReal = 'offline';
let tentativas = 0;
let religar: ReturnType<typeof setTimeout> | null = null;
let agendado: ReturnType<typeof setTimeout> | null = null;
let fecharVazio: ReturnType<typeof setTimeout> | null = null;

// Mensagens que o servidor manda uma vez só, ao conectar (ou quando mudam). Quem assina com a conexão já aberta recebe
// a última de cada uma, como se tivesse acabado de conectar.
const TIPOS_DE_BOAS_VINDAS = new Set(['TEMPO_REAL_CONECTADO', 'DADOS_CONECTADO', 'EVENT_SELECTED']);
const boasVindas = new Map<string, MensagemTempoReal>();

// Porta direta: quanto esperar o servidor aceitar antes de desistir dela, e quanto tempo usar o IIS depois de uma falha
const ESPERAR_ACEITE_DIRETO_MS = 5000;
const VOLTAR_A_TENTAR_DIRETO_MS = 5 * 60_000;
// Conectada pelo IIS, a aba confere de tempos em tempos se já pode voltar para a porta direta: cada aba no IIS ocupa
// um dos 10 lugares dele, e com várias abas nele o site inteiro para (foi o que aconteceu num reinício do servidor)
const CONFERIR_VOLTA_DIRETA_MS = 60_000;
let trocandoParaDireta = false;
// Última porta que o servidor informou: num reinício a pergunta falha, mas a porta continua a mesma
let ultimaPortaInformada: number | null = null;
// Falhas seguidas da porta direta com o servidor no ar (porta bloqueada ou certificado não confiável neste aparelho)
let falhasDiretasSeguidas = 0;
const FALHAS_PARA_USAR_O_IIS = 2;
const PRAZO_PERGUNTA_MS = 4000;

// Pergunta ao servidor (pela API, que passa pelo IIS) com prazo: com o IIS lotado a pergunta não pode ficar presa
async function perguntarTempoReal(): Promise<Response | null> {
  const controle = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const prazo = controle ? setTimeout(() => controle.abort(), PRAZO_PERGUNTA_MS) : null;
  try {
    return await fetch(`${API_URL}/tempo-real`, { cache: 'no-store', signal: controle?.signal });
  } catch {
    return null;
  } finally {
    if (prazo) clearTimeout(prazo);
  }
}
let portaConhecida: { valor: number | null; ate: number } | null = null;
let diretaFalhouAte = 0;
let caminho: 'direto' | 'iis' | null = null;
// Cada abertura/fechamento ganha um número: uma abertura que ficou esperando a porta e foi superada desiste
let geracao = 0;
let abrindo = false;

const normalizar = (valor: unknown) => String(valor ?? '').trim().toLowerCase();

// O servidor tem porta direta? Só no servidor local (site e API no mesmo endereço, em https); na nuvem é sempre null.
async function portaDireta(): Promise<number | null> {
  if (typeof window === 'undefined' || window.location.protocol !== 'https:') return null;
  // A API é do mesmo endereço da página? (o API_URL vem absoluto: https://192.168.0.50/api)
  let mesmoEndereco = false;
  try {
    mesmoEndereco = new URL(API_URL, window.location.href).origin === window.location.origin;
  } catch {
    mesmoEndereco = false;
  }
  if (!mesmoEndereco) return null;
  if (portaConhecida && Date.now() < portaConhecida.ate) return portaConhecida.valor;
  const resposta = await perguntarTempoReal();
  // Sem resposta de verdade (servidor reiniciando, IIS lotado, servidor antigo): não guarda nada e usa a última porta
  // que o servidor informou, se houver. Assim um reinício não manda todas as abas para o IIS
  if (!resposta?.ok) return ultimaPortaInformada;
  try {
    const dados = await resposta.json();
    const valor = Number.isInteger(dados?.porta) && dados.porta > 0 ? dados.porta : null;
    portaConhecida = { valor, ate: Date.now() + VOLTAR_A_TENTAR_DIRETO_MS };
    ultimaPortaInformada = valor;
    return valor;
  } catch {
    return ultimaPortaInformada;
  }
}

function anunciarCaminho(novo: 'direto' | 'iis', porta: number | null) {
  if (caminho === novo) return;
  caminho = novo;
  console.info(novo === 'direto'
    ? `⚡ [tempo real] conectado direto no servidor (porta ${porta}), sem passar pelo IIS`
    : '[tempo real] conectado pelo IIS');
}

function mudarEstado(novo: EstadoTempoReal) {
  estado = novo;
  assinaturas.forEach((a) => a.aoMudarEstado?.(estado, tentativas));
}

// O que as partes querem agora (null = ninguém assinando ou sem login)
function pedidoDesejado(): Pedido | null {
  const token = lerToken();
  if (!token || assinaturas.size === 0) return null;
  const eventos = new Map<string, string>();
  let empresa = false;
  let dados = false;
  assinaturas.forEach((a) => {
    const id = String(a.eventoId ?? '').trim();
    if (id) eventos.set(id.toLowerCase(), id);
    empresa = empresa || Boolean(a.empresa);
    dados = dados || Boolean(a.dados);
  });
  return { chaveToken: token, eventos, empresa, dados };
}

// A conexão atual já entrega tudo o que se quer agora?
function atendeAoPedido(atual: Pedido, desejado: Pedido) {
  if (atual.chaveToken !== desejado.chaveToken) return false;
  if (desejado.empresa && !atual.empresa) return false;
  if (desejado.dados && !atual.dados) return false;
  for (const chave of desejado.eventos.keys()) if (!atual.eventos.has(chave)) return false;
  return true;
}

function endereco(pedido: Pedido, porta: number | null) {
  const busca = new URLSearchParams({ scope: 'multi' });
  // Só para o log do servidor: por que esta aba está indo pelo IIS
  if (!porta) busca.set('direta', Date.now() < diretaFalhouAte ? 'falhou' : 'desligada');
  pedido.eventos.forEach((id) => busca.append('evento', id));
  // Servidor ainda sem a conexão única (atualizado depois do site): ele ignora o resto e trata como a conexão antiga
  // daquele evento, então os eventos do jogo continuam chegando. O servidor novo ignora este campo.
  const primeiro = pedido.eventos.values().next().value;
  if (primeiro) busca.set('eventoId', primeiro);
  if (pedido.empresa) busca.set('empresa', '1');
  if (pedido.dados) busca.set('dados', '1');
  if (porta) return `wss://${window.location.hostname}:${porta}/?${busca.toString()}`;
  return `${getWebSocketServerUrl(API_URL)}?${busca.toString()}`;
}

function entregar(mensagem: MensagemTempoReal) {
  const eventoDaMensagem = normalizar(mensagem.payload?.eventoId ?? mensagem.payload?.eventId);
  assinaturas.forEach((a) => {
    // Quem acompanha um evento não recebe mensagens marcadas com outro evento
    if (a.eventoId && eventoDaMensagem && normalizar(a.eventoId) !== eventoDaMensagem) return;
    try {
      a.aoReceber(mensagem);
    } catch (erro) {
      console.error('❌ Erro ao tratar mensagem em tempo real:', erro);
    }
  });
}

function fechar() {
  geracao += 1;
  abrindo = false;
  if (religar) { clearTimeout(religar); religar = null; }
  const atual = socket;
  socket = null;
  pedidoAtual = null;
  if (atual && atual.readyState !== WebSocket.CLOSED) atual.close();
}

async function abrir(pedido: Pedido) {
  const minha = ++geracao;
  abrindo = true;
  pedidoAtual = pedido;
  mudarEstado(tentativas > 0 ? 'reconnecting' : 'connecting');
  const porta = Date.now() >= diretaFalhouAte ? await portaDireta() : null;
  if (minha !== geracao) return;   // a conexão foi fechada ou refeita enquanto esperava
  abrindo = false;
  const direto = porta !== null;

  let ws: WebSocket;
  try {
    ws = createAuthenticatedWebSocket(endereco(pedido, porta), pedido.chaveToken);
  } catch (erro) {
    console.error('❌ Erro ao abrir a conexão em tempo real:', erro);
    pedidoAtual = null;
    if (direto) diretaFalhouAte = Date.now() + VOLTAR_A_TENTAR_DIRETO_MS;
    agendarReconexao();
    return;
  }
  socket = ws;
  boasVindas.clear();
  // A porta direta precisa ser aceita pelo servidor em poucos segundos; senão desiste dela e usa o IIS
  let aceita = false;
  const desistir = direto
    ? setTimeout(() => { if (socket === ws && !aceita) ws.close(); }, ESPERAR_ACEITE_DIRETO_MS)
    : null;
  let conferirVolta: ReturnType<typeof setInterval> | null = null;

  ws.onopen = () => {
    if (socket !== ws) return;
    mudarEstado('connected');
  };
  ws.onmessage = (evento) => {
    if (socket !== ws) return;
    let mensagem: MensagemTempoReal;
    try {
      mensagem = JSON.parse(evento.data);
    } catch {
      return;   // mensagem que não é JSON
    }
    if (!mensagem || typeof mensagem.type !== 'string') return;
    // Só zera a espera de reconexão quando o servidor aceitou a conexão (se ele recusar logo depois de abrir, a espera
    // continua crescendo em vez de tentar de novo a cada segundo)
    if (mensagem.type === 'TEMPO_REAL_CONECTADO') {
      tentativas = 0;
      aceita = true;
      if (direto) falhasDiretasSeguidas = 0;
      if (desistir) clearTimeout(desistir);
      anunciarCaminho(direto ? 'direto' : 'iis', porta);
      // Pelo IIS: confere de tempos em tempos se a porta direta já está disponível e, se estiver, troca para ela
      if (!direto && !conferirVolta) {
        conferirVolta = setInterval(async () => {
          if (socket !== ws || Date.now() < diretaFalhouAte) return;
          const portaAgora = await portaDireta();
          if (!portaAgora || socket !== ws) return;
          console.info(`⚡ [tempo real] porta direta disponível: saindo do IIS`);
          trocandoParaDireta = true;
          ws.close();
        }, CONFERIR_VOLTA_DIRETA_MS);
      }
    }
    if (TIPOS_DE_BOAS_VINDAS.has(mensagem.type)) boasVindas.set(mensagem.type, mensagem);
    entregar(mensagem);
  };
  ws.onerror = () => { /* o onclose cuida da reconexão */ };
  ws.onclose = () => {
    if (desistir) clearTimeout(desistir);
    if (conferirVolta) clearInterval(conferirVolta);
    if (socket !== ws) return;
    socket = null;
    pedidoAtual = null;
    if (assinaturas.size === 0) {
      trocandoParaDireta = false;
      mudarEstado('offline');
      return;
    }
    mudarEstado('reconnecting');
    if (trocandoParaDireta) {
      // Saiu do IIS de propósito: reconecta na hora (pela porta direta), sem a espera de uma queda
      trocandoParaDireta = false;
      setTimeout(sincronizar, 0);
      return;
    }
    if (direto && !aceita) {
      void depoisDaFalhaDireta();
      return;
    }
    agendarReconexao();
  };
}

// A porta direta não aceitou. Servidor fora do ar (reiniciando): espera e tenta a direta de novo, sem ir para o IIS
// (com várias abas, o IIS lotaria e o site inteiro pararia). Servidor no ar e a direta falhou de novo: é este aparelho
// (porta bloqueada, certificado não confiável) e aí, sim, usa o IIS por alguns minutos.
async function depoisDaFalhaDireta() {
  const resposta = await perguntarTempoReal();
  if (assinaturas.size === 0 || socket) return;
  if (resposta?.ok) {
    falhasDiretasSeguidas += 1;
    if (falhasDiretasSeguidas >= FALHAS_PARA_USAR_O_IIS) {
      falhasDiretasSeguidas = 0;
      diretaFalhouAte = Date.now() + VOLTAR_A_TENTAR_DIRETO_MS;
      console.info('[tempo real] a porta direta não responde neste aparelho; usando o IIS');
      setTimeout(sincronizar, 0);
      return;
    }
  }
  agendarReconexao();
}

function agendarReconexao() {
  if (religar) return;
  const espera = Math.min(1000 * 2 ** tentativas, 30_000);
  tentativas += 1;
  religar = setTimeout(() => {
    religar = null;
    sincronizar();
  }, espera);
}

// Deixa a conexão de acordo com o que as partes querem agora.
function sincronizar() {
  agendado = null;
  const desejado = pedidoDesejado();
  if (!desejado) {
    if (assinaturas.size === 0) return;   // quem fecha nesse caso é o fecharVazio
    // Ainda sem login: tenta de novo daqui a pouco
    fechar();
    mudarEstado('offline');
    agendarReconexao();
    return;
  }
  if ((socket || abrindo) && pedidoAtual && atendeAoPedido(pedidoAtual, desejado)) return;
  if (religar && !socket) return;   // esperando a vez de reconectar
  // Refaz com a soma do que a conexão já tinha e do que se quer agora (dentro do mesmo login)
  if (pedidoAtual && pedidoAtual.chaveToken === desejado.chaveToken) {
    desejado.empresa = desejado.empresa || pedidoAtual.empresa;
    desejado.dados = desejado.dados || pedidoAtual.dados;
  }
  fechar();
  void abrir(desejado);
}

function agendarSincronizacao() {
  if (agendado) return;
  agendado = setTimeout(sincronizar, AGRUPAR_MUDANCAS_MS);
}

/** Assina a conexão em tempo real da aba. Devolve a função que cancela a assinatura. */
export function assinarTempoReal(assinatura: AssinaturaTempoReal): () => void {
  assinaturas.add(assinatura);
  if (fecharVazio) { clearTimeout(fecharVazio); fecharVazio = null; }
  // Uma parte nova entrou enquanto a conexão esperava para reconectar: tenta agora (a espera continua contando)
  if (!socket && religar) { clearTimeout(religar); religar = null; }
  assinatura.aoMudarEstado?.(estado, tentativas);
  if (socket?.readyState === WebSocket.OPEN && boasVindas.size > 0) {
    const repetir = [...boasVindas.values()];
    queueMicrotask(() => {
      if (!assinaturas.has(assinatura)) return;
      repetir.forEach((mensagem) => {
        try { assinatura.aoReceber(mensagem); } catch (erro) { console.error('❌ Erro ao tratar mensagem em tempo real:', erro); }
      });
    });
  }
  agendarSincronizacao();
  return () => {
    if (!assinaturas.delete(assinatura)) return;
    if (assinaturas.size > 0) return;
    if (fecharVazio) clearTimeout(fecharVazio);
    fecharVazio = setTimeout(() => {
      fecharVazio = null;
      if (assinaturas.size > 0) return;
      fechar();
      tentativas = 0;
      mudarEstado('offline');
    }, FECHAR_SEM_ASSINANTES_MS);
  };
}

/** Envia uma mensagem pela conexão da aba (se estiver aberta). */
export function enviarTempoReal(mensagem: MensagemTempoReal) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(mensagem));
}

/** Por onde a aba está conectada: direto no servidor ou pelo IIS (null = ainda não conectou). */
export function caminhoTempoReal() {
  return caminho;
}

/** Estado atual da conexão da aba. */
export function estadoTempoReal(): EstadoTempoReal {
  return estado;
}
