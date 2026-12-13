import type { ChatMessage, ClientToServerEvents, RoomState } from '@ytm-jam/shared';
import { API_BASE_URL } from './api';

type Listener =
  | (() => void)
  | ((state: RoomState) => void)
  | ((payload: { message: string }) => void)
  | ((message: ChatMessage) => void);
type PendingAck = (value: unknown) => void;

export class JamSocket {
  id: string | undefined;
  connected = false;

  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly pendingAcks = new Map<number, PendingAck>();
  private websocket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelayMs = 500;
  private nextAckId = 1;
  private closedByUser = false;

  constructor(private readonly roomId: string) {
    this.connect();
  }

  on(event: 'connect' | 'disconnect', listener: () => void): this;
  on(event: 'room:state', listener: (state: RoomState) => void): this;
  on(event: 'room:error', listener: (payload: { message: string }) => void): this;
  on(event: 'chat:message', listener: (message: ChatMessage) => void): this;
  on(event: 'chat:clear', listener: () => void): this;
  on(event: string, listener: Listener): this {
    let eventListeners = this.listeners.get(event);
    if (!eventListeners) {
      eventListeners = new Set();
      this.listeners.set(event, eventListeners);
    }
    eventListeners.add(listener);
    return this;
  }

  emit<K extends keyof ClientToServerEvents>(
    event: K,
    ...args: Parameters<ClientToServerEvents[K]>
  ): void {
    const values = args as unknown[];
    const possibleAck = values[values.length - 1];
    const ack = typeof possibleAck === 'function' ? (values.pop() as PendingAck) : undefined;
    const payload = values[0];
    if (!this.connected || this.websocket?.readyState !== WebSocket.OPEN) {
      ack?.({
        ok: false,
        error: 'Not connected.',
        clientSentAt: Date.now(),
        serverTime: Date.now(),
      });
      return;
    }

    const id = ack ? this.nextAckId++ : undefined;
    if (id !== undefined && ack) this.pendingAcks.set(id, ack);
    try {
      this.websocket.send(JSON.stringify({ event, payload, id }));
    } catch {
      if (id !== undefined) this.pendingAcks.delete(id);
      ack?.({
        ok: false,
        error: 'Unable to send message.',
        clientSentAt: Date.now(),
        serverTime: Date.now(),
      });
    }
  }

  disconnect(): void {
    this.closedByUser = true;
    this.cancelReconnect();
    this.websocket?.close(1000, 'Client disconnected.');
    this.websocket = null;
    this.connected = false;
    this.failPendingAcks();
  }

  private connect(): void {
    if (this.closedByUser) return;
    const endpoint = new URL(`/socket/${encodeURIComponent(this.roomId)}`, API_BASE_URL || window.location.origin);
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const websocket = new WebSocket(endpoint);
    this.websocket = websocket;

    websocket.addEventListener('open', () => {
      if (this.websocket !== websocket || this.closedByUser) return;
      this.connected = true;
      this.reconnectDelayMs = 500;
      this.dispatch('connect');
    });

    websocket.addEventListener('message', (message) => {
      if (typeof message.data !== 'string') return;
      let data: { ack?: unknown; payload?: unknown; event?: unknown };
      try {
        data = JSON.parse(message.data) as typeof data;
      } catch {
        return;
      }

      if (typeof data.ack === 'number') {
        const ack = this.pendingAcks.get(data.ack);
        if (ack) {
          this.pendingAcks.delete(data.ack);
          const response = data.payload;
          if (
            response &&
            typeof response === 'object' &&
            'selfId' in response &&
            typeof response.selfId === 'string'
          ) {
            this.id = response.selfId;
          }
          ack(response);
        }
        return;
      }

      if (typeof data.event === 'string') {
        this.dispatch(data.event, data.payload);
      }
    });

    websocket.addEventListener('close', () => {
      if (this.websocket !== websocket) return;
      this.websocket = null;
      const wasConnected = this.connected;
      this.connected = false;
      this.failPendingAcks();
      if (wasConnected) this.dispatch('disconnect');
      this.scheduleReconnect();
    });

    websocket.addEventListener('error', () => websocket.close());
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 10_000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private failPendingAcks(): void {
    for (const ack of this.pendingAcks.values()) {
      ack({
        ok: false,
        error: 'Connection closed.',
        clientSentAt: Date.now(),
        serverTime: Date.now(),
      });
    }
    this.pendingAcks.clear();
  }

  private dispatch(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      if (event === 'room:state') {
        (listener as (state: RoomState) => void)(args[0] as RoomState);
      } else if (event === 'room:error') {
        (listener as (payload: { message: string }) => void)(
          args[0] as { message: string }
        );
      } else if (event === 'chat:message') {
        (listener as (message: ChatMessage) => void)(args[0] as ChatMessage);
      } else {
        (listener as () => void)();
      }
    }
  }
}

export function createJamSocket(roomId: string): JamSocket {
  return new JamSocket(roomId);
}
