import { Router, Request, Response } from 'express';
import { queryAll, queryOne, update, deleteById } from '../db/index';
import { requireAdmin, destroyUserSessions } from '../middleware/auth';

const router = Router();

interface UserRow {
  id: number;
  email: string;
  password: string;
  role: string;
  signInCount: number;
  lastSignInAt: string | null;
  lastSignInIp: string | null;
  emailVerificationToken?: string | null;
  emailVerificationTokenExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_ROLES = ['user', 'vip', 'admin'];

// Removes the password and the email verification token, which are secrets.
function stripPassword(user: UserRow): Omit<UserRow, 'password' | 'emailVerificationToken' | 'emailVerificationTokenExpiresAt'> {
  const safe: Partial<UserRow> = { ...user };
  delete safe.password;
  delete safe.emailVerificationToken;
  delete safe.emailVerificationTokenExpiresAt;
  return safe as Omit<UserRow, 'password' | 'emailVerificationToken' | 'emailVerificationTokenExpiresAt'>;
}

// GET / — list all users (without passwords), admins only
router.get('/', requireAdmin, (_req: Request, res: Response) => {
  try {
    const users = queryAll<UserRow>('SELECT * FROM users');
    res.json(users.map(stripPassword));
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// GET /:id — get one user (without password), admins or the user themself
router.get('/:id', (req: Request, res: Response) => {
  try {
    if (req.user?.role !== 'admin' && req.user?.id !== Number(req.params.id)) {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const user = queryOne<UserRow>('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json(stripPassword(user));
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// PUT /:id/role — update user role, admins only
router.put('/:id/role', requireAdmin, (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { role } = req.body;

    if (!role) {
      res.status(400).json({ error: 'Role is required' });
      return;
    }

    if (!VALID_ROLES.includes(role)) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }

    const user = update<UserRow>('users', id, { role, updatedAt: new Date().toISOString() });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json(stripPassword(user));
  } catch (error) {
    console.error('Error updating user role:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// DELETE /:id — delete user, admins only
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    destroyUserSessions(id);
    const deleted = deleteById('users', id);
    if (!deleted) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ message: 'User deleted' });
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

export default router;
