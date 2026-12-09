import express, { type ErrorRequestHandler, type Express } from 'express';
import { authenticate } from './auth.js';
import { HttpError } from './errors.js';
import { auditRoutes } from './routes/audit.js';
import { commentRoutes } from './routes/comments.js';
import { itemRoutes } from './routes/items.js';
import { policyRoutes } from './routes/policies.js';
import { reportRoutes } from './routes/reports.js';
import { sessionRoutes } from './routes/session.js';
import { userRoutes } from './routes/users.js';
import { seedStore } from './seed.js';
import { Store } from './store.js';

export interface AppOptions {
  /** Use an existing store instead of a freshly seeded one. */
  store?: Store;
}

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const status = typeof err?.status === 'number' ? err.status : undefined;
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'request body is not valid JSON' });
    return;
  }
  if (status !== undefined && status >= 400 && status < 500) {
    res.status(status).json({ error: err.expose && typeof err.message === 'string' ? err.message : 'bad request' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'internal server error' });
};

export function createApp(options: AppOptions = {}): Express {
  const store = options.store ?? createSeededStore();
  const app = express();

  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use(express.json({ limit: '100kb' }));

  app.use(sessionRoutes(store));
  app.use(authenticate(store));
  app.use(userRoutes(store));
  app.use(reportRoutes(store));
  app.use(itemRoutes(store));
  app.use(commentRoutes(store));
  app.use(policyRoutes(store));
  app.use(auditRoutes(store));

  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });
  app.use(errorHandler);

  return app;
}

export function createSeededStore(): Store {
  const store = new Store();
  seedStore(store);
  return store;
}
