// @vitest-environment node
// End-to-end checks of the API's identity rules against a real in-memory database.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:';
});

import { createApp } from '../app';
import { seedDatabase } from '../db/seed';
import { getDatabase } from '../db/index';

// One server bound to loopback for the whole file, rather than a new
// wildcard-bound server per request.
const app = createApp().listen(0, '127.0.0.1');

afterAll(() => {
  app.close();
});

async function login(email: string, password = 'changeme'): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('API identity checks', () => {
  let adminToken: string;
  let userToken: string;

  beforeAll(async () => {
    seedDatabase(); // admin@example.com is id 1, user@example.com is id 2
    adminToken = await login('admin@example.com');
    userToken = await login('user@example.com');
  });

  describe('without a session', () => {
    const protectedRoutes: Array<['get' | 'post' | 'put' | 'delete', string]> = [
      ['get', '/api/items'],
      ['post', '/api/items'],
      ['delete', '/api/items/1'],
      ['post', '/api/items/bulk-delete'],
      ['get', '/api/inventory-types'],
      ['post', '/api/inventory-types'],
      ['get', '/api/categories'],
      ['post', '/api/categories'],
      ['get', '/api/stock-history'],
      ['delete', '/api/stock-history'],
      ['get', '/api/cost-history/item/1'],
      ['delete', '/api/cost-history/item/1'],
      ['get', '/api/templates'],
      ['post', '/api/templates'],
      ['get', '/api/boms'],
      ['post', '/api/boms'],
      ['get', '/api/users'],
      ['get', '/api/users/1'],
      ['put', '/api/users/2/role'],
      ['delete', '/api/users/2'],
      ['put', '/api/auth/profile/2'],
      ['delete', '/api/auth/profile/2'],
      ['post', '/api/auth/logout'],
    ];

    it.each(protectedRoutes)('%s %s returns 401', async (method, path) => {
      const res = await request(app)[method](path).send({});
      expect(res.status).toBe(401);
    });

    it('rejects a made-up token', async () => {
      const res = await request(app).get('/api/items').set(bearer('not-a-real-token'));
      expect(res.status).toBe(401);
    });

    it('leaves the health check open', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
    });

    it('cannot delete an account', async () => {
      await request(app).delete('/api/auth/profile/2');
      const row = getDatabase().prepare('SELECT id FROM users WHERE id = 2').get();
      expect(row).toBeDefined();
    });
  });

  describe('as a signed-in user', () => {
    it('can read inventory data', async () => {
      for (const path of ['/api/items', '/api/inventory-types', '/api/categories', '/api/boms', '/api/templates']) {
        const res = await request(app).get(path).set(bearer(userToken));
        expect(res.status).toBe(200);
      }
    });

    it('cannot change categories or inventory types', async () => {
      const category = await request(app).post('/api/categories').set(bearer(userToken)).send({ name: 'Nope' });
      const type = await request(app).post('/api/inventory-types').set(bearer(userToken)).send({ name: 'Nope' });
      expect(category.status).toBe(403);
      expect(type.status).toBe(403);
    });

    it('cannot manage users', async () => {
      expect((await request(app).get('/api/users').set(bearer(userToken))).status).toBe(403);
      expect((await request(app).get('/api/users/1').set(bearer(userToken))).status).toBe(403);
      expect((await request(app).put('/api/users/2/role').set(bearer(userToken)).send({ role: 'admin' })).status).toBe(403);
      expect((await request(app).delete('/api/users/1').set(bearer(userToken))).status).toBe(403);
    });

    it('can read their own user record', async () => {
      const res = await request(app).get('/api/users/2').set(bearer(userToken));
      expect(res.status).toBe(200);
      expect(res.body.email).toBe('user@example.com');
      expect(res.body).not.toHaveProperty('password');
    });

    it("cannot change or delete another user's profile", async () => {
      const put = await request(app).put('/api/auth/profile/1').set(bearer(userToken))
        .send({ password: 'attacker-password', currentPassword: 'changeme' });
      const del = await request(app).delete('/api/auth/profile/1').set(bearer(userToken));
      expect(put.status).toBe(403);
      expect(del.status).toBe(403);
      await login('admin@example.com'); // admin's password is unchanged
    });
  });

  describe('as an admin', () => {
    it('can manage users and settings', async () => {
      expect((await request(app).get('/api/users').set(bearer(adminToken))).status).toBe(200);
      const category = await request(app).post('/api/categories').set(bearer(adminToken))
        .send({ name: 'Session Test Category', sortOrder: 99, inventoryTypeId: 1 });
      expect(category.status).toBe(201);
    });

    it("cannot change another user's password through the profile route", async () => {
      const res = await request(app).put('/api/auth/profile/2').set(bearer(adminToken))
        .send({ password: 'attacker-password', currentPassword: 'changeme' });
      expect(res.status).toBe(403);
    });
  });

  describe('session lifetime', () => {
    it('stops working after logout', async () => {
      const token = await login('user@example.com');
      expect((await request(app).post('/api/auth/logout').set(bearer(token))).status).toBe(200);
      expect((await request(app).get('/api/items').set(bearer(token))).status).toBe(401);
    });

    it('stops working once expired', async () => {
      const token = await login('user@example.com');
      getDatabase().prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE created_at = (SELECT MAX(created_at) FROM sessions)").run();
      const res = await request(app).get('/api/items').set(bearer(token));
      // The newest session is the one just created; older ones are untouched.
      expect(res.status).toBe(401);
      expect((await request(app).get('/api/items').set(bearer(userToken))).status).toBe(200);
    });

    it('does not store the token itself', async () => {
      const token = await login('user@example.com');
      const row = getDatabase().prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(token);
      expect(row).toBeUndefined();
    });

    it('signs out other sessions when the password changes', async () => {
      const other = await login('user@example.com');
      const current = await login('user@example.com');
      const res = await request(app).put('/api/auth/profile/2').set(bearer(current))
        .send({ password: 'new-password-123', currentPassword: 'changeme' });
      expect(res.status).toBe(200);
      expect((await request(app).get('/api/items').set(bearer(current))).status).toBe(200);
      expect((await request(app).get('/api/items').set(bearer(other))).status).toBe(401);
      userToken = current;
    });

    it('ends when the account is deleted', async () => {
      const res = await request(app).delete('/api/auth/profile/2').set(bearer(userToken));
      expect(res.status).toBe(200);
      expect((await request(app).get('/api/items').set(bearer(userToken))).status).toBe(401);
    });
  });
});
