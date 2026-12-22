import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';

export default function ForbiddenPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
          <ShieldAlert className="size-6" />
        </div>
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-amber-600">Error 403</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Unauthorized access</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your account does not have permission to view this resource. If you believe this is a mistake, contact a SOC administrator.</p>
        <Link href="/dashboard" className="mt-6 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Return to overview
        </Link>
      </div>
    </div>
  );
}
