// Telão da Zona - Domínio total: a planta só com os checkpoints (sem zonas). Cada checkpoint fica cinza enquanto está livre e
// muda para a cor da equipe quando ela o domina; o placar e o aviso de vencedor ficam sobre o mapa (ZonaDominioPlacar).
import type { DominioEstado } from '../../services/api';
import { usePulynStore } from '../../store/mockData';
import { MAP_WIDTH } from './posicaoNoMapa';
import { useMapaVisual } from './useMapaVisual';
import ControlesDoMapa from './ControlesDoMapa';
import { nomeNoMapa } from '../../utils/checkpoints';
import ZonaDominioPlacar from './ZonaDominioPlacar';

const COR_LIVRE = '#64748B';

export default function DominioMapa({ eventoId, estado, floorPlan }: { eventoId: string; estado: DominioEstado; floorPlan?: string | null }) {
  const mapa = useMapaVisual(floorPlan);
  const checkpoints = usePulynStore((s) => s.checkpoints);
  const doJogo = estado.checkpoints || [];

  // Só os checkpoints do jogo, na posição em que foram colocados no mapa.
  const pontos = doJogo.map((item) => {
    const indice = checkpoints.findIndex((c) => String(c.id).toLowerCase() === String(item.checkpointId).toLowerCase());
    const base = indice >= 0 ? checkpoints[indice] : {};
    return { ...item, ...mapa.posicao(base, indice >= 0 ? indice : 0, Math.max(1, checkpoints.length)) };
  });

  return (
    <div className="relative h-full overflow-hidden rounded-2xl border border-primary-400/20 bg-dark-card/40">
      {mapa.imagem && (
        <img src={mapa.imagem} alt={mapa.modo3d ? 'Maquete 3D do espaço' : 'Planta do espaço'} className={`pointer-events-none absolute inset-0 z-0 h-full w-full object-contain ${mapa.classeImagem}`} />
      )}

      <svg className="absolute inset-0 z-10 h-full w-full" viewBox={`0 0 ${MAP_WIDTH} ${mapa.altura}`} preserveAspectRatio="xMidYMid meet" style={mapa.estiloSvg}>
        {pontos.map((ponto) => {
          const cor = ponto.dono?.cor || COR_LIVRE;
          return (
            <g key={ponto.checkpointId} transform={`translate(${ponto.x} ${ponto.y})`}>
              <circle
                r={12}
                fill={cor}
                fillOpacity={ponto.dono ? 0.45 : 0.15}
                stroke={cor}
                strokeWidth={3}
                style={{ transition: 'fill 400ms ease, stroke 400ms ease, fill-opacity 400ms ease' }}
              />
              <text y={1} textAnchor="middle" dominantBaseline="middle" fill="#FFFFFF" fontSize={10} fontWeight={800}>{ponto.codigo}</text>
              {mapa.mostrarNomes && <text y={22} textAnchor="middle" fill="#E5E7EB" fontSize={6} fontWeight={600}>{nomeNoMapa(ponto.nome)}</text>}
              {ponto.dono && (
                <text y={29} textAnchor="middle" fill={cor} fontSize={6.5} fontWeight={700}>{ponto.dono.nome}</text>
              )}
            </g>
          );
        })}
      </svg>
      <ControlesDoMapa mapa={mapa} />

      <ZonaDominioPlacar eventoId={eventoId} estado={estado} />
    </div>
  );
}
