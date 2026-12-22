'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, PageHeader, SeverityBadge, SlaBadge, StatusBadge, UserAvatar } from '@/components/domain';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
import { useNow } from '@/hooks/use-utils';
import { errorMessage } from '@/lib/api';
import {
  countdownLabel,
  downloadUrl,
  eventLabel,
  formatBytes,
  formatDate,
  formatDuration,
  formatMs,
  isManager,
  nextStatusesFor,
  ROLE_LABEL,
  SEVERITY_LABEL,
  SLA_CLASS,
  STATUS_LABEL,
  timeAgo,
  cn,
} from '@/lib/utils';
import type { Incident, IncidentStatus, TimelineEvent } from '@/types';

const NEXT_ACTION_LABEL: Record<string, string> = {
  ACKNOWLEDGED: 'Acknowledge incident',
  INVESTIGATING: 'Start investigation',
  RESOLVED: 'Resolve incident',
  CLOSED: 'Close incident',
};

const PREVIEWABLE = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain|text\/csv)$/;

export default function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const role = user!.role;
  const manager = isManager(role);
  const queryClient = useQueryClient();
  const now = useNow(1000);

  const incidentQuery = useQuery({ queryKey: ['incident', id], queryFn: async () => (await incidentsApi.get(id)).data });
  const timelineQuery = useQuery({ queryKey: ['timeline', id], queryFn: async () => (await incidentsApi.timeline(id)).data });
  const incident = incidentQuery.data;

  const assignableQuery = useQuery({
    queryKey: ['users', 'assignable', incident?.clientId],
    queryFn: async () => (await usersApi.assignable(incident!.clientId)).data,
    enabled: Boolean(incident?.clientId),
  });
  const systemsQuery = useQuery({
    queryKey: ['systems', incident?.clientId],
    queryFn: async () => (await clientsApi.systems(incident!.clientId)).data,
    enabled: Boolean(incident?.clientId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['incident', id] });
    void queryClient.invalidateQueries({ queryKey: ['timeline', id] });
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  const [resolveOpen, setResolveOpen] = useState(false);
  const [summary, setSummary] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [preventiveActions, setPreventiveActions] = useState('');
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [note, setNote] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const statusMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => incidentsApi.setStatus(id, body),
    onSuccess: (result) => {
      toast.success(`Incident is now ${STATUS_LABEL[result.data.status]}`);
      setResolveOpen(false);
      setCloseOpen(false);
      invalidate();
    },
    onError: (error) => toast.error('Status could not be changed', { description: errorMessage(error) }),
  });

  const assignMutation = useMutation({
    mutationFn: (assigneeId: string | null) => incidentsApi.assign(id, { assigneeId, version: incident?.version }),
    onSuccess: (result) => {
      toast.success(result.data.assignee ? `Assigned to ${result.data.assignee.name}` : 'Incident unassigned');
      invalidate();
    },
    onError: (error) => toast.error('Assignment failed', { description: errorMessage(error) }),
  });

  const noteMutation = useMutation({
    mutationFn: (message: string) => incidentsApi.addNote(id, message),
    onSuccess: () => {
      setNote('');
      toast.success('Investigation note added');
      void queryClient.invalidateQueries({ queryKey: ['timeline', id] });
      void queryClient.invalidateQueries({ queryKey: ['incident', id] });
    },
    onError: (error) => toast.error('Note could not be added', { description: errorMessage(error) }),
  });

  const reportMutation = useMutation({
    mutationFn: () => incidentsApi.regenerateReport(id),
    onSuccess: (result) => {
      toast.success(`Report version ${result.data.version} generated`);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['reports', 'incident', id] });
    },
    onError: (error) => toast.error('Report generation failed', { description: errorMessage(error) }),
  });

  const editMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => incidentsApi.update(id, { ...body, version: incident?.version }),
    onSuccess: () => {
      toast.success('Incident updated');
      setEditOpen(false);
      invalidate();
    },
    onError: (error) => toast.error('Update failed', { description: errorMessage(error) }),
  });

  // Draft state for edit dialog.
  const [draft, setDraft] = useState({
    title: '',
    description: '',
    category: '',
    impact: '',
    severity: 'MEDIUM' as Incident['severity'],
    affectedSystemIds: [] as string[],
    rootCause: '',
    preventiveActions: '',
    resolutionSummary: '',
  });

  useEffect(() => {
    if (!editOpen || !incident) return;
    setDraft({
      title: incident.title,
      description: incident.description,
      category: incident.category,
      impact: incident.impact ?? '',
      severity: incident.severity,
      affectedSystemIds: incident.systems.map((entry) => entry.system.id),
      rootCause: incident.rootCause ?? '',
      preventiveActions: incident.preventiveActions ?? '',
      resolutionSummary: incident.resolutionSummary ?? '',
    });
  }, [editOpen, incident]);

  const openResolve = () => {
    if (!incident) return;
    setSummary(incident.resolutionSummary ?? '');
    setRootCause(incident.rootCause ?? '');
    setPreventiveActions(incident.preventiveActions ?? '');
    setResolveError(null);
    setResolveOpen(true);
  };

  const submitResolve = () => {
    if (summary.trim().length < 10) {
      setResolveError('Enter a resolution summary of at least 10 characters.');
      return;
    }
    statusMutation.mutate({ status: 'RESOLVED', resolutionSummary: summary.trim(), rootCause: rootCause.trim() || null, preventiveActions: preventiveActions.trim() || null, version: incident?.version });
  };

  const onUpload = async (file: File | undefined) => {
    if (!file || !incident) return;
    setUploadError(null);
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File exceeds the 10 MB limit.');
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      await incidentsApi.uploadAttachment(incident.id, formData);
      toast.success(`${file.name} attached`);
      void queryClient.invalidateQueries({ queryKey: ['incident', id] });
      void queryClient.invalidateQueries({ queryKey: ['timeline', id] });
    } catch (error) {
      setUploadError(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  const submitEdit = () => {
    if (!incident) return;
    const payload: Record<string, unknown> = {};
    const resolvedOrClosed = incident.status === 'RESOLVED' || incident.status === 'CLOSED';
    if (!resolvedOrClosed) {
      payload.title = draft.title.trim();
      payload.description = draft.description.trim();
      payload.category = draft.category.trim();
      payload.impact = draft.impact.trim() || null;
      if (manager) payload.severity = draft.severity;
      payload.affectedSystemIds = draft.affectedSystemIds;
    }
    payload.rootCause = draft.rootCause.trim() || null;
    payload.preventiveActions = draft.preventiveActions.trim() || null;
    if (incident.status === 'RESOLVED' || incident.status === 'CLOSED') payload.resolutionSummary = draft.resolutionSummary.trim() || null;
    editMutation.mutate(payload);
  };

  if (incidentQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-96 lg:col-span-2" /><Skeleton className="h-96" /></div>
      </div>
    );
  }
  if (incidentQuery.isError || !incident) {
    return <ErrorState message={errorMessage(incidentQuery.error)} onRetry={() => void incidentQuery.refetch()} />;
  }

  const isOwner = incident.assigneeId === user!.id;
  const canProgress = manager || isOwner;
  const next = nextStatusesFor(incident.status);
  const canEdit = incident.status !== 'CLOSED' && canProgress;
  const timeline = timelineQuery.data ?? [];
  const ackRemaining = countdownLabel(incident.ackDueAt, now);
  const resolveRemaining = countdownLabel(incident.resolveDueAt, now);
  const latestReport = incident.reports[0];

  const timerRow = (label: string, timer: typeof incident.sla.ack, dueAt: string, remaining: ReturnType<typeof countdownLabel>, completedAt: string | null) => (
    <div className="rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">{label} SLA</span>
        <SlaBadge status={timer.status} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div>
          <p className="text-2xs text-muted-foreground">Deadline</p>
          <p className="text-xs font-medium">{formatDate(dueAt)}</p>
        </div>
        {timer.completed ? (
          <p className={cn('text-xs font-semibold', SLA_CLASS[timer.status])}>
            {timer.status === 'MET' ? 'Met' : 'Missed'} · {formatDate(completedAt)}
          </p>
        ) : (
          <p className={cn('text-xs font-semibold tabular-nums', remaining.overdue || timer.breached ? 'text-red-600 dark:text-red-400' : timer.nearBreach ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400')}>
            {timer.breached && !remaining.overdue ? 'Breached' : remaining.text}
          </p>
        )}
      </div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(timer.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} SLA elapsed`}>
        <div className={cn('h-full rounded-full', timer.breached ? 'bg-red-500' : timer.completed ? 'bg-emerald-500' : timer.nearBreach ? 'bg-amber-500' : 'bg-blue-500')} style={{ width: `${Math.max(2, Math.round((timer.completed ? 1 : timer.progress) * 100))}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-[10px] text-muted-foreground">
        <span>Warning at 80%: {formatDate(timer.warningAt)}</span>
        <span>{incident.ackSlaMinutes ? '' : ''}{label === 'Acknowledgement' ? incident.ackSlaMinutes : incident.resolveSlaMinutes} min policy</span>
      </div>
      {timer.breachAt ? <p className="mt-1 text-[10px] font-medium text-red-600 dark:text-red-400">Breach recorded {formatDate(timer.breachAt)}</p> : null}
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2"><Link href="/incidents"><ArrowLeft /> Incidents</Link></Button>
        <span className="text-xs text-muted-foreground">/</span>
        <span className="font-mono text-xs font-semibold">{incident.number}</span>
      </div>

      <PageHeader title={incident.title} description={`${incident.client.name} · ${incident.category} · Created ${formatDate(incident.createdAt)} by ${incident.createdBy?.name ?? (incident.source === 'WEBHOOK' ? 'webhook integration' : 'System')}`}>
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={incident.severity} />
          <StatusBadge status={incident.status} />
          <SlaBadge status={incident.sla.status} />
        </div>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
        <span className="mr-1 text-xs font-semibold">Actions</span>
        {incident.status === 'CLOSED' ? (
          <span className="text-xs text-muted-foreground">This incident is closed and its record is final.</span>
        ) : next.length === 0 ? null : (
          next.map((target: IncidentStatus) => {
            const forbiddenClose = target === 'CLOSED' && !manager;
            const forbiddenAnalyst = role === 'ANALYST' && !isOwner;
            const noOwner = !incident.assigneeId;
            const disabled = forbiddenClose || forbiddenAnalyst || noOwner || statusMutation.isPending;
            const reason = forbiddenClose ? 'Only managers and administrators can close incidents.' : forbiddenAnalyst ? 'Only the assigned analyst can progress this incident.' : noOwner ? 'Assign an owner before acknowledging or progressing this incident.' : '';
            return (
              <Tooltip key={target} content={reason || NEXT_ACTION_LABEL[target]}>
                <span>
                  <Button
                    size="sm"
                    variant={target === 'RESOLVED' ? 'success' : target === 'CLOSED' ? 'outline' : 'default'}
                    disabled={disabled}
                    onClick={() => {
                      if (target === 'RESOLVED') openResolve();
                      else if (target === 'CLOSED') setCloseOpen(true);
                      else statusMutation.mutate({ status: target, version: incident.version });
                    }}
                  >
                    {statusMutation.isPending ? <Loader2 className="animate-spin" /> : target === 'ACKNOWLEDGED' ? <CheckCircle2 /> : target === 'RESOLVED' ? <ShieldCheck /> : <Clock />}
                    {NEXT_ACTION_LABEL[target]}
                  </Button>
                </span>
              </Tooltip>
            );
          })
        )}
        {canEdit ? <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>Edit details</Button> : null}
        {latestReport ? (
          <Button asChild size="sm" variant="outline"><Link href={`/incidents/${id}/report`}><FileText /> View report (v{latestReport.version})</Link></Button>
        ) : null}
        <span className="ml-auto text-2xs text-muted-foreground">Version {incident.version} · Updated {timeAgo(incident.updatedAt)}</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader><CardTitle>Incident summary</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div>
                <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Description</h3>
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6">{incident.description}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Business impact</h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6">{incident.impact || <span className="text-muted-foreground">Not recorded</span>}</p>
                </div>
                <div>
                  <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Affected systems</h3>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {incident.systems.length ? incident.systems.map(({ system }) => (
                      <span key={system.id} className="inline-flex items-center gap-1 rounded border border-border bg-muted/50 px-2 py-0.5 text-xs">
                        {system.name}{!system.active ? ' (inactive)' : ''}
                      </span>
                    )) : <span className="text-sm text-muted-foreground">No systems linked</span>}
                  </div>
                </div>
              </div>
              <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
                <div><h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Root cause</h3><p className="mt-1.5 whitespace-pre-wrap text-xs leading-5">{incident.rootCause || <span className="text-muted-foreground">Not recorded</span>}</p></div>
                <div><h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Resolution summary</h3><p className="mt-1.5 whitespace-pre-wrap text-xs leading-5">{incident.resolutionSummary || <span className="text-muted-foreground">Not recorded</span>}</p></div>
                <div><h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Preventive actions</h3><p className="mt-1.5 whitespace-pre-wrap text-xs leading-5">{incident.preventiveActions || <span className="text-muted-foreground">Not recorded</span>}</p></div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Notes &amp; attachments</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">Collaborate on the investigation. All notes and files are attributed and logged in the timeline.</p>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {incident.status === 'CLOSED' ? (
                <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Closed incidents are read-only. Existing notes and attachments remain available.</p>
              ) : (
                <>
                  <div>
                    <label htmlFor="new-note" className="mb-1.5 block text-xs font-medium">Add investigation note</label>
                    <Textarea id="new-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Record findings, hypotheses, actions taken, or a request for information…" maxLength={5000} />
                    <div className="mt-2 flex justify-end">
                      <Button size="sm" disabled={note.trim().length === 0 || noteMutation.isPending} onClick={() => noteMutation.mutate(note.trim())}>
                        {noteMutation.isPending ? <Loader2 className="animate-spin" /> : <Send />} Add note
                      </Button>
                    </div>
                  </div>
                  <div className="border-t border-border pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium">Upload attachment</p>
                        <p className="text-2xs text-muted-foreground">PNG, JPG, WEBP, GIF, PDF, TXT, LOG, or CSV · maximum 10 MB</p>
                      </div>
                      <label className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium hover:bg-muted', uploading && 'pointer-events-none opacity-60')}>
                        {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                        {uploading ? 'Uploading…' : 'Choose file'}
                        <input type="file" className="sr-only" accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.log,.csv" onChange={(e) => { void onUpload(e.target.files?.[0]); e.target.value = ''; }} disabled={uploading} aria-label="Upload attachment" />
                      </label>
                    </div>
                    {uploadError ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{uploadError}</p> : null}
                  </div>
                </>
              )}

              <div className="border-t border-border pt-4">
                <p className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Attachments ({incident.attachments.length})</p>
                {incident.attachments.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No attachments have been uploaded.</p>
                ) : (
                  <ul className="space-y-2">
                    {incident.attachments.map((attachment) => (
                      <li key={attachment.id} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-2.5">
                        {attachment.mimeType.startsWith('image/') ? (
                          <a href={downloadUrl(id, attachment.id, true)} target="_blank" rel="noreferrer" className="shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={downloadUrl(id, attachment.id, true)} alt={attachment.originalName} className="h-11 w-16 rounded border border-border object-cover" />
                          </a>
                        ) : (
                          <span className="flex size-10 shrink-0 items-center justify-center rounded border border-border bg-muted text-muted-foreground"><Paperclip className="size-4" /></span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold">{attachment.originalName}</p>
                          <p className="mt-0.5 text-2xs text-muted-foreground">{formatBytes(attachment.size)} · {attachment.mimeType} · {attachment.uploadedByName} · {formatDate(attachment.createdAt)}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {PREVIEWABLE.test(attachment.mimeType) ? (
                            <Button asChild variant="outline" size="sm"><a href={downloadUrl(id, attachment.id, true)} target="_blank" rel="noreferrer"><ExternalLink /> Preview</a></Button>
                          ) : null}
                          <Button asChild variant="ghost" size="sm"><a href={downloadUrl(id, attachment.id)} download={attachment.originalName}><Download /> Download</a></Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Activity timeline</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">Chronological, append-only audit record of everything that happened on this incident.</p>
              </div>
              <span className="text-2xs text-muted-foreground">{timeline.length} events</span>
            </CardHeader>
            <CardContent>
              {timelineQuery.isLoading ? (
                <div className="space-y-3"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
              ) : timelineQuery.isError ? (
                <ErrorState message={errorMessage(timelineQuery.error)} onRetry={() => void timelineQuery.refetch()} />
              ) : timeline.length === 0 ? (
                <EmptyState title="No timeline events" description="Activity will appear here as the incident progresses." />
              ) : (
                <ol className="relative space-y-0">
                  {timeline.map((event: TimelineEvent, index) => {
                    const isSlaBreach = event.type.includes('BREACH');
                    const isSlaWarning = event.type.includes('WARNING');
                    const isSystem = !event.actorId;
                    return (
                      <li key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
                        {index < timeline.length - 1 ? <span className="absolute left-[7px] top-4 h-full w-px bg-border" aria-hidden /> : null}
                        <span className={cn('relative mt-1 size-[15px] shrink-0 rounded-full border-2 border-card ring-1', isSlaBreach ? 'bg-red-500 ring-red-300' : isSlaWarning ? 'bg-amber-500 ring-amber-300' : isSystem ? 'bg-slate-400 ring-slate-300' : 'bg-blue-600 ring-blue-300')} />
                        <div className="min-w-0 flex-1 rounded-md border border-border/80 bg-muted/20 px-3 py-2">
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                            <p className="text-xs font-semibold">{eventLabel(event.type)}</p>
                            <time className="text-2xs text-muted-foreground" dateTime={event.createdAt}>{formatDate(event.createdAt, true)}</time>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-foreground/90">{event.message}</p>
                          <p className="mt-1 text-2xs text-muted-foreground">By {event.actorName}{!event.actorId ? ' · system generated' : ''}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>SLA timers</CardTitle><span className="text-2xs text-muted-foreground">Server deadlines (UTC)</span></CardHeader>
            <CardContent className="space-y-3">
              {timerRow('Acknowledgement', incident.sla.ack, incident.ackDueAt, ackRemaining, incident.acknowledgedAt)}
              {timerRow('Resolution', incident.sla.resolve, incident.resolveDueAt, resolveRemaining, incident.resolvedAt)}
              <p className="text-[10px] leading-4 text-muted-foreground">Deadlines are persisted in UTC. Reloading, signing out, or restarting services does not reset them. Breach history is permanent.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Ownership</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {incident.assignee ? (
                <div className="flex items-center gap-2.5">
                  <UserAvatar name={incident.assignee.name} role={incident.assignee.role} />
                  <div className="min-w-0"><p className="truncate text-xs font-semibold">{incident.assignee.name}</p><p className="text-2xs text-muted-foreground">{ROLE_LABEL[incident.assignee.role]} · {incident.assignee.email}</p></div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  <AlertTriangle className="size-4 shrink-0" /> This incident has no owner.
                </div>
              )}

              {incident.status !== 'CLOSED' && role !== 'ADMIN' && role !== 'SOC_MANAGER' && !incident.assigneeId ? (
                <Button size="sm" className="w-full" disabled={assignMutation.isPending} onClick={() => assignMutation.mutate(user!.id)}>
                  {assignMutation.isPending ? <Loader2 className="animate-spin" /> : <UserPlus />} Claim incident
                </Button>
              ) : null}

              {manager && incident.status !== 'CLOSED' ? (
                <div>
                  <label htmlFor="assign-owner" className="mb-1 block text-2xs font-medium text-muted-foreground">Assign or reassign owner</label>
                  <Select id="assign-owner" value={incident.assigneeId ?? ''} disabled={assignMutation.isPending} onChange={(e) => assignMutation.mutate(e.target.value || null)}>
                    <option value="">Unassigned{incident.status !== 'OPEN' ? ' (not allowed after OPEN)' : ''}</option>
                    {assignableQuery.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} — {ROLE_LABEL[entry.role]}</option>)}
                  </Select>
                </div>
              ) : null}
              {role === 'ANALYST' && incident.assigneeId === user!.id ? <p className="text-2xs text-muted-foreground">You are the assigned owner and can acknowledge, investigate, and resolve this incident.</p> : null}
              {role === 'ANALYST' && incident.assigneeId && incident.assigneeId !== user!.id ? <p className="text-2xs text-muted-foreground">A manager can reassign this incident to you. You can still add notes and attachments.</p> : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Incident metadata</CardTitle></CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {[
                ['Client', <Link key="client" href={`/clients/${incident.clientId}`} className="font-medium text-primary hover:underline">{incident.client.name}</Link>],
                ['Source', incident.source === 'WEBHOOK' ? 'Authenticated webhook' : 'Manual creation'],
                ...(incident.externalAlertId ? [['External alert ID', <span key="ext" className="font-mono text-[11px]">{incident.externalAlertId}</span>]] : []),
                ['Category', incident.category],
                ['Created by', incident.createdBy?.name ?? (incident.source === 'WEBHOOK' ? 'Webhook integration' : 'System')],
                ['Created', formatDate(incident.createdAt)],
                ['Acknowledged', formatDate(incident.acknowledgedAt)],
                ['Resolved', formatDate(incident.resolvedAt)],
                ['Closed', formatDate(incident.closedAt)],
                ['Last updated', formatDate(incident.updatedAt)],
              ].map(([label, value]) => (
                <div key={String(label)} className="flex items-start justify-between gap-3">
                  <span className="shrink-0 text-muted-foreground">{label}</span>
                  <span className="text-right">{value}</span>
                </div>
              ))}
              <div className="border-t border-border pt-2.5">
                <p className="text-2xs text-muted-foreground">Incident age</p>
                <p className="mt-0.5 font-medium">{formatMs(now - new Date(incident.createdAt).getTime())}{incident.resolvedAt ? ` · resolved in ${formatDuration((new Date(incident.resolvedAt).getTime() - new Date(incident.createdAt).getTime()) / 60000)}` : ''}</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div><CardTitle>Post-incident report</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Generated from persisted incident records.</p></div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {incident.reports.length ? (
                <>
                  {incident.reports.map((report) => (
                    <div key={report.id} className="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2">
                      <div><p className="text-xs font-semibold">Version {report.version}</p><p className="text-2xs text-muted-foreground">{formatDate(report.createdAt)} · {report.generatedByName}</p></div>
                      <Button asChild size="sm" variant="outline"><Link href={`/incidents/${id}/report?version=${report.version}`}>Open</Link></Button>
                    </div>
                  ))}
                  {manager ? (
                    <Button size="sm" variant="outline" className="w-full" disabled={reportMutation.isPending} onClick={() => reportMutation.mutate()}>
                      {reportMutation.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Generate revised report
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{incident.status === 'RESOLVED' || incident.status === 'CLOSED' ? 'No report is available yet.' : 'The report is generated automatically when the incident is resolved.'}</p>
              )}
              {manager && (incident.status === 'RESOLVED' || incident.status === 'CLOSED') && incident.reports.length === 0 ? (
                <Button size="sm" variant="outline" className="w-full" disabled={reportMutation.isPending} onClick={() => reportMutation.mutate()}><FileText /> Generate report</Button>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Resolve dialog */}
      <Dialog open={resolveOpen} onOpenChange={(open) => { if (!statusMutation.isPending) setResolveOpen(open); }}>
        <DialogContent title={`Resolve ${incident.number}`} description="Resolution requires a summary. A post-incident report is generated automatically after the status change commits.">
          <div className="space-y-3.5">
            <Field label="Resolution summary" htmlFor="detail-resolution" required error={resolveError ?? undefined} hint="Minimum 10 characters. Describe the action taken and the verified outcome.">
              <Textarea id="detail-resolution" rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Actions taken and verified outcome…" />
            </Field>
            <Field label="Root cause (optional)" htmlFor="detail-rootcause"><Textarea id="detail-rootcause" rows={2} value={rootCause} onChange={(e) => setRootCause(e.target.value)} placeholder="Leave blank if not established." /></Field>
            <Field label="Preventive actions (optional)" htmlFor="detail-preventive"><Textarea id="detail-preventive" rows={2} value={preventiveActions} onChange={(e) => setPreventiveActions(e.target.value)} placeholder="Follow-up actions to prevent recurrence." /></Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" disabled={statusMutation.isPending} onClick={() => setResolveOpen(false)}>Cancel</Button>
              <Button variant="success" disabled={statusMutation.isPending} onClick={submitResolve}>{statusMutation.isPending ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Resolve &amp; generate report</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Close confirmation */}
      <Dialog open={closeOpen} onOpenChange={(open) => { if (!statusMutation.isPending) setCloseOpen(open); }}>
        <DialogContent title={`Close ${incident.number}?`} description="Closing is the final stage. The incident becomes read-only, but its complete history and report remain available.">
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={statusMutation.isPending} onClick={() => setCloseOpen(false)}>Cancel</Button>
            <Button disabled={statusMutation.isPending} onClick={() => statusMutation.mutate({ status: 'CLOSED', version: incident.version })}>{statusMutation.isPending ? <Loader2 className="animate-spin" /> : null} Close incident</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={editOpen} onOpenChange={(open) => { if (!editMutation.isPending) setEditOpen(open); }}>
        <DialogContent className="max-w-2xl" title={`Edit ${incident.number}`} description={incident.status === 'RESOLVED' || incident.status === 'CLOSED' ? 'Resolved incidents are locked. Only narrative fields used in reports can be revised; generate a revised report afterwards.' : 'Changes are validated on the backend and added to the timeline. Severity changes recalculate SLA deadlines from the original creation time without erasing breach history.'}>
          <div className="space-y-3.5">
            {incident.status !== 'RESOLVED' && incident.status !== 'CLOSED' ? (
              <>
                <Field label="Title" htmlFor="edit-title" required><Input id="edit-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field label="Category" htmlFor="edit-category" required><Input id="edit-category" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></Field>
                  <Field label="Severity" htmlFor="edit-severity" hint={manager ? 'Requires manager or admin role.' : 'Only managers can change severity.'}>
                    <Select id="edit-severity" value={draft.severity} disabled={!manager} onChange={(e) => setDraft({ ...draft, severity: e.target.value as Incident['severity'] })}>
                      {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="Description" htmlFor="edit-description" required><Textarea id="edit-description" rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
                <Field label="Business impact" htmlFor="edit-impact"><Textarea id="edit-impact" rows={2} value={draft.impact} onChange={(e) => setDraft({ ...draft, impact: e.target.value })} /></Field>
                <div>
                  <p className="mb-1.5 text-xs font-medium">Affected systems</p>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {systemsQuery.data?.filter((system) => system.active || draft.affectedSystemIds.includes(system.id)).map((system) => (
                      <label key={system.id} className="flex items-center gap-2 rounded border border-border px-2.5 py-1.5 text-xs">
                        <input type="checkbox" className="size-3.5 accent-blue-600" checked={draft.affectedSystemIds.includes(system.id)} onChange={() => setDraft({ ...draft, affectedSystemIds: draft.affectedSystemIds.includes(system.id) ? draft.affectedSystemIds.filter((sid) => sid !== system.id) : [...draft.affectedSystemIds, system.id] })} />
                        {system.name}{!system.active ? ' (inactive)' : ''}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
            <Field label="Root cause" htmlFor="edit-root"><Textarea id="edit-root" rows={2} value={draft.rootCause} onChange={(e) => setDraft({ ...draft, rootCause: e.target.value })} placeholder="Not recorded" /></Field>
            <Field label="Preventive actions" htmlFor="edit-prev"><Textarea id="edit-prev" rows={2} value={draft.preventiveActions} onChange={(e) => setDraft({ ...draft, preventiveActions: e.target.value })} placeholder="Not recorded" /></Field>
            {incident.status === 'RESOLVED' || incident.status === 'CLOSED' ? (
              <Field label="Resolution summary" htmlFor="edit-res" required hint="Minimum 10 characters for resolved incidents."><Textarea id="edit-res" rows={3} value={draft.resolutionSummary} onChange={(e) => setDraft({ ...draft, resolutionSummary: e.target.value })} /></Field>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" disabled={editMutation.isPending} onClick={() => setEditOpen(false)}>Cancel</Button>
              <Button disabled={editMutation.isPending} onClick={submitEdit}>{editMutation.isPending ? <Loader2 className="animate-spin" /> : null} Save changes</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
