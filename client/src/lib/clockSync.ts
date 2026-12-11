import type { RoomState } from '@ytm-jam/shared';
import type { JamSocket } from './socket';

export async function measureClockOffset(socket: JamSocket, samples = 5): Promise<number> {
  const offsets: number[] = [];

  for (let i = 0; i < samples; i++) {
    const offset = await new Promise<number>((resolve) => {
      const clientSentAt = Date.now();
      socket.emit('clock:ping', { clientSentAt }, (pong) => {
        const clientReceivedAt = Date.now();
        const rtt = clientReceivedAt - pong.clientSentAt;
        const estimatedServerNow = pong.serverTime + rtt / 2;
        resolve(estimatedServerNow - clientReceivedAt);
      });
    });
    offsets.push(offset);
  }

  offsets.sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length / 2)] ?? 0;
}

export function getServerNow(clockOffsetMs: number): number {
  return Date.now() + clockOffsetMs;
}

export function computeExpectedPositionMs(state: RoomState, clockOffsetMs: number): number {
  if (!state.isPlaying) return state.positionMs;
  const serverNow = getServerNow(clockOffsetMs);
  return Math.max(0, state.positionMs + (serverNow - state.updatedAt));
}
