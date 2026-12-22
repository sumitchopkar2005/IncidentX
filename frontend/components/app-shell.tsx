'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  FileText,
  KanbanSquare,
  LayoutDashboard,
  List,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Timer,
  UserCheck,
  UserCog,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { useSocket } from '@/components/socket-provider';
import { UserAvatar } from '@/components/domain';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Skeleton,
  Tooltip,
} from '@/components/ui';
import { cn, formatDate, ROLE_LABEL } from '@/lib/utils';
import { notificationsApi } from '@/services';
import type { Role } from '@/types';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: Role[];
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/incidents/board', label: 'Live Incident Board', icon: KanbanSquare },
  { href: '/incidents', label: 'All Incidents', icon: List },
  { href: '/incidents/my', label: 'My Incidents', icon: UserCheck },
  { href: '/clients', label: 'Clients', icon: Building2 },
  { href: '/reports', label: 'Reports', icon: FileText },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/users', label: 'Team Management', icon: Users, roles: ['ADMIN'] },
  { href: '/settings/sla', label: 'SLA Policies', icon: Timer, roles: ['ADMIN', 'SOC_MANAGER'] },
  { href: '/settings/webhooks', label: 'Webhook Integrations', icon: Webhook, roles: ['ADMIN'] },
  { href: '/system-health', label: 'System Health', icon: Activity, roles: ['ADMIN', 'SOC_MANAGER'] },
  { href: '/settings', label: 'Settings', icon: Settings },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard';
  if (href === '/incidents') return pathname === '/incidents' || (pathname.startsWith('/incidents/') && !pathname.startsWith('/incidents/board') && !pathname.startsWith('/incidents/my'));
  if (href === '/settings') return pathname === '/settings';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function breadcrumbs(pathname: string): Array<{ label: string; href: string }> {
  const segments = pathname.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; href: string }> = [];
  let accumulated = '';
  segments.forEach((segment, index) => {
    accumulated += `/${segment}`;
    const prev = segments[index - 1];
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment);
    let label = segment;
    if (isUuid) label = prev === 'incidents' ? 'Incident Details' : prev === 'clients' ? 'Client Details' : 'Details';
    else {
      const labels: Record<string, string> = {
        dashboard: 'Overview',
        incidents: 'Incidents',
        board: 'Live Board',
        my: 'My Incidents',
        new: 'New Incident',
        report: 'Post-Incident Report',
        clients: 'Clients',
        users: 'Team Management',
        reports: 'Reports',
        analytics: 'Analytics',
        notifications: 'Notifications',
        settings: 'Settings',
        sla: 'SLA Policies',
        webhooks: 'Webhook Integrations',
        'system-health': 'System Health',
      };
      label = labels[segment] ?? segment.charAt(0).toUpperCase() + segment.slice(1);
    }
    crumbs.push({ label, href: accumulated });
  });
  return crumbs;
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-3 py-3.5" aria-label="IncidentX overview">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white shadow-sm">
        <ShieldCheck className="size-[18px]" />
      </span>
      {!compact ? (
        <span className="min-w-0">
          <span className="block text-sm font-semibold tracking-tight text-white">IncidentX</span>
          <span className="block text-[10px] uppercase tracking-[0.14em] text-slate-400">SOC Operations</span>
        </span>
      ) : null}
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, isLoading, logout } = useAuth();
  const { connected, everConnected, lastDisconnectedAt, presence } = useSocket();
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [search, setSearch] = useState('');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const stored = window.localStorage.getItem('incidentx.theme');
    const preferred: 'light' | 'dark' = stored === 'dark' ? 'dark' : 'light';
    setTheme(preferred);
    setCollapsed(window.localStorage.getItem('incidentx.sidebar') === 'collapsed');
  }, []);

  useEffect(() => {
    if (!mounted) return;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('incidentx.theme', theme);
  }, [theme, mounted]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
  }, [isLoading, user, router]);

  const unreadQuery = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: async () => (await notificationsApi.unreadCount()).data.count,
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });
  const recentQuery = useQuery({
    queryKey: ['notifications', 'recent'],
    queryFn: async () => (await notificationsApi.list({ pageSize: 6, page: 1 })).data,
    enabled: Boolean(user),
  });
  const markRead = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
  const markAllRead = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const toggleSidebar = () => {
    setCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem('incidentx.sidebar', next ? 'collapsed' : 'expanded');
      return next;
    });
  };

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const term = search.trim();
    router.push(term ? `/incidents?search=${encodeURIComponent(term)}` : '/incidents');
  };

  if (isLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <span className="flex size-8 animate-pulse items-center justify-center rounded-md bg-blue-600 text-white">
            <ShieldCheck className="size-4" />
          </span>
          Loading IncidentX…
        </div>
      </div>
    );
  }

  const items = NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(user.role));
  const crumbs = breadcrumbs(pathname);
  const unread = unreadQuery.data ?? 0;
  const onlineUsers = presence?.onlineUsers ?? [];
  const sidebarWidth = collapsed ? 'lg:pl-16' : 'lg:pl-60';

  return (
    <div className="min-h-screen bg-background">
      {mobileOpen ? <button aria-label="Close navigation" className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden" onClick={() => setMobileOpen(false)} /> : null}

      <aside
        className={cn(
          'app-sidebar fixed inset-y-0 left-0 z-40 flex flex-col bg-slate-950 text-slate-300 transition-[width,transform] duration-200',
          collapsed ? 'w-16' : 'w-60',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-800/80">
          <BrandMark compact={collapsed} />
          <button className="mr-2 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close sidebar">
            <X className="size-4" />
          </button>
        </div>
        <nav className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3" aria-label="Primary navigation">
          <p className={cn('mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500', collapsed && 'sr-only')}>Workspace</p>
          <ul className="space-y-0.5">
            {items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              const link = (
                <Link
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors',
                    active ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  <Icon className={cn('size-4 shrink-0', active ? 'text-blue-400' : 'text-slate-500')} />
                  {!collapsed ? <span className="truncate">{item.label}</span> : null}
                </Link>
              );
              return <li key={item.href}>{link}</li>;
            })}
          </ul>
        </nav>
        <div className="border-t border-slate-800/80 p-2">
          <button
            onClick={toggleSidebar}
            className="hidden w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-400 hover:bg-slate-900 hover:text-white lg:flex"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="mx-auto size-4" /> : <><ChevronLeft className="size-4" /> Collapse sidebar</>}
          </button>
          {!collapsed ? (
            <p className="px-2.5 pb-1 pt-1 text-[10px] text-slate-600">IncidentX v1.0.0 · SOC Operations</p>
          ) : null}
        </div>
      </aside>

      <div className={cn('flex min-h-screen flex-col transition-[padding] duration-200', sidebarWidth)}>
        <header className="app-header sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-card/95 px-3 backdrop-blur sm:px-5">
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-muted lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </button>

          <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground md:flex">
            {crumbs.map((crumb, index) => (
              <span key={crumb.href} className="flex min-w-0 items-center gap-1.5">
                {index > 0 ? <ChevronRight className="size-3 shrink-0 text-muted-foreground/50" /> : null}
                {index === crumbs.length - 1 ? (
                  <span className="truncate font-medium text-foreground" aria-current="page">{crumb.label}</span>
                ) : (
                  <Link href={crumb.href} className="truncate hover:text-foreground">{crumb.label}</Link>
                )}
              </span>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2.5">
            <form onSubmit={submitSearch} className="relative hidden w-52 md:block xl:w-64" role="search">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search incidents…"
                aria-label="Global incident search"
                className="h-8 pl-8 text-xs"
              />
            </form>

            <Tooltip
              content={
                connected
                  ? 'Live connection active. Updates stream over an authenticated WebSocket.'
                  : everConnected
                    ? `Reconnecting… last disconnected ${lastDisconnectedAt ? formatDate(lastDisconnectedAt) : 'recently'}`
                    : 'WebSocket is not connected. Data may be stale until it reconnects.'
              }
            >
              <span
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2 text-2xs font-medium',
                  connected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300',
                )}
                role="status"
                data-testid="connection-status"
              >
                <span className={cn('size-1.5 rounded-full', connected ? 'bg-emerald-500' : 'animate-pulse bg-red-500')} />
                <span className="hidden sm:inline">{connected ? 'Live' : everConnected ? 'Reconnecting' : 'Offline'}</span>
              </span>
            </Tooltip>

            <Tooltip content={onlineUsers.length ? `${onlineUsers.length} team member${onlineUsers.length === 1 ? '' : 's'} online: ${onlineUsers.map((u) => u.name).join(', ')}` : 'No team members online'}>
              <div className="hidden items-center gap-1.5 xl:flex" aria-label="Online team members">
                <div className="flex -space-x-1.5">
                  {onlineUsers.slice(0, 4).map((member) => (
                    <UserAvatar key={member.userId} name={member.name} role={member.role} size="sm" className="ring-2 ring-card" />
                  ))}
                </div>
                {onlineUsers.length > 0 ? <span className="text-2xs font-medium text-muted-foreground">{onlineUsers.length} online</span> : null}
              </div>
            </Tooltip>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="relative rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Notifications, ${unread} unread`} data-testid="notification-bell">
                  <Bell className="size-[18px]" />
                  {unread > 0 ? (
                    <span className="absolute -right-0.5 -top-0.5 flex min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  ) : null}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-[340px] p-0">
                <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
                  <span className="text-sm font-semibold">Notifications</span>
                  <button
                    className="text-2xs font-medium text-primary hover:underline disabled:opacity-50"
                    disabled={unread === 0 || markAllRead.isPending}
                    onClick={() => markAllRead.mutate()}
                  >
                    Mark all as read
                  </button>
                </div>
                <div className="max-h-[340px] overflow-y-auto">
                  {recentQuery.isLoading ? (
                    <div className="space-y-2 p-3">
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                    </div>
                  ) : recentQuery.data?.length ? (
                    recentQuery.data.map((notification) => (
                      <button
                        key={notification.id}
                        className={cn('flex w-full gap-2.5 border-b border-border px-3 py-2.5 text-left hover:bg-muted/60', !notification.readAt && 'bg-blue-50/40 dark:bg-blue-950/20')}
                        onClick={() => {
                          if (!notification.readAt) markRead.mutate(notification.id);
                          if (notification.incidentId) router.push(`/incidents/${notification.incidentId}`);
                          else router.push('/notifications');
                        }}
                      >
                        <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', notification.readAt ? 'bg-transparent' : 'bg-blue-600')} />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-foreground">{notification.title}</span>
                          <span className="mt-0.5 line-clamp-2 block text-2xs text-muted-foreground">{notification.message}</span>
                          <span className="mt-1 block text-[10px] text-muted-foreground/80">{formatDate(notification.createdAt)}</span>
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="px-3 py-8 text-center text-xs text-muted-foreground">You have no notifications yet.</p>
                  )}
                </div>
                <Link href="/notifications" className="block border-t border-border px-3 py-2 text-center text-xs font-medium text-primary hover:bg-muted/50">
                  View all notifications
                </Link>
              </DropdownMenuContent>
            </DropdownMenu>

            <Tooltip content={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              <button
                onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Toggle color theme"
                data-testid="theme-toggle"
              >
                {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
              </button>
            </Tooltip>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-md p-1 hover:bg-muted" aria-label="User menu" data-testid="user-menu">
                  <UserAvatar name={user.name} role={user.role} size="md" />
                  <span className="hidden text-left lg:block">
                    <span className="block max-w-[110px] truncate text-xs font-semibold leading-4">{user.name}</span>
                    <span className="block text-[10px] leading-3 text-muted-foreground">{ROLE_LABEL[user.role]}</span>
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>
                  <span className="block text-xs font-semibold text-foreground">{user.name}</span>
                  <span className="block truncate text-2xs">{user.email}</span>
                  <span className="mt-1 inline-block text-[10px] uppercase tracking-wide">{ROLE_LABEL[user.role]}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push('/settings')}>
                  <UserCog /> Profile &amp; settings
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push('/notifications')}>
                  <Bell /> Notifications
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void logout()} className="text-red-600 dark:text-red-400">
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="app-main flex-1 px-4 py-5 sm:px-5 lg:px-6">{children}</main>
      </div>
    </div>
  );
}
