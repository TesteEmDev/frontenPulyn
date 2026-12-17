import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Calendar, CalendarClock, Plus, Edit, Trash2, Play, Square, User, MoreHorizontal, RotateCcw, MapPin
} from 'lucide-react';
import { usePulynStore } from '../../store/mockData';
import { useAutoRefresh } from '../../hooks/useAutoRefresh';
import { useEvento } from '../../contexts/EventoContext';
import { api } from '../../services/api';
import AdminSidebar from '../../components/layout/AdminSidebar';
import BuffetTopBar from '../../components/layout/BuffetTopBar';
import PageHeader from '../../components/layout/PageHeader';
import Card from '../../components/ui/Card';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import TimeInput from '../../components/ui/TimeInput';
import { confirmar } from '../../components/ui/dialogo';

type FilterTab = 'all' | 'scheduled' | 'active' | 'finished';
type LifecycleStatus = 'scheduled' | 'active' | 'finished';

const statusBadgeVariant: Record<LifecycleStatus, 'success' | 'primary' | 'muted'> = {
  active: 'success',
  scheduled: 'primary',
  finished: 'muted',
};

const statusLabel: Record<LifecycleStatus, string> = {
  active: 'Ativo',
  scheduled: 'Agendado',
  finished: 'Encerrado',
};

// O backend só grava scheduled/active/finished, mas outros nomes ainda aparecem em dados antigos.
const toLifecycle = (status: string | undefined): LifecycleStatus => {
  const value = String(status || 'scheduled').toLowerCase();
  if (value === 'active' || value === 'ongoing') return 'active';
  if (['finished', 'completed', 'cancelled', 'canceled'].includes(value)) return 'finished';
  return 'scheduled';
};

const pad = (value: number) => String(value).padStart(2, '0');
const formatClock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const formatDayMonth = (date: Date) => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const formatEventDate = (value?: string) => {
  const day = (value || '').split('T')[0];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : (value || '-');
};

const formatDuration = (minutes?: number | null) => {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return '-';
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest}min`;
  return rest === 0 ? `${hours}h` : `${hours}h${pad(rest)}`;
};

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Linha pequena embaixo do status explicando o que vai acontecer com o evento.
function describeLifecycle(event: any, status: LifecycleStatus): string | null {
  if (status === 'scheduled') {
    const day = (event.data || '').split('T')[0];
    const time = String(event.hora || '').slice(0, 5);
    const start = day && time ? new Date(`${day}T${time}:00`) : null;
    const validStart = start && !Number.isNaN(start.getTime()) ? start : null;

    // Janela inteira já passou sem o evento começar: ele não inicia sozinho.
    const minutes = Number(event.duracao);
    if (validStart && minutes > 0 && Date.now() >= validStart.getTime() + minutes * 60000) {
      return 'Horário já passou. Reagende ou inicie manualmente';
    }

    if (!event.autoInicio) return 'Início manual';
    if (!validStart) return 'Inicia sozinho no horário';
    return isSameDay(validStart, new Date())
      ? `Inicia sozinho hoje às ${time}`
      : `Inicia sozinho em ${formatDayMonth(validStart)} às ${time}`;
  }

  if (status === 'active') {
    if (!event.autoFim) return 'Encerramento manual';
    const started = event.iniciadoEm ? new Date(event.iniciadoEm) : null;
    const minutes = Number(event.duracao);
    if (!started || Number.isNaN(started.getTime()) || !(minutes > 0)) return 'Encerra sozinho após a duração';
    const end = new Date(started.getTime() + minutes * 60000);
    return isSameDay(end, new Date())
      ? `Encerra sozinho às ${formatClock(end)}`
      : `Encerra sozinho em ${formatDayMonth(end)} às ${formatClock(end)}`;
  }

  if (event.finalizadoEm) {
    const ended = new Date(event.finalizadoEm);
    if (!Number.isNaN(ended.getTime())) return `Encerrado em ${formatDayMonth(ended)} às ${formatClock(ended)}`;
  }
  return null;
}

export default function AdminEvents() {
  const navigate = useNavigate();
  const { events = [], loadEventos } = usePulynStore();
  const { setEventoAtualId } = useEvento();
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Reagendar: evento aberto no modal e o formulário dele
  const [rescheduling, setRescheduling] = useState<any | null>(null);
  const [rescheduleForm, setRescheduleForm] = useState({ date: '', time: '', duration: '' });
  const [rescheduleError, setRescheduleError] = useState('');
  const [rescheduleSaving, setRescheduleSaving] = useState(false);
  // O mesmo formulário serve para reagendar (evento agendado) e reabrir (evento encerrado)
  const [rescheduleMode, setRescheduleMode] = useState<'reschedule' | 'reopen'>('reschedule');
  // Checkpoints online por evento (quantos estão com sinal agora / quantos o evento tem)
  const [checkpointsPorEvento, setCheckpointsPorEvento] = useState<Record<string, { online: number; total: number }>>({});
  const carregarCheckpointsPorEvento = async () => {
    try {
      const linhas = await api.getCheckpointsSummary();
      const mapa: Record<string, { online: number; total: number }> = {};
      for (const l of linhas) mapa[String(l.eventoId)] = { online: Number(l.online) || 0, total: Number(l.total) || 0 };
      setCheckpointsPorEvento(mapa);
    } catch { /* a coluna fica em branco; o resto da tela segue */ }
  };
  useEffect(() => { carregarCheckpointsPorEvento(); }, []);
  useAutoRefresh(carregarCheckpointsPorEvento, { topicos: ['checkpoints', 'eventos'], intervaloMs: 20_000 });
  // Checkpoints usados: evento aberto no modal e a lista dele
  const [verCheckpoints, setVerCheckpoints] = useState<any | null>(null);
  const [checkpointsUsados, setCheckpointsUsados] = useState<Awaited<ReturnType<typeof api.getCheckpointsUsadosDoEvento>> | null>(null);
  const [checkpointsErro, setCheckpointsErro] = useState('');

  const abrirCheckpoints = (e: React.MouseEvent, event: any) => {
    e.stopPropagation();
    setVerCheckpoints(event);
    setCheckpointsUsados(null);
    setCheckpointsErro('');
    api.getCheckpointsUsadosDoEvento(event.eventoId)
      .then(setCheckpointsUsados)
      .catch((erro) => setCheckpointsErro(erro.message || 'Não foi possível carregar os checkpoints.'));
  };

  // Menu "Mais opções" aberto: posição na tela (fixa, para não ser cortada pela tabela)
  const [menu, setMenu] = useState<{ id: string; top: number; right: number } | null>(null);

  const tabs: { key: FilterTab; label: string }[] = [
    { key: 'all', label: 'Todos' },
    { key: 'scheduled', label: 'Agendados' },
    { key: 'active', label: 'Ativos' },
    { key: 'finished', label: 'Encerrados' },
  ];

  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await loadEventos();
      setLoading(false);
    };
    loadData();
  }, [loadEventos]);

  // Eventos começam e terminam sozinhos no servidor; a lista se atualiza para refletir isso.
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) loadEventos();
    }, 20000);
    return () => clearInterval(interval);
  }, [loadEventos]);

  // O menu "Mais opções" fecha ao clicar fora, com Esc, ao rolar ou redimensionar a janela
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const filteredEvents = activeTab === 'all'
    ? events
    : events.filter(e => toLifecycle(e.status) === activeTab);

  const handleSelectEvento = (eventoId: string) => {
    setEventoAtualId(eventoId);
    navigate('/admin');
  };

  const handleDelete = async (eventItem: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (busyId) return;
    if (!(await confirmar(
      `Excluir o evento "${eventItem.nome}"?

`
      + 'Participantes, times, pontuação e o histórico do jogo deste evento serão apagados. '
      + 'As pulseiras voltam a ficar disponíveis e os checkpoints continuam no buffet, sem evento. '
      + 'Essa ação não pode ser desfeita.',
      { titulo: 'Excluir o evento', confirmar: 'Excluir o evento' }
    ))) return;

    setBusyId(eventItem.eventoId);
    try {
      const { resumo } = await api.deleteEvento(eventItem.eventoId);
      toast.success(
        `Evento "${eventItem.nome}" excluído`
        + (resumo.participantesApagados ? ` (${resumo.participantesApagados} participante(s) removido(s))` : '')
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível excluir o evento');
    } finally {
      setBusyId(null);
      // O evento pode ter mudado no servidor (ex.: começou sozinho); atualiza a lista de qualquer jeito.
      await loadEventos();
    }
  };

  const openReschedule = (e: React.MouseEvent, eventItem: any, mode: 'reschedule' | 'reopen' = 'reschedule') => {
    e.stopPropagation();
    setMenu(null);
    setRescheduleMode(mode);
    const day = String(eventItem.data || '').split('T')[0];
    setRescheduling(eventItem);
    setRescheduleError('');
    setRescheduleForm({
      // Evento que já passou começa sem data, para escolher a nova
      date: day && day >= todayISO() ? day : '',
      time: String(eventItem.hora || '').slice(0, 5),
      duration: eventItem.duracao ? String(eventItem.duracao) : '',
    });
  };

  const closeReschedule = () => {
    if (rescheduleSaving) return;
    setRescheduling(null);
    setRescheduleError('');
  };

  const submitReschedule = async () => {
    if (!rescheduling || rescheduleSaving) return;
    const { date, time, duration } = rescheduleForm;

    if (!date || !time) {
      setRescheduleError('Informe a nova data e o novo horário.');
      return;
    }
    if (new Date(`${date}T${time}:00`).getTime() < new Date().setSeconds(0, 0)) {
      setRescheduleError('A nova data e horário precisam estar no futuro.');
      return;
    }
    const minutes = duration.trim() === '' ? null : Number(duration);
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440)) {
      setRescheduleError('A duração deve ser de 5 a 1440 minutos.');
      return;
    }

    setRescheduleSaving(true);
    setRescheduleError('');
    try {
      if (rescheduleMode === 'reopen') await api.reopenEvento(rescheduling.eventoId, { date, time, duration: minutes });
      else await api.rescheduleEvento(rescheduling.eventoId, { date, time, duration: minutes });
      await loadEventos();
      toast.success(rescheduleMode === 'reopen' ? 'Evento reaberto' : 'Evento reagendado');
      setRescheduling(null);
    } catch (error) {
      setRescheduleError(error instanceof Error
        ? error.message
        : rescheduleMode === 'reopen' ? 'Não foi possível reabrir o evento.' : 'Não foi possível reagendar o evento.');
      // O evento pode ter começado enquanto o modal estava aberto
      await loadEventos();
    } finally {
      setRescheduleSaving(false);
    }
  };

  const runLifecycleAction = async (
    event: React.MouseEvent,
    eventItem: any,
    action: 'start' | 'finish',
  ) => {
    event.stopPropagation();
    if (busyId) return;

    const question = action === 'start'
      ? `Iniciar o evento "${eventItem.nome}" agora?`
      : `Encerrar o evento "${eventItem.nome}"?\n\nO jogo em andamento será parado e a recepção deixará de cadastrar participantes nele. Essa ação não pode ser desfeita.`;
    if (!(await confirmar(question, { titulo: action === 'start' ? 'Iniciar o evento' : 'Encerrar o evento', confirmar: action === 'start' ? 'Iniciar' : 'Encerrar', perigo: action !== 'start' }))) return;

    setBusyId(eventItem.eventoId);
    try {
      if (action === 'start') await api.startEvento(eventItem.eventoId);
      else await api.finishEvento(eventItem.eventoId);
      await loadEventos();
      toast.success(action === 'start' ? 'Evento iniciado' : 'Evento encerrado');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível concluir a ação');
      // O estado pode ter mudado no servidor (ex.: o evento começou sozinho); atualiza a lista.
      await loadEventos();
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-screen bg-dark text-white overflow-hidden">
        <AdminSidebar />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
            <p className="text-gray-400">Carregando eventos...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-dark text-white overflow-hidden">
      <AdminSidebar />

      <div className="flex-1 flex flex-col overflow-hidden">
        <BuffetTopBar subtitle="Eventos" />

        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <PageHeader
            title="Eventos"
            description="Gerencie todos os eventos do buffet"
            icon={<Calendar size={28} />}
            action={
              <Button variant="primary" onClick={() => navigate('/admin/events/new')}>
                <Plus size={16} className="mr-1.5" />
                Criar Evento
              </Button>
            }
          />

          {/* Filter Tabs */}
          <div className="flex gap-2">
            {tabs.map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`px-4 py-2 rounded-lg text-sm font-body font-semibold transition-colors duration-200 ${
                  activeTab === tab.key
                    ? 'bg-primary/20 text-primary'
                    : 'bg-surface text-gray-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Events Table */}
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border">
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Evento</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Data</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Horário</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Duração</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Status</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Checkpoints online</th>
                    <th className="pb-3 text-sm font-body font-semibold text-gray-400">Ações</th>
                   </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEvents.map(event => {
                    const status = toLifecycle(event.status);
                    const note = describeLifecycle(event, status);
                    const busy = busyId === event.eventoId;
                    return (
                    <tr
                      key={event.eventoId}
                      className="hover:bg-surface/50 transition-colors cursor-pointer"
                      onClick={() => handleSelectEvento(event.eventoId)}
                    >
                      <td className="py-3 pr-4">
                        <p className="text-sm font-semibold text-white">{event.nome}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-gray-400">
                          <User size={12} className="shrink-0" />
                          {event.nomeResponsavel
                            ? <span title="Contratante/responsável">{event.nomeResponsavel}</span>
                            : <span className="text-gray-600">Contratante não informado</span>}
                        </p>
                       </td>
                      <td className="py-3 pr-4">
                        <p className="text-sm text-gray-300">{formatEventDate(event.data)}</p>
                       </td>
                      <td className="py-3 pr-4">
                        <p className="text-sm text-gray-300">{event.hora ? String(event.hora).slice(0, 5) : '-'}</p>
                       </td>
                      <td className="py-3 pr-4">
                        <p className="text-sm text-gray-300">{formatDuration(event.duracao)}</p>
                       </td>
                      <td className="py-3 pr-4">
                        <Badge variant={statusBadgeVariant[status]}>
                          {statusLabel[status]}
                        </Badge>
                        {note && <p className="mt-1 text-xs text-gray-500">{note}</p>}
                       </td>
                      <td className="py-3 pr-4">
                        {checkpointsPorEvento[String(event.eventoId)] ? (
                          <p
                            className="font-mono text-sm"
                            title={`${checkpointsPorEvento[String(event.eventoId)].online} de ${checkpointsPorEvento[String(event.eventoId)].total} checkpoints com sinal nos últimos 3 minutos`}
                          >
                            <span className={checkpointsPorEvento[String(event.eventoId)].online > 0 ? 'text-emerald-400' : 'text-gray-500'}>
                              {checkpointsPorEvento[String(event.eventoId)].online}
                            </span>
                            <span className="text-gray-500"> / {checkpointsPorEvento[String(event.eventoId)].total}</span>
                          </p>
                        ) : <p className="text-sm text-gray-600" title="Nenhum checkpoint neste evento">—</p>}
                       </td>
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          {status === 'scheduled' && (
                            <Button
                              size="sm"
                              variant="success"
                              disabled={busy}
                              title="Iniciar o evento agora"
                              onClick={(e) => runLifecycleAction(e, event, 'start')}
                            >
                              <Play size={14} className="mr-1.5" />
                              {busy ? 'Iniciando...' : 'Iniciar'}
                            </Button>
                          )}
                          {status === 'scheduled' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="border border-border"
                              disabled={busy}
                              title="Mudar a data e o horário do evento"
                              onClick={(e) => openReschedule(e, event)}
                            >
                              <CalendarClock size={14} className="mr-1.5" />
                              Reagendar
                            </Button>
                          )}
                          {status === 'active' && (
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              title="Encerrar o evento"
                              onClick={(e) => runLifecycleAction(e, event, 'finish')}
                            >
                              <Square size={14} className="mr-1.5" />
                              {busy ? 'Encerrando...' : 'Encerrar'}
                            </Button>
                          )}
                          <button
                            className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-surface transition-colors"
                            title="Checkpoints usados no evento"
                            aria-label={`Checkpoints usados em ${event.nome}`}
                            onClick={(e) => abrirCheckpoints(e, event)}
                          >
                            <MapPin size={16} />
                          </button>
                          <button
                            className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-surface transition-colors"
                            title="Editar"
                            onClick={(e) => { e.stopPropagation(); navigate(`/admin/events/${event.eventoId}/edit`); }}
                          >
                            <Edit size={16} />
                          </button>
                          <button
                            className="p-1.5 rounded-lg text-gray-400 hover:text-danger hover:bg-surface transition-colors disabled:opacity-40 disabled:hover:text-gray-400 disabled:hover:bg-transparent disabled:cursor-not-allowed"
                            title={status === 'active' ? 'Encerre o evento antes de excluir' : 'Excluir'}
                            aria-label={`Excluir o evento ${event.nome}`}
                            disabled={busy || status === 'active'}
                            onClick={(e) => handleDelete(event, e)}
                          >
                            <Trash2 size={16} />
                          </button>
                          {status === 'finished' && (
                            <button
                              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface transition-colors"
                              title="Mais opções"
                              aria-label={`Mais opções de ${event.nome}`}
                              aria-haspopup="menu"
                              aria-expanded={menu?.id === event.eventoId}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (menu?.id === event.eventoId) { setMenu(null); return; }
                                const rect = e.currentTarget.getBoundingClientRect();
                                setMenu({ id: event.eventoId, top: rect.bottom + 4, right: window.innerWidth - rect.right });
                              }}
                            >
                              <MoreHorizontal size={16} />
                            </button>
                          )}
                        </div>
                       </td>
                    </tr>
                    );
                  })}
                  {filteredEvents.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-gray-500 text-sm">
                        Nenhum evento encontrado
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </main>
      </div>

      <Modal isOpen={verCheckpoints !== null} onClose={() => setVerCheckpoints(null)} title={`Checkpoints de ${verCheckpoints?.nome ?? ''}`} size="md">
        {checkpointsErro ? (
          <p className="text-sm text-danger">{checkpointsErro}</p>
        ) : checkpointsUsados === null ? (
          <p className="py-6 text-center text-sm text-gray-400">Carregando...</p>
        ) : checkpointsUsados.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-400">Nenhum checkpoint foi usado neste evento.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-gray-500">
              Os checkpoints são do buffet e ficam livres quando o evento termina. Esta lista mostra os que o evento usa agora e os que já passaram por ele.
            </p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {checkpointsUsados.map((cp) => (
                <li key={cp.checkpointId} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-primary/10 px-2 text-sm font-bold text-primary">{cp.numero ?? '-'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">{cp.nome || 'Checkpoint'}</p>
                    {cp.zona && <p className="truncate text-xs text-gray-500">{cp.zona}</p>}
                  </div>
                  <Badge variant={cp.noEvento ? 'success' : 'muted'}>{cp.noEvento ? 'No evento' : 'Já usado'}</Badge>
                </li>
              ))}
            </ul>
            <p className="text-xs text-gray-500">{checkpointsUsados.length} checkpoint(s)</p>
          </div>
        )}
      </Modal>

      <Modal isOpen={rescheduling !== null} onClose={closeReschedule} title={rescheduleMode === 'reopen' ? 'Reabrir evento' : 'Reagendar evento'} size="md">
        {rescheduling && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-surface/40 p-3">
              <p className="text-sm font-semibold text-white">{rescheduling.nome}</p>
              <p className="mt-0.5 text-xs text-gray-400">
                {rescheduleMode === 'reopen'
                  ? (describeLifecycle(rescheduling, 'finished') || 'Evento encerrado')
                  : <>Agendado para {formatEventDate(rescheduling.data)}{rescheduling.hora ? ` às ${String(rescheduling.hora).slice(0, 5)}` : ''}</>}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Nova data"
                type="date"
                min={todayISO()}
                value={rescheduleForm.date}
                onChange={e => { setRescheduleForm(prev => ({ ...prev, date: e.target.value })); setRescheduleError(''); }}
                required
              />
              <TimeInput
                label="Novo horário"
                value={rescheduleForm.time}
                onChange={time => { setRescheduleForm(prev => ({ ...prev, time })); setRescheduleError(''); }}
                required
              />
            </div>
            <Input
              label="Duração (minutos)"
              type="number"
              min={5}
              max={1440}
              value={rescheduleForm.duration}
              onChange={e => { setRescheduleForm(prev => ({ ...prev, duration: e.target.value })); setRescheduleError(''); }}
            />

            {rescheduleMode === 'reopen' && (
              <p className="text-xs text-gray-400">
                O evento volta a ficar <strong className="text-gray-200">Agendado</strong>. Participantes, times, checkpoints e jogos já cadastrados continuam nele.
              </p>
            )}
            <p className="text-xs text-gray-500">
              {rescheduling.autoInicio
                ? 'O evento vai iniciar automaticamente na nova data e horário.'
                : 'O evento continua com início manual: você inicia pelo botão Iniciar.'}
            </p>

            {rescheduleError && (
              <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
                {rescheduleError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" className="border border-border" onClick={closeReschedule} disabled={rescheduleSaving}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={submitReschedule} disabled={rescheduleSaving}>
                {rescheduleMode === 'reopen' ? <RotateCcw size={16} className="mr-1.5" /> : <CalendarClock size={16} className="mr-1.5" />}
                {rescheduleMode === 'reopen'
                  ? (rescheduleSaving ? 'Reabrindo...' : 'Reabrir evento')
                  : (rescheduleSaving ? 'Reagendando...' : 'Reagendar')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {menu && (() => {
        const target = events.find((item: any) => item.eventoId === menu.id);
        if (!target) return null;
        return (
          <div
            role="menu"
            aria-label="Mais opções do evento"
            className="fixed z-50 w-52 rounded-lg border border-border bg-card py-1 shadow-xl"
            style={{ top: menu.top, right: menu.right }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              role="menuitem"
              className="flex w-full items-center gap-2 px-4 py-2 text-sm text-gray-300 transition-colors hover:bg-surface hover:text-white"
              onClick={(e) => openReschedule(e, target, 'reopen')}
            >
              <RotateCcw size={14} />
              Reabrir evento
            </button>
          </div>
        );
      })()}
    </div>
  );
}
