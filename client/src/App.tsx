import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Crown, LogOut, Music2, Radio, Shield, Users } from 'lucide-react';
import { isValidRoomId, type ChatMessage, type RoomState } from '@ytm-jam/shared';
import { createJamSocket, type JamSocket } from './lib/socket';
import { measureClockOffset } from './lib/clockSync';
import { apiUrl } from './lib/api';
import { RoomChat } from './components/RoomChat';
import { YouTubePlayer } from './components/YouTubePlayer';
import { QueuePanel } from './components/QueuePanel';
import { MusicPicker } from './components/MusicPicker';

function generateRoomId(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function getRoomIdFromPath(): string | null {
  const match = window.location.pathname.match(/^\/jam\/([a-zA-Z0-9_-]{4,32})\/?$/);
  return match ? match[1] : null;
}

export function App() {
  const [roomId, setRoomId] = useState<string | null>(() => getRoomIdFromPath());
  const [displayName, setDisplayName] = useState<string>(
    () => localStorage.getItem('ytm_jam_name') ?? ''
  );
  const [joinInput, setJoinInput] = useState('');
  const [copied, setCopied] = useState(false);

  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authLoaded, setAuthLoaded] = useState(false);

  const socketRef = useRef<JamSocket | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    fetch(apiUrl('/api/auth/status'), { credentials: 'include' })
      .then((r) => r.json())
      .then((data: { oauthConfigured: boolean; authenticated: boolean }) => {
        setOauthConfigured(data.oauthConfigured);
        setAuthenticated(data.authenticated);
      })
      .catch(() => {})
      .finally(() => setAuthLoaded(true));
  }, [roomId]);

  useEffect(() => {
    const onPopState = () => setRoomId(getRoomIdFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToRoom = (id: string) => {
    window.history.pushState({}, '', `/jam/${id}`);
    setRoomId(id);
  };

  useEffect(() => {
    if (!roomId) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setRoomState(null);
      setSelfId(null);
      setChatMessages([]);
      return;
    }

    const socket = createJamSocket(roomId);
    socketRef.current = socket;
    setConnectionError(null);

    let hasClock = false;
    const applyOffset = (offset: number | null) => {
      if (offset === null) return;
      setClockOffsetMs((prev) => {
        if (hasClock && Math.abs(offset - prev) > 1500) return prev;
        return offset;
      });
      hasClock = true;
    };

    const join = async () => {
      applyOffset(await measureClockOffset(socket));

      socket.emit(
        'room:join',
        { roomId, displayName: displayName.trim() || undefined },
        (res) => {
          if (!res.ok || !res.state) {
            setConnectionError(res.error ?? 'Could not join room.');
            return;
          }
          setSelfId(res.selfId ?? socket.id ?? null);
          setRoomState(res.state);
        }
      );
    };

    setChatMessages([]);
    socket.on('connect', join);
    socket.on('room:state', (nextState) => setRoomState(nextState));
    socket.on('room:error', (err) => setConnectionError(err.message));
    socket.on('chat:message', (message) => {
      setChatMessages((current) => [...current, message]);
    });
    socket.on('chat:clear', () => setChatMessages([]));

    const syncInterval = setInterval(async () => {
      if (!socket.connected || document.visibilityState === 'hidden') return;
      applyOffset(await measureClockOffset(socket, 3));
    }, 30_000);

    return () => {
      clearInterval(syncInterval);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId, displayName]);

  const isHost = useMemo(
    () => Boolean(roomState && selfId && roomState.hostId === selfId),
    [roomState, selfId]
  );

  const canControl = useMemo(
    () => Boolean(roomState && (isHost || roomState.allowGuestsToControl)),
    [roomState, isHost]
  );

  const handlePlay = useCallback((positionMs?: number) => {
    socketRef.current?.emit('playback:play', { positionMs });
  }, []);

  const handlePause = useCallback((positionMs: number) => {
    socketRef.current?.emit('playback:pause', { positionMs });
  }, []);

  const handleSeek = useCallback((positionMs: number) => {
    socketRef.current?.emit('playback:seek', { positionMs });
  }, []);

  const handleNext = useCallback(() => {
    socketRef.current?.emit('playback:next');
  }, []);

  const handleEnded = useCallback((videoId: string) => {
    socketRef.current?.emit('playback:ended', { videoId });
  }, []);

  const handleSendChat = useCallback((text: string) => {
    socketRef.current?.emit('chat:send', { text });
  }, []);

  const handleAddTrack = useCallback(
    (urlOrId: string, title?: string) =>
      new Promise<{ ok: boolean; error?: string }>((resolve) => {
        if (!socketRef.current) {
          resolve({ ok: false, error: 'Not connected.' });
          return;
        }
        socketRef.current.emit('queue:add', { urlOrId, title }, resolve);
      }),
    []
  );

  const handleImportTracks = useCallback(
    (tracks: Array<{ videoId: string; title: string; artist?: string }>) =>
      new Promise<{ ok: boolean; error?: string }>((resolve) => {
        if (!socketRef.current) {
          resolve({ ok: false, error: 'Not connected.' });
          return;
        }
        socketRef.current.emit('queue:import', { tracks }, resolve);
      }),
    []
  );

  const handleCopyInvite = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLogout = async () => {
    await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' });
    setAuthenticated(false);
  };

  if (!roomId) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md space-y-6 rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8 shadow-2xl">
          <div className="space-y-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-600 text-white shadow-lg shadow-rose-600/20">
              <Radio className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">YTM Jam</h1>
            <p className="text-sm text-zinc-400">
              Connect your YouTube Music, start a Jam, and pick songs together.
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-400">
              Your Display Name
            </label>
            <input
              type="text"
              maxLength={32}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                localStorage.setItem('ytm_jam_name', e.target.value);
              }}
              placeholder="e.g. Alex"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-rose-500 focus:outline-none"
            />
          </div>

          {authLoaded && oauthConfigured && !authenticated && (
            <div className="space-y-2.5">
              <a
                href="/api/auth/google?returnTo=/"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 py-3 text-sm font-semibold text-white hover:bg-rose-500 active:scale-[0.99] transition"
              >
                <Music2 className="h-4 w-4" />
                Connect YouTube Account
              </a>
              <button
                onClick={() => navigateToRoom(generateRoomId())}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/60 py-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition"
              >
                Or Start Jam without connecting
              </button>
            </div>
          )}

          {authLoaded && (authenticated || !oauthConfigured) && (
            <div className="space-y-3">
              {authenticated && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
                  <span className="text-xs font-medium text-emerald-300">
                    YouTube Music Connected
                  </span>
                  <button
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              )}

              <button
                onClick={() => navigateToRoom(generateRoomId())}
                className="w-full rounded-xl bg-rose-600 py-3 text-sm font-semibold text-white hover:bg-rose-500 active:scale-[0.99] transition"
              >
                Start Jam
              </button>
            </div>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-zinc-800" />
            <span className="mx-3 text-xs text-zinc-500">or join a room</span>
            <div className="flex-grow border-t border-zinc-800" />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleaned = joinInput.trim().replace(/^.*\/jam\//, '');
              if (isValidRoomId(cleaned)) {
                navigateToRoom(cleaned);
              }
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value)}
              placeholder="Room ID or /jam/... link"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-100 hover:bg-zinc-700 transition"
            >
              Join
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 pb-12">
      <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => {
                window.history.pushState({}, '', '/');
                setRoomId(null);
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white transition"
              aria-label="Back to home"
              title="Leave Jam"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
              <Radio className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm truncate">
                  Jam #{roomId}
                </span>
                {isHost && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                    <Crown className="h-3 w-3" />
                    Host
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                <Users className="h-3 w-3" />
                {roomState?.peers.length ?? 1} listening
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isHost && roomState && (
              <button
                onClick={() =>
                  socketRef.current?.emit('room:set-guest-control', {
                    allowGuestsToControl: !roomState.allowGuestsToControl,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  roomState.allowGuestsToControl
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                }`}
                title="Toggle whether guests can control playback"
              >
                <Shield className="h-3.5 w-3.5" />
                {roomState.allowGuestsToControl ? 'Everyone Controls' : 'Host Only'}
              </button>
            )}

            <button
              onClick={handleCopyInvite}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700 transition"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Invite
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 pt-4">
        {connectionError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {connectionError}
          </div>
        )}

        {roomState ? (
          <>
            <YouTubePlayer
              roomState={roomState}
              clockOffsetMs={clockOffsetMs}
              canControl={canControl}
              onPlay={handlePlay}
              onPause={handlePause}
              onSeek={handleSeek}
              onNext={handleNext}
              onEnded={handleEnded}
            />

            <RoomChat messages={chatMessages} onSend={handleSendChat} />

            <MusicPicker
              roomId={roomId}
              canControl={canControl}
              authenticated={authenticated}
              oauthConfigured={oauthConfigured}
              onAddTrack={handleAddTrack}
              onImportTracks={handleImportTracks}
            />

            <QueuePanel
              queue={roomState.queue}
              canControl={canControl}
              onAddTrack={handleAddTrack}
              onImportTracks={handleImportTracks}
              onPlayTrack={(trackId) =>
                socketRef.current?.emit('queue:play-track', { trackId })
              }
              onRemoveTrack={(trackId) =>
                socketRef.current?.emit('queue:remove', { trackId })
              }
            />
          </>
        ) : (
          <div className="py-16 text-center text-sm text-zinc-500">
            Connecting to Jam room...
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
