// hooks/useNFCReader.ts
import { lerToken } from '../utils/sessao';
import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../services/api';
import { assinarTempoReal, type EstadoTempoReal } from '../services/tempoReal';

export function useNFCReader(
  onBraceletDetected: (code: string) => void,
  mode: string = 'default',
  eventoId?: string | null,
  expectedSource?: string,
  pollingEnabled = true,
  pollingApiBase = 'kiosk',
  // Só deixa passar as leituras que o filtro aceita (ex.: o balcão só ouve o leitor R1)
  aceitarLeitura?: (leitura: any) => boolean,
) {
  const aceitarLeituraRef = useRef(aceitarLeitura);
  useEffect(() => { aceitarLeituraRef.current = aceitarLeitura; }, [aceitarLeitura]);
  const onBraceletDetectedRef = useRef(onBraceletDetected);
  const [isConnected, setIsConnected] = useState(false);
  const pollingEnabledRef = useRef(pollingEnabled);

  useEffect(() => {
    onBraceletDetectedRef.current = onBraceletDetected;
  }, [onBraceletDetected]);

  useEffect(() => {
    pollingEnabledRef.current = pollingEnabled;
  }, [pollingEnabled]);

  useEffect(() => {
    let disposed = false;

    const pollSourceReadings = async (since: number) => {
      const supportsPollingSource = expectedSource === 'reception' || expectedSource === 'score-kiosk';
      if (disposed || !pollingEnabledRef.current || !supportsPollingSource || !eventoId) return since;

      try {
        const token = lerToken();
        if (!token) return since;

        const readingPath = expectedSource === 'score-kiosk' ? 'score-readings' : 'reception-readings';
        const response = await fetch(
          `${API_URL}/${pollingApiBase}/events/${encodeURIComponent(eventoId)}/${readingPath}?since=${since}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!response.ok || !pollingEnabledRef.current || disposed) return since;

        const data = await response.json();
        if (!pollingEnabledRef.current || disposed) return since;
        const readings = Array.isArray(data.readings) ? data.readings : [];
        let latest = since;
        readings.forEach((reading: any) => {
          const receivedAt = Number(reading.receivedAt || 0);
          latest = Math.max(latest, receivedAt);
          if (aceitarLeituraRef.current && !aceitarLeituraRef.current(reading)) return;
          const code = reading.braceletCode || reading.code || reading.uid;
          if (code) onBraceletDetectedRef.current(code);
        });
        return latest;
      } catch (error) {
        console.warn('⚠️ Não foi possível recuperar leituras NFC:', error);
        return since;
      }
    };

    // Leituras pela conexão única da aba (services/tempoReal.ts)
    let estadoDaConexao: EstadoTempoReal = 'offline';
    const tratarMensagem = (msg: any) => {
      try {
        const isNfcMessage = msg.type === 'NFC_READING_DETECTED' || msg.type === 'BRACELET_DETECTED';
        const messageEventId = msg.payload?.eventoId || msg.payload?.eventId;
        const belongsToSelectedEvent = !messageEventId
          || String(messageEventId).trim().toLowerCase() === String(eventoId).trim().toLowerCase();
        const isLegacyReceptionMessage = expectedSource === 'reception'
          && (msg.type === 'BRACELET_DETECTED'
            || (msg.type === 'NFC_READING_DETECTED' && !msg.payload?.source));
        const isExpectedReceptionMessage = !expectedSource
          || msg.payload?.source === expectedSource
          || isLegacyReceptionMessage;

        const doLeitorCerto = !aceitarLeituraRef.current || aceitarLeituraRef.current(msg.payload);
        if (isNfcMessage && belongsToSelectedEvent && isExpectedReceptionMessage && doLeitorCerto) {
          const code = msg.payload?.braceletCode || msg.payload?.code || msg.payload?.uid;
          if (code) onBraceletDetectedRef.current(code);
        }
      } catch (e) {
        console.error('❌ Erro ao processar mensagem NFC:', e);
      }
    };
    let cancelarAssinatura: (() => void) | null = null;

    let receptionSince = Date.now();
    let receptionPoll: ReturnType<typeof setInterval> | null = null;
    let receptionPollInFlight = false;

    if (eventoId) {
      cancelarAssinatura = assinarTempoReal({
        eventoId,
        aoReceber: (msg) => { if (!disposed) tratarMensagem(msg); },
        aoMudarEstado: (estado) => {
          estadoDaConexao = estado;
          if (!disposed) setIsConnected(estado === 'connected');
        },
      });
      if (expectedSource === 'reception' || expectedSource === 'score-kiosk') {
        // O WebSocket continua sendo o canal principal. Esta recuperação evita
        // perder uma leitura feita durante reconexão ou antes do handshake.
        const poll = async () => {
          if (
            receptionPollInFlight
            || !pollingEnabledRef.current
            || estadoDaConexao === 'connected'
            || estadoDaConexao === 'connecting'
          ) return;
          receptionPollInFlight = true;
          try {
            receptionSince = await pollSourceReadings(receptionSince);
          } finally {
            receptionPollInFlight = false;
          }
        };
        poll();
        receptionPoll = setInterval(poll, 1000); // Reduzido de 2000ms para 1000ms
      }
    } else {
      setIsConnected(false);
    }

    return () => {
      if (receptionPoll) clearInterval(receptionPoll);
      disposed = true;
      cancelarAssinatura?.();
      setIsConnected(false);
    };
  }, [mode, eventoId, expectedSource, pollingApiBase]);

  return { isConnected };
}
