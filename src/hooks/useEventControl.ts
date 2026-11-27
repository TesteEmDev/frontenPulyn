import { lerToken } from '../utils/sessao';
import { useEffect, useRef } from 'react';
import { API_URL } from '../services/api';
import { assinarTempoReal } from '../services/tempoReal';

export interface ControlledEventPayload {
  eventoId: string | null;
  eventName?: string | null;
  eventStatus?: string | null;
}

export function useEventControl(
  onEventSelected: (eventId: string | null, payload?: ControlledEventPayload) => void,
  enabled = true,
  // Telas sem operador (totem, telão) também reconsultam o evento de tempos em tempos: se a
  // primeira consulta ou o aviso em tempo real falhar, elas não ficam presas esperando a recepção.
  pollMs = 0,
) {
  const callbackRef = useRef(onEventSelected);

  useEffect(() => {
    callbackRef.current = onEventSelected;
  }, [onEventSelected]);

  useEffect(() => {
    if (!enabled) return undefined;

    let disposed = false;

    const applyPayload = (payload: ControlledEventPayload | undefined) => {
      if (!payload) return;
      callbackRef.current(payload.eventoId ? String(payload.eventoId) : null, payload);
    };

    const loadCurrentEvent = async () => {
      const token = lerToken();
      if (!token || disposed) return;
      try {
        const response = await fetch(`${API_URL}/event-control/active`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok || disposed) return;
        const data = await response.json();
        applyPayload(data.event ? {
          eventoId: data.event.id,
          eventName: data.event.name,
          eventStatus: data.event.status,
        } : { eventoId: null });
      } catch {
        // O WebSocket continua tentando; a tela pode aguardar a conexão.
      }
    };

    // Avisos de troca de evento pela conexão única da aba (services/tempoReal.ts)
    const cancelar = assinarTempoReal({
      empresa: true,
      aoReceber: (message) => {
        if (message.type === 'EVENT_SELECTED') applyPayload(message.payload);
      },
    });

    loadCurrentEvent();
    const poll = pollMs > 0 ? setInterval(loadCurrentEvent, pollMs) : null;

    return () => {
      disposed = true;
      if (poll) clearInterval(poll);
      cancelar();
    };
  }, [enabled, pollMs]);
}
