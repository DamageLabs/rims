import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { getDatabase } from '../db/index';

export interface AuthUser {
  id: number;
  email: string;
  role: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    sessionToken?: string;
  }
}

// Sessions last 7 days from login.
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Only a hash of the token is stored, so a copy of the database
// cannot be used to impersonate a signed-in user.
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const db = getDatabase();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    hashToken(token),
    userId,
    now.toISOString(),
    new Date(now.getTime() + SESSION_TTL_MS).toISOString()
  );
  return token;
}

export function destroySession(token: string): void {
  getDatabase().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

// Ends every session of a user, optionally keeping the one in use.
export function destroyUserSessions(userId: number, exceptToken?: string): void {
  const db = getDatabase();
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, hashToken(exceptToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

function readBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

// Requires a valid session token and sets req.user from the database,
// so role changes and deleted accounts take effect on the next request.
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  try {
    const token = readBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const row = getDatabase()
      .prepare(
        `SELECT s.expires_at, u.id, u.email, u.role
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(hashToken(token)) as { expires_at: string; id: number; email: string; role: string } | undefined;

    if (!row || new Date(row.expires_at) <= new Date()) {
      if (row) destroySession(token);
      res.status(401).json({ error: 'Session is invalid or has expired' });
      return;
    }

    req.user = { id: row.id, email: row.email, role: row.role };
    req.sessionToken = token;
    next();
  } catch (error) {
    console.error('Authentication error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
}

// Use after requireAuth.
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}

// Lets any signed-in user read, but only admins change. Use after requireAuth.
export function requireAdminForWrites(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  requireAdmin(req, res, next);
}
