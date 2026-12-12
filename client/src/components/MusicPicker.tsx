import { useEffect, useState, type FormEvent } from 'react';
import { Disc3, Heart, ListMusic, Plus, Search, Sparkles } from 'lucide-react';
import { apiUrl } from '../lib/api';

interface TrackItem {
  videoId: string;
  title: string;
  artist?: string;
}

interface PlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
  thumbnailUrl: string | null;
}

interface MusicPickerProps {
  roomId: string;
  canControl: boolean;
  authenticated: boolean;
  oauthConfigured: boolean;
  onAddTrack: (urlOrId: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onImportTracks: (tracks: TrackItem[]) => Promise<{ ok: boolean; error?: string }>;
}

export function MusicPicker({
  roomId,
  canControl,
  authenticated,
  oauthConfigured,
  onAddTrack,
  onImportTracks,
}: MusicPickerProps) {
  const [tab, setTab] = useState<'liked' | 'playlists' | 'search'>('liked');
  const [likedTracks, setLikedTracks] = useState<TrackItem[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<PlaylistSummary | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<TrackItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TrackItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    setLoading(true);
    Promise.all([
      fetch(apiUrl('/api/youtube/liked'), { credentials: 'include' }).then((r) =>
        r.ok ? r.json() : { tracks: [] }
      ),
      fetch(apiUrl('/api/youtube/playlists'), { credentials: 'include' }).then((r) =>
        r.ok ? r.json() : { playlists: [] }
      ),
    ])
      .then(([likedData, plData]) => {
        setLikedTracks(likedData.tracks ?? []);
        setPlaylists(plData.playlists ?? []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [authenticated]);

  if (!canControl) return null;

  if (!authenticated) {
    if (!oauthConfigured) return null;
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-5 text-center space-y-3">
        <Sparkles className="h-6 w-6 text-rose-500 mx-auto" />
        <h2 className="text-sm font-semibold text-zinc-100">
          Connect YouTube Music to Pick Songs
        </h2>
        <p className="text-xs text-zinc-400">
          Sign in with Google to browse your liked music, playlists, and search songs directly.
        </p>
        <a
          href={apiUrl(`/api/auth/google?returnTo=${encodeURIComponent(`/jam/${roomId}`)}`)}
          className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition"
        >
          Connect YouTube Account
        </a>
      </div>
    );
  }

  const handleOpenPlaylist = async (pl: PlaylistSummary) => {
    setSelectedPlaylist(pl);
    setLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/youtube/playlists/${pl.id}/items`), {
        credentials: 'include',
      });
      const data = res.ok ? await res.json() : { tracks: [] };
      setPlaylistTracks(data.tracks ?? []);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(
        apiUrl(`/api/youtube/search?q=${encodeURIComponent(searchQuery.trim())}`),
        { credentials: 'include' }
      );
      const data = res.ok ? await res.json() : { tracks: [] };
      setSearchResults(data.tracks ?? []);
    } finally {
      setLoading(false);
    }
  };

  const handlePickTrack = async (track: TrackItem) => {
    const res = await onAddTrack(track.videoId, track.title);
    setFeedback(res.ok ? `Added "${track.title}"` : res.error ?? 'Failed to add');
    setTimeout(() => setFeedback(null), 2500);
  };

  const renderTrackList = (tracks: TrackItem[]) => {
    if (loading) {
      return <p className="py-6 text-center text-xs text-zinc-500">Loading...</p>;
    }
    if (tracks.length === 0) {
      return <p className="py-6 text-center text-xs text-zinc-500">No tracks found.</p>;
    }
    return (
      <ul className="divide-y divide-zinc-800/80 max-h-72 overflow-y-auto">
        {tracks.map((t) => (
          <li key={t.videoId} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-zinc-100">{t.title}</p>
              {t.artist && (
                <p className="truncate text-xs text-zinc-500">{t.artist}</p>
              )}
            </div>
            <button
              onClick={() => handlePickTrack(t)}
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-rose-600 transition shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-zinc-950 p-1">
          <button
            onClick={() => {
              setTab('liked');
              setSelectedPlaylist(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'liked' ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Heart className="h-3.5 w-3.5" />
            Liked
          </button>
          <button
            onClick={() => setTab('playlists')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'playlists' ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <ListMusic className="h-3.5 w-3.5" />
            Playlists
          </button>
          <button
            onClick={() => {
              setTab('search');
              setSelectedPlaylist(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'search' ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Search
          </button>
        </div>

        {feedback && <span className="text-xs text-emerald-400">{feedback}</span>}
      </div>

      {tab === 'liked' && renderTrackList(likedTracks)}

      {tab === 'playlists' && !selectedPlaylist && (
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {playlists.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-500">No playlists found.</p>
          ) : (
            playlists.map((pl) => (
              <button
                key={pl.id}
                onClick={() => handleOpenPlaylist(pl)}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2.5 text-left hover:border-zinc-700 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Disc3 className="h-4 w-4 text-rose-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-100">{pl.title}</p>
                    <p className="text-xs text-zinc-500">{pl.itemCount} songs</p>
                  </div>
                </div>
                <span className="text-xs text-zinc-400">Open →</span>
              </button>
            ))
          )}
        </div>
      )}

      {tab === 'playlists' && selectedPlaylist && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setSelectedPlaylist(null)}
              className="text-xs text-zinc-400 hover:text-zinc-200"
            >
              ← Back to playlists
            </button>
            {playlistTracks.length > 0 && (
              <button
                onClick={async () => {
                  const res = await onImportTracks(playlistTracks);
                  setFeedback(
                    res.ok ? `Added ${playlistTracks.length} songs` : res.error ?? 'Failed'
                  );
                }}
                className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-rose-600 transition"
              >
                Add All ({playlistTracks.length})
              </button>
            )}
          </div>
          {renderTrackList(playlistTracks)}
        </div>
      )}

      {tab === 'search' && (
        <div className="space-y-3">
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search songs or artists on YouTube Music..."
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 transition"
            >
              Search
            </button>
          </form>
          {renderTrackList(searchResults)}
        </div>
      )}
    </div>
  );
}
