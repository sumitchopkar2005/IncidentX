'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { toast } from 'sonner';
import { Clock, GripVertical, KanbanSquare, MapPin, Search, UserRound, Users } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { useSocket } from '@/components/socket-provider';
import { EmptyState, ErrorState, FilterBar, PageHeader, SeverityBadge, SlaBadge, UserAvatar } from '@/components/domain';
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  Field,
  Input,
  Select,
  Skeleton,
  Textarea,
  Tooltip,
} from '@/components/ui';
import { clientsApi, incidentsApi, usersApi } from '@/services';
import { useDebouncedValue, useNow } from '@/hooks/use-utils';
import { errorMessage } from '@/lib/api';
import {
  cn,
  countdownLabel,
  formatDate,
  formatMs,
  isManager,
  nextStatusesFor,
  SEVERITY_LABEL,
  SLA_CLASS,
  SLA_STATUS_LABEL,
  STATUS_LABEL,
  timeAgo,
} from '@/lib/utils';
import type { Incident, IncidentStatus, Role, Severity } from '@/types';

const COLUMNS: Array<{ status: IncidentStatus; accent: string }> = [
  { status: 'OPEN', accent: 'border-t-red-500' },
  { status: 'ACKNOWLEDGED', accent: 'border-t-blue-500' },
  { status: 'INVESTIGATING', accent: 'border-t-amber-500' },
  { status: 'RESOLVED', accent: 'border-t-emerald-500' },
  { status: 'CLOSED', accent: 'border-t-slate-400' },
];

const EMPTY_TEXT: Record<IncidentStatus, string> = {
  OPEN: 'Drop an open incident here',
  ACKNOWLEDGED: 'No acknowledged incidents',
  INVESTIGATING: 'No active investigations',
  RESOLVED: 'No resolved incidents awaiting closure',
  CLOSED: 'No closed incidents',
};

interface BoardFilters {
  clientId: string;
  severity: string;
  assigneeId: string;
  search: string;
  status: string;
  slaStatus: string;
}

function BoardCard({
  incident,
  now,
  role,
  userId,
  dragging,
  onMove,
}: {
  incident: Incident;
  now: number;
  role: Role;
  userId: string;
  dragging?: boolean;
  onMove: (incident: Incident, target: IncidentStatus) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const isClosed = incident.status === 'CLOSED';
  const isOwner = incident.assigneeId === userId;
  const canDrag = !isClosed && (isManager(role) || isOwner);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: incident.id,
    data: { incident },
    disabled: !canDrag,
  });
  const nextOptions = nextStatusesFor(incident.status).filter((status) => role !== 'ANALYST' || status !== 'CLOSED');
  const moveDisabled = !canDrag || nextOptions.length === 0 || !incident.assigneeId;

  const transformStyle = transform
    ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
    : undefined;

  const ackRemaining = countdownLabel(incident.ackDueAt, now);
  const resolveRemaining = countdownLabel(incident.resolveDueAt, now);
  const systems = incident.systems.map((entry) => entry.system.name);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: transformStyle, zIndex: isDragging || dragging ? 30 : undefined }}
      {...attributes}
      {...listeners}
      data-testid={`board-card-${incident.number}`}
      className={cn(
        'group relative rounded-md border border-border bg-card p-3 shadow-panel transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        canDrag ? 'cursor-grab active:cursor-grabbing hover:border-slate-300 dark:hover:border-slate-600' : 'cursor-default',
        isDragging && 'rotate-[0.5deg] opacity-70 shadow-overlay',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {canDrag ? <GripVertical className="size-3.5 shrink-0 text-muted-foreground/50" aria-hidden /> : null}
          <Link
            href={`/incidents/${incident.id}`}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            className="font-mono text-[11px] font-semibold text-primary hover:underline"
          >
            {incident.number}
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <SeverityBadge severity={incident.severity} />
        </div>
      </div>

      <Link
        href={`/incidents/${incident.id}`}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        className="mt-1.5 block text-[13px] font-semibold leading-snug text-foreground hover:text-primary"
      >
        {incident.title}
      </Link>
      <p className="mt-1 text-2xs text-muted-foreground">{incident.client.name}</p>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {incident.assignee ? (
          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
            <UserAvatar name={incident.assignee.name} role={incident.assignee.role} size="sm" className="size-5 text-[9px]" />
            <span className="max-w-[120px] truncate">{incident.assignee.name}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-2xs font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
            <UserRound className="size-3" /> Unassigned
          </span>
        )}
        {incident.systems.length > 0 ? (
          <Tooltip content={systems.join(', ')}>
            <span className="inline-flex max-w-full items-center gap-1 text-2xs text-muted-foreground">
              <MapPin className="size-3 shrink-0" />
              <span className="truncate">{systems.slice(0, 2).join(', ')}{systems.length > 2 ? ` +${systems.length - 2}` : ''}</span>
            </span>
          </Tooltip>
        ) : null}
      </div>

      <div className="mt-2.5 space-y-1 rounded-md border border-border/80 bg-muted/40 p-2">
        <div className="flex items-center justify-between gap-2 text-2xs">
          <span className="text-muted-foreground">Ack SLA</span>
          {incident.sla.ack.completed ? (
            <span className={cn('font-semibold', SLA_CLASS[incident.sla.ack.status])}>
              {incident.sla.ack.status === 'MET' ? 'Met' : 'Missed'} · {formatDate(incident.acknowledgedAt)}
            </span>
          ) : (
            <span className={cn('font-semibold tabular-nums', ackRemaining.overdue ? 'text-red-600 dark:text-red-400' : incident.sla.ack.nearBreach ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400')}>
              {incident.sla.ack.breached && !ackRemaining.overdue ? 'Breached' : ackRemaining.text}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 text-2xs">
          <span className="text-muted-foreground">Resolve SLA</span>
          {incident.sla.resolve.completed ? (
            <span className={cn('font-semibold', SLA_CLASS[incident.sla.resolve.status])}>
              {incident.sla.resolve.status === 'MET' ? 'Met' : 'Missed'} · {formatDate(incident.resolvedAt)}
            </span>
          ) : (
            <span className={cn('font-semibold tabular-nums', resolveRemaining.overdue ? 'text-red-600 dark:text-red-400' : incident.sla.resolve.nearBreach ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400')}>
              {incident.sla.resolve.breached && !resolveRemaining.overdue ? 'Breached' : resolveRemaining.text}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Clock className="size-2.5" /> Age {formatMs(now - new Date(incident.createdAt).getTime())}</span>
          <SlaBadge status={incident.sla.status} />
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="truncate text-[10px] text-muted-foreground">Updated {timeAgo(incident.updatedAt)}</span>
        {!isClosed && nextOptions.length > 0 ? (
          <Select
            aria-label={`Move ${incident.number} to another status`}
            className="h-7 w-[118px] shrink-0 px-2 pr-6 text-[11px]"
            value={choosing ? '__choose__' : ''}
            disabled={moveDisabled}
            title={!incident.assigneeId ? 'Assign an owner before progressing this incident' : undefined}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => {
              const target = event.target.value as IncidentStatus;
              setChoosing(false);
              if (target) onMove(incident, target);
            }}
          >
            <option value="">{choosing ? 'Choose status…' : 'Move to…'}</option>
            {nextOptions.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
          </Select>
        ) : isClosed ? (
          <Link href={`/incidents/${incident.id}`} onClick={(event) => event.stopPropagation()} className="text-[11px] font-medium text-primary hover:underline">View record</Link>
        ) : null}
      </div>
      {!incident.assigneeId && !isClosed ? (
        <p className="mt-1.5 text-[10px] text-amber-700 dark:text-amber-400">Assign an owner before acknowledgement.</p>
      ) : null}
    </div>
  );
}

function BoardColumn({
  status,
  accent,
  count,
  filteredOut,
  children,
}: {
  status: IncidentStatus;
  accent: string;
  count: number;
  filteredOut: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      aria-label={`${STATUS_LABEL[status]} column`}
      data-testid={`board-column-${status}`}
      className={cn(
        'flex w-[286px] shrink-0 flex-col rounded-lg border border-t-2 border-border bg-muted/35 transition-colors xl:w-auto xl:min-w-0 xl:flex-1',
        accent,
        isOver && 'border-primary/60 bg-blue-50/60 ring-1 ring-primary/30 dark:bg-blue-950/20',
      )}
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-foreground">{STATUS_LABEL[status]}</h2>
        <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{count}</span>
      </header>
      <div className="scrollbar-thin flex max-h-[calc(100vh-310px)] min-h-[360px] flex-1 flex-col gap-2.5 overflow-y-auto px-2.5 pb-3">
        {count === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border px-3 py-8 text-center text-2xs text-muted-foreground">
            {filteredOut ? 'Hidden by the status filter' : EMPTY_TEXT[status]}
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

export default function BoardPage() {
  const { user } = useAuth();
  const role = user!.role;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { joinBoard, leaveBoard, presence, connected } = useSocket();
  const now = useNow(1000);

  const [filters, setFilters] = useState<BoardFilters>({ clientId: '', severity: '', assigneeId: '', search: '', status: '', slaStatus: '' });
  const debouncedSearch = useDebouncedValue(filters.search, 300);

  useEffect(() => {
    joinBoard();
    return () => leaveBoard();
  }, [joinBoard, leaveBoard]);

  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const assignableQuery = useQuery({
    queryKey: ['users', 'assignable', filters.clientId],
    queryFn: async () => (await usersApi.assignable(filters.clientId)).data,
    enabled: Boolean(filters.clientId),
  });

  const params = useMemo(
    () => ({
      clientId: filters.clientId || undefined,
      severity: filters.severity || undefined,
      assigneeId: filters.assigneeId || undefined,
      search: debouncedSearch.trim() || undefined,
      slaStatus: filters.slaStatus || undefined,
      pageSize: 100,
      page: 1,
    }),
    [filters.clientId, filters.severity, filters.assigneeId, debouncedSearch, filters.slaStatus],
  );
  const boardKey = useMemo(() => ['incidents', 'board', params] as const, [params]);
  const boardQuery = useQuery({
    queryKey: boardKey,
    queryFn: async () => (await incidentsApi.list(params)).data,
    refetchInterval: connected ? false : 15_000,
  });
  const incidents = useMemo(() => boardQuery.data ?? [], [boardQuery.data]);

  // Owner choices come from assignable users for the chosen client, or from currently loaded assignees.
  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    if (filters.clientId && assignableQuery.data) {
      assignableQuery.data.forEach((entry) => map.set(entry.id, `${entry.name} (${entry.role === 'ADMIN' ? 'Admin' : entry.role === 'SOC_MANAGER' ? 'Manager' : 'Analyst'})`));
    } else {
      incidents.forEach((incident) => {
        if (incident.assignee) map.set(incident.assignee.id, incident.assignee.name);
      });
    }
    return [...map.entries()];
  }, [filters.clientId, assignableQuery.data, incidents]);

  const updateBoardCache = (updater: (current: Incident[] | undefined) => Incident[] | undefined) => {
    queryClient.setQueryData<Incident[]>(boardKey, updater);
  };

  const statusMutation = useMutation({
    mutationFn: (vars: { incident: Incident; status: IncidentStatus; resolutionSummary?: string; rootCause?: string; preventiveActions?: string }) =>
      incidentsApi.setStatus(vars.incident.id, {
        status: vars.status,
        version: vars.incident.version,
        ...(vars.resolutionSummary !== undefined ? { resolutionSummary: vars.resolutionSummary } : {}),
        ...(vars.rootCause !== undefined ? { rootCause: vars.rootCause || null } : {}),
        ...(vars.preventiveActions !== undefined ? { preventiveActions: vars.preventiveActions || null } : {}),
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: boardKey });
      // The board query stores the Incident[] array directly (not an envelope).
      const previous = queryClient.getQueryData<Incident[]>(boardKey);
      const nowIso = new Date().toISOString();
      updateBoardCache((current) => {
        if (!current) return current;
        return current.map((item) =>
          item.id === vars.incident.id
            ? {
                ...item,
                status: vars.status,
                acknowledgedAt: vars.status === 'ACKNOWLEDGED' ? nowIso : item.acknowledgedAt,
                resolvedAt: vars.status === 'RESOLVED' ? nowIso : item.resolvedAt,
                closedAt: vars.status === 'CLOSED' ? nowIso : item.closedAt,
                resolutionSummary: vars.resolutionSummary ?? item.resolutionSummary,
              }
            : item,
        );
      });
      return { previous };
    },
    onError: (error, vars, context) => {
      if (context?.previous) queryClient.setQueryData(boardKey, context.previous);
      toast.error(`Could not move ${vars.incident.number}`, { description: errorMessage(error) });
    },
    onSuccess: (result, vars) => {
      toast.success(`${vars.incident.number} moved to ${STATUS_LABEL[vars.status]}`, { description: result.data.title });
    },
    onSettled: (_data, _error, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['incident', vars.incident.id] });
      void queryClient.invalidateQueries({ queryKey: ['timeline', vars.incident.id] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['reports'] });
    },
  });

  const [resolveTarget, setResolveTarget] = useState<Incident | null>(null);
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [preventiveActions, setPreventiveActions] = useState('');
  const [resolveError, setResolveError] = useState<string | null>(null);

  const openResolveDialog = (incident: Incident) => {
    setResolveTarget(incident);
    setResolutionSummary(incident.resolutionSummary ?? '');
    setRootCause(incident.rootCause ?? '');
    setPreventiveActions(incident.preventiveActions ?? '');
    setResolveError(null);
  };

  const requestMove = (incident: Incident, target: IncidentStatus) => {
    if (target === incident.status) return;
    if (!nextStatusesFor(incident.status).includes(target)) {
      toast.info('Incidents move one stage at a time', { description: `From ${STATUS_LABEL[incident.status]}, the next valid status is ${nextStatusesFor(incident.status).map((s) => STATUS_LABEL[s]).join(', ')}.` });
      return;
    }
    if (target === 'CLOSED' && role === 'ANALYST') {
      toast.error('Only a manager or administrator can close an incident.');
      return;
    }
    if (!incident.assigneeId) {
      toast.error('Assign an owner first', { description: 'An incident needs an authorized owner before it can progress.' });
      return;
    }
    if (role === 'ANALYST' && incident.assigneeId !== user!.id) {
      toast.error('Only the assigned analyst can progress this incident.');
      return;
    }
    if (target === 'RESOLVED') {
      openResolveDialog(incident);
      return;
    }
    statusMutation.mutate({ incident, status: target });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    const incident = incidents.find((item) => item.id === active.id);
    const target = over.id as IncidentStatus;
    if (!incident || !COLUMNS.some((column) => column.status === target)) return;
    if (target === incident.status) return;
    requestMove(incident, target);
  };

  const submitResolve = () => {
    if (!resolveTarget) return;
    if (resolutionSummary.trim().length < 10) {
      setResolveError('Enter a resolution summary of at least 10 characters.');
      return;
    }
    setResolveError(null);
    statusMutation.mutate(
      { incident: resolveTarget, status: 'RESOLVED', resolutionSummary: resolutionSummary.trim(), rootCause: rootCause.trim(), preventiveActions: preventiveActions.trim() },
      { onSuccess: () => setResolveTarget(null) },
    );
  };

  const setFilter = (key: keyof BoardFilters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value, ...(key === 'clientId' ? { assigneeId: '' } : {}) }));
  };
  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const clearFilters = () => setFilters({ clientId: '', severity: '', assigneeId: '', search: '', status: '', slaStatus: '' });
  const viewers = presence?.boardViewers ?? [];

  return (
    <div>
      <PageHeader title="Live Incident Board" description="Drag cards between columns or use the accessible “Move to” control. Status changes are validated by the backend and synced to every authorized session.">
        <Button asChild size="sm"><Link href="/incidents/new">New incident</Link></Button>
      </PageHeader>

      <Card className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-muted-foreground" />
          <span className="text-xs font-semibold">Viewing board</span>
          <div className="flex -space-x-1.5">
            {viewers.map((viewer) => (
              <Tooltip key={viewer.userId} content={`${viewer.name}${viewer.userId === user!.id ? ' (you)' : ''}`}>
                <span><UserAvatar name={viewer.name} role={viewer.role} size="sm" className="ring-2 ring-card" /></span>
              </Tooltip>
            ))}
            {viewers.length === 0 ? <span className="text-2xs text-muted-foreground">No active viewers</span> : null}
          </div>
          <span className="text-2xs text-muted-foreground" data-testid="board-viewer-count">
            {presence?.boardViewerCount ?? 0} viewing · {presence?.onlineCount ?? 0} online
          </span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
          <span>{incidents.length} incident{incidents.length === 1 ? '' : 's'} loaded</span>
          {!connected ? <span className="font-medium text-red-600 dark:text-red-400">Live updates paused — reconnecting</span> : null}
        </div>
      </Card>

      <FilterBar>
        <div className="min-w-[160px] flex-1 sm:max-w-[220px]">
          <label htmlFor="board-search" className="mb-1 block text-2xs font-medium text-muted-foreground">Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input id="board-search" value={filters.search} onChange={(e) => setFilter('search', e.target.value)} placeholder="ID, title, category…" className="pl-8" />
          </div>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-40">
          <label htmlFor="board-client" className="mb-1 block text-2xs font-medium text-muted-foreground">Client</label>
          <Select id="board-client" value={filters.clientId} onChange={(e) => setFilter('clientId', e.target.value)}>
            <option value="">All clients</option>
            {clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-32">
          <label htmlFor="board-severity" className="mb-1 block text-2xs font-medium text-muted-foreground">Severity</label>
          <Select id="board-severity" value={filters.severity} onChange={(e) => setFilter('severity', e.target.value)}>
            <option value="">All</option>
            {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-44">
          <label htmlFor="board-owner" className="mb-1 block text-2xs font-medium text-muted-foreground">Owner</label>
          <Select id="board-owner" value={filters.assigneeId} onChange={(e) => setFilter('assigneeId', e.target.value)}>
            <option value="">All owners</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            {ownerOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="board-status" className="mb-1 block text-2xs font-medium text-muted-foreground">Status</label>
          <Select id="board-status" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All stages</option>
            {COLUMNS.map((column) => <option key={column.status} value={column.status}>{STATUS_LABEL[column.status]}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="board-sla" className="mb-1 block text-2xs font-medium text-muted-foreground">SLA status</label>
          <Select id="board-sla" value={filters.slaStatus} onChange={(e) => setFilter('slaStatus', e.target.value)}>
            <option value="">Any SLA state</option>
            {Object.entries(SLA_STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
        {activeFilterCount > 0 ? <Button variant="ghost" size="sm" onClick={clearFilters}>Clear ({activeFilterCount})</Button> : null}
      </FilterBar>

      {boardQuery.isError ? (
        <ErrorState message={errorMessage(boardQuery.error)} onRetry={() => void boardQuery.refetch()} />
      ) : boardQuery.isLoading ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {COLUMNS.map((column) => (
            <div key={column.status} className="w-[286px] shrink-0 rounded-lg border border-border bg-muted/30 p-3 xl:flex-1">
              <Skeleton className="mb-3 h-4 w-28" />
              <div className="space-y-2.5"><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div>
            </div>
          ))}
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
          <div className="scrollbar-thin flex gap-3 overflow-x-auto pb-3 xl:overflow-x-visible">
            {COLUMNS.map((column) => {
              const columnItems = incidents.filter((incident) => incident.status === column.status && (!filters.status || filters.status === column.status));
              return (
                <BoardColumn key={column.status} status={column.status} accent={column.accent} count={columnItems.length} filteredOut={Boolean(filters.status) && filters.status !== column.status}>
                  {columnItems.map((incident) => (
                    <BoardCard key={incident.id} incident={incident} now={now} role={role} userId={user!.id} onMove={requestMove} />
                  ))}
                </BoardColumn>
              );
            })}
          </div>
        </DndContext>
      )}

      {!boardQuery.isLoading && !boardQuery.isError && incidents.length === 0 ? (
        <Card className="mt-3">
          <EmptyState
            icon={KanbanSquare}
            title={activeFilterCount > 0 ? 'No incidents match these filters' : 'The board is empty'}
            description={activeFilterCount > 0 ? 'Clear or adjust the filters to see more incidents on the live board.' : 'Create an incident or send an authenticated webhook alert to see it here in real time.'}
            action={<div className="flex gap-2"><Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button><Button size="sm" onClick={() => router.push('/incidents/new')}>New incident</Button></div>}
          />
        </Card>
      ) : null}

      <Dialog open={Boolean(resolveTarget)} onOpenChange={(open) => { if (!open && !statusMutation.isPending) setResolveTarget(null); }}>
        <DialogContent title={`Resolve ${resolveTarget?.number ?? ''}`} description="Resolution requires a meaningful summary. A post-incident report is generated automatically when you confirm.">
          <div className="space-y-3.5">
            <Field label="Resolution summary" htmlFor="board-resolution" required error={resolveError ?? undefined} hint="What was done to restore the service or contain the incident? Minimum 10 characters.">
              <Textarea id="board-resolution" value={resolutionSummary} onChange={(e) => setResolutionSummary(e.target.value)} rows={4} placeholder="Describe the actions taken and the verified outcome…" />
            </Field>
            <Field label="Root cause (optional)" htmlFor="board-root-cause" hint="Leave blank if not yet established; reports will show “Not recorded”.">
              <Textarea id="board-root-cause" value={rootCause} onChange={(e) => setRootCause(e.target.value)} rows={2} placeholder="Confirmed root cause…" />
            </Field>
            <Field label="Preventive actions (optional)" htmlFor="board-preventive">
              <Textarea id="board-preventive" value={preventiveActions} onChange={(e) => setPreventiveActions(e.target.value)} rows={2} placeholder="Follow-up actions to prevent recurrence…" />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setResolveTarget(null)} disabled={statusMutation.isPending}>Cancel</Button>
              <Button variant="success" onClick={submitResolve} disabled={statusMutation.isPending}>{statusMutation.isPending ? 'Resolving…' : 'Resolve incident'}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
