import toast from 'react-hot-toast';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Play, Pause, Square, RotateCcw, Gamepad2, Trophy, MapPin, MessageSquare, Users, Clock, Shield, ExternalLink } from 'lucide-react';
import { usePulynStore } from '../../store/mockData';
import { useGameWebSocket, GameEvent } from '../../hooks/useGameWebSocket';
import Sidebar from '../../components/layout/Sidebar';
import { PARALLEL_NAV_ITEM, GAMES_NAV_ITEM } from '../../components/layout/gameMasterNav';
import PageHeader from '../../components/layout/PageHeader';
import Card from '../../components/ui/Card';
import BombaPainel from '../../components/game-master/BombaPainel';
import RefemPainel from '../../components/game-master/RefemPainel';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import Avatar from '../../components/ui/Avatar';
import StatusDot from '../../components/ui/StatusDot';
import Timer from '../../components/ui/Timer';
import ScoreCounter from '../../components/ui/ScoreCounter';
import { api, API_URL } from '../../services/api';
import { avisar } from '../../components/ui/dialogo';

const sidebarItems = [
  { icon: <Gamepad2 size={20} />, label: 'Painel', path: '/game-master' },
  { icon: <Users size={20} />, label: 'Times', path: '/game-master/teams' },
  { icon: <MessageSquare size={20} />, label: 'Mensagens', path: '/game-master/messages' },
  PARALLEL_NAV_ITEM,
  GAMES_NAV_ITEM,
];

interface TerritoryStatus {
  checkpointId: string;
  isLocked: boolean;
  isCooldown: boolean;
  ownerTeam: {
    id: string;
    name: string;
    color: string;
  } | null;
  lockedUntil: string | null;
  cooldownUntil: string | null;
  remainingSeconds?: number;
  cooldownRemaining?: number;
}

interface TreasureStatus {
  active: boolean;
  completed?: boolean;
  gameType: string;
  roundNumber?: number;
  startingTeamId?: string | null;
  startingTeamName?: string | null;
  turnTeamId?: string | null;
  turnTeamName?: string | null;
  turnRemainingSeconds?: number;
  turnRemainingUpdatedAt?: number;
  turnWaitSeconds?: number | null;
  initialWait?: boolean;
  turnAvailableAt?: string | null;
  teamRaceTimes?: Array<{
    teamId: string;
    teamName: string;
    teamColor: string;
    startedAt?: string | null;
    completedAt?: string | null;
    completed: boolean;
    elapsedSeconds?: number | null;
    elapsedMinutes?: number | null;
  }>;
  targetCheckpointId?: string | null;
  completedCheckpointIds?: string[];
  ownedCheckpoints?: number;
  totalCheckpoints?: number;
  winningTeamId?: string | null;
  winningTeamName?: string | null;
  teamsProgress?: Array<{
    teamId: string;
    teamName: string;
    teamColor: string;
    scanned: number;
    total: number;
    complete: boolean;
  }>;
}

interface MonsterStatusMonster {
  teamId: string;
  teamName: string;
  teamColor: string;
  monsterHp: number;
  monsterMaxHp: number;
  monsterDefeated?: boolean;
  victory?: boolean;
  scanned: number;
  total: number;
  complete: boolean;
  version?: number;
}

interface MonsterStatus {
  active: boolean;
  completed?: boolean;
  gameCompleted?: boolean;
  gameType: string;
  monsterHp?: number;
  monsterMaxHp?: number;
  monsterDefeated?: boolean;
  monsterSpecialCheckpointId?: string | null;
  monsters?: MonsterStatusMonster[];
  progress?: MonsterStatusMonster[];
}

// Valor da opção "Sem jogos" no seletor de jogo (não é o id de nenhum jogo)
const SEM_JOGOS = '__sem_jogos__';

export default function GameMasterDashboard() {
  const {
    children = [],
    teams = [],
    checkpoints = [],
    activeGame,
    gameTimer = 0,
    gameRunning = false,
    gameRound = 1,
    setGameTimer,
    setGameRunning,
    setActiveGame,
    loadTeams,
    loadChildren,
    loadCheckpoints,
    eventoAtualId,
    setEventoAtual,
  } = usePulynStore();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [territories, setTerritories] = useState<Record<string, TerritoryStatus>>({});
  const [events, setEvents] = useState<any[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [games, setGames] = useState<any[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  // "Sem jogos": nenhum jogo escolhido de propósito, o telão fica com o mapa livre
  const [semJogos, setSemJogos] = useState(false);
  // Caça ao Tesouro: quantos checkpoints usar na partida (vazio = todos) e quantos o jogo tem online
  const [qtdCheckpoints, setQtdCheckpoints] = useState('');
  const [checkpointsDoJogo, setCheckpointsDoJogo] = useState<{ total: number; minimo: number; checkpoints: Array<{ id: string; nome: string }> } | null>(null);
  const [checkpointFinal, setCheckpointFinal] = useState('');
  const [treasureStatus, setTreasureStatus] = useState<TreasureStatus>({ active: false, gameType: 'none' });
  const [monsterStatus, setMonsterStatus] = useState<MonsterStatus>({ active: false, gameType: 'none' });
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [lastGameEvent, setLastGameEvent] = useState<{ label: string; detail: string; at: string } | null>(null);
  const [actionLoading, setActionLoading] = useState<'start' | 'stop' | 'reset' | null>(null);
  // Janela de confirmação de Finalizar e Reset
  const [confirmando, setConfirmando] = useState<'finalizar' | 'reset' | null>(null);
  // Quando o jogo foi encerrado por último: a consulta de status que saiu ANTES disso e responde depois (elas rodam a cada
  // 5 s) trazia "ativo" de volta e religava o jogo na tela, o que obrigava a clicar em Finalizar de novo.
  const encerradoEmRef = useRef(0);

  const loadTreasureStatus = useCallback(async () => {
    if (!selectedEventId) {
      setTreasureStatus({ active: false, gameType: 'none' });
      return;
    }
    const pedidoEm = Date.now();
    try {
      const status = await api.getTreasureEventStatus(selectedEventId);
      if (pedidoEm < encerradoEmRef.current) return; // resposta de antes de encerrar o jogo
      setTreasureStatus({
        ...status,
        // O valor do backend já considera o relógio do servidor. O frontend
        // só usa o horário local para suavizar a contagem entre os polls.
        turnRemainingUpdatedAt: Date.now(),
      });
      if (status.active) setGameRunning(true);
    } catch (err) {
      console.error('Erro ao carregar status do Caça ao Tesouro:', err);
    }
  }, [selectedEventId, setGameRunning]);

  const loadMonsterStatus = useCallback(async () => {
    if (!selectedEventId) {
      setMonsterStatus({ active: false, gameType: 'none' });
      return;
    }
    const pedidoEm = Date.now();
    try {
      const status = await api.getMonsterEventStatus(selectedEventId);
      if (pedidoEm < encerradoEmRef.current) return; // resposta de antes de encerrar o jogo
      setMonsterStatus(status?.gameType === 'monster_hunt' ? status : { active: false, gameType: 'none' });
      if (status?.active) setGameRunning(true);
    } catch (err) {
      console.error('Erro ao carregar status do Caça ao Monstro:', err);
    }
  }, [selectedEventId, setGameRunning]);

  const resetGameTimer = useCallback(() => {
    const selectedGame = games.find(game => (
      String(game.id).trim().toLowerCase() === String(selectedGameId).trim().toLowerCase()
    ));
    const durationMinutes = Number(selectedGame?.duration || activeGame?.duration || 10);
    setGameTimer(Math.max(1, durationMinutes) * 60);
  }, [activeGame?.duration, games, selectedGameId, setGameTimer]);

  // ✨ WebSocket em tempo real
  const handleGameEvent = useCallback((event: GameEvent) => {
    console.log(`🎮 Evento do jogo recebido: ${event.type}`, event.payload);
    const payload = event.payload || {};
    const receivedAt = new Date().toISOString();
    const payloadEventId = payload.eventoId ? String(payload.eventoId).trim().toLowerCase() : '';
    const currentEventId = selectedEventId ? String(selectedEventId).trim().toLowerCase() : '';

    // O backend é a fonte da verdade: não aplicar eventos de outro evento.
    if (payloadEventId && currentEventId && payloadEventId !== currentEventId) {
      return;
    }

    if (event.type === 'GAME_SELECTED') {
      const selectedGame = games.find(game => String(game.id).trim().toLowerCase() === String(payload.gameId || '').trim().toLowerCase());
      if (selectedGame) {
        setSelectedGameId(selectedGame.id);
        setActiveGame(selectedGame);
        setGameTimer(Number(selectedGame.duration || 10) * 60);
        setLastGameEvent({
          label: 'Jogo selecionado',
          detail: `${selectedGame.name} está aguardando o início da partida.`,
          at: receivedAt,
        });
      }
    } else if (event.type === 'MONSTER_PROGRESS' || event.type === 'MONSTER_SPECIAL_ATTACK' || event.type === 'MONSTER_TEAM_DEFEATED' || event.type === 'MONSTER_DEFEATED') {
      setTreasureStatus({ active: false, gameType: 'none' });
      const monsters = Array.isArray(payload.monsters)
        ? payload.monsters
        : Array.isArray(payload.progress) ? payload.progress : payload.teamsProgress;
      setMonsterStatus(prev => ({
        ...prev,
        active: payload.gameCompleted !== undefined ? !payload.gameCompleted : event.type !== 'MONSTER_DEFEATED',
        completed: Boolean(payload.gameCompleted),
        gameCompleted: Boolean(payload.gameCompleted),
        gameType: 'monster_hunt',
        monsterHp: payload.monsterHp ?? prev.monsterHp,
        monsterMaxHp: payload.monsterMaxHp ?? prev.monsterMaxHp,
        monsterDefeated: Boolean(payload.gameCompleted),
        monsters: monsters?.length ? monsters : prev.monsters,
        progress: monsters?.length ? monsters : prev.progress,
      }));
      setLastGameEvent({
        label: event.type === 'MONSTER_DEFEATED' ? 'Todos os monstros derrotados' : event.type === 'MONSTER_TEAM_DEFEATED' ? 'Monstro de equipe derrotado' : event.type === 'MONSTER_SPECIAL_ATTACK' ? 'Ataque especial' : 'Ataque confirmado',
        detail: payload.teamName ? `${payload.teamName} causou ${payload.damage || 0} de dano.` : 'O monstro recebeu um ataque.',
        at: receivedAt,
      });
      loadMonsterStatus();
    } else if (event.type === 'GAME_CHECKPOINTS_UPDATED') {
      // Os checkpoints do jogo foram trocados (aqui ou em outra tela): recarrega alvo/especial e a lista do jogo.
      loadTreasureStatus();
      loadMonsterStatus();
      if (selectedEventId) api.getBrincadeiras(selectedEventId).then(setGames).catch(() => undefined);
    } else if (event.type === 'TERRITORY_CONQUERED') {
      setLastGameEvent({
        label: 'Conquista registrada',
        detail: payload.criancaName
          ? `${payload.criancaName} conquistou um território${payload.teamName ? ` para ${payload.teamName}` : ''}.`
          : 'Um território foi atualizado.',
        at: receivedAt,
      });
      loadTeams();
      loadChildren();
    } else if (event.type === 'TREASURE_PROGRESS' || event.type === 'TREASURE_ROUND_COMPLETED') {
      setMonsterStatus({ active: false, gameType: 'none' });
      setLastGameEvent({
        label: event.type === 'TREASURE_ROUND_COMPLETED' ? 'Etapa concluída' : 'Progresso do tesouro',
        detail: payload.teamName ? `${payload.teamName} atualizou o progresso da etapa.` : 'O progresso do Caça ao Tesouro foi atualizado.',
        at: receivedAt,
      });
      setTreasureStatus(prev => {
        const hasProgress = payload.teamId && payload.scanned !== undefined && payload.total !== undefined;
        const progressTeam = hasProgress ? {
          teamId: String(payload.teamId),
          teamName: payload.teamName || 'Equipe',
          teamColor: payload.teamColor || '#1E9BD7',
          scanned: Number(payload.scanned || 0),
          total: Number(payload.total || 0),
          complete: Boolean(payload.teamComplete),
        } : null;
        const currentTeams = prev.teamsProgress || [];
        const teamsProgress = progressTeam
          ? currentTeams.some(team => String(team.teamId) === String(progressTeam.teamId))
            ? currentTeams.map(team => String(team.teamId) === String(progressTeam.teamId) ? progressTeam : team)
            : [...currentTeams, progressTeam]
          : currentTeams;

        return {
          ...prev,
          active: payload.finished ? false : true,
          gameType: 'treasure_hunt',
          roundNumber: payload.roundNumber ?? prev.roundNumber,
          startingTeamId: payload.startingTeamId ?? prev.startingTeamId,
          startingTeamName: payload.startingTeamName ?? prev.startingTeamName,
          turnTeamId: payload.turnTeamId ?? (payload.finished ? null : prev.turnTeamId),
          turnTeamName: payload.turnTeamName ?? (payload.finished ? null : prev.turnTeamName),
          turnAvailableAt: payload.turnAvailableAt ?? (payload.finished ? null : prev.turnAvailableAt),
          turnRemainingSeconds: payload.turnRemainingSeconds ?? payload.turnWaitSeconds ?? prev.turnRemainingSeconds,
          turnRemainingUpdatedAt: payload.turnRemainingSeconds !== undefined || payload.turnWaitSeconds !== undefined
            ? Date.now()
            : prev.turnRemainingUpdatedAt,
          targetCheckpointId: payload.nextTargetCheckpointId ?? (payload.finished ? null : prev.targetCheckpointId),
          completedCheckpointIds: payload.completedCheckpointIds || prev.completedCheckpointIds,
          teamRaceTimes: payload.teamRaceTimes || prev.teamRaceTimes,
          winningTeamId: payload.winningTeamId ?? prev.winningTeamId,
          winningTeamName: payload.winningTeamName ?? prev.winningTeamName,
          ownedCheckpoints: payload.ownedCheckpoints ?? prev.ownedCheckpoints,
          totalCheckpoints: payload.totalCheckpoints ?? prev.totalCheckpoints,
          teamsProgress,
        };
      });
      loadTreasureStatus();
    } else if (event.type === 'GAME_STARTED') {
      const startedGame = games.find(game => String(game.id).trim().toLowerCase() === String(payload.gameId || '').trim().toLowerCase());
      if (startedGame) {
        setSelectedGameId(startedGame.id);
        setActiveGame(startedGame);
      }
      const gameType = payload.gameType;
      if (gameType === 'monster_hunt') {
        setTreasureStatus({ active: false, gameType: 'none' });
      } else if (gameType === 'treasure_hunt') {
        setMonsterStatus({ active: false, gameType: 'none' });
        const treasure = payload.treasure;
        setTreasureStatus(treasure ? {
          active: true,
          gameType: 'treasure_hunt',
          startingTeamId: treasure.startingTeamId || null,
          startingTeamName: treasure.startingTeamName || null,
          turnTeamId: treasure.turnTeamId || treasure.startingTeamId || null,
          turnTeamName: treasure.turnTeamName || treasure.startingTeamName || null,
          turnAvailableAt: treasure.turnAvailableAt || null,
          turnRemainingSeconds: treasure.turnRemainingSeconds ?? treasure.turnWaitSeconds ?? 10,
          turnRemainingUpdatedAt: Date.now(),
          turnWaitSeconds: treasure.turnWaitSeconds ?? 10,
          initialWait: treasure.initialWait ?? true,
          targetCheckpointId: treasure.targetCheckpointId || null,
        } : { active: false, gameType: 'none' });
      } else {
        setTreasureStatus({ active: false, gameType: 'none' });
        setMonsterStatus({ active: false, gameType: 'none' });
      }
      setLastGameEvent({ label: 'Jogo iniciado', detail: 'O evento foi iniciado pelo recreacionista.', at: receivedAt });
      setGameRunning(true);
      loadTreasureStatus();
      loadMonsterStatus();
    } else if (event.type === 'GAME_STOPPED') {
      encerradoEmRef.current = Date.now();
      setLastGameEvent({ label: 'Jogo finalizado', detail: 'O evento foi finalizado.', at: receivedAt });
      setGameRunning(false);
      resetGameTimer();
      setTreasureStatus({ active: false, gameType: 'none' });
      setMonsterStatus({ active: false, gameType: 'none' });
    }
  }, [games, selectedEventId, loadTeams, loadChildren, setGameRunning, setGameTimer, setActiveGame, resetGameTimer, loadTreasureStatus, loadMonsterStatus]);

  const {
    connectionStatus: wsConnectionStatus,
    lastMessageAt: wsLastMessageAt,
    reconnectAttempt: wsReconnectAttempt,
  } = useGameWebSocket(selectedEventId, handleGameEvent, true);

  // Garantir que checkpoints é um array
  const safeCheckpoints = Array.isArray(checkpoints) ? checkpoints : [];
  const safeChildren = Array.isArray(children) ? children : [];
  const safeTeams = Array.isArray(teams) ? teams : [];

  // Carregar eventos e resolver um evento válido antes de buscar jogos.
  useEffect(() => {
    const loadEvents = async () => {
      try {
        const eventosData = await api.getEventos();
        const availableEvents = Array.isArray(eventosData) ? eventosData : [];
        setEvents(availableEvents);

        const requestedId = eventoAtualId ? String(eventoAtualId).trim().toLowerCase() : '';
        const selectedEvent = availableEvents.find(
          event => String(event.eventoId).trim().toLowerCase() === requestedId
        ) || availableEvents[0];
        const eventId = selectedEvent ? String(selectedEvent.eventoId).trim() : '';

        setSelectedEventId(eventId);
        if (eventId && eventId !== eventoAtualId) {
          setEventoAtual(eventId);
        }
      } catch (err) {
        console.error('Erro ao carregar eventos:', err);
        setEvents([]);
        setSelectedEventId('');
      }
    };
    loadEvents();
  }, [eventoAtualId, setEventoAtual]);

  // Carregar somente os jogos do evento selecionado.
  useEffect(() => {
    const loadGames = async () => {
      if (!selectedEventId) {
        setGames([]);
        setSelectedGameId('');
        setActiveGame(null);
        return;
      }

      try {
        // O endpoint já valida o evento e devolve somente jogos do escopo solicitado.
        // Não filtrar novamente pelo eventoId evita descartar vínculos legados
        // resolvidos pelo backend e diferenças de maiúsculas/minúsculas do PostgreSQL.
        const eventGames = await api.getBrincadeiras(selectedEventId);
        setGames(eventGames);
        let persistedState: any = null;
        try {
          persistedState = await api.getGameState(selectedEventId);
        } catch (stateError) {
          console.warn('Não foi possível restaurar o jogo selecionado:', stateError);
        }

        const persistedGame = persistedState?.gameId
          ? eventGames.find(game => String(game.id).trim().toLowerCase() === String(persistedState.gameId).trim().toLowerCase())
          : null;
        const initialGame = persistedGame || eventGames[0] || null;
        setSelectedGameId(initialGame?.id || '');
        setActiveGame(initialGame);
        if (initialGame && persistedState?.active && persistedState.startedAt) {
          const durationSeconds = Number(initialGame.duration || 10) * 60;
          const elapsedSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(persistedState.startedAt)) / 1000));
          setGameTimer(Math.max(0, durationSeconds - elapsedSeconds));
        } else if (initialGame) {
          setGameTimer(Number(initialGame.duration || 10) * 60);
        } else {
          setGameTimer(0);
        }
      } catch (err) {
        console.error('Erro ao carregar jogos do evento:', err);
        setGames([]);
        setSelectedGameId('');
        setActiveGame(null);
      }
    };
    loadGames();
  }, [selectedEventId, setActiveGame, setGameTimer]);

  // Carregar dados da API ao montar (apenas INICIAL, não polling contínuo)
  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await Promise.all([
        loadTeams(),
        loadChildren(),
        loadCheckpoints(),
      ]);
      setLoading(false);
    };
    
    if (selectedEventId) {
      loadData();
    }
  }, [selectedEventId, loadTeams, loadChildren, loadCheckpoints]);

  // Carregar status dos territórios
  const loadTerritoriesStatus = async () => {
    if (safeCheckpoints.length === 0) return;
    
    const status: Record<string, TerritoryStatus> = {};
    
    for (const cp of safeCheckpoints) {
      try {
        // Usar endpoint sem autenticação (público para Arduino)
        const res = await fetch(`${API_URL}/pontoVerificacao/${cp.id}/territory`);
        
        if (!res.ok) {
          console.warn(`⚠️ Status ${res.status} para checkpoint ${cp.id}`);
          continue;
        }
        
        const data = await res.json();
        
        // Calcular tempo restante
        if (data.isLocked && data.lockedUntil) {
          const lockedUntil = new Date(data.lockedUntil);
          const now = new Date();
          data.remainingSeconds = Math.max(0, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
        }
        
        if (data.isCooldown && data.cooldownUntil) {
          const cooldownUntil = new Date(data.cooldownUntil);
          const now = new Date();
          data.cooldownRemaining = Math.max(0, Math.ceil((cooldownUntil.getTime() - now.getTime()) / 1000));
        }
        
        status[cp.id] = data;
      } catch (err) {
        console.error(`Erro ao carregar status do checkpoint ${cp.id}:`, err);
        // Continuar com próximo checkpoint em caso de erro
      }
    }
    
    setTerritories(status);
  };

  // Atualizar status dos territórios periodicamente
  useEffect(() => {
    if (safeCheckpoints.length > 0) {
      loadTerritoriesStatus();
      
      const interval = setInterval(() => {
        loadTerritoriesStatus();
      }, 5000); // Atualizar a cada 5 segundos (reduzido de 2s para economizar conexões)
      
      return () => clearInterval(interval);
    }
  }, [safeCheckpoints.length]);

  // O status do tesouro é persistente no backend e também é atualizado por polling.
  useEffect(() => {
    loadTreasureStatus();
    loadMonsterStatus();
    if (!selectedEventId) return;
    const interval = setInterval(() => {
      loadTreasureStatus();
      loadMonsterStatus();
    }, 5000); // Atualizar a cada 5 segundos (reduzido de 2s para economizar conexões)
    return () => clearInterval(interval);
  }, [selectedEventId, loadTreasureStatus, loadMonsterStatus]);

  // Não há pontuação simulada: o ranking só muda por leituras NFC reais.

  // Relógio local apenas para atualizar os indicadores em tempo real.
  // Os horários de início/fim continuam vindo do backend.
  useEffect(() => {
    const interval = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  // Timer countdown
  useEffect(() => {
    if (!gameRunning || gameTimer <= 0) return;
    const interval = window.setInterval(() => {
      const currentTimer = usePulynStore.getState().gameTimer;
      setGameTimer(Math.max(0, currentTimer - 1));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [gameRunning, setGameTimer]);

  // Stop game in the backend when the timer reaches zero.
  useEffect(() => {
    if (gameTimer > 0 || !gameRunning || !selectedEventId) return;
    encerradoEmRef.current = Date.now();
    setGameRunning(false);
    api.stopGame(selectedEventId)
      .then(() => {
        resetGameTimer();
        setTreasureStatus({ active: false, gameType: 'none' });
      })
      .catch(err => console.error('Erro ao finalizar jogo pelo timer:', err));
  }, [gameTimer, gameRunning, selectedEventId, resetGameTimer, setGameRunning]);

  // Função para obter o time da criança
  const getChildTeam = (teamId: string | null) => {
    if (!teamId) return null;
    return safeTeams.find(t => t.id === teamId);
  };

  // Ranking dos participantes
  const topChildren = [...safeChildren]
    .filter(c => c.status === 'active')
    .sort((a, b) => (b.scores || 0) - (a.scores || 0))
    .slice(0, 5);

  const handleIniciar = async () => {
    if (!selectedGameId) {
      avisar('Selecione um jogo primeiro');
      return;
    }
    
    if (!selectedEventId) {
      avisar('Selecione um evento primeiro');
      return;
    }
    
    setActionLoading('start');
    try {
      // O modo Zone Conquest (equipe/individual) é lido pelo backend a partir
      // de brincadeiras.type, definido no AdminGameForm ao criar o jogo — não
      // é mais adivinhado a partir do nome do jogo.
      const gameName = activeGame?.name || 'Jogo';
      let quantidade: number | null = null;
      if (activeGame?.type === 'treasure_hunt' && qtdCheckpoints.trim() !== '') {
        quantidade = Number(qtdCheckpoints);
        const maximo = checkpointsDoJogo?.total ?? quantidade;
        const minimo = checkpointsDoJogo?.minimo ?? 2;
        if (!Number.isInteger(quantidade) || quantidade < minimo || quantidade > maximo) {
          avisar(`Escolha de ${minimo} a ${maximo} checkpoints para o Caça ao Tesouro (ou deixe em branco para usar todos).`);
          return;
        }
      }
      const data = await api.startGame(selectedGameId, gameName, selectedEventId, quantidade, activeGame?.type === 'treasure_hunt' ? checkpointFinal || null : null);
      console.log('✅ Jogo iniciado:', data);
      resetGameTimer();
      setGameRunning(true);
      await loadTreasureStatus();
      await loadMonsterStatus();
    } catch (err) {
      console.error('Erro ao iniciar jogo:', err);
      avisar('❌ Erro ao iniciar jogo: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActionLoading(null);
    }
  };

  // Quantos checkpoints o Caça ao Tesouro pode usar: o máximo da escolha do recreacionista
  useEffect(() => {
    setQtdCheckpoints('');
    setCheckpointFinal('');
    setCheckpointsDoJogo(null);
    if (activeGame?.type !== 'treasure_hunt' || !selectedEventId || !selectedGameId) return undefined;
    let vivo = true;
    api.getTreasureAvailableCheckpoints(selectedEventId, selectedGameId)
      .then((contagem) => { if (vivo) setCheckpointsDoJogo(contagem); })
      .catch(() => { if (vivo) setCheckpointsDoJogo(null); });
    return () => { vivo = false; };
  }, [activeGame?.type, selectedEventId, selectedGameId, gameRunning]);

  const handlePausar = () => {
    setGameRunning(false);
  };

  const handleFinalizar = async () => {
    if (!selectedEventId) {
      avisar('Nenhum evento selecionado');
      return;
    }
    
    setActionLoading('stop');
    try {
      const data = await api.stopGame(selectedEventId);
      encerradoEmRef.current = Date.now();
      console.log('✅ Jogo finalizado:', data);
      if (data?.bonus) {
        toast.success(`${data.bonus.teamName} ganhou ${data.bonus.pointsPerMember} pontos por participante (${data.bonus.membersAwarded} participantes).`, { duration: 8000 });
      }
      setGameRunning(false);
      resetGameTimer();
      setTreasureStatus({ active: false, gameType: 'none' });
      setMonsterStatus({ active: false, gameType: 'none' });
      await loadTerritoriesStatus();
    } catch (err) {
      console.error('Erro ao finalizar jogo:', err);
      avisar('❌ Erro ao finalizar jogo: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActionLoading(null);
    }
  };

  const handleReiniciar = () => {
    if (selectedGameId) {
      const game = games.find(g => g.id === selectedGameId);
      if (game) {
        setGameTimer((game.duration || 10) * 60);
      }
    }
    setGameRunning(false);
  };

  const handleResetarPontos = async () => {
    if (!selectedEventId) {
      avisar('Nenhum evento selecionado');
      return;
    }

    setActionLoading('reset');
    try {
      const data = await api.resetScores(selectedEventId);
      
      if (data.ok) {
        avisar('✅ Pontos resetados com sucesso!');
        // Recarregar dados
        await Promise.all([
          loadTeams(),
          loadChildren(),
          loadCheckpoints(),
        ]);
        // Resetar territórios
        loadTerritoriesStatus();
      } else {
        avisar('❌ Erro ao resetar pontos: ' + data.error);
      }
    } catch (err) {
      console.error('Erro ao chamar reset-scores endpoint:', err);
      avisar('❌ Erro ao resetar pontos: ' + err);
    } finally {
      setActionLoading(null);
    }
  };

  const onlineCheckpoints = safeCheckpoints.filter(cp => cp.status === 'online').length;
  const totalCheckpoints = safeCheckpoints.length;
  
  // Contar checkpoints conquistados
  const conqueredCheckpoints = Object.values(territories).filter(t => t.isLocked).length;

  // Função para formatar tempo restante
  const formatRemainingTime = (seconds: number) => {
    if (seconds <= 0) return '0s';
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

  const formatRaceTime = (team: NonNullable<TreasureStatus['teamRaceTimes']>[number]) => {
    let elapsedSeconds = team.elapsedSeconds ?? null;
    const startedAt = team.startedAt ? Date.parse(team.startedAt) : NaN;

    if (Number.isFinite(startedAt)) {
      if (team.completed && team.completedAt) {
        const completedAt = Date.parse(team.completedAt);
        if (Number.isFinite(completedAt)) {
          elapsedSeconds = Math.max(0, Math.floor((completedAt - startedAt) / 1000));
        }
      } else if (!team.completed) {
        elapsedSeconds = Math.max(0, Math.floor((clockNow - startedAt) / 1000));
      }
    }

    if (elapsedSeconds === null || elapsedSeconds === undefined) {
      return 'Aguardando início';
    }

    const totalSeconds = Math.max(0, Math.floor(elapsedSeconds));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
    }

    return `${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  };

  const turnRemaining = Number(treasureStatus.turnRemainingSeconds);
  const liveTurnRemaining = Number.isFinite(turnRemaining)
    ? Math.max(0, turnRemaining - (
      treasureStatus.turnRemainingUpdatedAt
        ? Math.floor((clockNow - treasureStatus.turnRemainingUpdatedAt) / 1000)
        : 0
    ))
    : 0;

  const wsStatus = wsConnectionStatus === 'connected'
    ? 'online'
    : wsConnectionStatus === 'reconnecting'
      ? 'warning'
      : 'offline';
  const wsLabel = wsConnectionStatus === 'connected'
    ? 'Tempo real conectado'
    : wsConnectionStatus === 'reconnecting'
      ? `Reconectando${wsReconnectAttempt > 0 ? ` (${wsReconnectAttempt})` : ''}`
      : wsConnectionStatus === 'connecting'
        ? 'Conectando...'
        : 'Offline';

  if (loading) {
    return (
      <div className="flex h-screen bg-dark text-white overflow-hidden">
        <Sidebar
          items={sidebarItems}
          activePath="/game-master"
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
            <p className="text-gray-400">Carregando dashboard...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-dark text-white overflow-hidden">
      <Sidebar
        items={sidebarItems}
        activePath="/game-master"
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
      />

      <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-7xl mx-auto">
          <PageHeader
            title="Painel do Mestre"
            description="Controle e monitoramento do evento em tempo real"
            icon={<Gamepad2 size={28} />}
            action={
              <div className="flex flex-wrap items-center gap-2 sm:gap-3" aria-live="polite">
                <div className="flex items-center gap-2 rounded-lg bg-dark-surface/60 px-2.5 py-1.5">
                  <StatusDot status={wsStatus} size="sm" />
                  <span className="text-xs font-semibold text-gray-300">{wsLabel}</span>
                </div>
                {wsLastMessageAt && wsConnectionStatus === 'connected' && (
                  <span className="text-[11px] text-gray-500">
                    Atualizado às {wsLastMessageAt.toLocaleTimeString('pt-BR')}
                  </span>
                )}
                <Badge variant={gameRunning ? 'success' : 'warning'}>
                  {gameRunning ? 'Jogo em Andamento' : 'Jogo Pausado'}
                </Badge>
                {/* Nova aba já logada como telão deste buffet (o login do recreacionista continua nesta aba) */}
                <Button variant="ghost" className="border border-border" onClick={() => window.open('/telao', '_blank')} title="Abre o telão numa nova aba, sem pedir login">
                  <ExternalLink size={16} className="mr-1.5" />
                  Abrir telão
                </Button>
              </div>
            }
          />

          {lastGameEvent && (
            <div
              className="mb-6 flex items-start gap-3 rounded-xl border border-success/30 bg-success/10 px-4 py-3"
              aria-live="polite"
            >
              <Trophy size={20} className="mt-0.5 shrink-0 text-success" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-success">{lastGameEvent.label}</p>
                <p className="text-sm text-gray-300">{lastGameEvent.detail}</p>
                <p className="mt-1 text-xs text-gray-500">
                  Recebido às {new Date(lastGameEvent.at).toLocaleTimeString('pt-BR')}
                </p>
              </div>
            </div>
          )}

          {/* Seletor de Evento e Jogo */}
          <Card className="mb-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center gap-4">
                <label className="text-sm font-semibold text-gray-300 whitespace-nowrap">Evento:</label>
                <select
                  value={selectedEventId}
                  onChange={(e) => {
                    const eventId = e.target.value;
                    setSelectedEventId(eventId);
                    setEventoAtual(eventId);
                    setSemJogos(false);
                  }}
                  className="flex-1 px-4 py-2 rounded-lg bg-dark-surface border border-dark-border text-white focus:outline-none focus:border-primary"
                >
                  <option value="">Selecionar evento...</option>
                  {events.map(event => (
                    <option key={event.eventoId} value={event.eventoId}>
                      {event.nome}
                    </option>
                  ))}
                </select>
              </div>
              
              <div className="flex items-center gap-4">
                <label className="text-sm font-semibold text-gray-300 whitespace-nowrap">Jogo:</label>
                <select
                  value={semJogos ? SEM_JOGOS : selectedGameId}
                  onChange={(e) => {
                    const gameId = e.target.value;
                    if (gameId === SEM_JOGOS) {
                      if (!selectedEventId) return;
                      api.clearGameSelection(selectedEventId)
                        .then(() => {
                          setSemJogos(true);
                          setSelectedGameId('');
                          setActiveGame(null);
                        })
                        .catch(error => avisar(error instanceof Error ? error.message : 'Não foi possível deixar sem jogos'));
                      return;
                    }
                    const game = games.find(g => g.id === gameId);
                    if (!game) return;

                    const previousGameId = selectedGameId;
                    const previousGame = activeGame;
                    setSemJogos(false);
                    setSelectedGameId(gameId);
                    setActiveGame(game);
                    setGameTimer((game.duration || 10) * 60);
                    if (selectedEventId) {
                      api.selectGame(game.id, selectedEventId).catch(error => {
                        setSelectedGameId(previousGameId);
                        setActiveGame(previousGame || null);
                        avisar(error instanceof Error ? error.message : 'Não foi possível selecionar o jogo');
                      });
                    }
                  }}
                  className="flex-1 px-4 py-2 rounded-lg bg-dark-surface border border-dark-border text-white focus:outline-none focus:border-primary"
                >
                  <option value="">Selecionar jogo...</option>
                  <option value={SEM_JOGOS} disabled={!selectedEventId || gameRunning}>SEM JOGOS (mapa livre no telão)</option>
                  {selectedEventId && games.length === 0 && (
                    <option value="" disabled>Nenhum jogo cadastrado para este evento</option>
                  )}
                  {games.map(game => (
                    <option key={game.id} value={game.id}>
                      {game.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </Card>

          {/* Active Game Card */}
          <Card variant="glow" className="mb-6">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-2">
                  <h2 className="font-display text-xl text-white">Jogo Ativo</h2>
                  <Badge variant={activeGame ? 'primary' : 'muted'}>
                    {activeGame ? activeGame.name : 'Nenhum jogo selecionado'}
                  </Badge>
                  {activeGame && (
                    <Badge variant="secondary">
                      Rodada {gameRound}
                    </Badge>
                  )}
                </div>
                {activeGame && (
                  <p className="text-sm text-gray-400">{activeGame.description}</p>
                )}
                {activeGame?.type === 'treasure_hunt' && !gameRunning && checkpointsDoJogo && (
                  <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-300">
                    Checkpoints no jogo:
                    <input
                      type="number"
                      inputMode="numeric"
                      min={checkpointsDoJogo.minimo}
                      max={checkpointsDoJogo.total}
                      value={qtdCheckpoints}
                      onChange={(e) => setQtdCheckpoints(e.target.value)}
                      placeholder={String(checkpointsDoJogo.total)}
                      aria-label="Quantidade de checkpoints do Caça ao Tesouro"
                      className="w-20 rounded-lg border border-dark-border bg-dark-surface px-2 py-1 text-white focus:border-primary focus:outline-none"
                    />
                    <span className="text-xs text-gray-500">
                      de {checkpointsDoJogo.total} online ({checkpointsDoJogo.minimo} no mínimo; em branco = todos). Os checkpoints usados são sorteados ao iniciar.
                    </span>
                  </label>
                )}
                {activeGame?.type === 'treasure_hunt' && !gameRunning && checkpointsDoJogo && checkpointsDoJogo.checkpoints.length > 1 && (
                  <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-300">
                    Último checkpoint:
                    <select
                      value={checkpointFinal}
                      onChange={(e) => setCheckpointFinal(e.target.value)}
                      aria-label="Último checkpoint do Caça ao Tesouro"
                      className="rounded-lg border border-dark-border bg-dark-surface px-2 py-1 text-white focus:border-primary focus:outline-none"
                    >
                      <option value="">Qualquer (sorteado)</option>
                      {checkpointsDoJogo.checkpoints.map((cp) => (
                        <option key={cp.id} value={cp.id}>{cp.nome}</option>
                      ))}
                    </select>
                    <span className="text-xs text-gray-500">Cada equipe só lê esse checkpoint depois de todos os outros.</span>
                  </label>
                )}
              </div>
              <div className="flex items-center gap-4 rounded-xl border border-primary/20 bg-dark-surface/60 px-4 py-3">
                <div className="text-center" aria-live="polite">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Tempo restante</p>
                  <Timer seconds={gameTimer} className="text-4xl" />
                  <p className="mt-1 text-xs text-gray-500">
                    {gameRunning ? 'Jogo em andamento' : 'Jogo pausado'}
                  </p>
                </div>
              </div>
            </div>
          </Card>

           {/* Status do Caça ao Tesouro */}
           {activeGame?.type === 'treasure_hunt' && (
             <Card className="mb-6 border border-accent/40">
               <div className="flex flex-col gap-4">
                 <div className="flex items-center justify-between gap-4">
                   <div>
                     <h3 className="font-display text-lg text-white">Caça ao Tesouro</h3>
                     <p className="text-sm text-gray-400">
                       {treasureStatus.completed
                         ? `Partida concluída — equipe vencedora: ${treasureStatus.winningTeamName || 'calculando resultado'}.`
                         : treasureStatus.active
                           ? `Etapa ${treasureStatus.roundNumber || 1} — todos os participantes da equipe da vez precisam escanear o alvo.`
                           : 'Inicie o jogo para sortear o primeiro checkpoint.'}
                     </p>
                     {treasureStatus.completed && (
                       <Button
                         variant="success"
                         size="sm"
                         onClick={async () => {
                           try {
                             setActionLoading('start');
                             await api.startGame(selectedGameId, activeGame?.name || 'Caça ao Tesouro', selectedEventId);
                             await loadTreasureStatus();
                             setGameRunning(true);
                           } catch (err) {
                             avisar('Erro ao iniciar próxima rodada: ' + (err instanceof Error ? err.message : String(err)));
                           } finally {
                             setActionLoading(null);
                           }
                         }}
                         disabled={actionLoading !== null}
                         className="mt-2"
                       >
                         🔄 Próxima Rodada
                       </Button>
                     )}
                    <p className="text-xs text-accent mt-1">
                      {treasureStatus.teamsProgress?.length || treasureStatus.teamRaceTimes?.length || 0} equipes na expedição
                    </p>
                    {treasureStatus.active && treasureStatus.startingTeamName && treasureStatus.roundNumber === 1 && (
                      <p className="text-xs text-accent mt-1">
                        Equipe sorteada para começar: <strong>{treasureStatus.startingTeamName}</strong>
                      </p>
                    )}
                    {treasureStatus.active && treasureStatus.turnTeamName && (
                      <p className="text-xs text-secondary mt-1">
                        Vez da equipe: <strong>{treasureStatus.turnTeamName}</strong>
                        {liveTurnRemaining > 0
                          ? ` — aguarde ${liveTurnRemaining}s`
                          : ''}
                      </p>
                    )}
                    {treasureStatus.active && typeof treasureStatus.totalCheckpoints === 'number' && (
                      <p className="text-xs text-accent mt-1">
                        Maior domínio atual: {treasureStatus.ownedCheckpoints || 0}/{treasureStatus.totalCheckpoints} checkpoints com a mesma equipe.
                      </p>
                    )}
                  </div>
                  {treasureStatus.targetCheckpointId && (
                    <Badge variant="success">
                      Alvo: {safeCheckpoints.find(cp => String(cp.id) === String(treasureStatus.targetCheckpointId))?.name || treasureStatus.targetCheckpointId}
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {(treasureStatus.teamsProgress || []).map(team => (
                    <div key={team.teamId} className="rounded-lg bg-surface/50 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-semibold text-white">{team.teamName}</span>
                        <span className="text-sm" style={{ color: team.teamColor }}>{team.scanned}/{team.total}</span>
                      </div>
                      <div className="h-2 rounded-full bg-dark-surface overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${team.total ? Math.min(100, (team.scanned / team.total) * 100) : 0}%`, backgroundColor: team.teamColor || '#1E9BD7' }}
                        />
                      </div>
                      <p className="text-xs text-gray-400 mt-1">{team.complete ? 'Etapa concluída' : 'Aguardando participantes'}</p>
                    </div>
                  ))}
                </div>
                {(treasureStatus.teamRaceTimes || []).length > 0 && (
                  <div className="rounded-lg bg-dark-surface/50 p-3">
                    <p className="text-sm font-semibold text-white mb-2">Tempo para acender todos os checkpoints</p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {treasureStatus.teamRaceTimes?.map(team => (
                        <div key={team.teamId} className="flex items-center justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate" style={{ color: team.teamColor }}>{team.teamName}</span>
                          <span className={team.completed ? 'text-success font-semibold' : 'text-gray-300'}>
                            {formatRaceTime(team)}{team.completed ? ' — concluído' : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                    {treasureStatus.completed && treasureStatus.winningTeamName && (
                      <p className="text-sm text-success font-semibold mt-2">
                        🏆 Vencedora: {treasureStatus.winningTeamName}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </Card>
          )}

          {/* Conquistar e Destruir (PulynBall) */}
          {activeGame?.type === 'bomb_defusal' && eventoAtualId && (
            <BombaPainel eventoId={eventoAtualId} />
          )}

          {/* Resgate do Refém (PulynBall) */}
          {activeGame?.type === 'hostage_rescue' && eventoAtualId && (
            <RefemPainel eventoId={eventoAtualId} />
          )}

          {/* Status do Caça ao Monstro */}
          {activeGame?.type === 'monster_hunt' && (
            <Card className="mb-6 border border-danger/50 bg-danger/5">
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-lg text-white">Caça ao Monstro</h3>
                    <p className="text-sm text-gray-400">
                      {monsterStatus.gameCompleted
                        ? 'Todos os monstros foram derrotados.'
                        : monsterStatus.active
                          ? 'Cada equipe enfrenta seu próprio monstro. Os ataques e HP são independentes.'
                          : 'Inicie o jogo para liberar os monstros.'}
                    </p>
                  </div>
                  <Badge variant={monsterStatus.gameCompleted ? 'success' : 'danger'}>
                    {(monsterStatus.monsters || monsterStatus.progress || []).filter(monster => monster.monsterDefeated).length}/{(monsterStatus.monsters || monsterStatus.progress || []).length} derrotados
                  </Badge>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(monsterStatus.monsters || monsterStatus.progress || []).map(monster => {
                    const hp = Number(monster.monsterHp || 0);
                    const maxHp = Number(monster.monsterMaxHp || 500);
                    const defeated = Boolean(monster.monsterDefeated || monster.victory);
                    return (
                      <div key={monster.teamId} className="rounded-lg bg-surface/50 p-3" style={{ border: `1px solid ${monster.teamColor || '#1E9BD7'}55` }}>
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="font-semibold" style={{ color: monster.teamColor || '#fff' }}>{monster.teamName}</span>
                          <Badge variant={defeated ? 'success' : 'danger'}>{defeated ? 'Derrotado' : `${hp}/${maxHp} HP`}</Badge>
                        </div>
                        <div className="h-3 rounded-full bg-dark-surface">
                          <div className="h-full rounded-full transition-all" style={{ width: `${maxHp ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0}%`, backgroundColor: monster.teamColor || '#ef4444' }} />
                        </div>
                        <p className="mt-2 text-xs text-gray-400">{monster.scanned}/{monster.total} participantes atacaram {monster.complete ? '• Ataque especial liberado' : ''}</p>
                      </div>
                    );
                  })}
                </div>
                {monsterStatus.monsterSpecialCheckpointId && (
                  <p className="text-xs text-accent">Checkpoint especial: <strong>{safeCheckpoints.find(cp => String(cp.id) === String(monsterStatus.monsterSpecialCheckpointId))?.name || monsterStatus.monsterSpecialCheckpointId}</strong> (-30 HP)</p>
                )}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-4 mb-6 sm:grid-cols-2 lg:grid-cols-5">
            <Button
              variant="primary"
              size="lg"
              onClick={handleIniciar}
              disabled={gameRunning || !selectedGameId || actionLoading !== null}
              className="w-full"
            >
              {actionLoading === 'start' ? (
                <>
                  <span className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Iniciando...
                </>
              ) : (
                <>
                  <Play size={24} className="mr-2" />
                  Iniciar
                </>
              )}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              onClick={handlePausar}
              disabled={!gameRunning || actionLoading !== null}
              className="w-full"
            >
              <Pause size={24} className="mr-2" />
              Pausar
            </Button>
            <Button
              variant="danger"
              size="lg"
              onClick={() => setConfirmando('finalizar')}
              disabled={(!gameRunning && gameTimer === 0) || actionLoading !== null}
              className="w-full"
            >
              {actionLoading === 'stop' ? (
                <>
                  <span className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Finalizando...
                </>
              ) : (
                <>
                  <Square size={24} className="mr-2" />
                  Finalizar
                </>
              )}
            </Button>
            <Button
              variant="ghost"
              size="lg"
              onClick={handleReiniciar}
              disabled={actionLoading !== null}
              className="w-full border border-dark-border"
            >
              <RotateCcw size={24} className="mr-2" />
              Reiniciar
            </Button>
            <Button
              variant="warning"
              size="lg"
              onClick={() => setConfirmando('reset')}
              disabled={actionLoading !== null}
              className="w-full"
            >
              {actionLoading === 'reset' ? (
                <>
                  <span className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-dark/40 border-t-dark" />
                  Resetando...
                </>
              ) : (
                <>
                  <RotateCcw size={24} className="mr-2" />
                  Reset
                </>
              )}
            </Button>
          </div>

          <Modal
            isOpen={confirmando !== null}
            onClose={() => setConfirmando(null)}
            title={confirmando === 'reset' ? 'Zerar os pontos?' : 'Encerrar o jogo?'}
            size="sm"
          >
            {confirmando === 'reset' ? (
              <p className="text-sm text-gray-300">
                Isto zera os pontos das crianças e dos times, todas as leituras e os territórios deste evento. Não dá para desfazer.
              </p>
            ) : (
              <p className="text-sm text-gray-300">
                O jogo é encerrado agora para todos. A pontuação e o histórico ficam guardados.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setConfirmando(null)}>Cancelar</Button>
              <Button
                variant={confirmando === 'reset' ? 'warning' : 'danger'}
                autoFocus
                onClick={() => {
                  const acao = confirmando;
                  setConfirmando(null);
                  if (acao === 'reset') void handleResetarPontos();
                  else void handleFinalizar();
                }}
              >
                {confirmando === 'reset' ? 'Sim, zerar os pontos' : 'Sim, encerrar'}
              </Button>
            </div>
          </Modal>

          {/* Content Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live Ranking */}
            <Card variant="glow">
              <div className="flex items-center gap-2 mb-4">
                <Trophy size={20} className="text-accent" />
                <h3 className="font-display text-lg text-white">Ranking ao Vivo</h3>
              </div>
              <div className="space-y-3">
                {topChildren.length > 0 ? (
                  topChildren.map((child, index) => {
                    const team = getChildTeam(child.timeId || null);
                    return (
                      <div
                        key={child.id}
                        className="flex items-center gap-3 p-2 rounded-lg bg-surface/50 hover:bg-surface transition-colors"
                      >
                        <span className="font-mono text-lg font-bold text-gray-500 w-6 text-center">
                          {index + 1}
                        </span>
                        <Avatar emoji={child.avatar || '👤'} size="sm" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {child.nickname || child.name}
                          </p>
                          {team && (
                            <Badge
                              variant="muted"
                              className="text-[10px]"
                            >
                              <span
                                className="inline-block w-2 h-2 rounded-full mr-1"
                                style={{ backgroundColor: team.color }}
                              />
                              {team.name}
                            </Badge>
                          )}
                        </div>
                        <ScoreCounter value={child.scores || 0} className="text-xl" />
                      </div>
                    );
                  })
                ) : (
                  <p className="text-gray-500 text-sm text-center py-4">
                    Nenhuma criança ativa ainda
                  </p>
                )}
              </div>
            </Card>

            {/* Territories Status Card */}
            <Card>
              <div className="flex items-center gap-2 mb-4">
                <Shield size={20} className="text-primary" />
                <h3 className="font-display text-lg text-white">Conquista de Territórios</h3>
                <Badge variant="primary">
                  🏆 {conqueredCheckpoints}/{totalCheckpoints} conquistados
                </Badge>
              </div>
              <div className="space-y-3">
                {safeCheckpoints.length > 0 ? (
                  safeCheckpoints.map(cp => {
                    const territory = territories[cp.id];
                    const isLocked = territory?.isLocked || false;
                    const ownerTeam = territory?.ownerTeam;
                    const remainingSeconds = territory?.remainingSeconds || 0;
                    const cooldownRemaining = territory?.cooldownRemaining || 0;
                    
                    return (
                      <div
                        key={cp.id}
                        className="flex items-center justify-between p-3 rounded-lg bg-surface/50"
                      >
                        <div className="flex items-center gap-3">
                          <MapPin size={18} className="text-secondary" />
                          <div>
                            <p className="text-sm font-semibold text-white">{cp.name}</p>
                            <p className="text-xs text-gray-500">{cp.zone || 'Sem zona'}</p>
                          </div>
                        </div>
                        
                        <div className="flex items-center gap-3">
                          {isLocked ? (
                            <>
                              <div
                                className="w-8 h-8 rounded-full flex items-center justify-center"
                                style={{ backgroundColor: ownerTeam?.color || '#666', opacity: 0.8 }}
                              >
                                <span className="text-xs font-bold text-white">🏆</span>
                              </div>
                              <div className="text-right">
                                <Badge variant="warning" className="text-xs">
                                  {ownerTeam?.name || 'Desconhecido'}
                                </Badge>
                                <div className="flex items-center gap-1 mt-1">
                                  <Clock size={12} className="text-gray-500" />
                                  <span className="text-xs text-gray-400">
                                    {formatRemainingTime(remainingSeconds)}
                                  </span>
                                </div>
                              </div>
                            </>
                          ) : territory?.isCooldown ? (
                            <>
                              <div className="w-8 h-8 rounded-full flex items-center justify-center bg-surface">
                                <Clock size={16} className="text-gray-500" />
                              </div>
                              <div className="text-right">
                                <Badge variant="muted" className="text-xs">
                                  ⏳ Cooldown
                                </Badge>
                                <div className="flex items-center gap-1 mt-1">
                                  <Clock size={12} className="text-gray-500" />
                                  <span className="text-xs text-gray-400">
                                    {formatRemainingTime(cooldownRemaining)}
                                  </span>
                                </div>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="w-8 h-8 rounded-full flex items-center justify-center bg-success/20">
                                <Shield size={16} className="text-success" />
                              </div>
                              <div className="text-right">
                                <Badge variant="success" className="text-xs">
                                  📭 Disponível
                                </Badge>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-gray-500 text-sm text-center py-4">
                    Nenhum checkpoint cadastrado
                  </p>
                )}
              </div>
            </Card>

            {/* Checkpoint Status (Online/Offline) */}
            <Card>
              <div className="flex items-center gap-2 mb-4">
                <MapPin size={20} className="text-secondary" />
                <h3 className="font-display text-lg text-white">Status dos Checkpoints</h3>
                <Badge variant={onlineCheckpoints === totalCheckpoints && totalCheckpoints > 0 ? 'success' : 'warning'}>
                  {onlineCheckpoints}/{totalCheckpoints} online
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {safeCheckpoints.length > 0 ? (
                  safeCheckpoints.map(cp => (
                    <div
                      key={cp.id}
                      className="flex items-center gap-3 p-3 rounded-lg bg-surface/50"
                    >
                      <StatusDot status={cp.status} size="lg" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {cp.name}
                        </p>
                        <p className="text-xs text-gray-500">
                          {cp.zone} &middot; {cp.points || 0} pts
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-gray-500 text-sm text-center py-4 col-span-2">
                    Nenhum checkpoint cadastrado
                  </p>
                )}
              </div>
            </Card>

            {/* Teams Ranking */}
            <Card className="lg:col-span-2">
              <div className="flex items-center gap-2 mb-4">
                <Users size={20} className="text-primary" />
                <h3 className="font-display text-lg text-white">Times</h3>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {safeTeams.length > 0 ? (
                  safeTeams.map(team => {
                    const teamMembers = safeChildren.filter(c => c.timeId === team.id || c.teamId === team.id);
                    const teamScore = teamMembers.reduce((sum, c) => sum + (c.scores || 0), 0);
                    
                    return (
                      <div
                        key={team.id}
                        className="rounded-xl border border-border p-4 bg-surface/30 hover:bg-surface/50 transition-colors"
                      >
                        <div
                          className="w-10 h-10 rounded-lg flex items-center justify-center text-xl mb-3"
                          style={{ backgroundColor: team.color + '30' }}
                        >
                          👥
                        </div>
                        <p className="font-display text-white font-semibold">{team.name}</p>
                        <p className="text-sm text-gray-400 mt-1">
                          {teamMembers.length} criança{teamMembers.length !== 1 ? 's' : ''}
                        </p>
                        <div className="mt-3 pt-3 border-t border-border">
                          <ScoreCounter value={teamScore} className="text-lg" />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-gray-500 text-sm text-center py-4 col-span-4">
                    Nenhum time cadastrado
                  </p>
                )}
              </div>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}