'use client';

import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, RefreshCw, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, Skeleton } from '@/components/ui';
import {
  SEVERITY_CLASS,
  SEVERITY_LABEL,
  SLA_STATUS_LABEL,
  STATUS_CLASS,
  STATUS_LABEL,
  cn,
  initials,
} from '@/lib/utils';
import type { IncidentStatus, Role, Severity, SlaStatus } from '@/types';

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wide', SEVERITY_CLASS[severity], className)}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: IncidentStatus; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wide', STATUS_CLASS[status], className)}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function SlaBadge({ status }: { status: SlaStatus }) {
  const variant = status === 'BREACHED' || status === 'MISSED' ? 'danger' : status === 'AT_RISK' ? 'warning' : 'success';
  return <Badge variant={variant}>{SLA_STATUS_LABEL[status]}</Badge>;
}

export function UserAvatar({
  name,
  role,
  size = 'md',
  className,
}: {
  name: string;
  role?: Role | string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const color =
    role === 'ADMIN'
      ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
      : role === 'SOC_MANAGER'
        ? 'bg-blue-700 text-white'
        : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-100';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold uppercase',
        size === 'sm' ? 'size-6 text-2xs' : size === 'lg' ? 'size-10 text-sm' : 'size-8 text-xs',
        color,
        className,
      )}
      title={name}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  className,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
        <Icon className="size-5" />
      </div>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {description ? <p className="mt-1 max-w-md text-xs text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-red-200 bg-red-50/60 px-6 py-10 text-center dark:border-red-900/50 dark:bg-red-950/20">
      <AlertTriangle className="size-6 text-red-600 dark:text-red-400" />
      <div>
        <p className="text-sm font-semibold text-foreground">We could not load this data</p>
        <p className="mt-1 text-xs text-muted-foreground">{message}</p>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="size-3.5" /> Retry
        </Button>
      ) : null}
    </div>
  );
}

export function ForbiddenView({ message = 'Your role does not have access to this page.' }: { message?: string }) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
        <ShieldAlert className="size-6" />
      </div>
      <h1 className="text-lg font-semibold">Access denied</h1>
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      <Button asChild className="mt-5">
        <Link href="/dashboard">Return to overview</Link>
      </Button>
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, col) => (
            <Skeleton key={col} className={cn('h-5', col === 0 && 'w-3/4')} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  onPage,
  className,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (page: number) => void;
  className?: string;
}) {
  if (total === 0) return null;
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground', className)}>
      <span>
        Page {page} of {Math.max(1, totalPages)} · {total} result{total === 1 ? '' : 's'}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft className="size-3.5" /> Previous
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Next page">
          Next <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function FilterBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <Card className={cn('mb-4 p-3', className)}><div className="flex flex-wrap items-end gap-2.5">{children}</div></Card>;
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'default',
  loading,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: LucideIcon;
  tone?: 'default' | 'danger' | 'warning' | 'success' | 'info';
  loading?: boolean;
}) {
  const toneClass = {
    default: 'text-muted-foreground',
    danger: 'text-red-600 dark:text-red-400',
    warning: 'text-amber-600 dark:text-amber-400',
    success: 'text-emerald-600 dark:text-emerald-400',
    info: 'text-blue-600 dark:text-blue-400',
  }[tone];
  return (
    <Card className="p-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {Icon ? <Icon className={cn('size-4', toneClass)} /> : null}
      </div>
      {loading ? <Skeleton className="mt-2 h-7 w-16" /> : <p className={cn('mt-1.5 text-2xl font-semibold tabular-nums tracking-tight', tone === 'default' ? 'text-foreground' : toneClass)}>{value}</p>}
      {hint ? <p className="mt-1 text-2xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn('font-mono text-xs', className)}>{children}</span>;
}
