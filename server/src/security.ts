import crypto from 'node:crypto';
import { config } from './config.js';

export const LIMITS = {
  MAX_ROOMS: 500,
  MAX_PEERS_PER_ROOM: 50,
  MAX_QUEUE_SIZE: 100,
  MAX_DISPLAY_NAME_LENGTH: 32,
  MAX_TRACK_TITLE_LENGTH: 160,
  SOCKET_EVENTS_PER_WINDOW: 30,
  SOCKET_WINDOW_MS: 10_000,
  IP_CONNECTIONS_PER_WINDOW: 40,
  IP_WINDOW_MS: 60_000,
} as const;

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  allow(key: string, maxHits: number, windowMs: number): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= maxHits) {
      this.hits.set(key, timestamps);
      return false;
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    return true;
  }

  cleanup(key: string): void {
    this.hits.delete(key);
  }
}

export function signValue(value: string): string {
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(value)
    .digest('base64url');
  return `${value}.${sig}`;
}

export function verifySignedValue(signed: string): string | null {
  const idx = signed.lastIndexOf('.');
  if (idx <= 0) return null;
  const value = signed.slice(0, idx);
  const expected = signValue(value);
  const a = Buffer.from(signed);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? value : null;
}

export function sanitizeText(input: string, maxLen: number): string {
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}
