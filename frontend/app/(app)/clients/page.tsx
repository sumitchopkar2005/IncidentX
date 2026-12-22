'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, FilterBar, PageHeader, Pagination } from '@/components/domain';
import { Badge, Button, Card, Dialog, DialogContent, Input, Select, Skeleton } from '@/components/ui';
import { ClientFields, EMPTY_CLIENT_DRAFT, clientPayload, type ClientDraft } from '@/features/clients/client-form';
import { clientsApi } from '@/services';
import { useDebouncedValue } from '@/hooks/use-utils';
import { errorMessage } from '@/lib/api';
import { canManageClients, formatDate } from '@/lib/utils';

export default function ClientsPage() {
  const { role } = useAuth();
  const manager = canManageClients(role);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState<ClientDraft>(EMPTY_CLIENT_DRAFT);
  const debounced = useDebouncedValue(search, 300);
  const pageSize = 12;

  useEffect(() => setPage(1), [debounced, active]);

  const query = useQuery({
    queryKey: ['clients', 'list', { search: debounced, active, page }],
    queryFn: () => clientsApi.list({ search: debounced.trim() || undefined, active: active || undefined, page, pageSize }),
  });

  const createMutation = useMutation({
    mutationFn: () => clientsApi.create(clientPayload(draft)),
    onSuccess: (result) => {
      toast.success(`${result.data.name} created`);
      setCreateOpen(false);
      setDraft(EMPTY_CLIENT_DRAFT);
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (error) => toast.error('Client could not be created', { description: errorMessage(error) }),
  });

  const clients = query.data?.data ?? [];
  const meta = query.data?.meta;

  return (
    <div>
      <PageHeader title="Clients" description="Organizations you support, their affected systems, team membership, and SLA overrides. Historical incident references remain when a client is deactivated.">
        {manager ? <Button size="sm" onClick={() => { setDraft(EMPTY_CLIENT_DRAFT); setCreateOpen(true); }}><Plus /> New client</Button> : null}
      </PageHeader>

      <FilterBar>
        <div className="min-w-[200px] flex-1 sm:max-w-xs">
          <label htmlFor="client-search" className="mb-1 block text-2xs font-medium text-muted-foreground">Search</label>
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input id="client-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code, industry, contact…" className="pl-8" /></div>
        </div>
        <div className="w-40">
          <label htmlFor="client-status-filter" className="mb-1 block text-2xs font-medium text-muted-foreground">Status</label>
          <Select id="client-status-filter" value={active} onChange={(e) => setActive(e.target.value)}><option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option></Select>
        </div>
      </FilterBar>

      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /> : query.isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44 w-full" />)}</div>
      ) : clients.length === 0 ? (
        <Card><EmptyState icon={Building2} title="No clients found" description={search || active ? 'Adjust the search or status filter.' : 'Create a client to begin organizing incidents, systems, and team access.'} action={manager ? <Button size="sm" onClick={() => setCreateOpen(true)}><Plus /> New client</Button> : undefined} /></Card>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {clients.map((client) => (
              <Card key={client.id} className="flex flex-col p-4 transition-colors hover:border-primary/40">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/clients/${client.id}`} className="block truncate text-sm font-semibold hover:text-primary">{client.name}</Link>
                    <p className="mt-0.5 font-mono text-2xs text-muted-foreground">{client.code} · {client.industry}</p>
                  </div>
                  <Badge variant={client.active ? 'success' : 'outline'}>{client.active ? 'Active' : 'Inactive'}</Badge>
                </div>
                <p className="mt-2.5 line-clamp-2 min-h-[2rem] text-xs leading-4 text-muted-foreground">{client.description || 'No description recorded.'}</p>
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/35 p-2 text-center">
                  <div><p className="text-sm font-semibold tabular-nums">{client._count.incidents}</p><p className="text-[10px] text-muted-foreground">Incidents</p></div>
                  <div><p className="text-sm font-semibold tabular-nums">{client._count.systems}</p><p className="text-[10px] text-muted-foreground">Systems</p></div>
                  <div><p className="text-sm font-semibold tabular-nums">{client._count.members}</p><p className="text-[10px] text-muted-foreground">Team members</p></div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                  <span className="truncate">{client.contactPerson}</span>
                  <span className="shrink-0">{formatDate(client.updatedAt)}</span>
                </div>
                <Button asChild variant="outline" size="sm" className="mt-3 w-full"><Link href={`/clients/${client.id}`}>Open client</Link></Button>
              </Card>
            ))}
          </div>
          {meta ? <Card className="mt-3"><Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /></Card> : null}
        </>
      )}

      <Dialog open={createOpen} onOpenChange={(open) => { if (!createMutation.isPending) setCreateOpen(open); }}>
        <DialogContent className="max-w-2xl" title="Create client" description="Managers who create a client are added to its team automatically. Administrators can access every client.">
          <div className="space-y-4">
            <ClientFields draft={draft} onChange={setDraft} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={createMutation.isPending} onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button disabled={createMutation.isPending} onClick={() => createMutation.mutate()}>{createMutation.isPending ? 'Creating…' : 'Create client'}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
