'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, PageHeader, Pagination } from '@/components/domain';
import { Badge, Button, Card, Skeleton } from '@/components/ui';
import { notificationsApi } from '@/services';
import { errorMessage } from '@/lib/api';
import { cn, formatDate, timeAgo } from '@/lib/utils';

const PAGE_SIZE = 15;

export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [scope]);

  const query = useQuery({
    queryKey: ['notifications', 'page', { scope, page }],
    queryFn: async () => (await notificationsApi.list({ page, pageSize: PAGE_SIZE, unreadOnly: scope === 'unread' ? 'true' : undefined })),
  });
  const markRead = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    onError: (error) => toast.error('Could not mark notification as read', { description: errorMessage(error) }),
  });
  const markAll = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: (result) => { toast.success(`${result.data.updated} notification${result.data.updated === 1 ? '' : 's'} marked as read`); void queryClient.invalidateQueries({ queryKey: ['notifications'] }); },
    onError: (error) => toast.error('Could not mark notifications as read', { description: errorMessage(error) }),
  });

  const items = query.data?.data ?? [];
  const meta = query.data?.meta;
  const unread = meta?.unreadCount ?? 0;

  return (
    <div>
      <PageHeader title="Notifications" description="Assignment, SLA, lifecycle, and report alerts addressed to you. Alerts are delivered live in-app and by email through Mailpit in this local environment.">
        <Button size="sm" variant="outline" disabled={unread === 0 || markAll.isPending} onClick={() => markAll.mutate()}><CheckCheck /> Mark all as read{unread > 0 ? ` (${unread})` : ''}</Button>
      </PageHeader>

      <div className="mb-4 inline-flex rounded-md border border-border bg-muted/50 p-1">
        {(['all', 'unread'] as const).map((value) => (
          <button key={value} onClick={() => setScope(value)} className={cn('rounded px-3 py-1.5 text-xs font-medium transition-colors', scope === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            {value === 'all' ? 'All notifications' : `Unread${unread > 0 ? ` (${unread})` : ''}`}
          </button>
        ))}
      </div>

      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /> : (
        <Card className="overflow-hidden">
          {query.isLoading ? (
            <div className="space-y-3 p-4"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
          ) : items.length === 0 ? (
            <EmptyState icon={Bell} title={scope === 'unread' ? 'No unread notifications' : 'No notifications yet'} description={scope === 'unread' ? 'You are up to date.' : 'When you are assigned an incident, an SLA is near breach, or a report is ready, you will see it here.'} />
          ) : (
            <ul className="divide-y divide-border">
              {items.map((notification) => (
                <li key={notification.id} className={cn('flex flex-wrap items-start gap-3 px-4 py-3.5 transition-colors sm:flex-nowrap', !notification.readAt && 'bg-blue-50/40 dark:bg-blue-950/20')}>
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', notification.readAt ? 'bg-transparent' : 'bg-blue-600')} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cn('text-sm', notification.readAt ? 'font-medium' : 'font-semibold')}>{notification.title}</p>
                      <Badge variant="outline">{notification.category}</Badge>
                      {!notification.readAt ? <Badge variant="success">Unread</Badge> : null}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{notification.message}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                      <time dateTime={notification.createdAt} title={formatDate(notification.createdAt, true)}>{timeAgo(notification.createdAt)} · {formatDate(notification.createdAt)}</time>
                      {notification.incident ? <Link href={`/incidents/${notification.incident.id}`} className="font-mono font-semibold text-primary hover:underline">{notification.incident.number}</Link> : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {notification.incidentId ? <Button asChild size="sm" variant="outline"><Link href={`/incidents/${notification.incidentId}`}>Open incident</Link></Button> : null}
                    {!notification.readAt ? <Button size="sm" variant="ghost" disabled={markRead.isPending} onClick={() => markRead.mutate(notification.id)}>Mark read</Button> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
        </Card>
      )}
    </div>
  );
}
