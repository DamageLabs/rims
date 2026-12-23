import express from 'express';

interface TestUser {
  id: number;
  email: string;
  role: string;
}

// Pass `user` to act as a signed-in user, as requireAuth would set it.
export function createApp(router: express.Router, prefix = '/api', user?: TestUser) {
  const app = express();
  app.use(express.json());
  if (user) {
    app.use((req, _res, next) => {
      req.user = user;
      next();
    });
  }
  app.use(prefix, router);
  return app;
}
