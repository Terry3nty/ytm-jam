import type { RoomState } from '@ytm-jam/shared';
import type { JamSocket } from './socket';

const MAX_CLOCK_RTT_MS = 1000;

export async function measureClockOffset(socket: JamSocket, samples = 5): Promise<number | null> {
  const offsets: number[] = [];

  for (let i = 0; i < samples; i++) {
    const sample = await new Promise<{ offset: number; rtt: number }>((resolve) => {
      const clientSentAt = Date.now();
      socket.emit('clock:ping', { clientSentAt }, (pong) => {
        const clientReceivedAt = Date.now();
        const rtt = clientReceivedAt - pong.clientSentAt;
        const estimatedServerNow = pong.serverTime + rtt / 2;
        resolve({ offset: estimatedServerNow - clientReceivedAt, rtt });
      });
    });
    // A backgrounded timer inflates RTT and would shift the shared position by seconds.
    if (sample.rtt <= MAX_CLOCK_RTT_MS) offsets.push(sample.offset);
  }

  if (offsets.length === 0) return null;
  offsets.sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length / 2)] ?? null;
}

export function getServerNow(clockOffsetMs: number): number {
  return Date.now() + clockOffsetMs;
}

export function computeExpectedPositionMs(state: RoomState, clockOffsetMs: number): number {
  if (!state.isPlaying) return state.positionMs;
  const serverNow = getServerNow(clockOffsetMs);
  return Math.max(0, state.positionMs + (serverNow - state.updatedAt));
}
