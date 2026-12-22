'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, ErrorState, PageHeader } from '@/components/domain';
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from '@/components/ui';
import { clientsApi, incidentsApi, usersApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { isManager, ROLE_LABEL, SEVERITY_LABEL, STATUS_LABEL } from '@/lib/utils';
import type { Severity } from '@/types';

const schema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200, 'Title must be at most 200 characters'),
  clientId: z.string().uuid('Select a client'),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  category: z.string().trim().min(2, 'Select or enter a category').max(80),
  description: z.string().trim().min(5, 'Describe what happened (minimum 5 characters)').max(10000),
  impact: z.string().trim().max(5000).optional(),
  affectedSystemIds: z.array(z.string()).default([]),
  assigneeId: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

const CATEGORIES = ['Security', 'Availability', 'Data Integrity', 'Data Pipeline', 'Application', 'Integration', 'Access', 'Performance', 'Capacity', 'Other'];

export default function NewIncidentPage() {
  const { user } = useAuth();
  const role = user!.role;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const clientsQuery = useQuery({ queryKey: ['clients', 'options'], queryFn: async () => (await clientsApi.list({ pageSize: 100 })).data });
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', clientId: '', severity: 'HIGH', category: 'Security', description: '', impact: '', affectedSystemIds: [], assigneeId: '' },
  });
  const clientId = form.watch('clientId');
  const selectedIds = form.watch('affectedSystemIds');

  useEffect(() => {
    form.setValue('affectedSystemIds', []);
    form.setValue('assigneeId', '');
  }, [clientId, form]);

  const systemsQuery = useQuery({
    queryKey: ['systems', clientId],
    queryFn: async () => (await clientsApi.systems(clientId)).data,
    enabled: Boolean(clientId),
  });
  const assignableQuery = useQuery({
    queryKey: ['users', 'assignable', clientId],
    queryFn: async () => (await usersApi.assignable(clientId)).data,
    enabled: Boolean(clientId) && isManager(role),
  });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) =>
      incidentsApi.create({
        title: values.title,
        description: values.description,
        clientId: values.clientId,
        severity: values.severity,
        category: values.category,
        impact: values.impact?.trim() || null,
        affectedSystemIds: values.affectedSystemIds,
        ...(isManager(role) ? { assigneeId: values.assigneeId || null } : {}),
      }),
    onSuccess: (result) => {
      toast.success(`${result.data.number} created`, { description: result.data.title });
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      router.push(`/incidents/${result.data.id}`);
    },
    onError: (error) => setServerError(errorMessage(error)),
  });

  const onSubmit = form.handleSubmit((values) => {
    setServerError(null);
    createMutation.mutate(values);
  });

  const toggleSystem = (id: string) => {
    const next = selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id];
    form.setValue('affectedSystemIds', next, { shouldDirty: true });
  };

  const activeClients = clientsQuery.data?.filter((client) => client.active) ?? [];

  return (
    <div>
      <PageHeader title="New Incident" description="Record a new incident manually. SLA deadlines are calculated from the creation time using the client’s effective policy.">
        <Button asChild variant="outline" size="sm"><Link href="/incidents"><ArrowLeft /> Back to incidents</Link></Button>
      </PageHeader>

      {clientsQuery.isLoading ? (
        <Card className="p-6 text-sm text-muted-foreground">Loading clients…</Card>
      ) : clientsQuery.isError ? (
        <ErrorState message={errorMessage(clientsQuery.error)} onRetry={() => void clientsQuery.refetch()} />
      ) : activeClients.length === 0 ? (
        <Card><EmptyState icon={ShieldAlert} title="No active clients are available" description="You need access to at least one active client before you can create an incident. Contact an administrator." /></Card>
      ) : (
        <form onSubmit={onSubmit} className="grid gap-4 lg:grid-cols-3" noValidate>
          <div className="space-y-4 lg:col-span-2">
            <Card>
              <CardHeader><CardTitle>Incident details</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {serverError ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">{serverError}</div> : null}
                <Field label="Title" htmlFor="title" required error={form.formState.errors.title?.message}>
                  <Input id="title" placeholder="Short, specific summary of the incident" {...form.register('title')} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Client" htmlFor="clientId" required error={form.formState.errors.clientId?.message}>
                    <Select id="clientId" {...form.register('clientId')}>
                      <option value="">Select an authorized client…</option>
                      {activeClients.map((client) => <option key={client.id} value={client.id}>{client.name} ({client.code})</option>)}
                    </Select>
                  </Field>
                  <Field label="Category" htmlFor="category" required error={form.formState.errors.category?.message}>
                    <Select id="category" {...form.register('category')}>
                      {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                    </Select>
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Severity" htmlFor="severity" required error={form.formState.errors.severity?.message} hint="Severity is set by the creator now; later changes require a manager or administrator.">
                    <Select id="severity" {...form.register('severity')}>
                      {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Severity[]).map((severity) => <option key={severity} value={severity}>{SEVERITY_LABEL[severity]}</option>)}
                    </Select>
                  </Field>
                  <Field label="Initial owner" htmlFor="assigneeId" hint={isManager(role) ? 'Leave unassigned to triage later.' : 'Analysts are automatically assigned as owner of incidents they create.'}>
                    <Select id="assigneeId" disabled={!isManager(role) || !clientId} {...form.register('assigneeId')}>
                      <option value="">{isManager(role) ? 'Unassigned — triage later' : `Assigned to you (${user!.name})`}</option>
                      {isManager(role) && assignableQuery.data?.map((entry) => (
                        <option key={entry.id} value={entry.id}>{entry.name} — {ROLE_LABEL[entry.role]}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Description" htmlFor="description" required error={form.formState.errors.description?.message} hint="What was detected, when, and what is known so far.">
                  <Textarea id="description" rows={5} placeholder="Describe the alert or observed behavior, affected scope, and initial findings…" {...form.register('description')} />
                </Field>
                <Field label="Business impact" htmlFor="impact" error={form.formState.errors.impact?.message} hint="Optional. If left blank, reports display “Not recorded”.">
                  <Textarea id="impact" rows={3} placeholder="Which services, users, or business processes are affected?" {...form.register('impact')} />
                </Field>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Affected systems</CardTitle></CardHeader>
              <CardContent>
                {!clientId ? (
                  <p className="text-xs text-muted-foreground">Select a client to see its active systems.</p>
                ) : systemsQuery.isLoading ? (
                  <p className="text-xs text-muted-foreground">Loading systems…</p>
                ) : systemsQuery.data?.filter((system) => system.active).length ? (
                  <div className="space-y-2">
                    {systemsQuery.data.filter((system) => system.active).map((system) => (
                      <label key={system.id} className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2 hover:bg-muted/40">
                        <input type="checkbox" className="mt-0.5 size-3.5 accent-blue-600" checked={selectedIds.includes(system.id)} onChange={() => toggleSystem(system.id)} />
                        <span>
                          <span className="block text-xs font-medium">{system.name}</span>
                          <span className="block text-2xs text-muted-foreground">{system.type} · {system.environment.charAt(0) + system.environment.slice(1).toLowerCase()}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">This client has no active systems. You can still create the incident and add systems later.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>Lifecycle &amp; SLA</CardTitle></CardHeader>
              <CardContent className="space-y-2.5 text-xs text-muted-foreground">
                <p>The incident starts in <span className="font-semibold text-foreground">{STATUS_LABEL.OPEN}</span>.</p>
                <p>Both SLA timers start at creation using the effective policy for the chosen client and severity.</p>
                <p>Status moves forward one stage at a time: Open → Acknowledged → Investigating → Resolved → Closed. Assignment is required before the first transition.</p>
                <p>Resolving requires a resolution summary of at least 10 characters and automatically generates a post-incident report.</p>
              </CardContent>
            </Card>

            <div className="flex gap-2">
              <Button type="submit" disabled={createMutation.isPending} className="flex-1">
                {createMutation.isPending ? <Loader2 className="animate-spin" /> : null}
                {createMutation.isPending ? 'Creating…' : 'Create incident'}
              </Button>
              <Button asChild variant="outline"><Link href="/incidents">Cancel</Link></Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
