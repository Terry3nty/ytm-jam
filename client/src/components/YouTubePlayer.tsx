import { useEffect, useRef, useState } from 'react';
import { Pause, Play, SkipBack, SkipForward, Volume2 } from 'lucide-react';
import type { RoomState } from '@ytm-jam/shared';
import { computeExpectedPositionMs } from '../lib/clockSync';

declare global {
  interface Window {
    YT?: typeof YT;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const DRIFT_THRESHOLD_MS = 380;

interface YouTubePlayerProps {
  roomState: RoomState;
  clockOffsetMs: number;
  canControl: boolean;
  onPlay: (positionMs?: number) => void;
  onPause: (positionMs: number) => void;
  onSeek: (positionMs: number) => void;
  onNext: () => void;
  onEnded: (videoId: string) => void;
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });

  return ytApiPromise;
}

export function YouTubePlayer({
  roomState,
  clockOffsetMs,
  canControl,
  onPlay,
  onPause,
  onSeek,
  onNext,
  onEnded,
}: YouTubePlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YT.Player | null>(null);
  const currentVideoIdRef = useRef<string | null>(null);
  const roomStateRef = useRef(roomState);
  roomStateRef.current = roomState;

  const [playerReady, setPlayerReady] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [localTimeSec, setLocalTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);

  useEffect(() => {
    let mounted = true;

    loadYouTubeIframeApi().then(() => {
      if (!mounted || !containerRef.current || !window.YT) return;
      containerRef.current.innerHTML = '';
      const targetEl = document.createElement('div');
      targetEl.className = 'h-full w-full';
      containerRef.current.appendChild(targetEl);

      playerRef.current = new window.YT.Player(targetEl, {
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: () => {
            if (!mounted) return;
            setPlayerReady(true);
          },
          onStateChange: (event) => {
            if (!mounted || !window.YT) return;
            if (event.data === window.YT.PlayerState.PLAYING) {
              setNeedsGesture(false);
              const dur = playerRef.current?.getDuration() ?? 0;
              if (dur > 0) setDurationSec(dur);
            }
            if (event.data === window.YT.PlayerState.ENDED) {
              const vid = currentVideoIdRef.current;
              if (vid) onEnded(vid);
            }
          },
          onError: () => {
            if (mounted && roomStateRef.current.isPlaying) {
              setNeedsGesture(true);
            }
          },
          onAutoplayBlocked: () => {
            if (mounted && roomStateRef.current.isPlaying) {
              setNeedsGesture(true);
            }
          },
        },
      });
    });

    return () => {
      mounted = false;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [onEnded]);

  // Synchronize player with authoritative roomState
  useEffect(() => {
    const player = playerRef.current;
    if (!playerReady || !player) return;

    const targetVideoId = roomState.videoId;
    if (!targetVideoId) {
      if (currentVideoIdRef.current) {
        player.stopVideo();
        currentVideoIdRef.current = null;
      }
      setLocalTimeSec(0);
      setDurationSec(0);
      return;
    }

    const expectedMs = computeExpectedPositionMs(roomState, clockOffsetMs);
    const expectedSec = expectedMs / 1000;

    if (currentVideoIdRef.current !== targetVideoId) {
      currentVideoIdRef.current = targetVideoId;
      if (roomState.isPlaying) {
        player.loadVideoById({ videoId: targetVideoId, startSeconds: expectedSec });
      } else {
        player.cueVideoById({ videoId: targetVideoId, startSeconds: expectedSec });
      }
      return;
    }

    const actualSec = player.getCurrentTime?.() ?? 0;
    const driftMs = Math.abs(actualSec * 1000 - expectedMs);
    const ytState = player.getPlayerState?.();
    if (
      ytState !== window.YT?.PlayerState.BUFFERING &&
      driftMs > DRIFT_THRESHOLD_MS
    ) {
      player.seekTo(expectedSec, true);
    }

    if (roomState.isPlaying) {
      if (ytState !== window.YT?.PlayerState.PLAYING && ytState !== window.YT?.PlayerState.BUFFERING) {
        player.playVideo();
        // On mobile browsers, playVideo() without user gesture may stay unstarted/paused
        setTimeout(() => {
          const nextState = player.getPlayerState?.();
          if (
            roomStateRef.current.isPlaying &&
            nextState !== window.YT?.PlayerState.PLAYING &&
            nextState !== window.YT?.PlayerState.BUFFERING
          ) {
            setNeedsGesture(true);
          }
        }, 600);
      }
    } else if (ytState === window.YT?.PlayerState.PLAYING) {
      player.pauseVideo();
    }
  }, [roomState, clockOffsetMs, playerReady]);

  useEffect(() => {
    if (!playerReady) return;

    const handleVisibilityChange = () => {
      const state = roomStateRef.current;
      const player = playerRef.current;
      if (
        document.visibilityState !== 'visible' ||
        !player ||
        !state.videoId ||
        !state.isPlaying
      ) {
        return;
      }

      const expectedSec = computeExpectedPositionMs(state, clockOffsetMs) / 1000;
      player.seekTo(expectedSec, true);
      player.playVideo();
      window.setTimeout(() => {
        const playerState = player.getPlayerState?.();
        if (
          roomStateRef.current.isPlaying &&
          playerState !== window.YT?.PlayerState.PLAYING &&
          playerState !== window.YT?.PlayerState.BUFFERING
        ) {
          setNeedsGesture(true);
        }
      }, 600);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [playerReady, clockOffsetMs]);

  // Periodic drift check & progress bar update
  useEffect(() => {
    if (!playerReady) return;
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (!player || !roomStateRef.current.videoId) return;

      const currentSec = player.getCurrentTime?.() ?? 0;
      const dur = player.getDuration?.() ?? 0;
      setLocalTimeSec(currentSec);
      if (dur > 0) setDurationSec(dur);

      const ytState = player.getPlayerState?.();
      if (
        roomStateRef.current.isPlaying &&
        ytState !== window.YT?.PlayerState.BUFFERING
      ) {
        const expectedMs = computeExpectedPositionMs(roomStateRef.current, clockOffsetMs);
        const driftMs = Math.abs(currentSec * 1000 - expectedMs);
        if (driftMs > DRIFT_THRESHOLD_MS) {
          player.seekTo(expectedMs / 1000, true);
        }
      }
    }, 500);

    return () => clearInterval(interval);
  }, [playerReady, clockOffsetMs]);

  const handleUnlockAudio = () => {
    const player = playerRef.current;
    if (!player || !roomState.videoId) return;
    const expectedSec = computeExpectedPositionMs(roomState, clockOffsetMs) / 1000;
    player.seekTo(expectedSec, true);
    player.playVideo();
    setNeedsGesture(false);
  };

  const needsLocalPlaybackGesture = Boolean(
    needsGesture && roomState.videoId && roomState.isPlaying
  );

  const formatTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem.toString().padStart(2, '0')}`;
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 overflow-hidden shadow-xl">
      <div className="relative h-48 sm:h-56 w-full bg-zinc-950">
        <div ref={containerRef} className="h-full w-full pointer-events-none" />

        {!roomState.videoId && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-400 p-6 text-center">
            <Volume2 className="h-10 w-10 text-zinc-600" />
            <p className="text-sm font-medium text-zinc-300">No track playing</p>
            <p className="text-xs text-zinc-500">
              Paste a YouTube or YouTube Music link below to start the jam.
            </p>
          </div>
        )}

      </div>

      <div className="p-4 space-y-3">
        <div className="flex items-center gap-3">
          <span className="text-xs tabular-nums text-zinc-400 w-10">
            {formatTime(localTimeSec)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(durationSec, 1)}
            value={Math.min(localTimeSec, Math.max(durationSec, 1))}
            disabled={!canControl || !roomState.videoId}
            onChange={(e) => {
              const nextSec = Number(e.target.value);
              setLocalTimeSec(nextSec);
              onSeek(nextSec * 1000);
            }}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span className="text-xs tabular-nums text-zinc-400 w-10 text-right">
            {formatTime(durationSec)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <div className="text-xs text-zinc-400">
            {canControl ? 'Playback controls enabled' : 'Host controls playback'}
          </div>

          <div className="flex items-center gap-2">
            <button
              disabled={!canControl || !roomState.videoId}
              onClick={() => {
                setLocalTimeSec(0);
                onSeek(0);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 text-zinc-200 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
              aria-label="Restart track"
              title="Restart track"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              disabled={
                !roomState.videoId ||
                (!canControl && !needsLocalPlaybackGesture)
              }
              onClick={() => {
                if (needsLocalPlaybackGesture) {
                  handleUnlockAudio();
                  return;
                }
                const currentMs = (playerRef.current?.getCurrentTime?.() ?? 0) * 1000;
                if (roomState.isPlaying) {
                  onPause(currentMs);
                } else {
                  playerRef.current?.seekTo(currentMs / 1000, true);
                  playerRef.current?.playVideo();
                  onPlay(currentMs);
                }
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed transition"
              aria-label={
                needsLocalPlaybackGesture
                  ? 'Resume playback on this device'
                  : roomState.isPlaying
                    ? 'Pause'
                    : 'Play'
              }
              title={
                needsLocalPlaybackGesture
                  ? 'Resume playback on this device'
                  : roomState.isPlaying
                    ? 'Pause'
                    : 'Play'
              }
            >
              {roomState.isPlaying && !needsLocalPlaybackGesture ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              disabled={!canControl || (!roomState.videoId && roomState.queue.length === 0)}
              onClick={onNext}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 text-zinc-200 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
              aria-label="Next track"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
