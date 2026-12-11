import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@ytm-jam/shared';
import { config } from './config.js';
import { RoomManager } from './rooms.js';
import { registerSocketHandlers } from './socket.js';
import { createOAuthRouter } from './oauth.js';

const app = express();
const server = http.createServer(app);

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || config.corsOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

app.use(
  '/api/',
  rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

const rooms = new RoomManager();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.getRoomCount() });
});

app.use('/api', createOAuthRouter());

const io = new Server<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: {
    origin: config.corsOrigins,
    credentials: true,
  },
});

registerSocketHandlers(io, rooms);

server.listen(config.port, () => {
  console.log(`YTM Jam server listening on http://localhost:${config.port}`);
});
