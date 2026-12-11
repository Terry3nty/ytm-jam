import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@ytm-jam/shared';

export type JamSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function createJamSocket(): JamSocket {
  return io({
    autoConnect: true,
    withCredentials: true,
    transports: ['websocket', 'polling'],
  });
}
