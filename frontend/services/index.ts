import { api, withQuery } from '@/lib/api';
import type { ApiResult } from '@/lib/api';
import type {
  AnalyticsBase,
  Client,
  ClientDetail,
  DashboardData,
  HealthData,
  Incident,
  IncidentDetail,
  Notification,
  ReportListItem,
  ReportRecord,
  SLAPolicy,
  SystemRecord,
  TimelineEvent,
  User,
  WebhookActivity,
  WebhookToken,
} from '@/types';

export const authApi = {
  me: () => api.get<import('@/types').AuthMe>('/auth/me'),
  login: (body: { email: string; password: string }) => api.post<{ user: User }>('/auth/login', body),
  logout: () => api.post<{ loggedOut: boolean }>('/auth/logout'),
  updateProfile: (body: { name: string; email: string }) => api.patch<{ user: User }>('/auth/profile', body),
  changePassword: (body: { currentPassword: string; newPassword: string }) => api.patch<{ passwordChanged: boolean }>('/auth/password', body),
};

export const incidentsApi = {
  list: (params: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    api.get<Incident[]>(withQuery('/incidents', params), signal),
  get: (id: string) => api.get<IncidentDetail>(`/incidents/${id}`),
  create: (body: unknown) => api.post<Incident>('/incidents', body),
  update: (id: string, body: unknown) => api.patch<Incident>(`/incidents/${id}`, body),
  setStatus: (id: string, body: unknown) => api.patch<Incident>(`/incidents/${id}/status`, body),
  assign: (id: string, body: { assigneeId: string | null; version?: number }) => api.patch<Incident>(`/incidents/${id}/assign`, body),
  timeline: (id: string) => api.get<TimelineEvent[]>(`/incidents/${id}/timeline`),
  addNote: (id: string, message: string) => api.post<TimelineEvent>(`/incidents/${id}/notes`, { message }),
  uploadAttachment: (id: string, formData: FormData) => api.upload<import('@/types').Attachment>(`/incidents/${id}/attachments`, formData),
  regenerateReport: (id: string) => api.post<ReportRecord>(`/incidents/${id}/report`),
};

export const clientsApi = {
  list: (params: Record<string, string | number | undefined> = {}) => api.get<Client[]>(withQuery('/clients', params)),
  get: (id: string) => api.get<ClientDetail>(`/clients/${id}`),
  create: (body: unknown) => api.post<Client>('/clients', body),
  update: (id: string, body: unknown) => api.patch<Client>(`/clients/${id}`, body),
  addSystem: (clientId: string, body: unknown) => api.post<SystemRecord>(`/clients/${clientId}/systems`, body),
  updateSystem: (id: string, body: unknown) => api.patch<SystemRecord>(`/systems/${id}`, body),
  systems: (clientId: string) => api.get<SystemRecord[]>(withQuery('/systems', { clientId })),
  addMember: (clientId: string, userId: string) => api.post(`/clients/${clientId}/members`, { userId }),
  removeMember: (clientId: string, userId: string) => api.delete(`/clients/${clientId}/members/${userId}`),
};

export const usersApi = {
  list: () => api.get<User[]>('/users'),
  analysts: () => api.get<Array<Pick<User, 'id' | 'name' | 'email' | 'role'>>>('/users/analysts'),
  assignable: (clientId: string) => api.get<Array<Pick<User, 'id' | 'name' | 'email' | 'role'>>>(withQuery('/users/assignable', { clientId })),
  create: (body: unknown) => api.post<User>('/users', body),
  update: (id: string, body: unknown) => api.patch<User>(`/users/${id}`, body),
};

export const slaApi = {
  list: () => api.get<SLAPolicy[]>('/sla-policies'),
  create: (body: unknown) => api.post<SLAPolicy>('/sla-policies', body),
  update: (id: string, body: unknown) => api.patch<SLAPolicy>(`/sla-policies/${id}`, body),
  remove: (id: string) => api.delete(`/sla-policies/${id}`),
};

export const webhooksApi = {
  list: () => api.get<WebhookToken[]>('/webhooks/tokens'),
  create: (body: unknown) => api.post<WebhookToken>('/webhooks/tokens', body),
  rotate: (id: string, body: unknown = {}) => api.post<WebhookToken>(`/webhooks/tokens/${id}/rotate`, body),
  revoke: (id: string) => api.post<WebhookToken>(`/webhooks/tokens/${id}/revoke`),
  activity: (params: Record<string, string | number | undefined> = {}) => api.get<WebhookActivity[]>(withQuery('/webhooks/activity', params)),
};

export const notificationsApi = {
  list: (params: Record<string, string | number | undefined> = {}) => api.get<Notification[]>(withQuery('/notifications', params)),
  unreadCount: () => api.get<{ count: number }>('/notifications/unread-count'),
  markRead: (id: string) => api.patch<Notification>(`/notifications/${id}/read`),
  markAllRead: () => api.post<{ updated: number }>('/notifications/read-all'),
};

export const reportsApi = {
  list: (params: Record<string, string | number | undefined> = {}) => api.get<ReportListItem[]>(withQuery('/reports', params)),
  forIncident: (incidentId: string) => api.get<{ incident: { id: string; number: string; title: string; clientId: string }; reports: ReportRecord[] }>(`/reports/incident/${incidentId}`),
  get: (id: string) => api.get<ReportRecord>(`/reports/${id}`),
};

export const analyticsApi = {
  dashboard: (params: Record<string, string | number | undefined> = {}) => api.get<DashboardData>(withQuery('/analytics/dashboard', params)),
  summary: (params: Record<string, string | number | undefined> = {}) => api.get<AnalyticsBase>(withQuery('/analytics/summary', params)),
};

export const healthApi = {
  get: () => api.get<HealthData>('/health'),
};

export type { ApiResult };
