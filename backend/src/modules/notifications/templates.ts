import { env } from '../../config/env';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailTemplateInput {
  recipientName: string;
  title: string;
  message: string;
  incidentId?: string | null;
  incidentNumber?: string | null;
  severity?: string | null;
  clientName?: string | null;
}

export function renderNotificationEmail(input: EmailTemplateInput): {
  subject: string;
  html: string;
  text: string;
} {
  const safeTitle = escapeHtml(input.title);
  const link = input.incidentId
    ? `${env.APP_ORIGIN}/incidents/${input.incidentId}`
    : `${env.APP_ORIGIN}/notifications`;
  const incidentLine = input.incidentNumber
    ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b">Incident</td><td style="padding:4px 0;font-weight:600;color:#0f172a">${escapeHtml(
        input.incidentNumber,
      )}</td></tr>`
    : '';
  const severityLine = input.severity
    ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b">Severity</td><td style="padding:4px 0;color:#0f172a">${escapeHtml(
        input.severity,
      )}</td></tr>`
    : '';
  const clientLine = input.clientName
    ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b">Client</td><td style="padding:4px 0;color:#0f172a">${escapeHtml(
        input.clientName,
      )}</td></tr>`
    : '';

  const subject = `[IncidentX] ${input.title}${input.incidentNumber ? ` — ${input.incidentNumber}` : ''}`;
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px">
    <tr><td style="padding:18px 24px;border-bottom:1px solid #e2e8f0;background:#0f172a;border-radius:8px 8px 0 0">
      <span style="color:#ffffff;font-size:16px;font-weight:700;letter-spacing:0.02em">IncidentX</span>
      <span style="color:#94a3b8;font-size:12px;margin-left:8px">SOC Incident Management</span>
    </td></tr>
    <tr><td style="padding:24px">
      <p style="margin:0 0 12px;font-size:13px;color:#475569">Hello ${escapeHtml(input.recipientName)},</p>
      <h1 style="margin:0 0 12px;font-size:18px;line-height:1.4;color:#0f172a">${safeTitle}</h1>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155">${escapeHtml(input.message)}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:13px;margin-bottom:22px">${incidentLine}${severityLine}${clientLine}</table>
      <a href="${link}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 16px;border-radius:6px">Open in IncidentX</a>
    </td></tr>
    <tr><td style="padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b">
      This message was sent by IncidentX because of your role or assignment. Do not reply to this email.
    </td></tr>
  </table>
</body></html>`;

  const text = [
    `Hello ${input.recipientName},`,
    '',
    input.title,
    '',
    input.message,
    '',
    ...(input.incidentNumber ? [`Incident: ${input.incidentNumber}`] : []),
    ...(input.severity ? [`Severity: ${input.severity}`] : []),
    ...(input.clientName ? [`Client: ${input.clientName}`] : []),
    `Open: ${link}`,
    '',
    'Do not reply to this email.',
  ].join('\n');

  return { subject, html, text };
}
