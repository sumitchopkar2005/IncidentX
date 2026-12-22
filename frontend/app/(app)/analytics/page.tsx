'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertOctagon, BarChart3, Clock, FileBarChart2, Inbox, Percent, ShieldAlert, Ticket, Users } from 'lucide-react';
import { EmptyState, ErrorState, FilterBar, PageHeader, SeverityBadge, StatCard, StatusBadge, TableSkeleton } from '@/components/domain';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Select, Skeleton } from '@/components/ui';
import { analyticsApi, clientsApi, usersApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { dateInputToIso, formatDate, formatDuration, percent, SEVERITY_LABEL, SLA_STATUS_LABEL } from '@/lib/utils';
import type { Severity } from '@/types';

const SEV_COLORS: Record<string, string> = { CRITICAL: '#dc2626', HIGH: '#ea580c', MEDIUM: '#d97706', LOW: '#64748b' };
const tooltipStyle = { background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12, color: 'hsl(var(--foreground))' };

export default function AnalyticsPage() {
  const [clientId, setClientId] = useState('');
  const [severity, setSeverity] = useState('');
  const [analystId, setAnalystId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [granularity, setGranularity] = useState<'daily' | 'weekly'>('daily');

  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const analystsQuery = useQuery({ queryKey: ['users', 'analysts'], queryFn: async () => (await usersApi.analysts()).data });
  const params = useMemo(() => ({ clientId: clientId || undefined, severity: severity || undefined, analystId: analystId || undefined, from: dateInputToIso(from), to: dateInputToIso(to, true), granularity }), [clientId, severity, analystId, from, to, granularity]);
  const query = useQuery({ queryKey: ['analytics', params], queryFn: async () => (await analyticsApi.summary(params)).data });
  const data = query.data;
  const s = data?.summary;
  const hasFilters = Boolean(clientId || severity || analystId || from || to);

  const severityPie = (data?.severityDistribution ?? []).filter((entry) => entry.count > 0);
  const resolutionBars = (data?.avgResolutionBySeverity ?? []).map((entry) => ({ severity: SEVERITY_LABEL[entry.severity], hours: entry.avgMinutes !== null ? Math.round((entry.avgMinutes / 60) * 100) / 100 : 0, count: entry.count, avgMinutes: entry.avgMinutes }));

  return (
    <div>
      <PageHeader title="Analytics" description="SLA performance, workload, and incident trends calculated directly from PostgreSQL records for the incidents you are authorized to view." />

      <FilterBar>
        <div className="w-[calc(50%-0.35rem)] sm:w-44"><label htmlFor="an-client" className="mb-1 block text-2xs font-medium text-muted-foreground">Client</label><Select id="an-client" value={clientId} onChange={(e) => setClientId(e.target.value)}><option value="">All authorized clients</option>{clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</Select></div>
        <div className="w-[calc(50%-0.35rem)] sm:w-32"><label htmlFor="an-sev" className="mb-1 block text-2xs font-medium text-muted-foreground">Severity</label><Select id="an-sev" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All</option>{(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}</Select></div>
        <div className="w-[calc(50%-0.35rem)] sm:w-48"><label htmlFor="an-analyst" className="mb-1 block text-2xs font-medium text-muted-foreground">Analyst / owner</label><Select id="an-analyst" value={analystId} onChange={(e) => setAnalystId(e.target.value)}><option value="">All owners</option><option value="unassigned">Unassigned</option>{analystsQuery.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</Select></div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36"><label htmlFor="an-from" className="mb-1 block text-2xs font-medium text-muted-foreground">Created from</label><input id="an-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs" /></div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36"><label htmlFor="an-to" className="mb-1 block text-2xs font-medium text-muted-foreground">Created to</label><input id="an-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs" /></div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36"><label htmlFor="an-gran" className="mb-1 block text-2xs font-medium text-muted-foreground">Trend interval</label><Select id="an-gran" value={granularity} onChange={(e) => setGranularity(e.target.value as 'daily' | 'weekly')}><option value="daily">Daily</option><option value="weekly">Weekly</option></Select></div>
        {hasFilters ? <Button variant="ghost" size="sm" onClick={() => { setClientId(''); setSeverity(''); setAnalystId(''); setFrom(''); setTo(''); }}>Clear filters</Button> : null}
      </FilterBar>

      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        <StatCard label="Total incidents" value={s?.total ?? 0} icon={Ticket} loading={query.isLoading} hint={hasFilters ? 'Matching filters' : 'All authorized'} />
        <StatCard label="Active incidents" value={s?.active ?? 0} icon={Inbox} tone="info" loading={query.isLoading} hint="Before resolution" />
        <StatCard label="Resolved incidents" value={s?.resolved ?? 0} icon={FileBarChart2} tone="success" loading={query.isLoading} hint="Resolved or closed" />
        <StatCard label="Mean time to acknowledge" value={formatDuration(s?.mttaMinutes)} icon={Clock} loading={query.isLoading} hint="acknowledgedAt − createdAt" />
        <StatCard label="Mean time to resolve" value={formatDuration(s?.mttrMinutes)} icon={BarChart3} loading={query.isLoading} hint="resolvedAt − createdAt" />
        <StatCard label="Ack SLA compliance" value={percent(s?.ackCompliance.compliancePct)} icon={Percent} tone={(s?.ackCompliance.compliancePct ?? 100) >= 90 ? 'success' : (s?.ackCompliance.compliancePct ?? 100) >= 75 ? 'warning' : 'danger'} loading={query.isLoading} hint={s ? `${s.ackCompliance.compliant} met · ${s.ackCompliance.breached} breached` : ''} />
        <StatCard label="Resolution SLA compliance" value={percent(s?.resolveCompliance.compliancePct)} icon={Percent} tone={(s?.resolveCompliance.compliancePct ?? 100) >= 90 ? 'success' : (s?.resolveCompliance.compliancePct ?? 100) >= 75 ? 'warning' : 'danger'} loading={query.isLoading} hint={s ? `${s.resolveCompliance.compliant} met · ${s.resolveCompliance.breached} breached` : ''} />
        <StatCard label="Overall SLA compliance" value={percent(s?.overallCompliance.compliancePct)} icon={AlertOctagon} tone={(s?.overallCompliance.compliancePct ?? 100) >= 90 ? 'success' : (s?.overallCompliance.compliancePct ?? 100) >= 75 ? 'warning' : 'danger'} loading={query.isLoading} hint={s ? `${s.overallCompliance.totalObligations} completed obligations` : ''} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader><div><CardTitle>Incident creation versus resolution</CardTitle><CardDescription>Daily or weekly buckets. With no dates set, daily shows the last 14 days and weekly shows the last 12 weeks. Resolutions count incidents resolved in the bucket, even if created earlier.</CardDescription></div></CardHeader>
          <CardContent className="h-80">
            {query.isLoading ? <Skeleton className="h-full w-full" /> : data?.trends.length ? (
              <>
                <ResponsiveContainer width="100%" height="92%">
                  <AreaChart data={data.trends} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                    <defs><linearGradient id="anCreated" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity={0.22} /><stop offset="100%" stopColor="#2563eb" stopOpacity={0} /></linearGradient><linearGradient id="anResolved" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#059669" stopOpacity={0.2} /><stop offset="100%" stopColor="#059669" stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={26} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                    <ChartTooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="created" name="Created" stroke="#2563eb" strokeWidth={2} fill="url(#anCreated)" />
                    <Area type="monotone" dataKey="resolved" name="Resolved" stroke="#059669" strokeWidth={2} fill="url(#anResolved)" />
                  </AreaChart>
                </ResponsiveContainer>
              </>
            ) : <EmptyState icon={BarChart3} title="No trend data" description="No incidents match the current filters." />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><div><CardTitle>Severity distribution</CardTitle><CardDescription>Share of incidents by severity.</CardDescription></div></CardHeader>
          <CardContent className="h-80">
            {query.isLoading ? <Skeleton className="h-full w-full" /> : severityPie.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={severityPie} dataKey="count" nameKey="key" innerRadius={55} outerRadius={88} paddingAngle={2} strokeWidth={0} label={({ name, percent: pct }: any) => `${SEVERITY_LABEL[name as keyof typeof SEVERITY_LABEL]} ${Math.round((pct ?? 0) * 100)}%`} labelLine={false}>
                    {severityPie.map((entry) => <Cell key={entry.key} fill={SEV_COLORS[entry.key]} />)}
                  </Pie>
                  <ChartTooltip contentStyle={tooltipStyle} formatter={(value: any, name: any) => [value, SEVERITY_LABEL[name as keyof typeof SEVERITY_LABEL] ?? name]} />
                </PieChart>
              </ResponsiveContainer>
            ) : <EmptyState icon={ShieldAlert} title="No severity data" description="No incidents match the current filters." />}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><div><CardTitle>Client-wise incident distribution</CardTitle><CardDescription>Total and breached incidents per client in the filtered set.</CardDescription></div></CardHeader>
          <CardContent className="h-72">
            {query.isLoading ? <Skeleton className="h-full w-full" /> : data?.clientDistribution.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.clientDistribution.map((entry) => ({ ...entry, label: entry.code }))} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                  <ChartTooltip contentStyle={tooltipStyle} labelFormatter={(label) => data.clientDistribution.find((entry) => entry.code === label)?.name ?? String(label)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="total" name="Total" fill="#2563eb" radius={[3, 3, 0, 0]} maxBarSize={34} />
                  <Bar dataKey="active" name="Active" fill="#f59e0b" radius={[3, 3, 0, 0]} maxBarSize={34} />
                  <Bar dataKey="breached" name="Breached" fill="#dc2626" radius={[3, 3, 0, 0]} maxBarSize={34} />
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState icon={BarChart3} title="No client data" description="No incidents match the current filters." />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><div><CardTitle>Average resolution time by severity</CardTitle><CardDescription>Mean (resolvedAt − createdAt) for incidents resolved in the filtered set, shown in hours.</CardDescription></div></CardHeader>
          <CardContent className="h-72">
            {query.isLoading ? <Skeleton className="h-full w-full" /> : resolutionBars.some((entry) => entry.count > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={resolutionBars} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="severity" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} unit="h" />
                  <ChartTooltip contentStyle={tooltipStyle} formatter={(value: any, _name: any, item: any) => [item?.payload?.avgMinutes !== null ? `${formatDuration(item.payload.avgMinutes)} (${value} h, ${item.payload.count} resolved)` : 'No resolved incidents', 'Average resolution']} />
                  <Bar dataKey="hours" name="Avg resolution (hours)" fill="#1d4ed8" radius={[3, 3, 0, 0]} maxBarSize={52}>
                    {resolutionBars.map((entry, index) => <Cell key={entry.severity} fill={SEV_COLORS[Object.keys(SEV_COLORS)[index] ?? 'LOW']} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState icon={Clock} title="No resolved incidents" description="Resolution time appears once incidents are resolved within the filters." />}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader><div><CardTitle>Analyst workload</CardTitle><CardDescription>Ownership across filtered incidents, including unassigned work.</CardDescription></div><Users className="size-4 text-muted-foreground" /></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2 font-semibold">Owner</th><th className="px-3 py-2 text-right font-semibold">Total</th><th className="px-3 py-2 text-right font-semibold">Active</th><th className="px-3 py-2 text-right font-semibold">Resolved</th><th className="px-4 py-2 text-right font-semibold">Breached</th></tr></thead>
              <tbody className="divide-y divide-border">
                {query.isLoading ? <tr><td colSpan={5}><TableSkeleton rows={5} cols={4} /></td></tr> : data?.workload.length ? data.workload.map((row) => (
                  <tr key={row.assigneeId ?? 'unassigned'} className={row.assigneeId ? 'hover:bg-muted/30' : 'bg-amber-50/40 dark:bg-amber-950/10'}><td className="px-4 py-2.5"><p className="font-semibold">{row.name}</p>{row.role ? <p className="text-2xs text-muted-foreground">{row.role.replace('_', ' ').toLowerCase()}</p> : <p className="text-2xs text-amber-700 dark:text-amber-400">Needs assignment</p>}</td><td className="px-3 py-2.5 text-right tabular-nums">{row.total}</td><td className="px-3 py-2.5 text-right tabular-nums">{row.active}</td><td className="px-3 py-2.5 text-right tabular-nums">{row.resolved}</td><td className={`px-4 py-2.5 text-right tabular-nums ${row.breached > 0 ? 'font-semibold text-red-600 dark:text-red-400' : ''}`}>{row.breached}</td></tr>
                )) : <tr><td colSpan={5}><EmptyState icon={Users} title="No workload data" description="No incidents match the current filters." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader><div><CardTitle>SLA breach history</CardTitle><CardDescription>Every breached acknowledgement and resolution obligation, newest first.</CardDescription></div><AlertOctagon className="size-4 text-muted-foreground" /></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2 font-semibold">Incident</th><th className="px-3 py-2 font-semibold">Client</th><th className="px-3 py-2 font-semibold">Severity</th><th className="px-3 py-2 font-semibold">Obligation</th><th className="px-3 py-2 font-semibold">Breached at</th><th className="px-4 py-2 font-semibold">Status</th></tr></thead>
              <tbody className="divide-y divide-border">
                {query.isLoading ? <tr><td colSpan={6}><TableSkeleton rows={5} cols={5} /></td></tr> : data?.breachHistory.length ? data.breachHistory.slice(0, 12).map((item) => (
                  <tr key={`${item.incidentId}-${item.type}`} className="hover:bg-muted/30"><td className="max-w-[190px] px-4 py-2.5"><Link href={`/incidents/${item.incidentId}`} className="font-mono text-[11px] font-semibold text-primary hover:underline">{item.number}</Link><Link href={`/incidents/${item.incidentId}`} className="mt-0.5 block truncate font-medium hover:text-primary">{item.title}</Link></td><td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{item.clientName}</td><td className="px-3 py-2.5"><SeverityBadge severity={item.severity} /></td><td className="px-3 py-2.5"><span className="font-semibold text-red-600 dark:text-red-400">{item.type === 'ACK' ? 'Acknowledgement' : 'Resolution'}</span></td><td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{formatDate(item.breachedAt)}</td><td className="px-4 py-2.5"><StatusBadge status={item.status} /></td></tr>
                )) : <tr><td colSpan={6}><EmptyState icon={AlertOctagon} title="No SLA breaches" description="No breached obligations in the filtered dataset." /></td></tr>}
              </tbody>
            </table>
          </div>
          {data && data.breachHistory.length > 12 ? <p className="border-t border-border px-4 py-2 text-2xs text-muted-foreground">Showing the 12 most recent of {data.breachHistory.length} breach records.</p> : null}
        </Card>
      </div>

      <div className="mt-4 rounded-lg border border-border bg-card p-4 text-2xs leading-5 text-muted-foreground" data-testid="metric-definitions">
        <p className="mb-1.5 text-xs font-semibold text-foreground">Metric definitions &amp; denominators</p>
        <ul className="list-disc space-y-1 pl-4">
          <li><span className="font-medium text-foreground">Scope:</span> incidents whose creation time falls in the selected date range, whose severity matches, whose client you may access, and whose owner matches the analyst filter. All metrics use this filtered set.</li>
          <li><span className="font-medium text-foreground">MTTA:</span> mean of acknowledgedAt − createdAt over incidents with an acknowledgement timestamp (null displayed as N/A when none exist).</li>
          <li><span className="font-medium text-foreground">MTTR:</span> mean of resolvedAt − createdAt over incidents with a resolution timestamp (null displayed as N/A when none exist).</li>
          <li><span className="font-medium text-foreground">Acknowledgement SLA compliance:</span> acknowledgement obligations that are completed (acknowledged on time or breached) = compliant + breached. Pending, non-breached open obligations are excluded. Compliance = compliant ÷ (compliant + breached). N/A when zero completed obligations.</li>
          <li><span className="font-medium text-foreground">Resolution SLA compliance:</span> same rule for resolution obligations (resolved on time or breached, including deadlines passed while unresolved). Pending obligations excluded.</li>
          <li><span className="font-medium text-foreground">Overall SLA compliance:</span> compliant acknowledgement + resolution obligations divided by all completed (compliant + breached) obligations. Breaches remain counted after later acknowledgement or resolution.</li>
          <li><span className="font-medium text-foreground">Breach history:</span> one row per breached obligation. A breach is recorded at the deadline by the SLA worker, or at late completion if the worker has not yet run.</li>
        </ul>
        {data ? <p className="mt-2">Computed at {formatDate(data.generatedAt, true)}. Acknowledgement statuses: {Object.entries(SLA_STATUS_LABEL).map(([key, label]) => `${label}=${key}`).join(', ')}.</p> : null}
      </div>
    </div>
  );
}
