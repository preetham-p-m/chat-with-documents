import argon2 from 'argon2';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { loginSchema, signupSchema } from '@docchat/shared';
import { config } from '../config';
import { pool } from '../db/pool';
import {
  clearSessionCookie,
  generateSessionToken,
  hashSessionToken,
  requireAuth,
  setSessionCookie,
} from '../middleware/auth';
import { AppError } from '../middleware/error';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new AppError(429, 'RATE_LIMITED', 'Too many authentication attempts. Please wait a minute.'));
  },
});

async function createSessionForUser(userId: string): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt],
  );
  return { rawToken, expiresAt };
}

authRouter.post('/signup', authLimiter, async (req, res, next) => {
  try {
    const parsed = signupSchema.parse(req.body);
    const email = parsed.email.toLowerCase();

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      throw new AppError(409, 'CONFLICT', 'An account with this email already exists.');
    }

    const passwordHash = await argon2.hash(parsed.password, { type: argon2.argon2id });
    const inserted = await pool.query<{ id: string; email: string; name: string; created_at: Date }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, passwordHash, parsed.name],
    );

    const user = inserted.rows[0];
    const { rawToken, expiresAt } = await createSessionForUser(user.id);
    setSessionCookie(res, rawToken, expiresAt);

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.created_at.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const email = parsed.email.toLowerCase();

    const result = await pool.query<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      created_at: Date;
    }>(
      `SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1`,
      [email],
    );

    const user = result.rows[0];
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password.');
    }

    const valid = await argon2.verify(user.password_hash, parsed.password);
    if (!valid) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password.');
    }

    const { rawToken, expiresAt } = await createSessionForUser(user.id);
    setSessionCookie(res, rawToken, expiresAt);

    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.created_at.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    if (req.sessionId) {
      await pool.query('DELETE FROM sessions WHERE id = $1', [req.sessionId]);
    }
    clearSessionCookie(res);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});
