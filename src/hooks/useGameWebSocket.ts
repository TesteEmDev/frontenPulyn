// hooks/useGameWebSocket.ts - eventos do jogo em tempo real (pela conexão única da aba, services/tempoReal.ts)
import { useEffect, useRef, useState, useCallback } from 'react';
import { assinarTempoReal, enviarTempoReal, type EstadoTempoReal } from '../services/tempoReal';

export interface GameEvent {
  type: string;
  payload?: any;
  timestamp?: string;
}

type ConnectionStatus = EstadoTempoReal;

export function useGameWebSocket(
  eventoId: string | null,
  onEvent: (event: GameEvent) => void,
  autoConnect = true
) {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('offline');
  const [lastMessageAt, setLastMessageAt] = useState<Date | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const lastEventKeyRef = useRef<string | null>(null);
  const onEventRef = useRef(onEvent);

  onEventRef.current = onEvent;

  // Assina de novo sempre que o evento mudar.
  useEffect(() => {
    lastEventKeyRef.current = null;
    setLastMessageAt(null);
    setReconnectAttempt(0);

    if (!autoConnect || !eventoId) {
      setConnectionStatus('offline');
      return undefined;
    }

    return assinarTempoReal({
      eventoId,
      aoReceber: (msg) => {
        const isHeartbeat = msg.type === 'HEARTBEAT' || msg.type === 'PONG';
        if (!isHeartbeat) setLastMessageAt(new Date());

        // O backend pode enviar o mesmo evento global e por sala. Evitar
        // repetir feedback e recarregamentos para o mesmo evento recebido.
        const eventMarker = msg.payload?.timestamp || msg.payload?.startedAt || msg.payload?.stoppedAt;
        const eventKey = eventMarker ? `${msg.type}:${eventMarker}` : null;
        if (!isHeartbeat && eventKey && lastEventKeyRef.current === eventKey) return;
        if (eventKey) lastEventKeyRef.current = eventKey;

        onEventRef.current(msg as GameEvent);
      },
      aoMudarEstado: (estado, tentativas) => {
        setConnectionStatus(estado);
        setReconnectAttempt(estado === 'connected' ? 0 : tentativas);
      },
    });
  }, [eventoId, autoConnect]);

  // Função para enviar mensagem
  const send = useCallback((type: string, payload?: any) => {
    enviarTempoReal({ type, payload, timestamp: new Date().toISOString() });
  }, []);

  return {
    isConnected: connectionStatus === 'connected',
    connectionStatus,
    lastMessageAt,
    reconnectAttempt,
    send,
  };
}
