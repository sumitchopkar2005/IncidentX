import type { Server } from 'socket.io';

let ioInstance: Server | null = null;

export function setRealtimeServer(io: Server | null) {
  ioInstance = io;
}

export function getRealtimeServer(): Server | null {
  return ioInstance;
}

/** Emit to all members of a client's authorized room and to all admins. */
export function emitToClient(clientId: string, event: string, payload: unknown) {
  if (!ioInstance) return;
  ioInstance.to(`client:${clientId}`).to('role:ADMIN').emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  if (!ioInstance) return;
  ioInstance.to(`user:${userId}`).emit(event, payload);
}

export function emitGlobal(event: string, payload: unknown) {
  if (!ioInstance) return;
  ioInstance.emit(event, payload);
}

/**
 * Close every live socket for a user after a credential, role, active-state, or
 * client-membership change. The client must reconnect and pass the handshake
 * checks again, which recomputes its authorized rooms from the database.
 */
export function disconnectUserSockets(userId: string, reason = 'session-revoked') {
  if (!ioInstance) return;
  for (const socket of ioInstance.sockets.sockets.values()) {
    const socketUser = socket.data?.user as { id?: string } | undefined;
    if (socketUser?.id === userId) {
      socket.emit('session:revoked', { reason });
      socket.disconnect(true);
    }
  }
}
