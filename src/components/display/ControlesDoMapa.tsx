// Botões pequenos no canto do mapa do telão: alternar entre a maquete 3D e a planta 2D e ligar os nomes dos checkpoints.
// Só aparecem quando o buffet tem maquete 3D.
import type { MapaVisual } from './useMapaVisual';

const BOTAO = 'min-h-8 rounded-lg border px-2.5 text-xs font-semibold backdrop-blur transition-colors';

export default function ControlesDoMapa({ mapa }: { mapa: MapaVisual }) {
  if (!mapa.tem3d) return null;
  return (
    <div className="absolute bottom-3 right-3 z-20 flex gap-2">
      {mapa.modo3d && (
        <button
          type="button"
          onClick={mapa.alternarNomes}
          aria-pressed={mapa.mostrarNomes}
          className={`${BOTAO} ${mapa.mostrarNomes ? 'border-primary-400/60 bg-primary-500/30 text-white' : 'border-white/15 bg-dark-card/80 text-gray-300 hover:border-white/30'}`}
        >
          Mostrar nomes
        </button>
      )}
      <button
        type="button"
        onClick={mapa.alternarModo}
        className={`${BOTAO} border-white/15 bg-dark-card/80 text-gray-200 hover:border-white/30`}
      >
        {mapa.modo3d ? 'Ver planta 2D' : 'Ver mapa 3D'}
      </button>
    </div>
  );
}
