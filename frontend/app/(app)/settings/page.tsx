'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LockKeyhole, Mail, ShieldCheck, UserCog } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { PageHeader } from '@/components/domain';
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from '@/components/ui';
import { authApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { ROLE_LABEL } from '@/lib/utils';

export default function SettingsPage() {
  const { me, user, refetch } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    if (user) { setName(user.name); setEmail(user.email); }
  }, [user]);

  const profileMutation = useMutation({
    mutationFn: () => authApi.updateProfile({ name: name.trim(), email: email.trim() }),
    onSuccess: () => {
      toast.success('Profile updated');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      void queryClient.invalidateQueries({ queryKey: ['presence'] });
      refetch();
    },
    onError: (error) => toast.error('Profile could not be updated', { description: errorMessage(error) }),
  });

  const passwordMutation = useMutation({
    mutationFn: () => authApi.changePassword({ currentPassword, newPassword }),
    onSuccess: () => {
      toast.success('Password changed. Other sessions issued before this change are now invalid.');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setPasswordError(null);
    },
    onError: (error) => { setPasswordError(errorMessage(error)); toast.error('Password could not be changed', { description: errorMessage(error) }); },
  });

  const submitPassword = (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 10) { setPasswordError('New password must be at least 10 characters.'); return; }
    if (newPassword !== confirmPassword) { setPasswordError('New password and confirmation do not match.'); return; }
    if (newPassword === currentPassword) { setPasswordError('New password must be different from the current password.'); return; }
    passwordMutation.mutate();
  };

  if (!user) return null;

  return (
    <div>
      <PageHeader title="Settings" description="Manage your profile, password, and review your role permissions and notification delivery." />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader><div><CardTitle>Profile</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Your name is shown on timeline events, assignments, and reports. Changing your email changes your sign-in identifier.</p></div><UserCog className="size-4 text-muted-foreground" /></CardHeader>
            <CardContent>
              <form className="space-y-3.5" onSubmit={(event) => { event.preventDefault(); profileMutation.mutate(); }}>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field label="Display name" htmlFor="profile-name" required><Input id="profile-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
                  <Field label="Work email" htmlFor="profile-email" required><Input id="profile-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
                </div>
                <div className="flex justify-end"><Button type="submit" size="sm" disabled={profileMutation.isPending || name.trim().length < 2}>{profileMutation.isPending ? 'Saving…' : 'Save profile'}</Button></div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><div><CardTitle>Change password</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Passwords are hashed with bcrypt. A successful change rotates your session and invalidates sessions on other browsers.</p></div><KeyRound className="size-4 text-muted-foreground" /></CardHeader>
            <CardContent>
              <form className="space-y-3.5" onSubmit={submitPassword} noValidate>
                {passwordError ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">{passwordError}</div> : null}
                <Field label="Current password" htmlFor="pw-current" required><Input id="pw-current" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></Field>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field label="New password" htmlFor="pw-new" required hint="At least 10 characters."><Input id="pw-new" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></Field>
                  <Field label="Confirm new password" htmlFor="pw-confirm" required><Input id="pw-confirm" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></Field>
                </div>
                <div className="flex justify-end"><Button type="submit" size="sm" disabled={passwordMutation.isPending || !currentPassword || !newPassword || !confirmPassword}><LockKeyhole /> {passwordMutation.isPending ? 'Changing…' : 'Change password'}</Button></div>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Account &amp; access</CardTitle><ShieldCheck className="size-4 text-muted-foreground" /></CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Role</span><span className="font-semibold">{ROLE_LABEL[user.role]}</span></div>
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Status</span><span className="font-medium text-emerald-700 dark:text-emerald-400">Active</span></div>
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Authorized clients</span><span className="text-right font-medium">{me?.accessibleClientIds === null ? 'All clients (admin)' : me?.accessibleClientIds.length ? `${me.accessibleClientIds.length} assigned` : 'None yet'}</span></div>
              <p className="rounded-md border border-border bg-muted/35 p-2.5 text-2xs leading-5 text-muted-foreground">Permissions are enforced on every backend endpoint, attachment download, and WebSocket room. Navigating to a restricted page shows an access-denied screen, and direct API calls return HTTP 403.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Notifications &amp; email</CardTitle><Mail className="size-4 text-muted-foreground" /></CardHeader>
            <CardContent className="space-y-2.5 text-xs leading-5 text-muted-foreground">
              <p>You receive in-app and email notifications for incident assignment and reassignment, acknowledgement and resolution SLA near-breaches, SLA breaches, important status changes, and report availability.</p>
              <p>Emails are addressed to <span className="font-medium text-foreground">{user.email}</span> and delivered through the local Mailpit catcher at <a href="http://127.0.0.1:8025" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">http://127.0.0.1:8025</a> in the Docker demo environment.</p>
              <Button asChild size="sm" variant="outline"><Link href="/notifications">Open notifications</Link></Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Administration</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-xs">
              {user.role === 'ADMIN' ? (
                <>
                  <Link href="/users" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">Team management →</Link>
                  <Link href="/settings/sla" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">SLA policies →</Link>
                  <Link href="/settings/webhooks" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">Webhook integrations →</Link>
                  <Link href="/system-health" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">System health →</Link>
                </>
              ) : user.role === 'SOC_MANAGER' ? (
                <>
                  <Link href="/settings/sla" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">Client SLA overrides →</Link>
                  <Link href="/system-health" className="block rounded px-2 py-1.5 font-medium text-primary hover:bg-muted">System health →</Link>
                </>
              ) : (
                <p className="text-muted-foreground">Contact a SOC administrator for role, client access, SLA policy, or webhook changes. You can manage incidents for clients listed under your account above.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
