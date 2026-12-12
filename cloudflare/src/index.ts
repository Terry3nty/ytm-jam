import { isValidRoomId } from '@ytm-jam/shared';
import { isAllowedOrigin } from './origin.js';

export interface Env {
  ROOMS: DurableObjectNamespace;
  FRONTEND_ORIGIN: string;
}

const apiRequestTimes = new Map<string, number[]>();

function isWithinApiRateLimit(clientAddress: string): boolean {
  const now = Date.now();
  const current = (apiRequestTimes.get(clientAddress) ?? []).filter((time) => time > now - 60_000);
  if (current.length >= 60) {
    apiRequestTimes.set(clientAddress, current);
    return false;
  }
  current.push(now);
  apiRequestTimes.set(clientAddress, current);
  if (apiRequestTimes.size > 5_000) {
    for (const [address, timestamps] of apiRequestTimes) {
      if (timestamps.every((time) => time <= now - 60_000)) apiRequestTimes.delete(address);
    }
  }
  return true;
}

function corsHeaders(origin: string, env: Env): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  });
  if (origin && isAllowedOrigin(origin, env.FRONTEND_ORIGIN)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string,
  env: Env
): Response {
  const headers = corsHeaders(origin, env);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers });
}

function jsonError(message: string, status: number, origin: string, env: Env): Response {
  return jsonResponse({ error: message }, status, origin, env);
}

async function loadPublicPlaylist(playlistId: string): Promise<Response> {
  const browseId = playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`;
  const upstream = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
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

  if (!upstream.ok) {
    return Response.json({ error: 'Failed to load public playlist.' }, { status: upstream.status });
  }

  const data: unknown = await upstream.json();
  const tracks: Array<{ videoId: string; title: string; artist?: string }> = [];
  const seen = new Set<string>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || tracks.length >= 50) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const obj = node as Record<string, unknown>;
    const itemData = obj.playlistItemData as { videoId?: unknown } | undefined;
    if (typeof itemData?.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(itemData.videoId)) {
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
    for (const value of Object.values(obj)) walk(value);
  };

  walk(data);
  return Response.json({ tracks });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') ?? '';
    const headers = corsHeaders(origin, env);

    if (origin && !isAllowedOrigin(origin, env.FRONTEND_ORIGIN)) {
      return new Response('Origin not allowed.', { status: 403 });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname.startsWith('/api/')) {
      const clientAddress = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      if (!isWithinApiRateLimit(clientAddress)) {
        return jsonError('Rate limit exceeded.', 429, origin, env);
      }
    }

    if (url.pathname === '/socket' || url.pathname.startsWith('/socket/')) {
      const roomId = url.pathname.slice('/socket/'.length);
      if (!roomId || !isValidRoomId(roomId)) {
        return new Response('Invalid room ID.', { status: 400 });
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('WebSocket upgrade required.', { status: 426 });
      }
      const id = env.ROOMS.idFromName(roomId);
      return env.ROOMS.get(id).fetch(request);
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true }, 200, origin, env);
    }
    if (url.pathname === '/api/auth/status' && request.method === 'GET') {
      return jsonResponse({ oauthConfigured: false, authenticated: false }, 200, origin, env);
    }
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      return jsonResponse({ ok: true }, 200, origin, env);
    }
    if (url.pathname === '/api/auth/google') {
      return jsonError('Google OAuth is not configured on this server.', 501, origin, env);
    }
    if (url.pathname === '/api/youtube/playlists' || url.pathname === '/api/youtube/liked' ||
      url.pathname === '/api/youtube/search') {
      return jsonError('Google playlist access is not available on this server.', 401, origin, env);
    }

    const playlistMatch = url.pathname.match(/^\/api\/youtube\/playlists\/([A-Za-z0-9_-]{10,64})\/items$/);
    if (playlistMatch && request.method === 'GET') {
      try {
        const response = await loadPublicPlaylist(playlistMatch[1]);
        const responseBody = await response.text();
        return new Response(responseBody, {
          status: response.status,
          headers: new Headers([
            ...corsHeaders(origin, env),
            ['Content-Type', 'application/json; charset=utf-8'],
          ]),
        });
      } catch {
        return jsonError('Error fetching public playlist.', 502, origin, env);
      }
    }

    return jsonError('Not found.', 404, origin, env);
  },
};

export { RoomDurableObject } from './room.js';
