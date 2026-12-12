import { useState, type FormEvent } from 'react';
import { ListMusic, Play, Plus, Trash2 } from 'lucide-react';
import {
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
  type Track,
} from '@ytm-jam/shared';
import { apiUrl } from '../lib/api';

interface QueuePanelProps {
  queue: Track[];
  canControl: boolean;
  onAddTrack: (urlOrId: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onImportTracks: (
    tracks: Array<{ videoId: string; title: string; artist?: string }>
  ) => Promise<{ ok: boolean; error?: string }>;
  onPlayTrack: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
}

export function QueuePanel({
  queue,
  canControl,
  onAddTrack,
  onImportTracks,
  onPlayTrack,
  onRemoveTrack,
}: QueuePanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = urlInput.trim();
    const playlistId = extractYouTubePlaylistId(trimmed);
    const videoId = extractYouTubeVideoId(trimmed);

    if (playlistId && (!videoId || trimmed.includes('/playlist'))) {
      setSubmitting(true);
      try {
        const res = await fetch(apiUrl(`/api/youtube/playlists/${playlistId}/items`), {
          credentials: 'include',
        });
        if (res.status === 401) {
          setError('Connect your YouTube account above to import playlist/album links.');
          setSubmitting(false);
          return;
        }
        if (!res.ok) {
          setError('Could not load playlist or album items.');
          setSubmitting(false);
          return;
        }
        const data = (await res.json()) as {
          tracks: Array<{ videoId: string; title: string; artist?: string }>;
        };
        if (!data.tracks.length) {
          setError('No playable tracks found in that playlist/album.');
          setSubmitting(false);
          return;
        }
        const importRes = await onImportTracks(data.tracks);
        setSubmitting(false);
        if (!importRes.ok) {
          setError(importRes.error ?? 'Failed to import playlist/album.');
          return;
        }
        setUrlInput('');
        setTitleInput('');
        return;
      } catch {
        setError('Error importing playlist/album.');
        setSubmitting(false);
        return;
      }
    }

    if (!videoId) {
      setError('Paste a valid YouTube/YTM song, playlist, or album link.');
      return;
    }

    setSubmitting(true);
    const res = await onAddTrack(trimmed, titleInput.trim() || undefined);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error ?? 'Failed to add track.');
      return;
    }

    setUrlInput('');
    setTitleInput('');
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ListMusic className="h-4 w-4 text-rose-500" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Up Next ({queue.length})
          </h2>
        </div>
      </div>

      {canControl && (
        <form onSubmit={handleSubmit} className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Paste song, playlist, or album link..."
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="Title (optional)"
              className="sm:w-44 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={submitting || !urlInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>
          {error && <p className="text-xs text-rose-400">{error}</p>}
        </form>
      )}

      {queue.length === 0 ? (
        <p className="py-6 text-center text-xs text-zinc-500">
          Queue is empty. Add a track, playlist, or album to keep the music going.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800/80 max-h-80 overflow-y-auto">
          {queue.map((track) => (
            <li
              key={track.id}
              className="flex items-center justify-between gap-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-100">
                  {track.title}
                </p>
                <p className="truncate text-xs text-zinc-500">
                  {track.artist ? `${track.artist} • ` : ''}
                  Added by {track.addedBy}
                </p>
              </div>

              {canControl && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => onPlayTrack(track.id)}
                    className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white transition"
                    title="Play now"
                  >
                    <Play className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => onRemoveTrack(track.id)}
                    className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400 transition"
                    title="Remove"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
