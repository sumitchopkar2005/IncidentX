import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { IncidentStatus, Role, Severity, SlaStatus } from '@/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

export const STATUS_LABEL: Record<IncidentStatus, string> = {
  OPEN: 'Open',
  ACKNOWLEDGED: 'Acknowledged',
  INVESTIGATING: 'Investigating',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrator',
  SOC_MANAGER: 'SOC Manager',
  ANALYST: 'Security Analyst',
};

export const SLA_STATUS_LABEL: Record<SlaStatus, string> = {
  BREACHED: 'Breached',
  AT_RISK: 'Near breach',
  ON_TRACK: 'On track',
  MET: 'Met',
  MISSED: 'Missed',
};

export const SEVERITY_CLASS: Record<Severity, string> = {
  CRITICAL: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300',
  HIGH: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300',
  MEDIUM: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
  LOW: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
};

export const STATUS_CLASS: Record<IncidentStatus, string> = {
  OPEN: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300',
  ACKNOWLEDGED: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300',
  INVESTIGATING: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
  RESOLVED: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300',
  CLOSED: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

export const SLA_CLASS: Record<SlaStatus, string> = {
  BREACHED: 'text-red-600 dark:text-red-400',
  MISSED: 'text-red-600 dark:text-red-400',
  AT_RISK: 'text-amber-600 dark:text-amber-400',
  ON_TRACK: 'text-emerald-600 dark:text-emerald-400',
  MET: 'text-emerald-600 dark:text-emerald-400',
};

export function formatDate(value: string | Date | null | undefined, withSeconds = false): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  });
}

export function formatDateTimeUtc(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  return `${date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
}

export function timeAgo(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h ago`;
}

export function formatDuration(minutes: number | null | undefined, options: { compact?: boolean } = {}): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return 'N/A';
  if (minutes < 0) return '0m';
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hours < 24) return options.compact || mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours === 0 || options.compact ? `${days}d` : `${days}d ${remHours}h`;
}

export function formatMs(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  if (totalMinutes < 1) return '<1m';
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) return mins ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function countdownLabel(dueAt: string, now: number): { text: string; overdue: boolean; remainingMs: number } {
  const remainingMs = new Date(dueAt).getTime() - now;
  if (remainingMs <= 0) return { text: `Overdue ${formatMs(Math.abs(remainingMs))}`, overdue: true, remainingMs };
  return { text: `${formatMs(remainingMs)} left`, overdue: false, remainingMs };
}

export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'N/A';
  return `${value.toFixed(1)}%`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function dateInputToIso(value: string, endOfDay = false): string | undefined {
  if (!value) return undefined;
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`).toISOString();
}

export function toDateInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function canManageClients(role?: Role) {
  return role === 'ADMIN' || role === 'SOC_MANAGER';
}

export function isManager(role?: Role) {
  return role === 'ADMIN' || role === 'SOC_MANAGER';
}

export const EVENT_LABELS: Record<string, string> = {
  CREATED: 'Incident created',
  WEBHOOK_RECEIVED: 'Webhook alert received',
  ASSIGNED: 'Assigned',
  REASSIGNED: 'Reassigned',
  SEVERITY_CHANGED: 'Severity changed',
  UPDATED: 'Details updated',
  ACKNOWLEDGED: 'Acknowledged',
  INVESTIGATION_STARTED: 'Investigation started',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
  NOTE_ADDED: 'Investigation note',
  ATTACHMENT_ADDED: 'Attachment uploaded',
  ACK_WARNING: 'Acknowledgement SLA warning',
  RESOLVE_WARNING: 'Resolution SLA warning',
  ACK_BREACH: 'Acknowledgement SLA breached',
  RESOLVE_BREACH: 'Resolution SLA breached',
  REPORT_GENERATED: 'Report generated',
};

export function eventLabel(type: string) {
  return EVENT_LABELS[type] ?? type.replaceAll('_', ' ').toLowerCase();
}

export function downloadUrl(incidentId: string, attachmentId: string, preview = false) {
  return `/api/incidents/${incidentId}/attachments/${attachmentId}${preview ? '?preview=1' : ''}`;
}

export function nextStatusesFor(status: IncidentStatus): IncidentStatus[] {
  const map: Record<IncidentStatus, IncidentStatus[]> = {
    OPEN: ['ACKNOWLEDGED'],
    ACKNOWLEDGED: ['INVESTIGATING'],
    INVESTIGATING: ['RESOLVED'],
    RESOLVED: ['CLOSED'],
    CLOSED: [],
  };
  return map[status];
}
