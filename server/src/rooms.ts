import type { PeerInfo, RoomState, Track } from '@ytm-jam/shared';
import { LIMITS } from '@ytm-jam/shared';

export interface PersistedRoom {
  roomId: string;
  videoId: string | null;
  isPlaying: boolean;
  positionMs: number;
  updatedAt: number;
  queue: Track[];
  allowGuestsToControl: boolean;
  hostId: string;
  peers: PeerInfo[];
  lastTransitionAt: number;
}

interface InternalRoom {
  roomId: string;
  videoId: string | null;
  isPlaying: boolean;
  positionMs: number;
  updatedAt: number;
  queue: Track[];
  allowGuestsToControl: boolean;
  hostId: string;
  peers: Map<string, PeerInfo>;
  lastTransitionAt: number;
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();

  restoreRoom(snapshot: PersistedRoom): void {
    this.rooms.set(snapshot.roomId, {
      ...snapshot,
      peers: new Map(snapshot.peers.map((peer) => [peer.id, peer])),
    });
  }

  serializeRoom(roomId: string): PersistedRoom | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return {
      ...room,
      peers: Array.from(room.peers.values()),
    };
  }

  removeDisconnectedPeers(roomId: string, activePeerIds: Set<string>): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    let state: RoomState | null = this.toPublicState(room);
    for (const peerId of room.peers.keys()) {
      if (!activePeerIds.has(peerId)) {
        state = this.leaveRoom(roomId, peerId);
        if (!state) return null;
      }
    }
    return state;
  }

  getRoom(roomId: string): InternalRoom | undefined {
    return this.rooms.get(roomId);
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  joinRoom(
    roomId: string,
    socketId: string,
    displayName: string
  ): { ok: true; state: RoomState } | { ok: false; error: string } {
    let room = this.rooms.get(roomId);

    if (!room) {
      if (this.rooms.size >= LIMITS.MAX_ROOMS) {
        return { ok: false, error: 'Server room capacity reached. Try again later.' };
      }
      room = {
        roomId,
        videoId: null,
        isPlaying: false,
        positionMs: 0,
        updatedAt: Date.now(),
        queue: [],
        allowGuestsToControl: false,
        hostId: socketId,
        peers: new Map(),
        lastTransitionAt: 0,
      };
      this.rooms.set(roomId, room);
    }

    if (room.peers.size >= LIMITS.MAX_PEERS_PER_ROOM && !room.peers.has(socketId)) {
      return { ok: false, error: 'Room is full.' };
    }

    const isHost = room.hostId === socketId;
    room.peers.set(socketId, {
      id: socketId,
      name: displayName || (isHost ? 'Host' : 'Guest'),
      isHost,
    });

    return { ok: true, state: this.toPublicState(room) };
  }

  leaveRoom(roomId: string, socketId: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    room.peers.delete(socketId);

    if (room.peers.size === 0) {
      this.rooms.delete(roomId);
      return null;
    }

    // Deterministic host promotion to the next connected peer in insertion order
    if (room.hostId === socketId) {
      const nextPeerEntry = room.peers.entries().next().value;
      if (nextPeerEntry) {
        const [nextHostId, nextPeer] = nextPeerEntry;
        room.hostId = nextHostId;
        room.peers.set(nextHostId, { ...nextPeer, isHost: true });
      }
    }

    return this.toPublicState(room);
  }

  canControl(roomId: string, socketId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.peers.has(socketId)) return false;
    return room.hostId === socketId || room.allowGuestsToControl;
  }

  isHost(roomId: string, socketId: string): boolean {
    const room = this.rooms.get(roomId);
    return Boolean(room && room.hostId === socketId);
  }

  setGuestControl(roomId: string, allow: boolean): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.allowGuestsToControl = allow;
    return this.toPublicState(room);
  }

  play(roomId: string, positionMs?: number, videoId?: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const now = Date.now();

    if (videoId) {
      room.videoId = videoId;
      room.positionMs = Math.max(0, positionMs ?? 0);
      room.lastTransitionAt = now;
    } else if (typeof positionMs === 'number' && Number.isFinite(positionMs)) {
      room.positionMs = Math.max(0, positionMs);
    } else if (room.isPlaying) {
      room.positionMs = this.computeExpectedPositionMs(room, now);
    }

    if (room.videoId) {
      room.isPlaying = true;
      room.updatedAt = now;
    }

    return this.toPublicState(room);
  }

  pause(roomId: string, positionMs: number): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.isPlaying = false;
    room.positionMs = Math.max(0, positionMs);
    room.updatedAt = Date.now();
    return this.toPublicState(room);
  }

  seek(roomId: string, positionMs: number): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.positionMs = Math.max(0, positionMs);
    room.updatedAt = Date.now();
    return this.toPublicState(room);
  }

  addTrack(
    roomId: string,
    trackInput: { videoId: string; title: string; artist?: string; addedBy: string }
  ): { ok: true; state: RoomState } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Room not found.' };

    if (room.queue.length >= LIMITS.MAX_QUEUE_SIZE) {
      return { ok: false, error: `Queue limit (${LIMITS.MAX_QUEUE_SIZE}) reached.` };
    }

    const track: Track = {
      id: globalThis.crypto.randomUUID(),
      videoId: trackInput.videoId,
      title: trackInput.title,
      artist: trackInput.artist,
      addedBy: trackInput.addedBy,
      addedAt: Date.now(),
    };

    if (!room.videoId) {
      room.videoId = track.videoId;
      room.positionMs = 0;
      room.isPlaying = true;
      room.updatedAt = Date.now();
      room.lastTransitionAt = Date.now();
    } else {
      room.queue.push(track);
    }

    return { ok: true, state: this.toPublicState(room) };
  }

  importTracks(
    roomId: string,
    tracks: Array<{ videoId: string; title: string; artist?: string }>,
    addedBy: string
  ): { ok: true; state: RoomState; addedCount: number } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Room not found.' };

    const availableSlots = LIMITS.MAX_QUEUE_SIZE - room.queue.length;
    if (availableSlots <= 0 && room.videoId) {
      return { ok: false, error: `Queue limit (${LIMITS.MAX_QUEUE_SIZE}) reached.` };
    }

    let addedCount = 0;
    const now = Date.now();

    for (const item of tracks) {
      if (!room.videoId) {
        room.videoId = item.videoId;
        room.positionMs = 0;
        room.isPlaying = true;
        room.updatedAt = now;
        room.lastTransitionAt = now;
        addedCount++;
        continue;
      }

      if (room.queue.length >= LIMITS.MAX_QUEUE_SIZE) break;

      room.queue.push({
        id: globalThis.crypto.randomUUID(),
        videoId: item.videoId,
        title: item.title,
        artist: item.artist,
        addedBy,
        addedAt: now,
      });
      addedCount++;
    }

    return { ok: true, state: this.toPublicState(room), addedCount };
  }

  removeTrack(roomId: string, trackId: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.queue = room.queue.filter((t) => t.id !== trackId);
    return this.toPublicState(room);
  }

  playTrackFromQueue(roomId: string, trackId: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const idx = room.queue.findIndex((t) => t.id === trackId);
    if (idx === -1) return null;

    const [selected] = room.queue.splice(idx, 1);
    const now = Date.now();
    room.videoId = selected.videoId;
    room.positionMs = 0;
    room.isPlaying = true;
    room.updatedAt = now;
    room.lastTransitionAt = now;

    return this.toPublicState(room);
  }

  nextTrack(roomId: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const next = room.queue.shift();
    const now = Date.now();

    if (next) {
      room.videoId = next.videoId;
      room.positionMs = 0;
      room.isPlaying = true;
      room.updatedAt = now;
      room.lastTransitionAt = now;
    } else {
      room.videoId = null;
      room.positionMs = 0;
      room.isPlaying = false;
      room.updatedAt = now;
      room.lastTransitionAt = now;
    }

    return this.toPublicState(room);
  }

  /**
   * Deduplicates multi-client `onEnded` auto-advance race conditions.
   * Only advances if the ended videoId matches the current room videoId
   * and we haven't just transitioned within the last 1.5 seconds.
   */
  handleTrackEnded(roomId: string, endedVideoId: string): RoomState | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const now = Date.now();
    if (room.videoId !== endedVideoId) {
      return null;
    }
    if (now - room.lastTransitionAt < 1500) {
      return null;
    }

    return this.nextTrack(roomId);
  }

  private computeExpectedPositionMs(room: InternalRoom, now: number): number {
    if (!room.isPlaying) return room.positionMs;
    return Math.max(0, room.positionMs + (now - room.updatedAt));
  }

  private toPublicState(room: InternalRoom): RoomState {
    return {
      roomId: room.roomId,
      videoId: room.videoId,
      isPlaying: room.isPlaying,
      positionMs: room.positionMs,
      updatedAt: room.updatedAt,
      queue: room.queue,
      allowGuestsToControl: room.allowGuestsToControl,
      hostId: room.hostId,
      peers: Array.from(room.peers.values()),
    };
  }
}
