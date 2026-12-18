// Qual imagem do espaço o telão mostra: a maquete 3D do buffet (quando o buffet enviou uma) ou a planta 2D.
// Todos os mapas do telão usam este hook: a imagem, a altura do desenho (viewBox) e a posição de cada checkpoint
// mudam juntas, para o marcador cair no lugar certo nos dois modos.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { api } from '../../services/api';
import { MAP_HEIGHT, MAP_WIDTH, posicaoNoMapa } from './posicaoNoMapa';
import type { ComPosicao } from './posicaoNoMapa';

const CHAVE_MODO = 'pulyn.telao.mapa.modo';
const CHAVE_NOMES = 'pulyn.telao.mapa.nomes';
// Proporção da maquete enviada pelo ADV (1143 x 891) até a imagem real carregar
const PROPORCAO_PADRAO = 891 / 1143;

function lerPreferencia(chave: string, padrao: string): string {
  try { return window.localStorage.getItem(chave) ?? padrao; } catch { return padrao; }
}
function gravarPreferencia(chave: string, valor: string) {
  try { window.localStorage.setItem(chave, valor); } catch { /* sem armazenamento: vale só nesta sessão */ }
}

export interface MapaVisual {
  // Há maquete 3D enviada para este buffet (só então o botão de alternar aparece)
  tem3d: boolean;
  modo3d: boolean;
  // Imagem de fundo (maquete 3D ou planta 2D) e a classe que a deixa no tom certo
  imagem: string | null;
  classeImagem: string;
  // Altura do desenho em unidades do viewBox (a largura é sempre MAP_WIDTH)
  altura: number;
  // Contorno que mantém os marcadores legíveis sobre a imagem colorida da maquete
  estiloSvg: CSSProperties | undefined;
  // Nomes dos checkpoints: sempre na planta 2D; na maquete 3D só quando ligados (18 nomes poluem a imagem)
  mostrarNomes: boolean;
  posicao: (checkpoint: ComPosicao, indice: number, total: number) => { x: number; y: number };
  alternarModo: () => void;
  alternarNomes: () => void;
}

export function useMapaVisual(planta2d?: string | null): MapaVisual {
  const [maquete, setMaquete] = useState<string | null>(null);
  const [proporcao, setProporcao] = useState(PROPORCAO_PADRAO);
  const [preferencia3d, setPreferencia3d] = useState(() => lerPreferencia(CHAVE_MODO, '3d') !== '2d');
  const [nomes3d, setNomes3d] = useState(() => lerPreferencia(CHAVE_NOMES, '0') === '1');

  useEffect(() => {
    let vivo = true;
    api.getMapa3d()
      .then((mapa) => { if (vivo) setMaquete(mapa?.dataUrl || null); })
      .catch(() => { if (vivo) setMaquete(null); });
    return () => { vivo = false; };
  }, []);

  // Descobre a proporção real da imagem para o mapa não distorcer
  useEffect(() => {
    if (!maquete) return undefined;
    let vivo = true;
    const imagem = new Image();
    imagem.onload = () => {
      if (vivo && imagem.naturalWidth > 0 && imagem.naturalHeight > 0) setProporcao(imagem.naturalHeight / imagem.naturalWidth);
    };
    imagem.src = maquete;
    return () => { vivo = false; };
  }, [maquete]);

  const tem3d = Boolean(maquete);
  const modo3d = tem3d && preferencia3d;
  const altura = modo3d ? MAP_WIDTH * proporcao : MAP_HEIGHT;

  const posicao = useCallback((checkpoint: ComPosicao, indice: number, total: number) => {
    if (!modo3d) return posicaoNoMapa(checkpoint, indice, total);
    const px = Number(checkpoint.mapa3dX);
    const py = Number(checkpoint.mapa3dY);
    if (checkpoint.mapa3dX != null && checkpoint.mapa3dY != null && Number.isFinite(px) && Number.isFinite(py)) {
      return { x: (px / 100) * MAP_WIDTH, y: (py / 100) * altura };
    }
    // Sem posição na maquete: fica numa grade, para nenhum checkpoint sumir
    return posicaoNoMapa({}, indice, total, altura);
  }, [modo3d, altura]);

  const alternarModo = useCallback(() => {
    setPreferencia3d((atual) => { gravarPreferencia(CHAVE_MODO, atual ? '2d' : '3d'); return !atual; });
  }, []);
  const alternarNomes = useCallback(() => {
    setNomes3d((atual) => { gravarPreferencia(CHAVE_NOMES, atual ? '0' : '1'); return !atual; });
  }, []);

  return useMemo(() => ({
    tem3d,
    modo3d,
    imagem: modo3d ? maquete : (planta2d || null),
    classeImagem: modo3d ? 'opacity-90' : 'opacity-40',
    altura,
    estiloSvg: modo3d ? { filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.85))' } : undefined,
    mostrarNomes: !modo3d || nomes3d,
    posicao,
    alternarModo,
    alternarNomes,
  }), [tem3d, modo3d, maquete, planta2d, altura, nomes3d, posicao, alternarModo, alternarNomes]);
}
