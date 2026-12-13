import {
  extractYouTubeVideoId,
  isValidRoomId,
  LIMITS,
  type ActionResult,
  type RoomState,
} from '@ytm-jam/shared';
import { RoomManager, type PersistedRoom } from '../../server/src/rooms.js';
import type { Env } from './index.js';
import { isAllowedOrigin } from './origin.js';

interface SocketAttachment {
  socketId: string;
  eventTimes: number[];
  chatTimes?: number[];
}

interface ClientMessage {
  event?: unknown;
  payload?: unknown;
  id?: unknown;
}

interface AckMessage {
  ack: number;
  payload: unknown;
}

interface EventMessage {
  event: string;
  payload: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function sanitizeText(input: string, maxLength: number): string {
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
}

function isPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86_400_000;
}

export class RoomDurableObject {
  private readonly state: DurableObjectState;
  private readonly env: Env;
  private readonly rooms = new RoomManager();
  private readonly roomId: string;
  private loaded = false;
  private chatCount = 0;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.roomId = state.id.name ?? '';
    this.state.blockConcurrencyWhile(async () => {
      const saved = await this.state.storage.get<PersistedRoom>('room');
      if (saved) this.rooms.restoreRoom(saved);
      this.loaded = true;
    });
  }

  async fetch(request: Request): Promise<Response> {
    const origin = request.headers.get('Origin');
    if (origin && !isAllowedOrigin(origin, this.env.FRONTEND_ORIGIN)) {
      return new Response('Origin not allowed.', { status: 403 });
    }
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required.', { status: 426 });
    }

    await this.ensureLoaded();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ socketId: crypto.randomUUID(), eventTimes: [] } satisfies SocketAttachment);
    this.state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    await this.ensureLoaded();
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) {
      socket.close(1011, 'Missing socket state.');
      return;
    }

    const activeIds = this.getActiveSocketIds();
    const oldState = this.rooms.removeDisconnectedPeers(this.roomId, activeIds);
    if (oldState) await this.persistRoom();

    const text = typeof rawMessage === 'string' ? rawMessage : new TextDecoder().decode(rawMessage);
    if (text.length > 64_000) {
      this.sendAck(socket, undefined, { ok: false, error: 'Message is too large.' });
      return;
    }

    let message: ClientMessage;
    try {
      message = JSON.parse(text) as ClientMessage;
    } catch {
      this.sendAck(socket, undefined, { ok: false, error: 'Invalid message.' });
      return;
    }

    if (typeof message.event !== 'string') {
      this.sendAck(socket, message.id, { ok: false, error: 'Invalid event.' });
      return;
    }

    const now = Date.now();
    if (message.event === 'chat:send') {
      const chatTimes = (attachment.chatTimes ?? []).filter((time) => time > now - LIMITS.CHAT_WINDOW_MS);
      if (chatTimes.length >= LIMITS.CHAT_EVENTS_PER_WINDOW) {
        attachment.chatTimes = chatTimes;
        socket.serializeAttachment(attachment);
        this.sendAck(socket, message.id, { ok: false, error: 'Slow down a little before sending more chat.' });
        return;
      }
      chatTimes.push(now);
      attachment.chatTimes = chatTimes;
    } else {
      attachment.eventTimes = attachment.eventTimes.filter((time) => time > now - LIMITS.SOCKET_WINDOW_MS);
      if (attachment.eventTimes.length >= LIMITS.SOCKET_EVENTS_PER_WINDOW) {
        socket.serializeAttachment(attachment);
        this.sendAck(socket, message.id, { ok: false, error: 'Rate limit exceeded.' });
        return;
      }
      attachment.eventTimes.push(now);
    }
    socket.serializeAttachment(attachment);

    await this.handleMessage(socket, attachment, message);
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    await this.ensureLoaded();
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) return;
    const state = this.rooms.leaveRoom(this.roomId, attachment.socketId);
    if (!state) this.chatCount = 0;
    await this.persistRoom();
    if (state) this.broadcast('room:state', state);
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const saved = await this.state.storage.get<PersistedRoom>('room');
    if (saved) this.rooms.restoreRoom(saved);
    this.loaded = true;
  }

  private getActiveSocketIds(): Set<string> {
    return new Set(
      this.state.getWebSockets().flatMap((socket) => {
        const attachment = socket.deserializeAttachment() as SocketAttachment | null;
        return attachment ? [attachment.socketId] : [];
      })
    );
  }

  private async persistRoom(): Promise<void> {
    const snapshot = this.rooms.serializeRoom(this.roomId);
    if (snapshot) {
      await this.state.storage.put('room', snapshot);
    } else {
      await this.state.storage.delete('room');
    }
  }

  private sendAck(socket: WebSocket, id: unknown, payload: unknown): void {
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
    socket.send(JSON.stringify({ ack: id, payload } satisfies AckMessage));
  }

  private broadcast(event: string, payload: unknown): void {
    const message = JSON.stringify({ event, payload } satisfies EventMessage);
    for (const socket of this.state.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        socket.close(1011, 'Unable to send room update.');
      }
    }
  }

  private async handleMessage(
    socket: WebSocket,
    attachment: SocketAttachment,
    message: ClientMessage
  ): Promise<void> {
    const event = typeof message.event === 'string' ? message.event : '';
    const payload = message.payload;
    let result: ActionResult & {
      state?: RoomState;
      selfId?: string;
      clientSentAt?: number;
      serverTime?: number;
    } = { ok: false, error: 'Unsupported event.' };
    let state: RoomState | null = null;

    if (event === 'room:join') {
      if (
        !isRecord(payload) ||
        typeof payload.roomId !== 'string' ||
        !isValidRoomId(payload.roomId) ||
        payload.roomId !== this.roomId ||
        (payload.displayName !== undefined &&
          (typeof payload.displayName !== 'string' ||
            payload.displayName.length > LIMITS.MAX_DISPLAY_NAME_LENGTH))
      ) {
        result = { ok: false, error: 'Invalid room ID or display name.' };
      } else {
        const displayName = sanitizeText(
          typeof payload.displayName === 'string' ? payload.displayName : '',
          LIMITS.MAX_DISPLAY_NAME_LENGTH
        );
        const joined = this.rooms.joinRoom(this.roomId, attachment.socketId, displayName);
        if (joined.ok) {
          state = joined.state;
          result = { ok: true, state, selfId: attachment.socketId };
        } else {
          result = { ok: false, error: joined.error };
        }
      }
    } else if (event === 'chat:send') {
      const room = this.rooms.getRoom(this.roomId);
      const peer = room?.peers.get(attachment.socketId);
      if (!peer) {
        result = { ok: false, error: 'Join the room first.' };
      } else if (!isRecord(payload) || typeof payload.text !== 'string') {
        result = { ok: false, error: 'Invalid chat message.' };
      } else {
        const text = sanitizeText(payload.text, LIMITS.MAX_CHAT_MESSAGE_LENGTH);
        if (!text) {
          result = { ok: false, error: 'Message is empty.' };
        } else {
          this.broadcast('chat:message', {
            id: crypto.randomUUID(),
            name: peer.name,
            text,
            sentAt: Date.now(),
          });
          this.chatCount += 1;
          if (this.chatCount >= LIMITS.MAX_CHAT_MESSAGES) {
            this.chatCount = 0;
            this.broadcast('chat:clear', {});
          }
          result = { ok: true };
        }
      }
    } else if (event === 'clock:ping') {
      if (isRecord(payload) && typeof payload.clientSentAt === 'number' &&
        Number.isFinite(payload.clientSentAt)) {
        result = {
          ok: true,
          clientSentAt: payload.clientSentAt,
          serverTime: Date.now(),
        };
      } else {
        result = { ok: false, error: 'Invalid clock ping.' };
      }
    } else {
      const room = this.rooms.getRoom(this.roomId);
      const isMember = Boolean(room?.peers.has(attachment.socketId));
      const canControl = isMember && this.rooms.canControl(this.roomId, attachment.socketId);
      const isHost = isMember && this.rooms.isHost(this.roomId, attachment.socketId);

      if (!isMember) {
        result = { ok: false, error: 'Join the room first.' };
      } else if (
        !canControl &&
        event !== 'playback:ended' &&
        event !== 'room:set-guest-control'
      ) {
        const deniedMessage: Record<string, string> = {
          'playback:play': 'Only the host can control playback.',
          'playback:pause': 'Only the host can control playback.',
          'playback:seek': 'Only the host can seek.',
          'playback:next': 'Only the host can skip tracks.',
          'queue:add': 'Host has restricted queue additions.',
          'queue:import': 'Only authorized users can import playlists.',
          'queue:remove': 'Only the host can remove tracks.',
          'queue:play-track': 'Only the host can switch tracks.',
        };
        result = {
          ok: false,
          error: deniedMessage[event] ?? 'Only authorized users can perform this action.',
        };
      } else {
        result = { ok: true };
        switch (event) {
          case 'playback:play':
            if (
              !isRecord(payload) ||
              (payload.positionMs !== undefined && !isPosition(payload.positionMs)) ||
              (payload.videoId !== undefined && !isVideoId(payload.videoId))
            ) {
              result = { ok: false, error: 'Invalid playback payload.' };
            } else {
              state = this.rooms.play(
                this.roomId,
                payload.positionMs as number | undefined,
                payload.videoId as string | undefined
              );
            }
            break;
          case 'playback:pause':
          case 'playback:seek':
            if (!isRecord(payload) || !isPosition(payload.positionMs)) {
              result = { ok: false, error: 'Invalid position.' };
            } else {
              state =
                event === 'playback:pause'
                  ? this.rooms.pause(this.roomId, payload.positionMs)
                  : this.rooms.seek(this.roomId, payload.positionMs);
            }
            break;
          case 'playback:next':
            state = this.rooms.nextTrack(this.roomId);
            break;
          case 'playback:ended':
            if (!isRecord(payload) || !isVideoId(payload.videoId)) {
              result = { ok: false, error: 'Invalid videoId.' };
            } else {
              state = this.rooms.handleTrackEnded(this.roomId, payload.videoId);
            }
            break;
          case 'queue:add':
            if (
              !isRecord(payload) ||
              typeof payload.urlOrId !== 'string' ||
              payload.urlOrId.length < 1 ||
              payload.urlOrId.length > 500 ||
              (payload.title !== undefined &&
                (typeof payload.title !== 'string' ||
                  payload.title.length > LIMITS.MAX_TRACK_TITLE_LENGTH)) ||
              (payload.artist !== undefined &&
                (typeof payload.artist !== 'string' || payload.artist.length > 100))
            ) {
              result = { ok: false, error: 'Invalid track payload.' };
              break;
            }
            {
              const videoId = extractYouTubeVideoId(payload.urlOrId);
              if (!videoId) {
                result = { ok: false, error: 'Could not extract a valid YouTube video ID.' };
                break;
              }
              const peerName = room?.peers.get(attachment.socketId)?.name ?? 'Guest';
              const title =
                sanitizeText(typeof payload.title === 'string' ? payload.title : '', LIMITS.MAX_TRACK_TITLE_LENGTH) ||
                `YouTube Track (${videoId})`;
              const artist =
                typeof payload.artist === 'string' ? sanitizeText(payload.artist, 100) : undefined;
              const added = this.rooms.addTrack(this.roomId, {
                videoId,
                title,
                artist,
                addedBy: peerName,
              });
              if (!added.ok) result = { ok: false, error: added.error };
              else state = added.state;
            }
            break;
          case 'queue:import':
            if (
              !isRecord(payload) ||
              !Array.isArray(payload.tracks) ||
              payload.tracks.length < 1 ||
              payload.tracks.length > 50 ||
              !payload.tracks.every(
                (track) =>
                  isRecord(track) &&
                  isVideoId(track.videoId) &&
                  typeof track.title === 'string' &&
                  track.title.length >= 1 &&
                  track.title.length <= 5_000 &&
                  (track.artist === undefined ||
                    (typeof track.artist === 'string' && track.artist.length <= 5_000))
              )
            ) {
              result = { ok: false, error: 'Invalid playlist tracks.' };
              break;
            }
            {
              const peerName = room?.peers.get(attachment.socketId)?.name ?? 'Host';
              const tracks = payload.tracks.map((track) => {
                const item = track as { videoId: string; title: string; artist?: string };
                return {
                  videoId: item.videoId,
                  title: sanitizeText(item.title, LIMITS.MAX_TRACK_TITLE_LENGTH) || item.videoId,
                  artist: item.artist ? sanitizeText(item.artist, 100) : undefined,
                };
              });
              const imported = this.rooms.importTracks(this.roomId, tracks, peerName);
              if (!imported.ok) result = { ok: false, error: imported.error };
              else state = imported.state;
            }
            break;
          case 'queue:remove':
          case 'queue:play-track':
            if (
              !isRecord(payload) ||
              typeof payload.trackId !== 'string' ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                payload.trackId
              )
            ) {
              result = { ok: false, error: 'Invalid track ID.' };
            } else {
              state =
                event === 'queue:remove'
                  ? this.rooms.removeTrack(this.roomId, payload.trackId)
                  : this.rooms.playTrackFromQueue(this.roomId, payload.trackId);
              if (!state) result = { ok: false, error: 'Track not found.' };
            }
            break;
          case 'room:set-guest-control':
            if (!isHost) {
              result = { ok: false, error: 'Only the host can change guest permissions.' };
            } else if (!isRecord(payload) || typeof payload.allowGuestsToControl !== 'boolean') {
              result = { ok: false, error: 'Invalid permission value.' };
            } else {
              state = this.rooms.setGuestControl(this.roomId, payload.allowGuestsToControl);
            }
            break;
          default:
            result = { ok: false, error: 'Unsupported event.' };
        }
      }
    }

    if (state) {
      await this.persistRoom();
      this.broadcast('room:state', state);
    }

    if (event === 'clock:ping' && result.ok && isRecord(payload)) {
      this.sendAck(socket, message.id, {
        clientSentAt: payload.clientSentAt,
        serverTime: Date.now(),
      });
    } else {
      this.sendAck(socket, message.id, result);
    }
  }
}
