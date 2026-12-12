import { useEffect, useState } from 'react';
import { Download, LogOut, Music2 } from 'lucide-react';
import { apiUrl } from '../lib/api';

interface PlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
  thumbnailUrl: string | null;
}

interface PlaylistImporterProps {
  roomId: string;
  canControl: boolean;
  onImportTracks: (
    tracks: Array<{ videoId: string; title: string; artist?: string }>
  ) => Promise<{ ok: boolean; error?: string }>;
}

export function PlaylistImporter({
  roomId,
  canControl,
  onImportTracks,
}: PlaylistImporterProps) {
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch(apiUrl('/api/auth/status'), { credentials: 'include' })
      .then((r) => r.json())
      .then((data: { oauthConfigured: boolean; authenticated: boolean }) => {
        setOauthConfigured(data.oauthConfigured);
        setAuthenticated(data.authenticated);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!authenticated) {
      setPlaylists([]);
      return;
    }
    setLoading(true);
    fetch(apiUrl('/api/youtube/playlists'), { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: { playlists: PlaylistSummary[] }) => {
        setPlaylists(data.playlists ?? []);
      })
      .catch(() => setStatusMsg('Could not load YouTube playlists.'))
      .finally(() => setLoading(false));
  }, [authenticated]);

  if (!oauthConfigured || !canControl) {
    return null;
  }

  const handleImport = async (playlistId: string, title: string) => {
    setStatusMsg(`Importing "${title}"...`);
    try {
      const res = await fetch(apiUrl(`/api/youtube/playlists/${playlistId}/items`), {
        credentials: 'include',
      });
      if (!res.ok) {
        setStatusMsg('Failed to fetch playlist items.');
        return;
      }
      const data = (await res.json()) as {
        tracks: Array<{ videoId: string; title: string; artist?: string }>;
      };
      if (!data.tracks.length) {
        setStatusMsg('No playable tracks found in this playlist.');
        return;
      }
      const importRes = await onImportTracks(data.tracks);
      if (importRes.ok) {
        setStatusMsg(`Imported ${data.tracks.length} tracks from "${title}".`);
      } else {
        setStatusMsg(importRes.error ?? 'Failed to import tracks.');
      }
    } catch {
      setStatusMsg('Error importing playlist.');
    }
  };

  const handleLogout = async () => {
    await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' });
    setAuthenticated(false);
    setPlaylists([]);
    setStatusMsg(null);
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Music2 className="h-4 w-4 text-rose-500" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Import YouTube Playlist
          </h2>
        </div>

        {authenticated ? (
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            Disconnect
          </button>
        ) : (
          <a
            href={apiUrl(`/api/auth/google?returnTo=${encodeURIComponent(`/jam/${roomId}`)}`)}
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700 transition"
          >
            Connect Google
          </a>
        )}
      </div>

      {statusMsg && <p className="text-xs text-zinc-400">{statusMsg}</p>}

      {authenticated && (
        <div className="space-y-2 max-h-56 overflow-y-auto">
          {loading ? (
            <p className="text-xs text-zinc-500">Loading your playlists...</p>
          ) : playlists.length === 0 ? (
            <p className="text-xs text-zinc-500">No playlists found.</p>
          ) : (
            playlists.map((pl) => (
              <div
                key={pl.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-zinc-200">
                    {pl.title}
                  </p>
                  <p className="text-xs text-zinc-500">{pl.itemCount} items</p>
                </div>
                <button
                  onClick={() => handleImport(pl.id, pl.title)}
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-rose-600 transition"
                >
                  <Download className="h-3.5 w-3.5" />
                  Import
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
