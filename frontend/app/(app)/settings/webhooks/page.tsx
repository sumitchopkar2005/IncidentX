'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, Plus, RefreshCw, ShieldOff, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, ForbiddenView, PageHeader, Pagination, SeverityBadge, StatusBadge, TableSkeleton } from '@/components/domain';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Dialog, DialogContent, Field, Input, Select } from '@/components/ui';
import { clientsApi, webhooksApi } from '@/services';
import { useDebouncedValue } from '@/hooks/use-utils';
import { copyToClipboard, errorMessage } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/utils';
import type { WebhookToken } from '@/types';

const SAMPLE_PAYLOAD = `{
  "externalAlertId": "ALERT-1001",
  "clientCode": "ALPHA",
  "title": "Suspicious login activity detected",
  "description": "Multiple failed login attempts detected by SOC monitoring.",
  "severity": "HIGH",
  "category": "Security",
  "affectedSystems": ["Authentication Server"]
}`;

export default function WebhooksPage() {
  const { role } = useAuth();
  if (role !== 'ADMIN') return <ForbiddenView message="Webhook integration management is restricted to administrators." />;
  return <WebhooksAdmin />;
}

function WebhooksAdmin() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', clientId: '', expiresAt: '' });
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [rotateTarget, setRotateTarget] = useState<WebhookToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<WebhookToken | null>(null);
  const [activitySearch, setActivitySearch] = useState('');
  const [activityPage, setActivityPage] = useState(1);
  const debouncedActivity = useDebouncedValue(activitySearch, 300);

  useEffect(() => setActivityPage(1), [debouncedActivity]);

  const tokensQuery = useQuery({ queryKey: ['webhooks', 'tokens'], queryFn: async () => (await webhooksApi.list()).data });
  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const activityQuery = useQuery({
    queryKey: ['webhooks', 'activity', { search: debouncedActivity, page: activityPage }],
    queryFn: () => webhooksApi.activity({ search: debouncedActivity.trim() || undefined, page: activityPage, pageSize: 10 }),
  });
  const tokens = tokensQuery.data ?? [];
  const activity = activityQuery.data?.data ?? [];
  const activityMeta = activityQuery.data?.meta;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
  };

  const createMutation = useMutation({
    mutationFn: () => webhooksApi.create({ name: draft.name.trim(), clientId: draft.clientId || null, expiresAt: draft.expiresAt ? new Date(`${draft.expiresAt}T23:59:59.000Z`).toISOString() : null }),
    onSuccess: (result) => {
      setCreateOpen(false);
      setRevealed({ name: result.data.name, token: result.data.token! });
      setDraft({ name: '', clientId: '', expiresAt: '' });
      toast.success('Webhook token created');
      invalidate();
    },
    onError: (error) => toast.error('Token could not be created', { description: errorMessage(error) }),
  });
  const rotateMutation = useMutation({
    mutationFn: (id: string) => webhooksApi.rotate(id),
    onSuccess: (result) => {
      setRotateTarget(null);
      setRevealed({ name: result.data.name, token: result.data.token! });
      toast.success('Token rotated. The previous secret is no longer valid.');
      invalidate();
    },
    onError: (error) => toast.error('Token could not be rotated', { description: errorMessage(error) }),
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => webhooksApi.revoke(id),
    onSuccess: () => { setRevokeTarget(null); toast.success('Token revoked'); invalidate(); },
    onError: (error) => toast.error('Token could not be revoked', { description: errorMessage(error) }),
  });

  const copy = async (text: string, key: string) => {
    const ok = await copyToClipboard(text);
    if (ok) { setCopied(key); setTimeout(() => setCopied(null), 1800); toast.success('Copied to clipboard'); } else toast.error('Copy failed. Select and copy manually.');
  };

  const endpoint = 'http://127.0.0.1:3000/api/webhooks/incidents';
  const curlExample = `curl -X POST ${endpoint} \\
  -H "Authorization: Bearer <WEBHOOK_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '${SAMPLE_PAYLOAD.replace(/\n/g, '\n     ')}'`;

  const tokenState = (token: WebhookToken) => token.revokedAt ? 'Revoked' : token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now() ? 'Expired' : 'Active';

  return (
    <div>
      <PageHeader title="Webhook Integrations" description="Authenticated incident intake for external SOC monitoring tools. Tokens are stored only as SHA-256 hashes and the plaintext value is shown once.">
        <Button size="sm" onClick={() => setCreateOpen(true)}><Plus /> New webhook token</Button>
      </PageHeader>

      {revealed ? (
        <Card className="mb-4 border-blue-300 bg-blue-50/70 dark:border-blue-900/60 dark:bg-blue-950/25">
          <CardContent className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-blue-950 dark:text-blue-200">New secret for “{revealed.name}” — copy it now. It will not be shown again.</p>
              <Button size="sm" variant="ghost" onClick={() => setRevealed(null)}>Dismiss</Button>
            </div>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 select-all break-all rounded-md border border-blue-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-blue-900/60 dark:bg-slate-950 dark:text-slate-100" data-testid="webhook-secret">{revealed.token}</code>
              <Button size="sm" variant="outline" onClick={() => void copy(revealed.token, 'revealed')}>{copied === 'revealed' ? <Check /> : <Copy />} Copy</Button>
            </div>
            <p className="text-2xs text-blue-900/80 dark:text-blue-300/80">Use it as <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>. Store it in your secret manager. Rotating or revoking invalidates the old secret immediately.</p>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card className="overflow-hidden">
            <CardHeader><div><CardTitle>Webhook tokens</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Optional client scoping restricts a token to one client’s alerts.</p></div><Badge variant="outline">{tokens.length} tokens</Badge></CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Integration</th><th className="px-3 py-2.5 font-semibold">Prefix</th><th className="px-3 py-2.5 font-semibold">Client scope</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-3 py-2.5 font-semibold">Last used</th><th className="px-3 py-2.5 font-semibold">Incidents</th><th className="px-4 py-2.5 text-right font-semibold">Actions</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {tokensQuery.isLoading ? <tr><td colSpan={7}><TableSkeleton rows={4} cols={6} /></td></tr> : tokens.map((token) => {
                    const state = tokenState(token);
                    return (
                      <tr key={token.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3"><p className="font-semibold">{token.name}</p><p className="mt-0.5 text-2xs text-muted-foreground">Created {formatDate(token.createdAt)} by {token.createdBy?.name ?? '—'}</p>{token.expiresAt ? <p className="text-2xs text-muted-foreground">Expires {formatDate(token.expiresAt)}</p> : null}</td>
                        <td className="px-3 py-3"><code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{token.tokenPrefix}…</code></td>
                        <td className="px-3 py-3">{token.client ? <span className="font-medium">{token.client.name}</span> : <span className="text-muted-foreground">Any client (by code)</span>}</td>
                        <td className="px-3 py-3"><Badge variant={state === 'Active' ? 'success' : state === 'Expired' ? 'warning' : 'outline'}>{state}</Badge></td>
                        <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{token.lastUsedAt ? timeAgo(token.lastUsedAt) : 'Never'}</td>
                        <td className="px-3 py-3 tabular-nums">{token._count?.incidents ?? 0}</td>
                        <td className="px-4 py-3"><div className="flex justify-end gap-1"><Button size="sm" variant="outline" disabled={state !== 'Active'} onClick={() => setRotateTarget(token)}><RefreshCw /> Rotate</Button><Button size="sm" variant="ghost" disabled={state === 'Revoked'} onClick={() => setRevokeTarget(token)}><ShieldOff /> Revoke</Button></div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!tokensQuery.isLoading && tokens.length === 0 ? <EmptyState icon={Webhook} title="No webhook tokens" description="Create a token, then send authenticated alerts to the intake endpoint." action={<Button size="sm" onClick={() => setCreateOpen(true)}><Plus /> New webhook token</Button>} /> : null}
          </Card>

          <Card className="overflow-hidden">
            <CardHeader><div><CardTitle>Integration activity</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Incidents created through authenticated webhook alerts.</p></div><div className="w-48"><Input aria-label="Search webhook activity" placeholder="Search ID, alert, title…" value={activitySearch} onChange={(e) => setActivitySearch(e.target.value)} className="h-8 text-xs" /></div></CardHeader>
            {activityQuery.isError ? <div className="p-4"><ErrorState message={errorMessage(activityQuery.error)} onRetry={() => void activityQuery.refetch()} /></div> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/45 text-2xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5 font-semibold">Incident</th><th className="px-3 py-2.5 font-semibold">Token</th><th className="px-3 py-2.5 font-semibold">External alert ID</th><th className="px-3 py-2.5 font-semibold">Severity</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5 font-semibold">Received</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {activityQuery.isLoading ? <tr><td colSpan={6}><TableSkeleton rows={4} cols={5} /></td></tr> : activity.map((item) => (
                      <tr key={item.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3"><Link href={`/incidents/${item.id}`} className="font-mono font-semibold text-primary hover:underline">{item.number}</Link><Link href={`/incidents/${item.id}`} className="mt-0.5 block max-w-[260px] truncate font-medium hover:text-primary">{item.title}</Link><p className="text-2xs text-muted-foreground">{item.client.name}</p></td>
                        <td className="px-3 py-3"><p className="font-medium">{item.token?.name ?? 'Deleted token'}</p><code className="text-2xs text-muted-foreground">{item.token ? `${item.token.tokenPrefix}…` : '—'}</code></td>
                        <td className="px-3 py-3"><code className="font-mono text-[11px]">{item.externalAlertId}</code></td>
                        <td className="px-3 py-3"><SeverityBadge severity={item.severity} /></td>
                        <td className="px-3 py-3"><StatusBadge status={item.status} /></td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(item.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!activityQuery.isLoading && activity.length === 0 ? <EmptyState icon={Webhook} title="No webhook activity" description={activitySearch ? 'No webhook incidents match this search.' : 'Authenticated alerts will appear here after they create incidents.'} /> : null}
              </div>
            )}
            {activityMeta ? <Pagination page={activityMeta.page} totalPages={activityMeta.totalPages} total={activityMeta.total} onPage={setActivityPage} /> : null}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><div><CardTitle>Intake endpoint</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">Authentication uses a bearer token, not cookies. No CSRF token is required for this endpoint.</p></div></CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div><p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Method &amp; URL</p><div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-2"><Badge>POST</Badge><code className="min-w-0 flex-1 break-all font-mono text-[11px]">{endpoint}</code><button onClick={() => void copy(endpoint, 'endpoint')} aria-label="Copy endpoint URL" className="text-muted-foreground hover:text-foreground">{copied === 'endpoint' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</button></div><p className="mt-1 text-2xs text-muted-foreground">Backend direct URL for local development: <code className="font-mono">http://127.0.0.1:5000/api/webhooks/incidents</code></p></div>
              <div><p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Headers</p><pre className="overflow-x-auto rounded-md border border-border bg-slate-950 p-2.5 font-mono text-[11px] leading-5 text-slate-200">{`Authorization: Bearer <WEBHOOK_TOKEN>\nContent-Type: application/json`}</pre></div>
              <div><p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Sample payload</p><pre className="overflow-x-auto rounded-md border border-border bg-slate-950 p-2.5 font-mono text-[11px] leading-5 text-slate-200">{SAMPLE_PAYLOAD}</pre><Button size="sm" variant="outline" className="mt-1.5" onClick={() => void copy(SAMPLE_PAYLOAD, 'payload')}>{copied === 'payload' ? <Check /> : <Copy />} Copy payload</Button></div>
              <div><p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">curl example</p><pre className="overflow-x-auto rounded-md border border-border bg-slate-950 p-2.5 font-mono text-[11px] leading-5 text-slate-200">{curlExample}</pre><Button size="sm" variant="outline" className="mt-1.5" onClick={() => void copy(curlExample, 'curl')}>{copied === 'curl' ? <Check /> : <Copy />} Copy curl</Button></div>
              <p className="text-2xs leading-5 text-muted-foreground">The seed includes a local demo token for scoped client <code className="font-mono">ALPHA</code>, documented in the README. <code className="font-mono">scripts/send-sample-alert.js</code> sends alerts with it. Responses: 201 created · 200 duplicate (same token + externalAlertId) · 400/422 invalid payload, unknown client or system, or inactive client/system · 401 missing, invalid, revoked, or expired token · 403 client scope mismatch · 429 rate limited.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>How duplicate alerts are handled</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs leading-5 text-muted-foreground">
              <p>Each alert is uniquely identified by the integration token plus <code className="font-mono">externalAlertId</code>. A repeated alert returns <code className="font-mono">200</code> with <code className="font-mono">duplicate: true</code> and the original incident; no second incident, timeline event, or SLA timer is created.</p>
              <p>Affected systems must match active system names for the specified client. New incidents are created unassigned in <code className="font-mono">OPEN</code> with SLA deadlines calculated immediately.</p>
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/35 px-2.5 py-2"><KeyRound className="size-4 shrink-0 text-muted-foreground" /><span>Token storage: SHA-256 hash only. Plaintext is never stored or logged.</span></div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!createMutation.isPending) setCreateOpen(open); }}>
        <DialogContent title="New webhook token" description="Name the integration and optionally scope it to one client and an expiry date.">
          <div className="space-y-3.5">
            <Field label="Integration name" htmlFor="wh-name" required><Input id="wh-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Splunk SOC Alert Forwarder" /></Field>
            <Field label="Client scope" htmlFor="wh-client" hint="Leave open to allow any active client code. Scoped tokens reject alerts for other clients with HTTP 403."><Select id="wh-client" value={draft.clientId} onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}><option value="">Any client (matched by payload clientCode)</option>{clientsQuery.data?.map((client) => <option key={client.id} value={client.id}>{client.name} ({client.code})</option>)}</Select></Field>
            <Field label="Expiry date (optional)" htmlFor="wh-expiry" hint="Expires at 23:59:59 UTC on this date. Leave blank for no expiry."><Input id="wh-expiry" type="date" value={draft.expiresAt} onChange={(e) => setDraft({ ...draft, expiresAt: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={createMutation.isPending} onClick={() => setCreateOpen(false)}>Cancel</Button><Button disabled={createMutation.isPending || draft.name.trim().length < 2} onClick={() => createMutation.mutate()}>{createMutation.isPending ? 'Generating…' : 'Generate token'}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(rotateTarget)} onOpenChange={(open) => { if (!open && !rotateMutation.isPending) setRotateTarget(null); }}>
        <DialogContent title={`Rotate “${rotateTarget?.name}”?`} description="A new secret is generated immediately and the current secret stops working. The new secret is shown once. Existing incidents and activity remain linked to this integration.">
          <div className="flex justify-end gap-2"><Button variant="outline" disabled={rotateMutation.isPending} onClick={() => setRotateTarget(null)}>Cancel</Button><Button disabled={rotateMutation.isPending} onClick={() => rotateTarget && rotateMutation.mutate(rotateTarget.id)}>{rotateMutation.isPending ? 'Rotating…' : 'Rotate token'}</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => { if (!open && !revokeMutation.isPending) setRevokeTarget(null); }}>
        <DialogContent title={`Revoke “${revokeTarget?.name}”?`} description="Requests using this token will immediately receive HTTP 401. This cannot be undone; create a new token to restore intake.">
          <div className="flex justify-end gap-2"><Button variant="outline" disabled={revokeMutation.isPending} onClick={() => setRevokeTarget(null)}>Cancel</Button><Button variant="destructive" disabled={revokeMutation.isPending} onClick={() => revokeTarget && revokeMutation.mutate(revokeTarget.id)}>{revokeMutation.isPending ? 'Revoking…' : 'Revoke token'}</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
