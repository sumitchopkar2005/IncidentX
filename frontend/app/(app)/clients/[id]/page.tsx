'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, Pencil, Plus, Server, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, PageHeader, SeverityBadge, StatusBadge, UserAvatar } from '@/components/domain';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Dialog, DialogContent, Field, Input, Select, Skeleton, Switch, Textarea } from '@/components/ui';
import { ClientFields, clientPayload, type ClientDraft } from '@/features/clients/client-form';
import { clientsApi, slaApi, usersApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { canManageClients, formatDate, ROLE_LABEL, SEVERITY_LABEL } from '@/lib/utils';
import type { Environment, SLAPolicy, SystemRecord } from '@/types';

const ENVS: Environment[] = ['PRODUCTION', 'STAGING', 'DEVELOPMENT'];
const SEV_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

interface SystemDraft { id?: string; name: string; type: string; description: string; environment: Environment; active: boolean }
const EMPTY_SYSTEM: SystemDraft = { name: '', type: '', description: '', environment: 'PRODUCTION', active: true };

export default function ClientDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { role } = useAuth();
  const manager = canManageClients(role);
  const queryClient = useQueryClient();

  const query = useQuery({ queryKey: ['client', id], queryFn: async () => (await clientsApi.get(id)).data });
  const policiesQuery = useQuery({ queryKey: ['sla-policies'], queryFn: async () => (await slaApi.list()).data });
  const usersQuery = useQuery({ queryKey: ['users', 'all'], queryFn: async () => (await usersApi.list()).data, enabled: manager });
  const client = query.data;

  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState<ClientDraft | null>(null);
  const [systemOpen, setSystemOpen] = useState(false);
  const [systemDraft, setSystemDraft] = useState<SystemDraft>(EMPTY_SYSTEM);
  const [memberToAdd, setMemberToAdd] = useState('');

  useEffect(() => {
    if (editOpen && client) {
      setDraft({
        name: client.name,
        code: client.code,
        industry: client.industry,
        description: client.description ?? '',
        contactPerson: client.contactPerson,
        contactEmail: client.contactEmail,
        contactPhone: client.contactPhone ?? '',
        active: client.active,
      });
    }
  }, [editOpen, client]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['client', id] });
    void queryClient.invalidateQueries({ queryKey: ['clients'] });
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
  };

  const updateMutation = useMutation({ mutationFn: (body: unknown) => clientsApi.update(id, body), onSuccess: () => { toast.success('Client updated'); setEditOpen(false); invalidate(); }, onError: (error) => toast.error('Client could not be updated', { description: errorMessage(error) }) });
  const toggleMutation = useMutation({ mutationFn: (active: boolean) => clientsApi.update(id, { active }), onSuccess: (result) => { toast.success(result.data.active ? 'Client activated' : 'Client deactivated'); invalidate(); }, onError: (error) => toast.error('Status could not be changed', { description: errorMessage(error) }) });
  const systemMutation = useMutation({
    mutationFn: (value: SystemDraft) => {
      const body = { name: value.name.trim(), type: value.type.trim(), description: value.description.trim() || null, environment: value.environment, active: value.active };
      return value.id ? clientsApi.updateSystem(value.id, body) : clientsApi.addSystem(id, body);
    },
    onSuccess: (_result, value) => { toast.success(value.id ? 'System updated' : 'System added'); setSystemOpen(false); invalidate(); },
    onError: (error) => toast.error('System could not be saved', { description: errorMessage(error) }),
  });
  const addMemberMutation = useMutation({
    mutationFn: (userId: string) => clientsApi.addMember(id, userId),
    onSuccess: () => { toast.success('Team member added'); setMemberToAdd(''); invalidate(); void queryClient.invalidateQueries({ queryKey: ['users'] }); },
    onError: (error) => toast.error('Member could not be added', { description: errorMessage(error) }),
  });
  const removeMemberMutation = useMutation({
    mutationFn: (userId: string) => clientsApi.removeMember(id, userId),
    onSuccess: () => { toast.success('Team member removed'); invalidate(); void queryClient.invalidateQueries({ queryKey: ['users'] }); },
    onError: (error) => toast.error('Member could not be removed', { description: errorMessage(error) }),
  });

  const effectivePolicies = useMemo(() => {
    const policies: SLAPolicy[] = policiesQuery.data ?? [];
    return SEV_ORDER.map((severity) => {
      const override = policies.find((policy) => policy.severity === severity && policy.clientId === id && policy.active);
      const global = policies.find((policy) => policy.severity === severity && policy.clientId === null);
      const chosen = override ?? global;
      return { severity, ackMinutes: override?.ackMinutes ?? global?.ackMinutes ?? 0, resolveMinutes: override?.resolveMinutes ?? global?.resolveMinutes ?? 0, source: override ? 'Client override' : 'Global default', name: chosen?.name ?? '—' };
    });
  }, [policiesQuery.data, id]);

  const availableUsers = (usersQuery.data ?? []).filter((entry) => entry.active && !client?.members.some((member) => member.userId === entry.id));

  if (query.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-72 lg:col-span-2" /><Skeleton className="h-72" /></div></div>;
  if (query.isError || !client) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;

  const openSystem = (system?: SystemRecord) => {
    setSystemDraft(system ? { id: system.id, name: system.name, type: system.type, description: system.description ?? '', environment: system.environment, active: system.active } : EMPTY_SYSTEM);
    setSystemOpen(true);
  };

  return (
    <div>
      <div className="mb-3"><Button asChild variant="ghost" size="sm" className="-ml-2"><Link href="/clients"><ArrowLeft /> Clients</Link></Button></div>
      <PageHeader title={client.name} description={`${client.code} · ${client.industry} · Client since ${formatDate(client.createdAt)}`}>
        <Badge variant={client.active ? 'success' : 'outline'}>{client.active ? 'Active' : 'Inactive'}</Badge>
        {manager ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}><Pencil /> Edit client</Button>
            <Button size="sm" variant={client.active ? 'outline' : 'default'} disabled={toggleMutation.isPending} onClick={() => toggleMutation.mutate(!client.active)}>{client.active ? 'Deactivate' : 'Activate'}</Button>
          </>
        ) : null}
      </PageHeader>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader><CardTitle>Client profile</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div><p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Description</p><p className="mt-1 text-sm leading-6">{client.description || <span className="text-muted-foreground">Not recorded</span>}</p></div>
              <div className="space-y-2 text-xs">
                {[['Primary contact', client.contactPerson], ['Email', client.contactEmail], ['Phone', client.contactPhone || 'Not recorded'], ['Last updated', formatDate(client.updatedAt)]].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3"><span className="text-muted-foreground">{label}</span><span className="text-right font-medium">{value}</span></div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div><CardTitle>Systems &amp; assets ({client.systems.length})</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Deactivating a system prevents new incident links while preserving historical references.</p></div>
              {manager ? <Button size="sm" variant="outline" onClick={() => openSystem()}><Plus /> Add system</Button> : null}
            </CardHeader>
            <CardContent className="p-0">
              {client.systems.length === 0 ? <EmptyState icon={Server} title="No systems registered" description="Add the client’s affected systems so incidents can reference them." /> : (
                <div className="overflow-x-auto"><table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2 font-medium">System</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Environment</th><th className="px-3 py-2 font-medium">Status</th><th className="px-4 py-2 text-right font-medium">Action</th></tr></thead>
                  <tbody className="divide-y divide-border">{client.systems.map((system) => (
                    <tr key={system.id}><td className="px-4 py-2.5"><p className="font-semibold">{system.name}</p>{system.description ? <p className="mt-0.5 line-clamp-1 text-2xs text-muted-foreground">{system.description}</p> : null}</td><td className="px-3 py-2.5 text-muted-foreground">{system.type}</td><td className="px-3 py-2.5 uppercase text-muted-foreground">{system.environment.toLowerCase()}</td><td className="px-3 py-2.5"><Badge variant={system.active ? 'success' : 'outline'}>{system.active ? 'Active' : 'Inactive'}</Badge></td><td className="px-4 py-2.5 text-right">{manager ? <Button size="sm" variant="ghost" onClick={() => openSystem(system)}><Pencil /> Edit</Button> : <span className="text-muted-foreground">—</span>}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><div><CardTitle>Recent incidents</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Latest 10 incidents for this client. Open the incident list for the complete history.</p></div><Button asChild size="sm" variant="outline"><Link href={`/incidents?clientId=${client.id}`}>All incidents</Link></Button></CardHeader>
            <CardContent className="p-0">
              {client.recentIncidents.length === 0 ? <EmptyState icon={Building2} title="No incidents recorded" description="Incidents created for this client will appear here." /> : (
                <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Incident</th><th className="px-3 py-2 font-medium">Severity</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Owner</th><th className="px-4 py-2 font-medium">Created</th></tr></thead>
                  <tbody className="divide-y divide-border">{client.recentIncidents.map((incident) => (
                    <tr key={incident.id} className="hover:bg-muted/30"><td className="px-4 py-2.5"><Link href={`/incidents/${incident.id}`} className="font-semibold text-primary hover:underline">{incident.number}</Link><Link href={`/incidents/${incident.id}`} className="mt-0.5 block max-w-[280px] truncate font-medium hover:text-primary">{incident.title}</Link></td><td className="px-3 py-2.5"><SeverityBadge severity={incident.severity} /></td><td className="px-3 py-2.5"><StatusBadge status={incident.status} /></td><td className="px-3 py-2.5 text-muted-foreground">{incident.assignee?.name ?? 'Unassigned'}</td><td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{formatDate(incident.createdAt)}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><div><CardTitle>Team members ({client.members.length})</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Members can view and work on this client’s incidents. Admins always have access.</p></div></CardHeader>
            <CardContent className="space-y-3">
              {client.members.length === 0 ? <p className="text-xs text-muted-foreground">No team members are assigned yet.</p> : (
                <ul className="space-y-2">{client.members.map((member) => (
                  <li key={member.id} className="flex items-center gap-2.5 rounded-md border border-border px-2.5 py-2">
                    <UserAvatar name={member.user.name} role={member.user.role} size="sm" />
                    <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{member.user.name}</p><p className="truncate text-2xs text-muted-foreground">{ROLE_LABEL[member.user.role]} · {member.user.email}</p></div>
                    {manager ? <Button variant="ghost" size="icon" aria-label={`Remove ${member.user.name} from client`} disabled={removeMemberMutation.isPending} onClick={() => removeMemberMutation.mutate(member.userId)}><Trash2 className="size-3.5 text-muted-foreground" /></Button> : null}
                  </li>
                ))}</ul>
              )}
              {manager ? (
                <div className="border-t border-border pt-3">
                  <label htmlFor="add-member" className="mb-1.5 block text-2xs font-medium text-muted-foreground">Add an active user</label>
                  <div className="flex gap-2">
                    <Select id="add-member" value={memberToAdd} onChange={(e) => setMemberToAdd(e.target.value)}>
                      <option value="">Select user…</option>
                      {availableUsers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} — {ROLE_LABEL[entry.role]}</option>)}
                    </Select>
                    <Button size="icon" aria-label="Add member" disabled={!memberToAdd || addMemberMutation.isPending} onClick={() => addMemberMutation.mutate(memberToAdd)}><UserPlus /></Button>
                  </div>
                  {availableUsers.length === 0 && usersQuery.data ? <p className="mt-1.5 text-2xs text-muted-foreground">All active users already have access or no users are available.</p> : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><div><CardTitle>Effective SLA policies</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Client overrides take priority over global defaults for new incidents and severity changes.</p></div></CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Severity</th><th className="px-3 py-2 font-medium">Ack</th><th className="px-3 py-2 font-medium">Resolve</th><th className="px-3 py-2 font-medium">Source</th></tr></thead>
                <tbody className="divide-y divide-border">{effectivePolicies.map((policy) => (
                  <tr key={policy.severity}><td className="px-3 py-2 font-medium">{SEVERITY_LABEL[policy.severity]}</td><td className="px-3 py-2 tabular-nums">{policy.ackMinutes}m</td><td className="px-3 py-2 tabular-nums">{policy.resolveMinutes}m</td><td className="px-3 py-2"><Badge variant={policy.source === 'Client override' ? 'default' : 'outline'}>{policy.source === 'Client override' ? 'Override' : 'Global'}</Badge></td></tr>
                ))}</tbody>
              </table>
              <p className="border-t border-border px-3 py-2.5 text-[10px] leading-4 text-muted-foreground">Existing incidents keep their snapshotted SLA values and deadlines when a policy changes. Managers can edit this client’s overrides on the SLA Policies page.</p>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={editOpen} onOpenChange={(open) => { if (!updateMutation.isPending) setEditOpen(open); }}>
        <DialogContent className="max-w-2xl" title="Edit client" description={role === 'ADMIN' ? 'Update client profile details.' : 'Update client profile details. Only administrators can change the client code.'}>
          {draft ? (
            <div className="space-y-4">
              <ClientFields draft={draft} onChange={setDraft} codeDisabled={role !== 'ADMIN'} />
              <div className="flex justify-end gap-2"><Button variant="outline" disabled={updateMutation.isPending} onClick={() => setEditOpen(false)}>Cancel</Button><Button disabled={updateMutation.isPending} onClick={() => updateMutation.mutate(clientPayload(draft))}>{updateMutation.isPending ? 'Saving…' : 'Save client'}</Button></div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={systemOpen} onOpenChange={(open) => { if (!systemMutation.isPending) setSystemOpen(open); }}>
        <DialogContent title={systemDraft.id ? 'Edit system' : 'Add system'} description="Systems are scoped to this client and can be linked to incidents and webhook alerts.">
          <div className="space-y-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="System name" htmlFor="sys-name" required><Input id="sys-name" value={systemDraft.name} onChange={(e) => setSystemDraft({ ...systemDraft, name: e.target.value })} placeholder="Authentication Server" /></Field>
              <Field label="System type" htmlFor="sys-type" required><Input id="sys-type" value={systemDraft.type} onChange={(e) => setSystemDraft({ ...systemDraft, type: e.target.value })} placeholder="API Gateway" /></Field>
              <Field label="Environment" htmlFor="sys-env" required><Select id="sys-env" value={systemDraft.environment} onChange={(e) => setSystemDraft({ ...systemDraft, environment: e.target.value as Environment })}>{ENVS.map((env) => <option key={env} value={env}>{env.charAt(0) + env.slice(1).toLowerCase()}</option>)}</Select></Field>
              <Field label="Status" htmlFor="sys-active" hint={systemDraft.active ? 'Available for new incidents.' : 'Hidden from new incident and webhook selection.'}><div className="flex h-9 items-center gap-2 rounded-md border border-input px-3"><Switch id="sys-active" checked={systemDraft.active} onCheckedChange={(checked) => setSystemDraft({ ...systemDraft, active: checked })} /><span className="text-xs">{systemDraft.active ? 'Active' : 'Inactive'}</span></div></Field>
            </div>
            <Field label="Description" htmlFor="sys-desc"><Textarea id="sys-desc" rows={3} value={systemDraft.description} onChange={(e) => setSystemDraft({ ...systemDraft, description: e.target.value })} placeholder="Purpose and operational notes…" /></Field>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={systemMutation.isPending} onClick={() => setSystemOpen(false)}>Cancel</Button><Button disabled={systemMutation.isPending} onClick={() => systemMutation.mutate(systemDraft)}>{systemMutation.isPending ? 'Saving…' : systemDraft.id ? 'Save system' : 'Add system'}</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
