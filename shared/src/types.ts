export interface Track {
  id: string;
  videoId: string;
  title: string;
  artist?: string;
  addedBy: string;
  addedAt: number;
}

export interface PeerInfo {
  id: string;
  name: string;
  isHost: boolean;
}

export interface RoomState {
  roomId: string;
  videoId: string | null;
  isPlaying: boolean;
  positionMs: number;
  updatedAt: number;
  queue: Track[];
  allowGuestsToControl: boolean;
  hostId: string;
  peers: PeerInfo[];
}

export interface PlaybackCommand {
  positionMs?: number;
  videoId?: string;
}

export interface AddTrackPayload {
  urlOrId: string;
  title?: string;
  artist?: string;
}

export interface ImportPlaylistPayload {
  tracks: Array<{
    videoId: string;
    title: string;
    artist?: string;
  }>;
}

export interface TrackEndedPayload {
  videoId: string;
}

export interface ChatMessage {
  id: string;
  name: string;
  text: string;
  sentAt: number;
}

export interface ClockPingPayload {
  clientSentAt: number;
}

export interface ClockPongPayload {
  clientSentAt: number;
  serverTime: number;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export interface ClientToServerEvents {
  'room:join': (
    payload: { roomId: string; displayName?: string },
    ack: (res: ActionResult & { state?: RoomState; selfId?: string }) => void
  ) => void;
  'playback:play': (
    payload: PlaybackCommand,
    ack?: (res: ActionResult) => void
  ) => void;
  'playback:pause': (
    payload: { positionMs: number },
    ack?: (res: ActionResult) => void
  ) => void;
  'playback:seek': (
    payload: { positionMs: number },
    ack?: (res: ActionResult) => void
  ) => void;
  'playback:next': (ack?: (res: ActionResult) => void) => void;
  'playback:ended': (
    payload: TrackEndedPayload,
    ack?: (res: ActionResult) => void
  ) => void;
  'queue:add': (
    payload: AddTrackPayload,
    ack?: (res: ActionResult) => void
  ) => void;
  'queue:import': (
    payload: ImportPlaylistPayload,
    ack?: (res: ActionResult) => void
  ) => void;
  'queue:remove': (
    payload: { trackId: string },
    ack?: (res: ActionResult) => void
  ) => void;
  'queue:play-track': (
    payload: { trackId: string },
    ack?: (res: ActionResult) => void
  ) => void;
  'room:set-guest-control': (
    payload: { allowGuestsToControl: boolean },
    ack?: (res: ActionResult) => void
  ) => void;
  'clock:ping': (
    payload: ClockPingPayload,
    ack: (pong: ClockPongPayload) => void
  ) => void;
  'chat:send': (
    payload: { text: string },
    ack?: (res: ActionResult) => void
  ) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'room:error': (payload: { message: string }) => void;
  'chat:message': (message: ChatMessage) => void;
  'chat:clear': () => void;
}
