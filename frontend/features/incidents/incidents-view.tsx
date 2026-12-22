'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, ShieldCheck } from 'lucide-react';
import { EmptyState, ErrorState, FilterBar, PageHeader, Pagination, SeverityBadge, SlaBadge, StatusBadge, TableSkeleton, UserAvatar } from '@/components/domain';
import { Button, Card, Input, Select } from '@/components/ui';
import { clientsApi, incidentsApi } from '@/services';
import { useDebouncedValue } from '@/hooks/use-utils';
import { errorMessage } from '@/lib/api';
import { countdownLabel, formatDate, SEVERITY_LABEL, SLA_STATUS_LABEL, STATUS_LABEL, timeAgo } from '@/lib/utils';
import type { Incident, IncidentStatus, Severity } from '@/types';

const SEVERITIES: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const STATUSES: IncidentStatus[] = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'];
const PAGE_SIZE = 15;

export function IncidentsView({ mine = false }: { mine?: boolean }) {
  const [search, setSearch] = useState('');
  const [clientId, setClientId] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [slaStatus, setSlaStatus] = useState('');
  const [ownerScope, setOwnerScope] = useState('');
  const [sort, setSort] = useState('createdAt:desc');
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search, 300);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('search');
    if (initial) setSearch(initial);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, clientId, severity, status, slaStatus, ownerScope, sort, mine]);

  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });

  const params = useMemo(() => {
    const [sortBy, sortDir] = sort.split(':');
    return {
      page,
      pageSize: PAGE_SIZE,
      search: debouncedSearch.trim() || undefined,
      clientId: clientId || undefined,
      severity: severity || undefined,
      status: status || undefined,
      slaStatus: slaStatus || undefined,
      assigneeId: mine ? 'me' : ownerScope || undefined,
      sortBy,
      sortDir,
    };
  }, [page, debouncedSearch, clientId, severity, status, slaStatus, ownerScope, sort, mine]);

  const query = useQuery({
    queryKey: ['incidents', mine ? 'my' : 'all', params],
    queryFn: () => incidentsApi.list(params),
    refetchInterval: 20_000,
  });

  const incidents = query.data?.data ?? [];
  const meta = query.data?.meta;
  const activeFilters = [search, clientId, severity, status, slaStatus, mine ? '' : ownerScope].filter(Boolean).length;

  const clear = () => {
    setSearch('');
    setClientId('');
    setSeverity('');
    setStatus('');
    setSlaStatus('');
    setOwnerScope('');
    setSort('createdAt:desc');
  };

  return (
    <div>
      <PageHeader
        title={mine ? 'My Incidents' : 'All Incidents'}
        description={mine ? 'Incidents currently assigned to you across every authorized client.' : 'Search, filter, sort, and open incidents across the clients you are authorized to support.'}
      >
        <Button asChild size="sm"><Link href="/incidents/new"><Plus /> New incident</Link></Button>
      </PageHeader>

      <FilterBar>
        <div className="min-w-[180px] flex-1 sm:max-w-[240px]">
          <label htmlFor="inc-search" className="mb-1 block text-2xs font-medium text-muted-foreground">Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input id="inc-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ID, title, description…" className="pl-8" />
          </div>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-40">
          <label htmlFor="inc-client" className="mb-1 block text-2xs font-medium text-muted-foreground">Client</label>
          <Select id="inc-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">All clients</option>
            {clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-32">
          <label htmlFor="inc-severity" className="mb-1 block text-2xs font-medium text-muted-foreground">Severity</label>
          <Select id="inc-severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">All</option>
            {SEVERITIES.map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="inc-status" className="mb-1 block text-2xs font-medium text-muted-foreground">Status</label>
          <Select id="inc-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABEL[value]}</option>)}
          </Select>
        </div>
        <div className="w-[calc(50%-0.35rem)] sm:w-36">
          <label htmlFor="inc-sla" className="mb-1 block text-2xs font-medium text-muted-foreground">SLA status</label>
          <Select id="inc-sla" value={slaStatus} onChange={(e) => setSlaStatus(e.target.value)}>
            <option value="">Any SLA state</option>
            {Object.entries(SLA_STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
        {!mine ? (
          <div className="w-[calc(50%-0.35rem)] sm:w-36">
            <label htmlFor="inc-owner" className="mb-1 block text-2xs font-medium text-muted-foreground">Owner</label>
            <Select id="inc-owner" value={ownerScope} onChange={(e) => setOwnerScope(e.target.value)}>
              <option value="">Anyone</option>
              <option value="me">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
            </Select>
          </div>
        ) : null}
        <div className="w-[calc(50%-0.35rem)] sm:w-44">
          <label htmlFor="inc-sort" className="mb-1 block text-2xs font-medium text-muted-foreground">Sort by</label>
          <Select id="inc-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="createdAt:desc">Newest created</option>
            <option value="createdAt:asc">Oldest created</option>
            <option value="updatedAt:desc">Recently updated</option>
            <option value="severity:asc">Severity (critical first)</option>
            <option value="status:asc">Lifecycle stage</option>
            <option value="ackDueAt:asc">Acknowledgement deadline</option>
            <option value="resolveDueAt:asc">Resolution deadline</option>
          </Select>
        </div>
        {activeFilters > 0 || sort !== 'createdAt:desc' ? <Button variant="ghost" size="sm" onClick={clear}>Clear</Button> : null}
      </FilterBar>

      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Incident</th>
                  <th className="px-3 py-2.5 font-semibold">Client</th>
                  <th className="px-3 py-2.5 font-semibold">Severity</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold">SLA</th>
                  <th className="px-3 py-2.5 font-semibold">Owner</th>
                  <th className="px-3 py-2.5 font-semibold">Created</th>
                  <th className="px-4 py-2.5 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.isLoading ? (
                  <tr><td colSpan={8}><TableSkeleton rows={7} cols={6} /></td></tr>
                ) : incidents.length === 0 ? (
                  <tr>
                    <td colSpan={8}>
                      <EmptyState
                        icon={ShieldCheck}
                        title={activeFilters > 0 ? 'No incidents match these filters' : mine ? 'No incidents are assigned to you' : 'No incidents yet'}
                        description={activeFilters > 0 ? 'Try removing a filter or searching for a different term.' : mine ? 'Claim an unassigned incident or ask a manager to assign work to you.' : 'Create the first incident to start tracking response and SLA deadlines.'}
                        action={activeFilters > 0 ? <Button variant="outline" size="sm" onClick={clear}>Clear filters</Button> : <Button asChild size="sm"><Link href="/incidents/new">Create incident</Link></Button>}
                      />
                    </td>
                  </tr>
                ) : (
                  incidents.map((incident: Incident) => {
                    const ack = countdownLabel(incident.ackDueAt, Date.now());
                    const resolved = incident.sla.resolve;
                    return (
                      <tr key={incident.id} className="align-top transition-colors hover:bg-muted/35">
                        <td className="max-w-[320px] px-4 py-3">
                          <Link href={`/incidents/${incident.id}`} className="font-mono text-[11px] font-semibold text-primary hover:underline">{incident.number}</Link>
                          <Link href={`/incidents/${incident.id}`} className="mt-0.5 block truncate font-semibold text-foreground hover:text-primary">{incident.title}</Link>
                          <p className="mt-0.5 text-2xs text-muted-foreground">{incident.category} · {incident.source === 'WEBHOOK' ? 'Webhook' : 'Manual'}</p>
                        </td>
                        <td className="px-3 py-3">
                          <span className="font-medium">{incident.client.name}</span>
                          <p className="mt-0.5 font-mono text-2xs text-muted-foreground">{incident.client.code}</p>
                        </td>
                        <td className="px-3 py-3"><SeverityBadge severity={incident.severity} /></td>
                        <td className="px-3 py-3"><StatusBadge status={incident.status} /></td>
                        <td className="px-3 py-3">
                          <SlaBadge status={incident.sla.status} />
                          <p className="mt-1 whitespace-nowrap text-2xs text-muted-foreground">
                            Ack {incident.sla.ack.completed ? (incident.sla.ack.status === 'MET' ? 'met' : 'missed') : ack.overdue ? 'overdue' : ack.text.replace(' left', '')}
                            {' · '}Resolve {resolved.completed ? (resolved.status === 'MET' ? 'met' : 'missed') : resolved.breached ? 'overdue' : `${Math.max(0, Math.round(resolved.remainingMs / 60000))}m`}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          {incident.assignee ? (
                            <span className="flex items-center gap-1.5"><UserAvatar name={incident.assignee.name} role={incident.assignee.role} size="sm" className="size-6 text-[10px]" /><span className="whitespace-nowrap">{incident.assignee.name}</span></span>
                          ) : (
                            <span className="text-2xs font-semibold text-amber-700 dark:text-amber-400">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-muted-foreground" title={formatDate(incident.createdAt)}>{timeAgo(incident.createdAt)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground" title={formatDate(incident.updatedAt)}>{timeAgo(incident.updatedAt)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
        </Card>
      )}
    </div>
  );
}
