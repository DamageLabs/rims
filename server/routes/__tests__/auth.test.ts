// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { Request, Response, NextFunction } from 'express';
import { createApp } from './setup';

const { mockUserQueries, mockRateLimitQueries, session, mockSessions } = vi.hoisted(() => ({
  // The signed-in user the mocked requireAuth reports; null means signed out.
  session: { user: null as { id: number; email: string; role: string } | null },
  mockSessions: {
    createSession: vi.fn(() => 'test-session-token'),
    destroySession: vi.fn(),
    destroyUserSessions: vi.fn(),
  },
  mockUserQueries: {
    findByEmail: vi.fn(),
    findByVerificationToken: vi.fn(),
    create: vi.fn(),
    markEmailVerified: vi.fn(),
    setVerificationToken: vi.fn(),
  },
  mockRateLimitQueries: {
    canSendEmail: vi.fn(),
    recordEmailSent: vi.fn(),
  },
}));

vi.mock('../../db', () => ({
  userQueries: mockUserQueries,
  rateLimitQueries: mockRateLimitQueries,
  getDatabase: vi.fn(() => ({
    prepare: vi.fn(() => ({ run: vi.fn(), get: vi.fn(() => ({})) })),
  })),
}));

vi.mock('../../middleware/auth', () => ({
  ...mockSessions,
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!session.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    req.user = session.user;
    req.sessionToken = 'test-session-token';
    next();
  },
}));

vi.mock('../../services/emailService', () => ({
  sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
}));

import authRoutes from '../auth';

const app = createApp(authRoutes, '/api/auth');

const mockUser = {
  id: 1, email: 'test@example.com', password: 'changeme',
  role: 'user', signInCount: 0, lastSignInAt: null, lastSignInIp: null,
  emailVerified: true, emailVerificationToken: null,
  emailVerificationTokenExpiresAt: null,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
};

describe('auth routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.user = null;
  });

  describe('POST /login', () => {
    it('returns user on valid credentials', async () => {
      mockUserQueries.findByEmail.mockReturnValue(mockUser);
      const res = await request(app).post('/api/auth/login').send({ email: 'test@example.com', password: 'changeme' });
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('test@example.com');
      expect(res.body.token).toBe('test-session-token');
      expect(mockSessions.createSession).toHaveBeenCalledWith(1);
    });

    it('returns 401 on invalid password', async () => {
      mockUserQueries.findByEmail.mockReturnValue(mockUser);
      const res = await request(app).post('/api/auth/login').send({ email: 'test@example.com', password: 'wrong' });
      expect(res.status).toBe(401);
    });

    it('returns 401 when user not found', async () => {
      mockUserQueries.findByEmail.mockReturnValue(null);
      const res = await request(app).post('/api/auth/login').send({ email: 'no@example.com', password: 'pass' });
      expect(res.status).toBe(401);
    });

    it('returns 403 when email not verified', async () => {
      mockUserQueries.findByEmail.mockReturnValue({ ...mockUser, emailVerified: false });
      const res = await request(app).post('/api/auth/login').send({ email: 'test@example.com', password: 'changeme' });
      expect(res.status).toBe(403);
    });

    it('returns 400 when fields missing', async () => {
      const res = await request(app).post('/api/auth/login').send({});
      expect(res.status).toBe(400);
    });
  });

  describe('POST /register', () => {
    it('creates user and returns 201', async () => {
      mockUserQueries.findByEmail.mockReturnValue(null);
      mockUserQueries.create.mockReturnValue({ ...mockUser, id: 2 });
      const res = await request(app).post('/api/auth/register').send({
        email: 'new@example.com', password: 'password123', passwordConfirmation: 'password123',
      });
      expect(res.status).toBe(201);
      expect(res.body.message).toContain('Registration successful');
    });

    it('returns 400 for duplicate email', async () => {
      mockUserQueries.findByEmail.mockReturnValue(mockUser);
      const res = await request(app).post('/api/auth/register').send({
        email: 'test@example.com', password: 'password123', passwordConfirmation: 'password123',
      });
      expect(res.status).toBe(400);
    });

    it('returns 400 for password mismatch', async () => {
      const res = await request(app).post('/api/auth/register').send({
        email: 'new@test.com', password: 'password123', passwordConfirmation: 'different',
      });
      expect(res.status).toBe(400);
    });

    it('returns 400 for short password', async () => {
      const res = await request(app).post('/api/auth/register').send({
        email: 'new@test.com', password: 'short', passwordConfirmation: 'short',
      });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /verify-email', () => {
    it('verifies email with valid token', async () => {
      mockUserQueries.findByVerificationToken.mockReturnValue({
        ...mockUser,
        emailVerified: false,
        emailVerificationToken: 'valid-token',
        emailVerificationTokenExpiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      mockUserQueries.markEmailVerified.mockReturnValue({ ...mockUser, emailVerified: true });
      const res = await request(app).post('/api/auth/verify-email').send({ token: 'valid-token' });
      expect(res.status).toBe(200);
      expect(res.body.message).toContain('verified');
    });

    it('returns 400 for invalid token', async () => {
      mockUserQueries.findByVerificationToken.mockReturnValue(null);
      const res = await request(app).post('/api/auth/verify-email').send({ token: 'bad-token' });
      expect(res.status).toBe(400);
    });

    it('returns 400 for missing token', async () => {
      const res = await request(app).post('/api/auth/verify-email').send({});
      expect(res.status).toBe(400);
    });
  });

  describe('PUT /profile/:id', () => {
    const userRow = { id: 2, email: 'user@example.com', password: 'changeme', role: 'user' };

    beforeEach(() => {
      session.user = { id: 2, email: 'user@example.com', role: 'user' };
    });

    it('rejects a request with no session', async () => {
      session.user = null;
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ password: 'attacker-password', currentPassword: 'changeme' });
      expect(res.status).toBe(401);
      expect(run).not.toHaveBeenCalled();
    });

    it("rejects a change to another user's profile, even for an admin", async () => {
      session.user = { id: 1, email: 'admin@example.com', role: 'admin' };
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ password: 'attacker-password', currentPassword: 'changeme' });
      expect(res.status).toBe(403);
      expect(run).not.toHaveBeenCalled();
    });

    const mockProfileDb = async () => {
      const run = vi.fn();
      const mockDb = { prepare: vi.fn(() => ({ run, get: vi.fn(() => userRow) })) };
      const { getDatabase } = await import('../../db');
      vi.mocked(getDatabase).mockReturnValue(mockDb as never);
      return run;
    };

    it('rejects a password change without currentPassword', async () => {
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ password: 'attacker-password' });
      expect(res.status).toBe(400);
      expect(run).not.toHaveBeenCalled();
    });

    it('rejects an email change without currentPassword', async () => {
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ email: 'attacker@example.com' });
      expect(res.status).toBe(400);
      expect(run).not.toHaveBeenCalled();
    });

    it('rejects an empty or non-string currentPassword', async () => {
      const run = await mockProfileDb();
      for (const currentPassword of ['', null, 0, false, ['changeme']]) {
        const res = await request(app).put('/api/auth/profile/2').send({ password: 'attacker-password', currentPassword });
        expect(res.status).toBe(400);
      }
      expect(run).not.toHaveBeenCalled();
    });

    it('rejects a wrong currentPassword', async () => {
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ password: 'attacker-password', currentPassword: 'wrong' });
      expect(res.status).toBe(400);
      expect(run).not.toHaveBeenCalled();
    });

    it('updates the password with the correct currentPassword', async () => {
      const run = await mockProfileDb();
      const res = await request(app).put('/api/auth/profile/2').send({ password: 'new-password-123', currentPassword: 'changeme' });
      expect(res.status).toBe(200);
      expect(run).toHaveBeenCalledTimes(1);
      expect(mockSessions.destroyUserSessions).toHaveBeenCalledWith(2, 'test-session-token');
    });
  });

  describe('DELETE /profile/:id', () => {
    it('rejects a request with no session', async () => {
      const res = await request(app).delete('/api/auth/profile/1');
      expect(res.status).toBe(401);
    });

    it("rejects deleting another user's account", async () => {
      session.user = { id: 2, email: 'user@example.com', role: 'user' };
      const res = await request(app).delete('/api/auth/profile/1');
      expect(res.status).toBe(403);
    });

    it('deletes account', async () => {
      session.user = { id: 1, email: 'test@example.com', role: 'user' };
      const mockDb = { prepare: vi.fn(() => ({ run: vi.fn(() => ({ changes: 1 })) })) };
      const { getDatabase } = await import('../../db');
      vi.mocked(getDatabase).mockReturnValue(mockDb as never);
      const res = await request(app).delete('/api/auth/profile/1');
      expect(res.status).toBe(200);
    });

    it('returns 404 when not found', async () => {
      session.user = { id: 999, email: 'gone@example.com', role: 'user' };
      const mockDb = { prepare: vi.fn(() => ({ run: vi.fn(() => ({ changes: 0 })) })) };
      const { getDatabase } = await import('../../db');
      vi.mocked(getDatabase).mockReturnValue(mockDb as never);
      const res = await request(app).delete('/api/auth/profile/999');
      expect(res.status).toBe(404);
    });
  });

  describe('POST /logout', () => {
    it('ends the current session', async () => {
      session.user = { id: 1, email: 'test@example.com', role: 'user' };
      const res = await request(app).post('/api/auth/logout');
      expect(res.status).toBe(200);
      expect(mockSessions.destroySession).toHaveBeenCalledWith('test-session-token');
    });

    it('rejects a request with no session', async () => {
      const res = await request(app).post('/api/auth/logout');
      expect(res.status).toBe(401);
    });
  });
});
