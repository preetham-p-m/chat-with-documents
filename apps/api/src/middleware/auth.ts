import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { pool } from '../db/pool';
import { config } from '../config';
import { AppError } from './error';

export const SESSION_COOKIE_NAME = 'sid';

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHmac('sha256', config.SESSION_SECRET).update(rawToken).digest('hex');
}

export function setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/',
  });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken !== 'string' || rawToken.length < 16) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    const tokenHash = hashSessionToken(rawToken);
    const result = await pool.query<{
      session_id: string;
      id: string;
      email: string;
      name: string;
      created_at: Date;
    }>(
      `SELECT s.id AS session_id, u.id, u.email, u.name, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [tokenHash],
    );

    const row = result.rows[0];
    if (!row) {
      throw new AppError(401, 'UNAUTHORIZED', 'Session expired or invalid.');
    }

    req.sessionId = row.session_id;
    req.user = {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at.toISOString(),
    };
    next();
  } catch (err) {
    next(err);
  }
}
