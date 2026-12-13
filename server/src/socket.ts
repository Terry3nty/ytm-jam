import { randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import {
  extractYouTubeVideoId,
  isValidRoomId,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@ytm-jam/shared';
import { RoomManager } from './rooms.js';
import { LIMITS, sanitizeText, SlidingWindowLimiter } from './security.js';

type TypedIO = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const joinSchema = z.object({
  roomId: z.string().refine(isValidRoomId, 'Invalid room ID'),
  displayName: z.string().max(LIMITS.MAX_DISPLAY_NAME_LENGTH).optional(),
});

const playSchema = z.object({
  positionMs: z.number().min(0).max(86_400_000).optional(),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
});

const positionSchema = z.object({
  positionMs: z.number().min(0).max(86_400_000),
});

const addTrackSchema = z.object({
  urlOrId: z.string().min(1).max(500),
  title: z.string().max(LIMITS.MAX_TRACK_TITLE_LENGTH).optional(),
  artist: z.string().max(100).optional(),
});

const importPlaylistSchema = z.object({
  tracks: z
    .array(
      z.object({
        videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
        title: z.string().min(1).max(5_000),
        artist: z.string().max(5_000).optional(),
      })
    )
    .min(1)
    .max(50),
});

const trackIdSchema = z.object({
  trackId: z.string().uuid(),
});

const endedSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
});

const guestControlSchema = z.object({
  allowGuestsToControl: z.boolean(),
});

const pingSchema = z.object({
  clientSentAt: z.number().finite(),
});

const chatSchema = z.object({
  text: z.string().min(1).max(LIMITS.MAX_CHAT_MESSAGE_LENGTH),
});

const chatCounts = new Map<string, number>();

export function registerSocketHandlers(io: TypedIO, rooms: RoomManager): void {
  const socketLimiter = new SlidingWindowLimiter();
  const ipLimiter = new SlidingWindowLimiter();

  io.use((socket, next) => {
    const ip = socket.handshake.address || 'unknown';
    if (!ipLimiter.allow(`conn:${ip}`, LIMITS.IP_CONNECTIONS_PER_WINDOW, LIMITS.IP_WINDOW_MS)) {
      return next(new Error('Too many connections from this IP.'));
    }
    next();
  });

  io.on('connection', (socket: TypedSocket) => {
    let currentRoomId: string | null = null;

    const allowEvent = (): boolean => {
      return socketLimiter.allow(
        `ev:${socket.id}`,
        LIMITS.SOCKET_EVENTS_PER_WINDOW,
        LIMITS.SOCKET_WINDOW_MS
      );
    };

    socket.on('clock:ping', (payload, ack) => {
      const parsed = pingSchema.safeParse(payload);
      if (!parsed.success || typeof ack !== 'function') return;
      ack({
        clientSentAt: parsed.data.clientSentAt,
        serverTime: Date.now(),
      });
    });

    socket.on('room:join', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!allowEvent()) {
        return ack({ ok: false, error: 'Rate limit exceeded.' });
      }

      const parsed = joinSchema.safeParse(payload);
      if (!parsed.success) {
        return ack({ ok: false, error: 'Invalid room ID or display name.' });
      }

      const { roomId, displayName } = parsed.data;
      if (currentRoomId && currentRoomId !== roomId) {
        socket.leave(currentRoomId);
        const prevState = rooms.leaveRoom(currentRoomId, socket.id);
        if (prevState) {
          io.to(currentRoomId).emit('room:state', prevState);
        } else {
          chatCounts.delete(currentRoomId);
        }
      }

      const cleanName = sanitizeText(displayName ?? '', LIMITS.MAX_DISPLAY_NAME_LENGTH);
      const result = rooms.joinRoom(roomId, socket.id, cleanName);
      if (!result.ok) {
        return ack({ ok: false, error: result.error });
      }

      currentRoomId = roomId;
      socket.join(roomId);
      ack({ ok: true, state: result.state, selfId: socket.id });
      socket.to(roomId).emit('room:state', result.state);
    });

    socket.on('playback:play', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can control playback.' });
        return;
      }
      const parsed = playSchema.safeParse(payload ?? {});
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid playback payload.' });
        return;
      }
      const state = rooms.play(currentRoomId, parsed.data.positionMs, parsed.data.videoId);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('playback:pause', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can control playback.' });
        return;
      }
      const parsed = positionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid position.' });
        return;
      }
      const state = rooms.pause(currentRoomId, parsed.data.positionMs);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('playback:seek', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can seek.' });
        return;
      }
      const parsed = positionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid seek position.' });
        return;
      }
      const state = rooms.seek(currentRoomId, parsed.data.positionMs);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('playback:next', (ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can skip tracks.' });
        return;
      }
      const state = rooms.nextTrack(currentRoomId);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('playback:ended', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      const parsed = endedSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid videoId.' });
        return;
      }
      const state = rooms.handleTrackEnded(currentRoomId, parsed.data.videoId);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
      }
      ack?.({ ok: true });
    });

    socket.on('queue:add', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Host has restricted queue additions.' });
        return;
      }
      const parsed = addTrackSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid track payload.' });
        return;
      }
      const videoId = extractYouTubeVideoId(parsed.data.urlOrId);
      if (!videoId) {
        ack?.({ ok: false, error: 'Could not extract a valid YouTube video ID.' });
        return;
      }

      const room = rooms.getRoom(currentRoomId);
      const peerName = room?.peers.get(socket.id)?.name ?? 'Guest';
      const title =
        sanitizeText(parsed.data.title ?? '', LIMITS.MAX_TRACK_TITLE_LENGTH) ||
        `YouTube Track (${videoId})`;
      const artist = parsed.data.artist
        ? sanitizeText(parsed.data.artist, 100)
        : undefined;

      const result = rooms.addTrack(currentRoomId, {
        videoId,
        title,
        artist,
        addedBy: peerName,
      });

      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      io.to(currentRoomId).emit('room:state', result.state);
      ack?.({ ok: true });
    });

    socket.on('queue:import', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only authorized users can import playlists.' });
        return;
      }
      const parsed = importPlaylistSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid playlist tracks.' });
        return;
      }

      const room = rooms.getRoom(currentRoomId);
      const peerName = room?.peers.get(socket.id)?.name ?? 'Host';
      const sanitizedTracks = parsed.data.tracks.map((t) => ({
        videoId: t.videoId,
        title: sanitizeText(t.title, LIMITS.MAX_TRACK_TITLE_LENGTH) || t.videoId,
        artist: t.artist ? sanitizeText(t.artist, 100) : undefined,
      }));

      const result = rooms.importTracks(currentRoomId, sanitizedTracks, peerName);
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      io.to(currentRoomId).emit('room:state', result.state);
      ack?.({ ok: true });
    });

    socket.on('queue:remove', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can remove tracks.' });
        return;
      }
      const parsed = trackIdSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid track ID.' });
        return;
      }
      const state = rooms.removeTrack(currentRoomId, parsed.data.trackId);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('queue:play-track', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.canControl(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can switch tracks.' });
        return;
      }
      const parsed = trackIdSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid track ID.' });
        return;
      }
      const state = rooms.playTrackFromQueue(currentRoomId, parsed.data.trackId);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('room:set-guest-control', (payload, ack) => {
      if (!currentRoomId || !allowEvent()) {
        ack?.({ ok: false, error: 'Not in a room or rate limited.' });
        return;
      }
      if (!rooms.isHost(currentRoomId, socket.id)) {
        ack?.({ ok: false, error: 'Only the host can change guest permissions.' });
        return;
      }
      const parsed = guestControlSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid permission value.' });
        return;
      }
      const state = rooms.setGuestControl(currentRoomId, parsed.data.allowGuestsToControl);
      if (state) {
        io.to(currentRoomId).emit('room:state', state);
        ack?.({ ok: true });
      }
    });

    socket.on('chat:send', (payload, ack) => {
      if (!currentRoomId) {
        ack?.({ ok: false, error: 'Join the room first.' });
        return;
      }
      if (!socketLimiter.allow(`chat:${socket.id}`, LIMITS.CHAT_EVENTS_PER_WINDOW, LIMITS.CHAT_WINDOW_MS)) {
        ack?.({ ok: false, error: 'Slow down a little before sending more chat.' });
        return;
      }
      const parsed = chatSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid chat message.' });
        return;
      }
      const text = sanitizeText(parsed.data.text, LIMITS.MAX_CHAT_MESSAGE_LENGTH);
      if (!text) {
        ack?.({ ok: false, error: 'Message is empty.' });
        return;
      }
      const room = rooms.getRoom(currentRoomId);
      const name = room?.peers.get(socket.id)?.name ?? 'Guest';
      io.to(currentRoomId).emit('chat:message', {
        id: randomUUID(),
        name,
        text,
        sentAt: Date.now(),
      });
      const count = (chatCounts.get(currentRoomId) ?? 0) + 1;
      if (count >= LIMITS.MAX_CHAT_MESSAGES) {
        chatCounts.set(currentRoomId, 0);
        io.to(currentRoomId).emit('chat:clear');
      } else {
        chatCounts.set(currentRoomId, count);
      }
      ack?.({ ok: true });
    });

    socket.on('disconnect', () => {
      socketLimiter.cleanup(`ev:${socket.id}`);
      socketLimiter.cleanup(`chat:${socket.id}`);
      if (currentRoomId) {
        const nextState = rooms.leaveRoom(currentRoomId, socket.id);
        if (nextState) {
          io.to(currentRoomId).emit('room:state', nextState);
        } else {
          chatCounts.delete(currentRoomId);
        }
      }
    });
  });
}
