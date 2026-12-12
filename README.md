# YTM Jam

YTM Jam is a self-hosted web app for listening to YouTube and YouTube Music together in synchronized rooms.

It is an independent project and is not affiliated with YouTube or Google.

## Features

- Shareable listening rooms with synchronized playback.
- Host controls, optional guest controls, and a shared queue.
- Add individual YouTube videos and import public playlists.
- Optional Google sign-in to browse and import your own playlists.
- Installable progressive web app with mobile-friendly playback controls.
- Server-side validation and room/event rate limits.

## Requirements

- Node.js 20 or newer
- pnpm 9 or newer

## Run locally

From the project root:

```sh
pnpm install
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

Set a unique `SESSION_SECRET` in `.env`, then start the app:

```sh
pnpm dev
```

The Vite client runs at `http://localhost:5173`, the Node API at `http://localhost:3001`, and the Cloudflare-compatible WebSocket backend at `http://localhost:8787`.

Useful checks:

```sh
pnpm typecheck
pnpm build
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | Backend port; defaults to `3001`. |
| `NODE_ENV` | Set to `production` for a production deployment. |
| `CORS_ORIGINS` | Comma-separated frontend origins allowed to call the backend. |
| `SESSION_SECRET` | Secret used to sign OAuth state and session cookies. Set a unique, persistent value with at least 32 random characters. |
| `GOOGLE_CLIENT_ID` | Optional Google OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | Optional Google OAuth client secret. |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL; defaults to `http://localhost:3001/api/auth/google/callback`. |
| `CLIENT_ORIGIN` | Frontend origin used after OAuth; defaults to `http://localhost:5173`. |

Keep `.env` private. It is ignored by Git; commit `.env.example` instead. Do not use the example session secret in a deployed environment.

## Optional Google playlist access

Public playlist links can be imported without connecting a Google account. To browse playlists belonging to your account:

1. Create or select a project in the [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **YouTube Data API v3**.
3. Configure the OAuth consent screen for the `https://www.googleapis.com/auth/youtube.readonly` scope.
4. Create an OAuth client ID for a web application and add the backend callback URL to its authorized redirect URIs.
5. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `.env`.

The OAuth access token is held in server memory and expires; users may need to reconnect after the server restarts.

## Deployment

The client is a static site (`client/dist`). The original Node.js/Socket.IO backend is available for self-hosting with `pnpm start`. For Cloudflare, use the Worker and Durable Object backend described below; it uses native WebSockets and is not compatible with the original Socket.IO client/server deployment.

### Cloudflare Workers

The Cloudflare backend uses a Durable Object per room to coordinate playback and queue state. Connected WebSockets can remain connected while a Durable Object hibernates. The Cloudflare deployment currently supports public YouTube playlist imports; Google sign-in, liked videos, and account playlist browsing remain available only on the Node.js backend.

1. Install the project dependencies and build the shared package:

   ```sh
   pnpm install --frozen-lockfile
   pnpm --filter @ytm-jam/shared build
   ```

2. Log in to Cloudflare and set `FRONTEND_ORIGIN` in `cloudflare/wrangler.toml` to the exact public frontend origin (for this deployment, `https://ytmjam.netlify.app`).

   ```sh
   pnpm --filter @ytm-jam/cloudflare exec wrangler login
   ```

3. Deploy the Worker and Durable Object:

   ```sh
   pnpm cf:deploy
   ```

   The deploy output includes the Worker URL, for example `https://ytm-jam-api.<account>.workers.dev`.

4. In the frontend host's production build environment, set `VITE_API_URL` to that Worker URL, then rebuild and deploy the client. The client build output is `client/dist`.

Cloudflare Free has daily request and Durable Object quotas. Review [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/). WebSocket clients should reconnect after a deployment or network interruption.

### Legacy Node.js / Socket.IO backend

The Node.js server remains available for older Socket.IO client builds. The current client uses the Cloudflare native WebSocket protocol, so do not point it at this Socket.IO server. For a legacy Render Web Service, use:

- Build command: `pnpm install --frozen-lockfile && pnpm --filter @ytm-jam/shared build && pnpm --filter @ytm-jam/server build`
- Start command: `pnpm --filter @ytm-jam/server start`
- Health check path: `/api/health`

Set `NODE_ENV=production`, a private persistent `SESSION_SECRET`, `CORS_ORIGINS` to the frontend origin, and `CLIENT_ORIGIN` to the frontend origin. If using Google sign-in, set `GOOGLE_REDIRECT_URI` to the public HTTPS OAuth callback.

Render's Free Web Services spin down after 15 minutes without inbound traffic and can take about a minute to wake. See Render's [Free instance limits](https://render.com/docs/free).

## WSL and mobile testing

Vite listens on the host network, so devices on the same LAN can reach the development client. With Windows and WSL2, you may need to forward ports from Windows to WSL2 or use a tunnel. Add the exact frontend origin to `CORS_ORIGINS` for the Node API. For Cloudflare Worker testing from another device, run Wrangler with `FRONTEND_ORIGIN` set to the frontend's exact LAN origin.

Mobile browsers may block unmuted autoplay. YTM Jam attempts to start playback and keeps recovery on the player controls if the browser requires a user gesture.

## License

YTM Jam is available under the [MIT License](./LICENSE).
