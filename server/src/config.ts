import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const rawOrigins = process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173';

export const config = {
  port: Number(process.env.PORT ?? 3001),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigins: rawOrigins
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sessionSecret:
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
      ? process.env.SESSION_SECRET
      : crypto.randomBytes(32).toString('hex'),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  googleRedirectUri:
    process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:3001/api/auth/google/callback',
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  get oauthConfigured(): boolean {
    return Boolean(this.googleClientId && this.googleClientSecret);
  },
};
