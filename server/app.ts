import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth';
import itemRoutes from './routes/items';
import inventoryTypeRoutes from './routes/inventoryTypes';
import categoryRoutes from './routes/categories';
import stockHistoryRoutes from './routes/stockHistory';
import costHistoryRoutes from './routes/costHistory';
import templateRoutes from './routes/templates';
import bomRoutes from './routes/boms';
import userRoutes from './routes/users';
import { requireAuth, requireAdminForWrites } from './middleware/auth';

export function createApp(): express.Express {
  const app = express();

  // Middleware
  app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  }));
  app.use(express.json({ limit: '10mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Auth routes are public where they must be (login, register, email
  // verification) and check the session themselves everywhere else.
  app.use('/api/auth', authRoutes);

  // Every other route needs a signed-in user.
  app.use('/api/items', requireAuth, itemRoutes);
  app.use('/api/stock-history', requireAuth, stockHistoryRoutes);
  app.use('/api/cost-history', requireAuth, costHistoryRoutes);
  app.use('/api/templates', requireAuth, templateRoutes);
  app.use('/api/boms', requireAuth, bomRoutes);

  // Settings data: anyone signed in can read, only admins can change.
  app.use('/api/inventory-types', requireAuth, requireAdminForWrites, inventoryTypeRoutes);
  app.use('/api/categories', requireAuth, requireAdminForWrites, categoryRoutes);

  // User management applies its own admin and self checks per route.
  app.use('/api/users', requireAuth, userRoutes);

  return app;
}
