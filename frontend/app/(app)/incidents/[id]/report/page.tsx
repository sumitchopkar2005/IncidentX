'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText, Printer } from 'lucide-react';
import { EmptyState, ErrorState, PageHeader, SeverityBadge, StatusBadge } from '@/components/domain';
import { Button, Card, Select, Skeleton } from '@/components/ui';
import { reportsApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { eventLabel, formatDate, formatDateTimeUtc, formatDuration } from '@/lib/utils';
import type { ReportSnapshot } from '@/types';

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-xs text-slate-900">{value || 'Not recorded'}</dd>
    </div>
  );
}

function compliance(value: boolean | null) {
  if (value === true) return <span className="font-semibold text-emerald-700">Compliant</span>;
  if (value === false) return <span className="font-semibold text-red-700">Non-compliant (breached)</span>;
  return <span className="text-slate-600">Pending</span>;
}

function ReportBody({ snapshot }: { snapshot: ReportSnapshot }) {
  const { incident, client, personnel, sla, narrative } = snapshot;
  return (
    <article className="print-area mx-auto max-w-5xl rounded-lg border border-border bg-white p-6 text-slate-900 shadow-panel sm:p-8 print:max-w-none print:p-0 print:shadow-none">
      <header className="flex flex-col gap-4 border-b-2 border-slate-900 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-700">IncidentX · SOC Operations</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">Post-Incident Report</h1>
          <p className="mt-1 text-sm text-slate-600">{incident.number} — {incident.title}</p>
        </div>
        <div className="text-left text-[11px] text-slate-500 sm:text-right">
          <p className="font-semibold text-slate-800">Version {snapshot.reportVersion}</p>
          <p className="mt-1">Generated {formatDateTimeUtc(snapshot.generatedAt)}</p>
          <p className="mt-0.5 uppercase tracking-wider">Internal — Confidential</p>
        </div>
      </header>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">1. Incident overview</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-md border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4">
          <Field label="Incident ID" value={<span className="font-mono font-semibold">{incident.number}</span>} />
          <Field label="Severity" value={<SeverityBadge severity={incident.severity} />} />
          <Field label="Final status" value={<StatusBadge status={incident.status} />} />
          <Field label="Category" value={incident.category} />
          <Field label="Client" value={`${client.name} (${client.code})`} />
          <Field label="Industry" value={client.industry} />
          <Field label="Source" value={incident.source === 'WEBHOOK' ? 'Authenticated webhook' : 'Manual creation'} />
          <Field label="External alert ID" value={incident.externalAlertId === 'Not recorded' ? incident.externalAlertId : <span className="font-mono">{incident.externalAlertId}</span>} />
        </dl>
      </section>

      <section className="mt-6 grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">2. Client &amp; personnel</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="Client contact" value={client.contactPerson} />
            <Field label="Contact email" value={client.contactEmail} />
            <Field label="Contact phone" value={client.contactPhone} />
            <Field label="Assigned owner" value={personnel.assignee ? `${personnel.assignee.name} (${personnel.assignee.email})` : 'Unassigned'} />
            <Field label="Created by" value={personnel.creatorLabel} />
          </dl>
        </div>
        <div>
          <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">3. Affected systems</h2>
          {snapshot.affectedSystems.length ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead><tr className="border-b border-slate-300 text-[10px] uppercase tracking-wide text-slate-500"><th className="py-1.5 font-semibold">System</th><th className="py-1.5 font-semibold">Type</th><th className="py-1.5 font-semibold">Environment</th></tr></thead>
              <tbody className="divide-y divide-slate-200">
                {snapshot.affectedSystems.map((system) => (
                  <tr key={system.id}><td className="py-1.5 font-medium">{system.name}{!system.active ? ' (inactive)' : ''}</td><td className="py-1.5 text-slate-600">{system.type}</td><td className="py-1.5 text-slate-600">{system.environment.charAt(0) + system.environment.slice(1).toLowerCase()}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-xs text-slate-500">Not recorded</p>}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">4. Description &amp; impact</h2>
        <div className="space-y-3 rounded-md border border-slate-200 p-4 text-sm leading-6">
          <div><h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Description</h3><p className="mt-1 whitespace-pre-wrap">{incident.description}</p></div>
          <div><h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Business impact</h3><p className="mt-1 whitespace-pre-wrap">{incident.impact}</p></div>
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">5. Timeline &amp; SLA performance</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-slate-200 p-4">
            <Field label="Created" value={formatDateTimeUtc(snapshot.timestamps.createdAt)} />
            <Field label="Acknowledged" value={snapshot.timestamps.acknowledgedAt ? formatDateTimeUtc(snapshot.timestamps.acknowledgedAt) : 'Not acknowledged'} />
            <Field label="Resolved" value={snapshot.timestamps.resolvedAt ? formatDateTimeUtc(snapshot.timestamps.resolvedAt) : 'Not resolved'} />
            <Field label="Closed" value={snapshot.timestamps.closedAt ? formatDateTimeUtc(snapshot.timestamps.closedAt) : 'Not closed'} />
            <Field label="Total incident duration" value={snapshot.durations.totalIncidentMinutes !== null ? `${formatDuration(snapshot.durations.totalIncidentMinutes)} (${snapshot.durations.totalIncidentMinutes} min)` : 'Not recorded'} />
            <Field label="Time to acknowledge" value={snapshot.durations.timeToAcknowledgeMinutes !== null ? `${formatDuration(snapshot.durations.timeToAcknowledgeMinutes)} (${snapshot.durations.timeToAcknowledgeMinutes} min)` : 'Not acknowledged'} />
            <Field label="Time to resolve" value={snapshot.durations.timeToResolveMinutes !== null ? `${formatDuration(snapshot.durations.timeToResolveMinutes)} (${snapshot.durations.timeToResolveMinutes} min)` : 'Not resolved'} />
          </dl>
          <div className="overflow-hidden rounded-md border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2 font-semibold">SLA obligation</th><th className="px-3 py-2 font-semibold">Policy</th><th className="px-3 py-2 font-semibold">Deadline (UTC)</th><th className="px-3 py-2 font-semibold">Outcome</th></tr></thead>
              <tbody className="divide-y divide-slate-200">
                <tr><td className="px-3 py-2 font-medium">Acknowledgement</td><td className="px-3 py-2">{sla.ack.policyMinutes} min</td><td className="px-3 py-2">{formatDateTimeUtc(sla.ack.dueAt)}</td><td className="px-3 py-2">{compliance(sla.ack.compliant)}{sla.ack.breachedAt ? <span className="block text-[10px] text-slate-500">Breach recorded {formatDateTimeUtc(sla.ack.breachedAt)}</span> : null}</td></tr>
                <tr><td className="px-3 py-2 font-medium">Resolution</td><td className="px-3 py-2">{sla.resolve.policyMinutes} min</td><td className="px-3 py-2">{formatDateTimeUtc(sla.resolve.dueAt)}</td><td className="px-3 py-2">{compliance(sla.resolve.compliant)}{sla.resolve.breachedAt ? <span className="block text-[10px] text-slate-500">Breach recorded {formatDateTimeUtc(sla.resolve.breachedAt)}</span> : null}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">6. Root cause, resolution &amp; preventive actions</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            ['Root cause', narrative.rootCause],
            ['Resolution summary', narrative.resolutionSummary],
            ['Preventive actions', narrative.preventiveActions],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md border border-slate-200 p-3.5">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</h3>
              <p className={`mt-1.5 whitespace-pre-wrap text-xs leading-5 ${value === 'Not recorded' ? 'italic text-slate-500' : 'text-slate-900'}`}>{value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">7. Attachments</h2>
        {snapshot.attachments.length ? (
          <ul className="divide-y divide-slate-200 rounded-md border border-slate-200 text-xs">
            {snapshot.attachments.map((attachment) => (
              <li key={attachment.id} className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="font-medium">{attachment.originalName}</span><span className="text-slate-500">{attachment.mimeType} · {attachment.uploadedByName} · {formatDate(attachment.createdAt)}</span></li>
            ))}
          </ul>
        ) : <p className="text-xs italic text-slate-500">No attachments were recorded.</p>}
      </section>

      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-700">8. Complete incident timeline</h2>
        <table className="w-full border-collapse text-left text-[11px]">
          <thead><tr className="border-b-2 border-slate-300 text-[10px] uppercase tracking-wide text-slate-500"><th className="py-2 pr-3 font-semibold">Timestamp (UTC)</th><th className="py-2 pr-3 font-semibold">Event</th><th className="py-2 pr-3 font-semibold">Actor</th><th className="py-2 font-semibold">Details</th></tr></thead>
          <tbody className="divide-y divide-slate-200">
            {snapshot.timeline.map((event) => (
              <tr key={event.id} className="align-top print-break-inside-avoid">
                <td className="whitespace-nowrap py-2 pr-3 font-mono text-[10px] text-slate-600">{formatDateTimeUtc(event.createdAt)}</td>
                <td className="whitespace-nowrap py-2 pr-3 font-medium">{eventLabel(event.type)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{event.actorName}</td>
                <td className="whitespace-pre-wrap py-2 leading-5 text-slate-700">{event.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <footer className="mt-8 flex flex-col gap-1 border-t border-slate-300 pt-3 text-[10px] text-slate-500 sm:flex-row sm:justify-between">
        <span>IncidentX v1.0.0 · Deterministic report generated from persisted data. No AI service is used.</span>
        <span>Report generated {formatDateTimeUtc(snapshot.generatedAt)}</span>
      </footer>
    </article>
  );
}

export default function ReportPage() {
  const params = useParams<{ id: string }>();
  const incidentId = params.id;
  const [version, setVersion] = useState<number | null>(null);

  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('version');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    if (Number.isFinite(parsed)) setVersion(parsed);
  }, []);

  const query = useQuery({
    queryKey: ['reports', 'incident', incidentId],
    queryFn: async () => (await reportsApi.forIncident(incidentId)).data,
  });

  const reports = query.data?.reports ?? [];
  const selected = reports.find((report) => report.version === version) ?? reports[0];

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Post-Incident Report" description="Printable report generated from persisted incident records. Use Print to save a copy as PDF in your browser.">
          <Button asChild variant="outline" size="sm"><Link href={`/incidents/${incidentId}`}><ArrowLeft /> Back to incident</Link></Button>
          {reports.length > 1 ? (
            <Select aria-label="Report version" className="h-8 w-32 text-xs" value={selected?.version ?? ''} onChange={(e) => setVersion(Number(e.target.value))}>
              {reports.map((report) => <option key={report.id} value={report.version}>Version {report.version}</option>)}
            </Select>
          ) : null}
          {selected ? <Button size="sm" onClick={() => window.print()}><Printer /> Print / Save as PDF</Button> : null}
        </PageHeader>
      </div>

      {query.isLoading ? (
        <Card className="mx-auto max-w-5xl space-y-4 p-8"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-32 w-full" /><Skeleton className="h-48 w-full" /></Card>
      ) : query.isError ? (
        <div className="no-print"><ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></div>
      ) : !selected ? (
        <Card><EmptyState icon={FileText} title="No report available yet" description="A post-incident report is generated automatically when this incident is resolved." action={<Button asChild size="sm"><Link href={`/incidents/${incidentId}`}>Return to incident</Link></Button>} /></Card>
      ) : (
        <>
          <div className="no-print mb-3 text-center text-2xs text-muted-foreground">Showing version {selected.version} · generated {formatDate(selected.createdAt)} by {selected.generatedByName}. Older versions remain available in the version selector.</div>
          <ReportBody snapshot={selected.snapshot} />
        </>
      )}
    </div>
  );
}
