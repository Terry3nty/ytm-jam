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

The Vite client runs at `http://localhost:5173` and the API/socket server at `http://localhost:3001`.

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

The build produces separate frontend and backend outputs. `pnpm start` starts only the backend; deploy the client build (`client/dist`) to a static web host and run the Node.js backend separately.

Configure the frontend host or reverse proxy to route `/api` requests and the `/socket.io` WebSocket connection to the backend. In production, set:

- `NODE_ENV=production`
- A stable, private `SESSION_SECRET`
- `CORS_ORIGINS` to the frontend origin
- `CLIENT_ORIGIN` to the frontend origin
- `GOOGLE_REDIRECT_URI` to the public HTTPS OAuth callback, if using Google sign-in

Use HTTPS in production; secure OAuth session cookies are enabled when `NODE_ENV=production`.

## WSL and mobile testing

Vite listens on the host network, so devices on the same LAN can reach the development client. With Windows and WSL2, you may need to forward ports from Windows to WSL2 or use a tunnel. Add the exact frontend origin to `CORS_ORIGINS`.

Mobile browsers may block unmuted autoplay until the listener interacts with the page. Use **Tap to Sync & Play** when prompted.

## License

YTM Jam is available under the [MIT License](./LICENSE).
