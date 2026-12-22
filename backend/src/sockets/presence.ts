import type { UserRole } from '@prisma/client';
import { emitGlobal } from '../utils/realtime';

interface PresenceUser {
  id: string;
  name: string;
  role: UserRole;
}

interface SessionEntry {
  user: PresenceUser;
  socketIds: Set<string>;
  firstSeenAt: Date;
}

// In-memory presence is intentionally ephemeral: it reflects live socket connections only.
// Multiple tabs share one user entry with several socket IDs.
const onlineSessions = new Map<string, SessionEntry>();
const boardSessions = new Map<string, SessionEntry>();

export interface PresenceSnapshot {
  onlineUsers: Array<{ userId: string; name: string; role: UserRole; viewingBoard: boolean }>;
  boardViewers: Array<{ userId: string; name: string; role: UserRole }>;
  onlineCount: number;
  boardViewerCount: number;
  updatedAt: string;
}

function addToMap(map: Map<string, SessionEntry>, socketId: string, user: PresenceUser) {
  const existing = map.get(user.id);
  if (existing) {
    existing.socketIds.add(socketId);
    existing.user = user;
  } else {
    map.set(user.id, { user, socketIds: new Set([socketId]), firstSeenAt: new Date() });
  }
}

function removeFromMap(map: Map<string, SessionEntry>, socketId: string): boolean {
  for (const [userId, entry] of map) {
    if (entry.socketIds.delete(socketId)) {
      if (entry.socketIds.size === 0) map.delete(userId);
      return true;
    }
  }
  return false;
}

export function getPresenceSnapshot(): PresenceSnapshot {
  const onlineUsers = [...onlineSessions.values()].map((entry) => ({
    userId: entry.user.id,
    name: entry.user.name,
    role: entry.user.role,
    viewingBoard: boardSessions.has(entry.user.id),
  }));
  onlineUsers.sort((a, b) => a.name.localeCompare(b.name));
  const boardViewers = [...boardSessions.values()].map((entry) => ({
    userId: entry.user.id,
    name: entry.user.name,
    role: entry.user.role,
  }));
  boardViewers.sort((a, b) => a.name.localeCompare(b.name));
  return {
    onlineUsers,
    boardViewers,
    onlineCount: onlineUsers.length,
    boardViewerCount: boardViewers.length,
    updatedAt: new Date().toISOString(),
  };
}

function broadcast() {
  emitGlobal('presence:updated', getPresenceSnapshot());
}

export function addOnlineSocket(socketId: string, user: PresenceUser) {
  addToMap(onlineSessions, socketId, user);
  broadcast();
}

export function removeOnlineSocket(socketId: string) {
  const removedOnline = removeFromMap(onlineSessions, socketId);
  const removedBoard = removeFromMap(boardSessions, socketId);
  if (removedOnline || removedBoard) broadcast();
}

export function joinBoardPresence(socketId: string, user: PresenceUser) {
  addToMap(boardSessions, socketId, user);
  broadcast();
}

export function leaveBoardPresence(socketId: string) {
  if (removeFromMap(boardSessions, socketId)) broadcast();
}
