'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, ForbiddenView, PageHeader, TableSkeleton, UserAvatar } from '@/components/domain';
import { Badge, Button, Card, Dialog, DialogContent, Field, Input, Select, Switch } from '@/components/ui';
import { clientsApi, usersApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { formatDate, ROLE_LABEL } from '@/lib/utils';
import type { Role, User } from '@/types';

interface UserDraft { name: string; email: string; password: string; role: Role; active: boolean; clientIds: string[] }
const EMPTY: UserDraft = { name: '', email: '', password: '', role: 'ANALYST', active: true, clientIds: [] };

export default function UsersPage() {
  const { role } = useAuth();
  if (role !== 'ADMIN') return <ForbiddenView message="Team management is restricted to administrators." />;
  return <UsersAdmin />;
}

function UsersAdmin() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [draft, setDraft] = useState<UserDraft>(EMPTY);

  const usersQuery = useQuery({ queryKey: ['users', 'all'], queryFn: async () => (await usersApi.list()).data });
  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const users = usersQuery.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['users'] });
    void queryClient.invalidateQueries({ queryKey: ['clients'] });
    void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {
        name: draft.name.trim(),
        email: draft.email.trim(),
        role: draft.role,
        active: draft.active,
        clientIds: draft.clientIds,
      };
      if (draft.password) payload.password = draft.password;
      return editing ? usersApi.update(editing.id, payload) : usersApi.create(payload);
    },
    onSuccess: (result) => {
      toast.success(editing ? `${result.data.name} updated` : `${result.data.name} created`);
      setOpen(false);
      invalidate();
    },
    onError: (error) => toast.error(editing ? 'User could not be updated' : 'User could not be created', { description: errorMessage(error) }),
  });

  const openCreate = () => { setEditing(null); setDraft(EMPTY); setOpen(true); };
  const openEdit = (user: User) => {
    setEditing(user);
    setDraft({ name: user.name, email: user.email, password: '', role: user.role, active: user.active, clientIds: user.memberships?.map((m) => m.clientId) ?? [] });
    setOpen(true);
  };
  const toggleClient = (clientId: string) => {
    setDraft((current) => ({ ...current, clientIds: current.clientIds.includes(clientId) ? current.clientIds.filter((id) => id !== clientId) : [...current.clientIds, clientId] }));
  };

  return (
    <div>
      <PageHeader title="Team Management" description="Create user accounts, assign roles, activate or deactivate access, and control which clients each manager or analyst can work with.">
        <Button size="sm" onClick={openCreate}><Plus /> New user</Button>
      </PageHeader>

      {usersQuery.isError ? <ErrorState message={errorMessage(usersQuery.error)} onRetry={() => void usersQuery.refetch()} /> : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="px-4 py-2.5 font-semibold">User</th><th className="px-3 py-2.5 font-semibold">Role</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-3 py-2.5 font-semibold">Authorized clients</th><th className="px-3 py-2.5 font-semibold">Created</th><th className="px-4 py-2.5 text-right font-semibold">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {usersQuery.isLoading ? <tr><td colSpan={6}><TableSkeleton rows={6} cols={5} /></td></tr> : users.map((user) => (
                  <tr key={user.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3"><div className="flex items-center gap-2.5"><UserAvatar name={user.name} role={user.role} size="sm" /><div><p className="font-semibold">{user.name}</p><p className="text-2xs text-muted-foreground">{user.email}</p></div></div></td>
                    <td className="px-3 py-3"><Badge>{ROLE_LABEL[user.role]}</Badge></td>
                    <td className="px-3 py-3"><Badge variant={user.active ? 'success' : 'outline'}>{user.active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="px-3 py-3">
                      {user.role === 'ADMIN' ? <span className="text-muted-foreground">All clients (administrator)</span> : user.memberships?.length ? (
                        <div className="flex flex-wrap gap-1">{user.memberships.map((membership) => <span key={membership.clientId} className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px]">{membership.client.code}</span>)}</div>
                      ) : <span className="font-medium text-amber-700 dark:text-amber-400">No client access</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{formatDate(user.createdAt)}</td>
                    <td className="px-4 py-3 text-right"><Button size="sm" variant="outline" onClick={() => openEdit(user)}><Pencil /> Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!usersQuery.isLoading && users.length === 0 ? <EmptyState icon={Users} title="No users yet" description="Create the first team member." /> : null}
        </Card>
      )}

      <Dialog open={open} onOpenChange={(value) => { if (!saveMutation.isPending) setOpen(value); }}>
        <DialogContent className="max-w-2xl" title={editing ? `Edit ${editing.name}` : 'Create user'} description={editing ? 'Update role, active status, or client membership. Leave password blank to keep the current password.' : 'The user signs in with this email and password. Passwords must be at least 10 characters.'}>
          <div className="space-y-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="Full name" htmlFor="user-name" required><Input id="user-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Field label="Email" htmlFor="user-email" required><Input id="user-email" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></Field>
              <Field label="Role" htmlFor="user-role" required hint={draft.role === 'ADMIN' ? 'Administrators access every client and all settings.' : 'Managers can assign and change severity. Analysts resolve their assigned incidents.'}>
                <Select id="user-role" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}>{(['ADMIN', 'SOC_MANAGER', 'ANALYST'] as Role[]).map((value) => <option key={value} value={value}>{ROLE_LABEL[value]}</option>)}</Select>
              </Field>
              <Field label={editing ? 'New password (optional)' : 'Temporary password'} htmlFor="user-password" required={!editing} hint="Minimum 10 characters."><Input id="user-password" type="password" autoComplete="new-password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} /></Field>
            </div>
            <div className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2"><Switch id="user-active" checked={draft.active} onCheckedChange={(checked) => setDraft({ ...draft, active: checked })} /><label htmlFor="user-active" className="text-xs font-medium">{draft.active ? 'Account active' : 'Account inactive (cannot sign in)'}</label></div>
            <div>
              <p className="mb-1.5 text-xs font-medium">Client access</p>
              {draft.role === 'ADMIN' ? <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Administrators automatically have access to all clients, including clients created later.</p> : (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {clientsQuery.data?.map((client) => (
                    <label key={client.id} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-2 text-xs hover:bg-muted/40"><input type="checkbox" className="size-3.5 accent-blue-600" checked={draft.clientIds.includes(client.id)} onChange={() => toggleClient(client.id)} /><span className="font-medium">{client.name}</span><span className="ml-auto font-mono text-[10px] text-muted-foreground">{client.code}</span></label>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={saveMutation.isPending} onClick={() => setOpen(false)}>Cancel</Button><Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>{saveMutation.isPending ? 'Saving…' : editing ? 'Save user' : 'Create user'}</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
