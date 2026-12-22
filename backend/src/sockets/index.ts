import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { appOrigins, env } from '../config/env';
import type { AuthUser } from '../middleware/auth';
import { verifyAccessToken } from '../modules/auth/tokens';
import { setRealtimeServer } from '../utils/realtime';
import {
  addOnlineSocket,
  joinBoardPresence,
  leaveBoardPresence,
  removeOnlineSocket,
} from './presence';

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
}

export function initSockets(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: appOrigins, credentials: true },
    transports: ['websocket', 'polling'],
    pingInterval: 25_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 1_000_000,
  });
  setRealtimeServer(io);

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = cookies.incidentx_token;
      if (!token) return next(new Error('unauthorized'));
      const payload = verifyAccessToken(token);
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, name: true, email: true, role: true, active: true, tokenVersion: true },
      });
      if (!user || !user.active || user.tokenVersion !== payload.ver) return next(new Error('unauthorized'));
      const authUser: AuthUser = { id: user.id, name: user.name, email: user.email, role: user.role, active: user.active };
      socket.data.user = authUser;
      return next();
    } catch {
      return next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user as AuthUser;
    try {
      await socket.join(`user:${user.id}`);
      if (user.role === 'ADMIN') {
        await socket.join('role:ADMIN');
      } else {
        const memberships = await prisma.clientMember.findMany({
          where: { userId: user.id },
          select: { clientId: true },
        });
        await Promise.all(memberships.map((membership) => socket.join(`client:${membership.clientId}`)));
      }
      addOnlineSocket(socket.id, user);
      logger.info({ socketId: socket.id, userId: user.id }, 'WebSocket connected');

      socket.emit('connected', {
        userId: user.id,
        serverTime: new Date().toISOString(),
        slaWorkerIntervalMs: env.SLA_WORKER_INTERVAL_MS,
      });

      socket.on('presence:joinBoard', () => {
        void socket.join('board');
        joinBoardPresence(socket.id, user);
      });

      socket.on('presence:leaveBoard', () => {
        void socket.leave('board');
        leaveBoardPresence(socket.id);
      });

      socket.on('sync:request', (ack?: (payload: { ok: boolean; serverTime: string; userId: string }) => void) => {
        if (typeof ack === 'function') {
          ack({ ok: true, serverTime: new Date().toISOString(), userId: user.id });
        }
      });

      socket.on('disconnect', (reason) => {
        removeOnlineSocket(socket.id);
        logger.info({ socketId: socket.id, userId: user.id, reason }, 'WebSocket disconnected');
      });
    } catch (error) {
      logger.error({ err: error, userId: user.id }, 'WebSocket setup failed');
      socket.disconnect(true);
    }
  });

  return io;
}
