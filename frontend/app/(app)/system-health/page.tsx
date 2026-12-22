'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, CheckCircle2, Clock, Database, Mail, Radio, RefreshCw, Server, Timer, XCircle } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { ErrorState, ForbiddenView, PageHeader, StatCard } from '@/components/domain';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui';
import { healthApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { formatDate, formatDuration, timeAgo } from '@/lib/utils';

const LABELS: Record<string, string> = { api: 'API service', database: 'PostgreSQL', websocket: 'WebSocket gateway', smtp: 'SMTP / Mailpit', slaWorker: 'SLA worker', emailWorker: 'Email worker' };

function statusVariant(status: string) {
  return status === 'operational' ? 'success' : status === 'degraded' ? 'warning' : 'danger';
}

export default function SystemHealthPage() {
  const { role } = useAuth();
  if (role !== 'ADMIN' && role !== 'SOC_MANAGER') return <ForbiddenView message="System health is available to administrators and SOC managers." />;
  return <SystemHealth />;
}

function SystemHealth() {
  const query = useQuery({ queryKey: ['health'], queryFn: async () => (await healthApi.get()).data, refetchInterval: 10_000, staleTime: 0 });
  const data = query.data;

  if (query.isError && !data) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  const sla = data?.slaWorker;
  const email = data?.emailWorker;

  return (
    <div>
      <PageHeader title="System Health" description="Live operational status of backend dependencies, workers, and real-time connections. This view never exposes credentials, secrets, connection strings, or stack traces.">
        <span className="hidden text-2xs text-muted-foreground sm:inline">{data ? `Last refreshed ${timeAgo(data.timestamp)} · auto-refresh every 10s` : ''}</span>
        <Button size="sm" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw className={query.isFetching ? 'animate-spin' : ''} /> Refresh</Button>
      </PageHeader>

      {!data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[1, 2, 3, 4].map((key) => <Skeleton key={key} className="h-24 w-full" />)}</div>
      ) : (
        <>
          <Card className={`mb-4 border-l-4 p-4 ${data.status === 'operational' ? 'border-l-emerald-500' : 'border-l-amber-500'}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {data.status === 'operational' ? <CheckCircle2 className="size-6 text-emerald-600" /> : <Activity className="size-6 text-amber-600" />}
                <div>
                  <p className="text-sm font-semibold">{data.status === 'operational' ? 'All systems operational' : 'Degraded — one or more dependencies need attention'}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Environment: {data.environment} · Version {data.version} · Started {formatDate(data.startedAt)} · Uptime {formatDuration(data.uptimeSeconds / 60)}</p>
                </div>
              </div>
              <Badge variant={statusVariant(data.status)}>{data.status}</Badge>
            </div>
          </Card>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard label="API service" value="Operational" icon={Server} tone="success" hint="Express REST API" />
            <StatCard label="Database" value={data.database.connected ? 'Connected' : 'Unavailable'} icon={Database} tone={data.database.connected ? 'success' : 'danger'} hint={data.database.latencyMs !== null ? `SELECT 1 latency ${data.database.latencyMs} ms` : 'Connectivity check failed'} />
            <StatCard label="SMTP (Mailpit)" value={data.smtp.connected ? 'Connected' : 'Unavailable'} icon={Mail} tone={data.smtp.connected ? 'success' : 'warning'} hint="Local email catcher on port 1025" />
            <StatCard label="WebSocket gateway" value={data.websocket.available ? 'Available' : 'Unavailable'} icon={Radio} tone={data.websocket.available ? 'success' : 'danger'} hint={`${data.websocket.activeSockets} active sockets · ${data.websocket.connectedUsers} connected users`} />
            <StatCard label="SLA worker" value={sla?.running ? (sla.lastError ? 'Degraded' : 'Running') : 'Stopped'} icon={Timer} tone={sla?.running && !sla.lastError ? 'success' : 'warning'} hint={`Interval ${Math.round((sla?.intervalMs ?? 0) / 1000)}s · last run ${sla?.lastRunAt ? timeAgo(sla.lastRunAt) : 'never'}`} />
            <StatCard label="Email worker" value={email?.running ? 'Running' : 'Stopped'} icon={Mail} tone={email?.running ? 'success' : 'warning'} hint={`${email?.outbox.pending ?? 0} pending · ${email?.outbox.failed ?? 0} failed`} />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><div><CardTitle>Service checks</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Each dependency reports its current operational state.</p></div></CardHeader>
              <CardContent className="space-y-2">
                {Object.entries(data.services).map(([key, status]) => (
                  <div key={key} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                    <span className="text-xs font-medium">{LABELS[key] ?? key}</span>
                    <span className={`inline-flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide ${status === 'operational' ? 'text-emerald-700 dark:text-emerald-400' : status === 'degraded' ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400'}`}>
                      {status === 'operational' ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}{status}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><div><CardTitle>SLA worker</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Persists warning and breach state, recovers missed deadlines after restarts, and prevents duplicate notifications.</p></div><Badge variant={sla?.running && !sla.lastError ? 'success' : 'warning'}>{sla?.running ? (sla.lastError ? 'Degraded' : 'Running') : 'Stopped'}</Badge></CardHeader>
              <CardContent className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3">
                <div><p className="text-2xs text-muted-foreground">Last successful run</p><p className="mt-0.5 font-medium" title={sla?.lastSuccessAt ?? ''}>{sla?.lastSuccessAt ? timeAgo(sla.lastSuccessAt) : 'Never'}</p></div>
                <div><p className="text-2xs text-muted-foreground">Last run started</p><p className="mt-0.5 font-medium">{sla?.lastRunAt ? formatDate(sla.lastRunAt) : 'Never'}</p></div>
                <div><p className="text-2xs text-muted-foreground">Duration</p><p className="mt-0.5 font-medium tabular-nums">{sla?.lastDurationMs !== null && sla?.lastDurationMs !== undefined ? `${sla.lastDurationMs} ms` : '—'}</p></div>
                <div><p className="text-2xs text-muted-foreground">Incidents updated last run</p><p className="mt-0.5 font-medium tabular-nums">{sla?.lastProcessed ?? 0}</p></div>
                <div><p className="text-2xs text-muted-foreground">Active incidents</p><p className="mt-0.5 font-medium tabular-nums">{sla?.activeIncidents ?? 0}</p></div>
                <div><p className="text-2xs text-muted-foreground">Open incidents to monitor</p><p className="mt-0.5 font-medium tabular-nums">{sla?.openObligations ?? 0}</p></div>
                <div><p className="text-2xs text-muted-foreground">Check interval</p><p className="mt-0.5 font-medium">{(sla?.intervalMs ?? 0) / 1000}s</p></div>
                <div className="col-span-2"><p className="text-2xs text-muted-foreground">Last error</p><p className={`mt-0.5 font-medium ${sla?.lastError ? 'text-red-600 dark:text-red-400' : ''}`}>{sla?.lastError ?? 'None'}</p></div>
              </CardContent>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><div><CardTitle>WebSocket &amp; presence</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Authenticated connections only. Presence is ephemeral and derived from live sockets.</p></div><Radio className="size-4 text-muted-foreground" /></CardHeader>
              <CardContent className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                <div><p className="text-2xs text-muted-foreground">Active sockets</p><p className="mt-1 text-2xl font-semibold tabular-nums">{data.websocket.activeSockets}</p></div>
                <div><p className="text-2xs text-muted-foreground">Connected users</p><p className="mt-1 text-2xl font-semibold tabular-nums">{data.websocket.connectedUsers}</p></div>
                <div><p className="text-2xs text-muted-foreground">Board viewers</p><p className="mt-1 text-2xl font-semibold tabular-nums">{data.websocket.boardViewers}</p></div>
                <div><p className="text-2xs text-muted-foreground">API uptime</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Math.floor(data.uptimeSeconds / 60)}m</p></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><div><CardTitle>Email delivery outbox</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Jobs are persisted with notifications and retried with bounded backoff. Check delivered mail in Mailpit at 127.0.0.1:8025.</p></div><Mail className="size-4 text-muted-foreground" /></CardHeader>
              <CardContent className="grid grid-cols-3 gap-4 text-xs">
                <div className="rounded-md border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900/50 dark:bg-amber-950/20"><p className="text-2xs text-muted-foreground">Pending</p><p className="mt-1 text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">{email?.outbox.pending ?? 0}</p></div>
                <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20"><p className="text-2xs text-muted-foreground">Sent</p><p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{email?.outbox.sent ?? 0}</p></div>
                <div className="rounded-md border border-red-200 bg-red-50/60 p-3 dark:border-red-900/50 dark:bg-red-950/20"><p className="text-2xs text-muted-foreground">Failed</p><p className="mt-1 text-2xl font-semibold tabular-nums text-red-700 dark:text-red-400">{email?.outbox.failed ?? 0}</p></div>
                <div className="col-span-3 grid grid-cols-2 gap-3 border-t border-border pt-3">
                  <div><p className="text-2xs text-muted-foreground">Email worker last success</p><p className="mt-0.5 font-medium">{email?.lastSuccessAt ? timeAgo(email.lastSuccessAt) : 'Never'}</p></div>
                  <div><p className="text-2xs text-muted-foreground">Worker interval</p><p className="mt-0.5 font-medium">{(email?.intervalMs ?? 0) / 1000}s · {email?.lastProcessed ?? 0} sent last pass</p></div>
                  {email?.lastError ? <p className="col-span-2 text-2xs font-medium text-red-600 dark:text-red-400">Last error: {email.lastError}</p> : null}
                </div>
              </CardContent>
            </Card>
          </div>

          <p className="mt-4 flex items-center gap-1.5 text-2xs text-muted-foreground"><Clock className="size-3.5" /> Health endpoint: <code className="font-mono">GET /api/health</code> (ADMIN / SOC_MANAGER) · Liveness <code className="font-mono">/api/health/live</code> · Readiness <code className="font-mono">/api/health/ready</code>. Readiness checks database connectivity only.</p>
        </>
      )}
    </div>
  );
}
