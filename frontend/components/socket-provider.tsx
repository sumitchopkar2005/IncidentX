'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { useAuth } from '@/components/auth-provider';
import { STATUS_LABEL } from '@/lib/utils';
import type { PresenceSnapshot } from '@/types';

interface SocketContextValue {
  connected: boolean;
  everConnected: boolean;
  lastDisconnectedAt: string | null;
  presence: PresenceSnapshot | null;
  joinBoard: () => void;
  leaveBoard: () => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://127.0.0.1:5000';

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const socketRef = useRef<Socket | null>(null);
  const boardJoinedRef = useRef(false);
  const [connected, setConnected] = useState(false);
  const [everConnected, setEverConnected] = useState(false);
  const [lastDisconnectedAt, setLastDisconnectedAt] = useState<string | null>(null);
  const [presence, setPresence] = useState<PresenceSnapshot | null>(null);

  const invalidateIncidentData = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['incident'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
    void queryClient.invalidateQueries({ queryKey: ['health'] });
  }, [queryClient]);

  useEffect(() => {
    if (!user) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      boardJoinedRef.current = false;
      setConnected(false);
      setPresence(null);
      return;
    }

    const socket = io(SOCKET_URL, {
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      timeout: 8000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setEverConnected(true);
      // Full resynchronization after the first connection and every reconnection.
      invalidateIncidentData();
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['timeline'] });
      if (boardJoinedRef.current) socket.emit('presence:joinBoard');
    });
    socket.on('disconnect', () => {
      setConnected(false);
      setLastDisconnectedAt(new Date().toISOString());
    });
    socket.on('connect_error', (error: Error) => {
      setConnected(false);
      // The server rejects the handshake after logout, password change, deactivation, or session invalidation.
      if (error.message === 'unauthorized') {
        void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      }
    });
    socket.on('presence:updated', (snapshot: PresenceSnapshot) => setPresence(snapshot));

    socket.on('notification:created', (notification: { title: string; message: string; incidentId?: string | null }) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast(notification.title, {
        description: notification.message,
        action: notification.incidentId
          ? { label: 'Open', onClick: () => router.push(`/incidents/${notification.incidentId}`) }
          : undefined,
      });
    });

    socket.on('incident:created', (incident: { id: string; number: string; title: string }) => {
      invalidateIncidentData();
      toast.success(`${incident.number} created`, { description: incident.title });
    });

    socket.on('incident:updated', () => invalidateIncidentData());

    socket.on('incident:assigned', (payload: { incident: { number: string; title: string; assignee?: { name: string } | null }; actorName?: string }) => {
      invalidateIncidentData();
      if (payload.actorName && payload.actorName !== user.name) {
        toast(`${payload.incident.number} assigned`, {
          description: payload.incident.assignee ? `Owner: ${payload.incident.assignee.name}` : 'Incident is now unassigned',
        });
      }
    });

    socket.on('incident:status_changed', (payload: { incident: { id: string; number: string; title: string }; to: keyof typeof STATUS_LABEL; actorId?: string; actorName?: string }) => {
      invalidateIncidentData();
      void queryClient.invalidateQueries({ queryKey: ['timeline', payload.incident.id] });
      if (payload.actorId !== user.id) {
        toast(`${payload.incident.number} → ${STATUS_LABEL[payload.to]}`, {
          description: payload.actorName ? `Updated by ${payload.actorName}` : payload.incident.title,
        });
      }
    });

    socket.on('timeline:created', (payload: { incidentId: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['timeline', payload.incidentId] });
      void queryClient.invalidateQueries({ queryKey: ['incident', payload.incidentId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    });

    socket.on('report:available', (payload: { incidentId: string }) => {
      invalidateIncidentData();
      void queryClient.invalidateQueries({ queryKey: ['timeline', payload.incidentId] });
      void queryClient.invalidateQueries({ queryKey: ['reports', 'incident', payload.incidentId] });
    });

    socket.on('sla:breached', (payload: { incidentNumber?: string; type?: string }) => {
      invalidateIncidentData();
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (payload.incidentNumber) {
        toast.error(`SLA breached: ${payload.incidentNumber}`, {
          description: payload.type === 'ACK_BREACH' ? 'Acknowledgement deadline passed.' : 'Resolution deadline passed.',
        });
      }
    });

    socket.on('sla:warning', () => {
      invalidateIncidentData();
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, queryClient, router, invalidateIncidentData]);

  const joinBoard = useCallback(() => {
    boardJoinedRef.current = true;
    if (socketRef.current?.connected) socketRef.current.emit('presence:joinBoard');
  }, []);

  const leaveBoard = useCallback(() => {
    boardJoinedRef.current = false;
    if (socketRef.current?.connected) socketRef.current.emit('presence:leaveBoard');
  }, []);

  const value = useMemo(
    () => ({ connected, everConnected, lastDisconnectedAt, presence, joinBoard, leaveBoard }),
    [connected, everConnected, lastDisconnectedAt, presence, joinBoard, leaveBoard],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used inside SocketProvider');
  return context;
}
