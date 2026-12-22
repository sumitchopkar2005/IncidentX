'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Pencil, Plus, Timer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, ForbiddenView, PageHeader, TableSkeleton } from '@/components/domain';
import { Badge, Button, Card, Dialog, DialogContent, Field, Input, Select, Switch } from '@/components/ui';
import { clientsApi, slaApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { SEVERITY_LABEL } from '@/lib/utils';
import type { Role, SLAPolicy, Severity } from '@/types';

interface PolicyDraft { name: string; severity: Severity; ackMinutes: number; resolveMinutes: number; clientId: string; active: boolean }

export default function SlaSettingsPage() {
  const { role } = useAuth();
  if (role !== 'ADMIN' && role !== 'SOC_MANAGER') return <ForbiddenView message="SLA policy configuration is available to administrators and SOC managers." />;
  return <SlaSettings role={role} />;
}

function SlaSettings({ role }: { role: Role }) {
  const isAdmin = role === 'ADMIN';
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<SLAPolicy | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SLAPolicy | null>(null);
  const [draft, setDraft] = useState<PolicyDraft>({ name: '', severity: 'HIGH', ackMinutes: 30, resolveMinutes: 240, clientId: '', active: true });
  const [createDraft, setCreateDraft] = useState<PolicyDraft>({ name: '', severity: 'HIGH', ackMinutes: 30, resolveMinutes: 240, clientId: '', active: true });
  const [createScope, setCreateScope] = useState<'GLOBAL' | 'CLIENT'>(isAdmin ? 'GLOBAL' : 'CLIENT');

  const policiesQuery = useQuery({ queryKey: ['sla-policies'], queryFn: async () => (await slaApi.list()).data });
  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const policies = policiesQuery.data ?? [];
  const globals = policies.filter((policy) => !policy.clientId);
  const overrides = policies.filter((policy) => policy.clientId);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['sla-policies'] });
  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error('No policy selected');
      return slaApi.update(editing.id, { name: draft.name.trim(), ackMinutes: Number(draft.ackMinutes), resolveMinutes: Number(draft.resolveMinutes), active: draft.active });
    },
    onSuccess: () => { toast.success('SLA policy updated. Existing incident deadlines were not changed.'); setEditOpen(false); invalidate(); },
    onError: (error) => toast.error('Policy could not be updated', { description: errorMessage(error) }),
  });
  const createMutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { name: createDraft.name.trim(), severity: createDraft.severity, ackMinutes: Number(createDraft.ackMinutes), resolveMinutes: Number(createDraft.resolveMinutes), active: createDraft.active, clientId: createScope === 'GLOBAL' ? null : createDraft.clientId || null };
      if (createScope === 'GLOBAL') delete body.clientId;
      return slaApi.create(body);
    },
    onSuccess: () => { toast.success('SLA policy created'); setCreateOpen(false); invalidate(); },
    onError: (error) => toast.error('Policy could not be created', { description: errorMessage(error) }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => slaApi.remove(id),
    onSuccess: () => { toast.success('Client SLA override deleted. The global policy now applies to new incidents.'); setDeleteTarget(null); invalidate(); },
    onError: (error) => toast.error('Override could not be deleted', { description: errorMessage(error) }),
  });

  const openEdit = (policy: SLAPolicy) => {
    setEditing(policy);
    setDraft({ name: policy.name, severity: policy.severity, ackMinutes: policy.ackMinutes, resolveMinutes: policy.resolveMinutes, clientId: policy.clientId ?? '', active: policy.active });
    setEditOpen(true);
  };
  const openCreate = () => {
    const scope = isAdmin ? 'GLOBAL' : 'CLIENT';
    setCreateScope(scope);
    setCreateDraft({ name: '', severity: 'HIGH', ackMinutes: 30, resolveMinutes: 240, clientId: clientsQuery.data?.[0]?.id ?? '', active: true });
    setCreateOpen(true);
  };

  return (
    <div>
      <PageHeader title="SLA Policies" description="Configure acknowledgement and resolution targets. Client-specific overrides take priority over global defaults. Changes apply to new incidents and severity changes only; existing incident deadlines stay stable unless severity is changed.">
        <Button size="sm" onClick={openCreate}><Plus /> New policy</Button>
      </PageHeader>

      <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs leading-5 text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/20 dark:text-blue-200">
        <Clock className="mt-0.5 size-4 shrink-0" />
        <p><span className="font-semibold">How changes work:</span> editing a policy never rewrites existing incidents. When a manager changes an incident’s severity, both deadlines are recalculated from the original creation time using the effective policy for the new severity. Stored warning and breach history is never erased. Global policies can be deactivated rather than deleted; managers can create and delete overrides for clients they are assigned to.</p>
      </div>

      {policiesQuery.isError ? <ErrorState message={errorMessage(policiesQuery.error)} onRetry={() => void policiesQuery.refetch()} /> : (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3"><div><h2 className="text-sm font-semibold">Global default policies</h2><p className="mt-0.5 text-xs text-muted-foreground">Used when a client has no active override for the incident severity.</p></div><Badge variant="outline">{globals.length} policies</Badge></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Policy</th><th className="px-3 py-2.5 font-semibold">Severity</th><th className="px-3 py-2.5 font-semibold">Acknowledge SLA</th><th className="px-3 py-2.5 font-semibold">Resolution SLA</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5 text-right font-semibold">Action</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {policiesQuery.isLoading ? <tr><td colSpan={6}><TableSkeleton rows={4} cols={5} /></td></tr> : globals.map((policy) => (
                    <tr key={policy.id} className="hover:bg-muted/30"><td className="px-4 py-3 font-semibold">{policy.name}</td><td className="px-3 py-3"><Badge>{SEVERITY_LABEL[policy.severity]}</Badge></td><td className="px-3 py-3 tabular-nums">{policy.ackMinutes} min <span className="text-muted-foreground">({Math.round((policy.ackMinutes / 60) * 100) / 100}h)</span></td><td className="px-3 py-3 tabular-nums">{policy.resolveMinutes} min <span className="text-muted-foreground">({Math.round((policy.resolveMinutes / 60) * 100) / 100}h)</span></td><td className="px-3 py-3"><Badge variant={policy.active ? 'success' : 'outline'}>{policy.active ? 'Active' : 'Inactive'}</Badge></td><td className="px-4 py-3 text-right">{isAdmin ? <Button size="sm" variant="outline" onClick={() => openEdit(policy)}><Pencil /> Edit</Button> : <span className="text-2xs text-muted-foreground">Admin managed</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!policiesQuery.isLoading && globals.length === 0 ? <EmptyState icon={Timer} title="No global policies" description="Built-in default values apply until a global policy is created." /> : null}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3"><div><h2 className="text-sm font-semibold">Client-specific overrides</h2><p className="mt-0.5 text-xs text-muted-foreground">Only overrides for clients you are authorized to manage are shown.</p></div><Badge variant="outline">{overrides.length} overrides</Badge></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Policy</th><th className="px-3 py-2.5 font-semibold">Client</th><th className="px-3 py-2.5 font-semibold">Severity</th><th className="px-3 py-2.5 font-semibold">Acknowledge</th><th className="px-3 py-2.5 font-semibold">Resolution</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5 text-right font-semibold">Actions</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {overrides.map((policy) => (
                    <tr key={policy.id} className="hover:bg-muted/30"><td className="px-4 py-3 font-semibold">{policy.name}</td><td className="px-3 py-3"><span className="font-medium">{policy.client?.name}</span><span className="ml-1.5 font-mono text-2xs text-muted-foreground">{policy.client?.code}</span></td><td className="px-3 py-3"><Badge>{SEVERITY_LABEL[policy.severity]}</Badge></td><td className="px-3 py-3 tabular-nums">{policy.ackMinutes} min</td><td className="px-3 py-3 tabular-nums">{policy.resolveMinutes} min</td><td className="px-3 py-3"><Badge variant={policy.active ? 'success' : 'outline'}>{policy.active ? 'Active' : 'Inactive'}</Badge></td><td className="px-4 py-3 text-right"><div className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => openEdit(policy)}><Pencil /> Edit</Button><Button size="sm" variant="ghost" aria-label={`Delete ${policy.name}`} onClick={() => setDeleteTarget(policy)}><Trash2 /></Button></div></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {overrides.length === 0 ? <EmptyState icon={Timer} title="No client overrides" description="Global default policies apply to every client until an override is added." /> : null}
          </Card>
        </div>
      )}

      <Dialog open={editOpen} onOpenChange={(value) => { if (!updateMutation.isPending) setEditOpen(value); }}>
        <DialogContent title={`Edit ${editing?.name ?? 'policy'}`} description={`${editing?.client?.name ? `Client override for ${editing.client.name}` : 'Global policy'} · ${editing ? SEVERITY_LABEL[editing.severity] : ''}. Existing incident deadlines are not changed by this edit.`}>
          <div className="space-y-3.5">
            <Field label="Policy name" htmlFor="sla-edit-name" required><Input id="sla-edit-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="Acknowledge SLA (minutes)" htmlFor="sla-edit-ack" required><Input id="sla-edit-ack" type="number" min={1} max={43200} value={draft.ackMinutes} onChange={(e) => setDraft({ ...draft, ackMinutes: Number(e.target.value) })} /></Field>
              <Field label="Resolution SLA (minutes)" htmlFor="sla-edit-res" required hint="Must be greater than or equal to the acknowledgement SLA."><Input id="sla-edit-res" type="number" min={1} max={43200} value={draft.resolveMinutes} onChange={(e) => setDraft({ ...draft, resolveMinutes: Number(e.target.value) })} /></Field>
            </div>
            <div className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2"><Switch id="sla-edit-active" checked={draft.active} onCheckedChange={(active) => setDraft({ ...draft, active })} /><label htmlFor="sla-edit-active" className="text-xs font-medium">{draft.active ? 'Active' : 'Inactive (falls back to the next applicable policy)'}</label></div>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={updateMutation.isPending} onClick={() => setEditOpen(false)}>Cancel</Button><Button disabled={updateMutation.isPending} onClick={() => updateMutation.mutate()}>{updateMutation.isPending ? 'Saving…' : 'Save policy'}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={(value) => { if (!createMutation.isPending) setCreateOpen(value); }}>
        <DialogContent title="New SLA policy" description="Create a global default (administrators only) or a client-specific override for one severity. Only one policy per scope and severity can exist.">
          <div className="space-y-3.5">
            <Field label="Policy scope" htmlFor="sla-create-scope" required hint={isAdmin ? 'Global policies cover every client without an override.' : 'Managers can create overrides for clients they are assigned to.'}>
              <Select id="sla-create-scope" value={createScope} onChange={(e) => setCreateScope(e.target.value as 'GLOBAL' | 'CLIENT')}><option value="CLIENT">Client override</option><option value="GLOBAL" disabled={!isAdmin}>Global default</option></Select>
            </Field>
            {createScope === 'CLIENT' ? <Field label="Client" htmlFor="sla-create-client" required><Select id="sla-create-client" value={createDraft.clientId} onChange={(e) => setCreateDraft({ ...createDraft, clientId: e.target.value })}><option value="">Select client…</option>{clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name} ({client.code})</option>)}</Select></Field> : null}
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="Policy name" htmlFor="sla-create-name" required><Input id="sla-create-name" value={createDraft.name} onChange={(e) => setCreateDraft({ ...createDraft, name: e.target.value })} placeholder="e.g. Alpha Critical Override" /></Field>
              <Field label="Severity" htmlFor="sla-create-severity" required><Select id="sla-create-severity" value={createDraft.severity} onChange={(e) => setCreateDraft({ ...createDraft, severity: e.target.value as Severity })}>{(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}</Select></Field>
              <Field label="Acknowledge SLA (minutes)" htmlFor="sla-create-ack" required><Input id="sla-create-ack" type="number" min={1} max={43200} value={createDraft.ackMinutes} onChange={(e) => setCreateDraft({ ...createDraft, ackMinutes: Number(e.target.value) })} /></Field>
              <Field label="Resolution SLA (minutes)" htmlFor="sla-create-res" required><Input id="sla-create-res" type="number" min={1} max={43200} value={createDraft.resolveMinutes} onChange={(e) => setCreateDraft({ ...createDraft, resolveMinutes: Number(e.target.value) })} /></Field>
            </div>
            <div className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2"><Switch id="sla-create-active" checked={createDraft.active} onCheckedChange={(active) => setCreateDraft({ ...createDraft, active })} /><label htmlFor="sla-create-active" className="text-xs font-medium">{createDraft.active ? 'Active' : 'Inactive'}</label></div>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={createMutation.isPending} onClick={() => setCreateOpen(false)}>Cancel</Button><Button disabled={createMutation.isPending} onClick={() => createMutation.mutate()}>{createMutation.isPending ? 'Creating…' : 'Create policy'}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !deleteMutation.isPending) setDeleteTarget(null); }}>
        <DialogContent title={`Delete “${deleteTarget?.name}”?`} description="New incidents for this client and severity will use the global policy. Existing incident records and deadlines are unaffected.">
          <div className="flex justify-end gap-2"><Button variant="outline" disabled={deleteMutation.isPending} onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="destructive" disabled={deleteMutation.isPending} onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}>{deleteMutation.isPending ? 'Deleting…' : 'Delete override'}</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
