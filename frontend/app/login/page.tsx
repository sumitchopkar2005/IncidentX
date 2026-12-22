'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, CheckCircle2, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { Button, Card, Field, Input } from '@/components/ui';
import { errorMessage } from '@/lib/api';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type FormValues = z.infer<typeof schema>;

const DEMO_ACCOUNTS = [
  { role: 'Administrator', email: 'admin@incidentx.local', password: 'Admin@12345!', scope: 'Full platform access' },
  { role: 'SOC Manager', email: 'manager1@incidentx.local', password: 'Manager@12345!', scope: 'ALPHA, BETA, GAMMA clients' },
  { role: 'Security Analyst', email: 'analyst1@incidentx.local', password: 'Analyst@12345!', scope: 'ALPHA, BETA, GAMMA clients' },
];

export default function LoginPage() {
  const router = useRouter();
  const { user, login, isLoading } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    if (!isLoading && user) router.replace('/dashboard');
  }, [user, isLoading, router]);

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      router.replace('/dashboard');
    } catch (error) {
      setServerError(errorMessage(error));
    }
  });

  const fillDemo = (email: string, password: string) => {
    form.setValue('email', email, { shouldValidate: true });
    form.setValue('password', password, { shouldValidate: true });
    setServerError(null);
  };

  return (
    <div className="flex min-h-screen bg-background">
      <div className="relative hidden w-[44%] max-w-[560px] flex-col justify-between overflow-hidden bg-slate-950 p-10 text-slate-200 lg:flex">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-md bg-blue-600 text-white"><ShieldCheck className="size-5" /></span>
            <div>
              <p className="text-base font-semibold tracking-tight text-white">IncidentX</p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-slate-400">SOC Incident Management</p>
            </div>
          </div>
          <h1 className="mt-16 max-w-sm text-3xl font-semibold leading-tight tracking-tight text-white">
            One operational view for every security incident.
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-6 text-slate-400">
            Coordinate response across clients, keep SLA deadlines visible, and preserve a complete incident record from alert to post-incident report.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-slate-300">
            {['Live incident board synced in real time', 'Acknowledgement and resolution SLA tracking', 'Authenticated alert intake and timelines', 'Deterministic post-incident reporting'].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-blue-400" /> {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          <p className="font-medium text-slate-200">Demo environment</p>
          <p className="mt-1 leading-5">Credentials below are local demonstration accounts. Production deployments must replace them and set strong secrets.</p>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span className="flex size-9 items-center justify-center rounded-md bg-blue-600 text-white"><ShieldCheck className="size-5" /></span>
            <div>
              <p className="text-base font-semibold tracking-tight">IncidentX</p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">SOC Incident Management</p>
            </div>
          </div>

          <h2 className="text-xl font-semibold tracking-tight">Sign in to your workspace</h2>
          <p className="mt-1 text-sm text-muted-foreground">Use your SOC account to access authorized client incidents.</p>

          <Card className="mt-5 p-5">
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              {serverError ? (
                <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" /> {serverError}
                </div>
              ) : null}
              <Field label="Work email" htmlFor="email" error={form.formState.errors.email?.message} required>
                <Input id="email" type="email" autoComplete="username" placeholder="name@incidentx.local" {...form.register('email')} aria-invalid={Boolean(form.formState.errors.email)} />
              </Field>
              <Field label="Password" htmlFor="password" error={form.formState.errors.password?.message} required>
                <Input id="password" type="password" autoComplete="current-password" placeholder="Enter your password" {...form.register('password')} aria-invalid={Boolean(form.formState.errors.password)} />
              </Field>
              <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
                {form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </Card>

          <div className="mt-6">
            <p className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Demo accounts — click to fill</p>
            <div className="space-y-1.5">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => fillDemo(account.email, account.password)}
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted/50"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold">{account.role}</span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">{account.email}</span>
                  </span>
                  <span className="hidden shrink-0 text-[10px] text-muted-foreground sm:block">{account.scope}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground">Passwords: Admin@12345! · Manager@12345! · Analyst@12345! (see README for all accounts).</p>
          </div>
        </div>
      </div>
    </div>
  );
}
