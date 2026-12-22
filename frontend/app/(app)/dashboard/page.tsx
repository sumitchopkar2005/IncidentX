'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertOctagon, Bell, Clock, FileBarChart2, Inbox, Percent, ShieldAlert, Ticket, Timer, UserCheck, Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Select, Skeleton } from '@/components/ui';
import { EmptyState, ErrorState, FilterBar, PageHeader, SeverityBadge, StatCard } from '@/components/domain';
import { analyticsApi, clientsApi } from '@/services';
import { dateInputToIso, eventLabel, formatDate, formatDuration, percent, SEVERITY_LABEL, timeAgo } from '@/lib/utils';
import { errorMessage } from '@/lib/api';

const SEVERITY_COLORS: Record<string, string> = { CRITICAL: '#dc2626', HIGH: '#ea580c', MEDIUM: '#d97706', LOW: '#64748b' };
const chartTooltipStyle = {
  background: 'hsl(var(--card))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 8,
  fontSize: 12,
  color: 'hsl(var(--foreground))',
};

export default function DashboardPage() {
  const [clientId, setClientId] = useState('');
  const [severity, setSeverity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const params = useMemo(
    () => ({
      clientId: clientId || undefined,
      severity: severity || undefined,
      from: dateInputToIso(from),
      to: dateInputToIso(to, true),
    }),
    [clientId, severity, from, to],
  );

  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const dashboardQuery = useQuery({ queryKey: ['dashboard', params], queryFn: async () => (await analyticsApi.dashboard(params)).data });
  const data = dashboardQuery.data;
  const s = data?.summary;
  const hasFilters = Boolean(clientId || severity || from || to);

  return (
    <div>
      <PageHeader title="Overview" description="Live operational picture across authorized clients. All figures come from persisted incident and SLA records." />

      <FilterBar>
        <div className="w-full sm:w-48">
          <label htmlFor="dash-client" className="mb-1 block text-2xs font-medium text-muted-foreground">Client</label>
          <Select id="dash-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">All authorized clients</option>
            {clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </Select>
        </div>
        <div className="w-full sm:w-36">
          <label htmlFor="dash-severity" className="mb-1 block text-2xs font-medium text-muted-foreground">Severity</label>
          <Select id="dash-severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">All severities</option>
            {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value as keyof typeof SEVERITY_LABEL]}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="dash-from" className="mb-1 block text-2xs font-medium text-muted-foreground">Created from</label>
          <input id="dash-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs" />
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="dash-to" className="mb-1 block text-2xs font-medium text-muted-foreground">Created to</label>
          <input id="dash-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs" />
        </div>
        {hasFilters ? <button type="button" className="h-9 px-2 text-xs font-medium text-primary hover:underline" onClick={() => { setClientId(''); setSeverity(''); setFrom(''); setTo(''); }}>Clear filters</button> : null}
        <span className="ml-auto hidden items-center gap-1.5 text-2xs text-muted-foreground sm:flex">
          <Clock className="size-3.5" /> Updated {data ? timeAgo(data.generatedAt) : '—'}
        </span>
      </FilterBar>

      {dashboardQuery.isError ? <ErrorState message={errorMessage(dashboardQuery.error)} onRetry={() => void dashboardQuery.refetch()} /> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Total incidents" value={s?.total ?? 0} icon={Ticket} loading={dashboardQuery.isLoading} hint={hasFilters ? 'Matching filters' : 'All authorized clients'} />
        <StatCard label="Active incidents" value={s?.active ?? 0} icon={Inbox} tone="info" loading={dashboardQuery.isLoading} hint="Open, acknowledged or investigating" />
        <StatCard label="Open incidents" value={s?.open ?? 0} icon={AlertOctagon} tone={(s?.open ?? 0) > 0 ? 'warning' : 'default'} loading={dashboardQuery.isLoading} hint="Awaiting acknowledgement" />
        <StatCard label="Critical active" value={s?.critical ?? 0} icon={ShieldAlert} tone={(s?.critical ?? 0) > 0 ? 'danger' : 'default'} loading={dashboardQuery.isLoading} hint="Active CRITICAL incidents" />
        <StatCard label="Resolved" value={s?.resolved ?? 0} icon={UserCheck} tone="success" loading={dashboardQuery.isLoading} hint="Includes closed incidents" />
        <StatCard label="Unassigned active" value={s?.unassigned ?? 0} icon={Users} tone={(s?.unassigned ?? 0) > 0 ? 'warning' : 'default'} loading={dashboardQuery.isLoading} hint="No owner assigned" />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="SLA breached" value={s?.breached ?? 0} icon={AlertOctagon} tone={(s?.breached ?? 0) > 0 ? 'danger' : 'default'} loading={dashboardQuery.isLoading} hint="Ack or resolution breach" />
        <StatCard label="Upcoming SLA breaches" value={s?.upcomingBreaches ?? 0} icon={Timer} tone={(s?.upcomingBreaches ?? 0) > 0 ? 'warning' : 'default'} loading={dashboardQuery.isLoading} hint="At least 80% of SLA elapsed" />
        <StatCard label="Mean time to acknowledge" value={formatDuration(s?.mttaMinutes)} icon={Clock} loading={dashboardQuery.isLoading} hint="Acknowledged incidents" />
        <StatCard label="Mean time to resolve" value={formatDuration(s?.mttrMinutes)} icon={FileBarChart2} loading={dashboardQuery.isLoading} hint="Resolved incidents" />
        <StatCard
          label="SLA compliance"
          value={percent(s?.overallCompliance.compliancePct)}
          icon={Percent}
          tone={(s?.overallCompliance.compliancePct ?? 100) >= 90 ? 'success' : (s?.overallCompliance.compliancePct ?? 100) >= 75 ? 'warning' : 'danger'}
          loading={dashboardQuery.isLoading}
          hint={s ? `${s.overallCompliance.compliant} met · ${s.overallCompliance.breached} breached` : 'Completed obligations'}
        />
        <StatCard label="Online team members" value={data?.onlineCount ?? 0} icon={Users} loading={dashboardQuery.isLoading} hint={data?.onlineTeam.length ? data.onlineTeam.map((u) => u.name.split(' ')[0]).slice(0, 4).join(', ') : 'No active sessions'} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Incident creation and resolution trend</CardTitle>
              <CardDescription>Daily counts for the selected period, or the last 14 days when no dates are set.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="h-72">
            {dashboardQuery.isLoading ? <Skeleton className="h-full w-full" /> : data?.trends?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.trends} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="createdFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity={0.22} /><stop offset="100%" stopColor="#2563eb" stopOpacity={0} /></linearGradient>
                    <linearGradient id="resolvedFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#059669" stopOpacity={0.18} /><stop offset="100%" stopColor="#059669" stopOpacity={0} /></linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                  <ChartTooltip contentStyle={chartTooltipStyle} />
                  <Area type="monotone" dataKey="created" name="Created" stroke="#2563eb" strokeWidth={2} fill="url(#createdFill)" />
                  <Area type="monotone" dataKey="resolved" name="Resolved" stroke="#059669" strokeWidth={2} fill="url(#resolvedFill)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : <EmptyState title="No trend data" description="No incidents fall within the selected filters." icon={FileBarChart2} />}
            <div className="mt-1 flex items-center justify-center gap-5 text-2xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-blue-600" /> Created</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-600" /> Resolved</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Severity distribution</CardTitle>
              <CardDescription>All incidents matching current filters.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="h-72">
            {dashboardQuery.isLoading ? <Skeleton className="h-full w-full" /> : (s?.total ?? 0) === 0 ? <EmptyState title="No incidents" description="Adjust the filters to see severity data." icon={ShieldAlert} /> : (
              <div className="flex h-full flex-col">
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={(data?.severityDistribution ?? []).filter((entry) => entry.count > 0)} dataKey="count" nameKey="key" innerRadius={52} outerRadius={80} paddingAngle={2} strokeWidth={0}>
                        {(data?.severityDistribution ?? []).map((entry) => <Cell key={entry.key} fill={SEVERITY_COLORS[entry.key]} />)}
                      </Pie>
                      <ChartTooltip contentStyle={chartTooltipStyle} formatter={(value: any, name: any) => [value, SEVERITY_LABEL[name as keyof typeof SEVERITY_LABEL] ?? name]} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  {data?.severityDistribution.map((entry) => (
                    <div key={entry.key} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 text-muted-foreground"><span className="size-2 rounded-sm" style={{ background: SEVERITY_COLORS[entry.key] }} />{SEVERITY_LABEL[entry.key as keyof typeof SEVERITY_LABEL]}</span>
                      <span className="font-semibold tabular-nums">{entry.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Incidents by client</CardTitle>
              <CardDescription>Total volumes across clients you can access.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {dashboardQuery.isLoading ? <Skeleton className="h-56 w-full" /> : data?.clientDistribution.length ? (
              <div className="space-y-3">
                {data.clientDistribution.map((client) => {
                  const max = Math.max(1, ...data.clientDistribution.map((entry) => entry.total));
                  return (
                    <div key={client.clientId}>
                      <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                        <span className="truncate font-medium">{client.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{client.total} total · {client.active} active · {client.breached} breached</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-blue-600" style={{ width: `${(client.total / max) * 100}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : <EmptyState title="No client distribution" description="No incidents match the current filters." icon={Inbox} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Analyst workload</CardTitle>
              <CardDescription>Incident ownership in the filtered dataset.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {dashboardQuery.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div> : data?.workload.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-2xs uppercase tracking-wide text-muted-foreground">
                    <tr><th className="px-4 py-2 font-medium">Owner</th><th className="px-3 py-2 text-right font-medium">Total</th><th className="px-3 py-2 text-right font-medium">Active</th><th className="px-3 py-2 text-right font-medium">Resolved</th><th className="px-4 py-2 text-right font-medium">Breached</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.workload.map((row) => (
                      <tr key={row.assigneeId ?? 'unassigned'} className={row.assigneeId ? '' : 'bg-amber-50/40 dark:bg-amber-950/10'}>
                        <td className="px-4 py-2 font-medium">{row.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{row.total}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{row.active}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{row.resolved}</td>
                        <td className={`px-4 py-2 text-right tabular-nums ${row.breached > 0 ? 'font-semibold text-red-600 dark:text-red-400' : ''}`}>{row.breached}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title="No workload data" description="No incidents match the current filters." icon={Users} />}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Recent incident activity</CardTitle>
              <CardDescription>Latest attributed timeline events.</CardDescription>
            </div>
            <Link href="/incidents" className="text-xs font-medium text-primary hover:underline">View all incidents</Link>
          </CardHeader>
          <CardContent className="p-0">
            {dashboardQuery.isLoading ? <div className="space-y-3 p-4"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div> : data?.recentActivity.length ? (
              <ul className="divide-y divide-border">
                {data.recentActivity.map((event) => (
                  <li key={event.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-blue-500" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-foreground">
                        <Link href={`/incidents/${event.incident.id}`} className="font-semibold text-primary hover:underline">{event.incident.number}</Link>
                        <span className="mx-1.5 text-muted-foreground">·</span>
                        <span className="font-medium">{eventLabel(event.type)}</span>
                        <span className="mx-1.5 text-muted-foreground">·</span>
                        <span className="text-muted-foreground">{event.actorName}</span>
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-2xs text-muted-foreground">{event.message}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <SeverityBadge severity={event.incident.severity} />
                      <span className="text-[10px] text-muted-foreground">{timeAgo(event.createdAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No recent activity" description="Timeline activity will appear here." icon={Inbox} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent notifications</CardTitle>
              <CardDescription>Your latest in-app alerts.</CardDescription>
            </div>
            <Link href="/notifications" className="text-xs font-medium text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent className="p-0">
            {dashboardQuery.isLoading ? <div className="space-y-3 p-4"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div> : data?.recentNotifications.length ? (
              <ul className="divide-y divide-border">
                {data.recentNotifications.map((notification) => (
                  <li key={notification.id} className="flex items-start gap-2.5 px-4 py-2.5">
                    <Bell className={`mt-0.5 size-3.5 shrink-0 ${notification.readAt ? 'text-muted-foreground/60' : 'text-blue-600'}`} />
                    <div className="min-w-0">
                      <p className={`truncate text-xs ${notification.readAt ? 'font-medium' : 'font-semibold'}`}>{notification.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-2xs text-muted-foreground">{notification.message}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">{formatDate(notification.createdAt)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="No notifications" description="Assignment, SLA, and report alerts appear here." icon={Bell} />}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 rounded-lg border border-border bg-card p-3 text-2xs leading-5 text-muted-foreground">
        <span className="font-semibold text-foreground">Metric definitions: </span>
        MTTA = mean of acknowledgedAt − createdAt for acknowledged incidents. MTTR = mean of resolvedAt − createdAt for resolved incidents. SLA compliance = compliant completed obligations ÷ (compliant + breached); pending non-breached obligations are excluded and no completed obligations displays N/A. “Resolved” includes closed incidents. Date and severity filters apply to incident creation time and incident severity.
      </div>
    </div>
  );
}
