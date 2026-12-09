import { Router } from 'express';
import { requireRole } from '../access.js';
import { currentUser } from '../auth.js';
import { badRequest } from '../errors.js';
import type { Store } from '../store.js';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function parseLimit(value: unknown): number {
  if (value === undefined) return DEFAULT_LIMIT;
  const limit = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw badRequest(`limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  return limit;
}

export function auditRoutes(store: Store): Router {
  const router = Router();

  router.get('/audit', (req, res) => {
    const actor = currentUser(req);
    requireRole(actor, 'admin', 'finance');
    const limit = parseLimit(req.query.limit);

    const entries = store.audit
      .filter((entry) => entry.orgId === actor.orgId)
      .slice(-limit)
      .reverse();
    res.json({ entries });
  });

  return router;
}
