import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { config } from './config.js';
import { signValue, verifySignedValue } from './security.js';

interface OAuthSession {
  accessToken: string;
  expiresAt: number;
}

const sessions = new Map<string, OAuthSession>();
const SESSION_COOKIE = 'ytm_jam_sid';
const OAUTH_STATE_COOKIE = 'ytm_jam_oauth_state';

function getSessionFromRequest(req: Request): OAuthSession | null {
  const rawCookie = req.cookies?.[SESSION_COOKIE];
  if (typeof rawCookie !== 'string') return null;
  const sid = verifySignedValue(rawCookie);
  if (!sid) return null;
  const session = sessions.get(sid);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(sid);
    return null;
  }
  return session;
}

export function createOAuthRouter(): Router {
  const router = Router();

  router.get('/auth/status', (req: Request, res: Response) => {
    const playlistId = Array.isArray(req.params.playlistId) ? req.params.playlistId[0] : req.params.playlistId;
    if (!playlistId || !/^[A-Za-z0-9_-]{10,64}$/.test(playlistId)) {
      res.status(400).json({ error: 'Invalid playlist ID.' });
      return;
    }
    const session = getSessionFromRequest(req);
    res.json({
      oauthConfigured: config.oauthConfigured,
      authenticated: Boolean(session),
    });
  });

  router.get('/auth/google', (req: Request, res: Response) => {
    if (!config.oauthConfigured) {
      res.status(501).json({ error: 'Google OAuth is not configured on this server.' });
      return;
    }

    const stateNonce = crypto.randomBytes(24).toString('base64url');
    const returnTo =
      typeof req.query.returnTo === 'string' && req.query.returnTo.startsWith('/')
        ? req.query.returnTo
        : '/';

    const statePayload = JSON.stringify({ nonce: stateNonce, returnTo });
    res.cookie(OAUTH_STATE_COOKIE, signValue(statePayload), {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: config.googleRedirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'online',
      include_granted_scopes: 'true',
      state: stateNonce,
      prompt: 'consent',
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.get('/auth/google/callback', async (req: Request, res: Response) => {
    if (!config.oauthConfigured) {
      res.status(501).send('Google OAuth is not configured.');
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : null;
    const state = typeof req.query.state === 'string' ? req.query.state : null;
    const rawStateCookie = req.cookies?.[OAUTH_STATE_COOKIE];

    res.clearCookie(OAUTH_STATE_COOKIE);

    if (!code || !state || typeof rawStateCookie !== 'string') {
      res.status(400).send('Invalid OAuth callback parameters.');
      return;
    }

    const verifiedState = verifySignedValue(rawStateCookie);
    if (!verifiedState) {
      res.status(400).send('Invalid OAuth state signature.');
      return;
    }

    let parsedState: { nonce: string; returnTo: string };
    try {
      parsedState = JSON.parse(verifiedState);
    } catch {
      res.status(400).send('Malformed OAuth state.');
      return;
    }

    if (parsedState.nonce !== state) {
      res.status(400).send('OAuth state mismatch.');
      return;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: config.googleClientId,
          client_secret: config.googleClientSecret,
          redirect_uri: config.googleRedirectUri,
          grant_type: 'authorization_code',
        }),
      });

      if (!tokenRes.ok) {
        res.status(502).send('Failed to exchange OAuth code.');
        return;
      }

      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        expires_in?: number;
      };

      if (!tokenData.access_token) {
        res.status(502).send('Missing access token from Google.');
        return;
      }

      const sid = crypto.randomUUID();
      const expiresInMs = (tokenData.expires_in ?? 3600) * 1000;
      sessions.set(sid, {
        accessToken: tokenData.access_token,
        expiresAt: Date.now() + expiresInMs - 30_000,
      });

      res.cookie(SESSION_COOKIE, signValue(sid), {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.nodeEnv === 'production',
        maxAge: expiresInMs,
      });

      const safePath = parsedState.returnTo.startsWith('/') ? parsedState.returnTo : '/';
      res.redirect(`${config.clientOrigin}${safePath}`);
    } catch {
      res.status(500).send('OAuth exchange error.');
    }
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    const rawCookie = req.cookies?.[SESSION_COOKIE];
    if (typeof rawCookie === 'string') {
      const sid = verifySignedValue(rawCookie);
      if (sid) sessions.delete(sid);
    }
    res.clearCookie(SESSION_COOKIE);
    res.json({ ok: true });
  });

  router.get('/youtube/playlists', async (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({ error: 'Not authenticated with Google.' });
      return;
    }

    try {
      const params = new URLSearchParams({
        part: 'snippet,contentDetails',
        mine: 'true',
        maxResults: '50',
      });

      const ytRes = await fetch(
        `https://www.googleapis.com/youtube/v3/playlists?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        }
      );

      if (!ytRes.ok) {
        res.status(ytRes.status).json({ error: 'Failed to fetch playlists.' });
        return;
      }

      const data = (await ytRes.json()) as {
        items?: Array<{
          id?: string;
          contentDetails?: { itemCount?: number };
          snippet?: {
            title?: string;
            thumbnails?: Record<string, { url?: string }>;
          };
        }>;
      };

      const playlists = (data.items ?? [])
        .filter((item) => item.id)
        .map((item) => ({
          id: item.id!,
          title: item.snippet?.title ?? 'Untitled Playlist',
          itemCount: item.contentDetails?.itemCount ?? 0,
          thumbnailUrl:
            item.snippet?.thumbnails?.high?.url ??
            item.snippet?.thumbnails?.medium?.url ??
            item.snippet?.thumbnails?.default?.url ??
            null,
        }));

      res.json({ playlists });
    } catch {
      res.status(500).json({ error: 'Error fetching playlists.' });
    }
  });

  router.get('/youtube/playlists/:playlistId/items', async (req: Request, res: Response) => {
    const playlistId = Array.isArray(req.params.playlistId)
      ? req.params.playlistId[0]
      : req.params.playlistId;
    if (!playlistId || !/^[A-Za-z0-9_-]{10,64}$/.test(playlistId)) {
      res.status(400).json({ error: 'Invalid playlist ID.' });
      return;
    }

    const session = getSessionFromRequest(req);
    if (!session) {
      try {
        const browseId = playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`;
        const ytRes = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            browseId,
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20240101.01.00',
              },
            },
          }),
        });

        if (!ytRes.ok) {
          res.status(ytRes.status).json({ error: 'Failed to load public playlist.' });
          return;
        }

        const data = await ytRes.json();
        const tracks: Array<{ videoId: string; title: string; artist?: string }> = [];
        const seen = new Set<string>();

        const walk = (node: unknown) => {
          if (!node || typeof node !== 'object' || tracks.length >= 50) return;
          if (Array.isArray(node)) {
            for (const item of node) walk(item);
            return;
          }
          const obj = node as Record<string, unknown>;
          const itemData = obj.playlistItemData as { videoId?: string } | undefined;
          if (itemData?.videoId && /^[A-Za-z0-9_-]{11}$/.test(itemData.videoId)) {
            if (!seen.has(itemData.videoId)) {
              seen.add(itemData.videoId);
              const flex = obj.flexColumns as Array<{
                musicResponsiveListItemFlexColumnRenderer?: {
                  text?: { runs?: Array<{ text?: string }> };
                };
              }> | undefined;
              const title =
                flex?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text ??
                itemData.videoId;
              const artist =
                flex?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text;
              tracks.push({ videoId: itemData.videoId, title, artist });
            }
          }
          for (const val of Object.values(obj)) walk(val);
        };
        walk(data);

        res.json({ tracks });
        return;
      } catch {
        res.status(500).json({ error: 'Error fetching public playlist.' });
        return;
      }
    }

    try {
      const params = new URLSearchParams({
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: '50',
      });

      const ytRes = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        }
      );

      if (!ytRes.ok) {
        res.status(ytRes.status).json({ error: 'Failed to fetch playlist items.' });
        return;
      }

      const data = (await ytRes.json()) as {
        items?: Array<{
          contentDetails?: { videoId?: string };
          snippet?: { title?: string; videoOwnerChannelTitle?: string };
        }>;
      };

      const tracks = (data.items ?? [])
        .filter((item) => {
          const vid = item.contentDetails?.videoId;
          const title = item.snippet?.title;
          return (
            Boolean(vid && /^[A-Za-z0-9_-]{11}$/.test(vid)) &&
            title !== 'Deleted video' &&
            title !== 'Private video'
          );
        })
        .map((item) => ({
          videoId: item.contentDetails!.videoId!,
          title: item.snippet?.title ?? 'Untitled Track',
          artist: item.snippet?.videoOwnerChannelTitle,
        }));

      res.json({ tracks });
    } catch {
      res.status(500).json({ error: 'Error fetching playlist items.' });
    }
  });

  router.get('/youtube/liked', async (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({ error: 'Not authenticated with Google.' });
      return;
    }

    try {
      const ytRes = await fetch(
        'https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=25',
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        }
      );

      if (!ytRes.ok) {
        res.status(ytRes.status).json({ error: 'Failed to fetch liked music.' });
        return;
      }

      const data = (await ytRes.json()) as {
        items?: Array<{
          id: string;
          snippet?: { title?: string; channelTitle?: string };
        }>;
      };

      const tracks = (data.items ?? [])
        .filter((item) => /^[A-Za-z0-9_-]{11}$/.test(item.id))
        .map((item) => ({
          videoId: item.id,
          title: item.snippet?.title ?? 'Untitled Track',
          artist: item.snippet?.channelTitle,
        }));

      res.json({ tracks });
    } catch {
      res.status(500).json({ error: 'Error fetching liked music.' });
    }
  });

  router.get('/youtube/search', async (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({ error: 'Not authenticated with Google.' });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (!q) {
      res.json({ tracks: [] });
      return;
    }

    try {
      const params = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        videoCategoryId: '10',
        maxResults: '15',
        q,
      });

      const ytRes = await fetch(
        `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        }
      );

      if (!ytRes.ok) {
        res.status(ytRes.status).json({ error: 'Failed to search YouTube Music.' });
        return;
      }

      const data = (await ytRes.json()) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: { title?: string; channelTitle?: string };
        }>;
      };

      const tracks = (data.items ?? [])
        .filter((item) => Boolean(item.id?.videoId && /^[A-Za-z0-9_-]{11}$/.test(item.id.videoId)))
        .map((item) => ({
          videoId: item.id!.videoId!,
          title: item.snippet?.title ?? 'Untitled Track',
          artist: item.snippet?.channelTitle,
        }));

      res.json({ tracks });
    } catch {
      res.status(500).json({ error: 'Error searching YouTube Music.' });
    }
  });

  return router;
}
