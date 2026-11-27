import { assinarTempoReal } from './tempoReal';

// Canal de dados em tempo real: o servidor avisa "o assunto X mudou" (checkpoints, clientes, eventos...) assim que alguém
// altera algo, e cada tela interessada recarrega os próprios dados em silêncio. Vai pela conexão única da aba
// (services/tempoReal.ts); ela fecha quando a última tela sai e reconecta sozinha se cair.

type Ouvinte = (topicos: string[]) => void;
type OuvinteConexao = (conectado: boolean) => void;

const ouvintes = new Set<Ouvinte>();
const ouvintesConexao = new Set<OuvinteConexao>();
let conectado = false;
let cancelar: (() => void) | null = null;

function definirConectado(valor: boolean) {
  if (conectado === valor) return;
  conectado = valor;
  ouvintesConexao.forEach((ouvir) => ouvir(valor));
}

function ligar() {
  if (cancelar) return;
  cancelar = assinarTempoReal({
    dados: true,
    aoReceber: (mensagem) => {
      if (mensagem.type === 'DADOS_CONECTADO') definirConectado(true);
      if (mensagem.type === 'DADOS_ALTERADOS' && Array.isArray(mensagem.topicos)) {
        ouvintes.forEach((ouvir) => ouvir(mensagem.topicos));
      }
    },
    // Só conta como conectado depois do DADOS_CONECTADO; qualquer queda volta para "desconectado"
    aoMudarEstado: (estado) => { if (estado !== 'connected') definirConectado(false); },
  });
}

function desligar() {
  cancelar?.();
  cancelar = null;
  definirConectado(false);
}

/** Assina os avisos de mudança. Devolve a função que cancela a assinatura. */
export function assinarDados(ouvir: Ouvinte): () => void {
  ouvintes.add(ouvir);
  ligar();
  return () => {
    ouvintes.delete(ouvir);
    if (ouvintes.size === 0) desligar();
  };
}

/** Avisa quando o canal conecta ou cai (a tela usa para escolher o intervalo de segurança). */
export function observarConexao(ouvir: OuvinteConexao): () => void {
  ouvintesConexao.add(ouvir);
  ouvir(conectado);
  return () => { ouvintesConexao.delete(ouvir); };
}
