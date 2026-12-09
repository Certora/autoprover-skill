import { Router } from 'express';
import {
  authenticate,
  createSession,
  currentUser,
  revokeSession,
  SESSION_TTL_MS,
  simulatePasswordCheck,
  verifyPassword,
} from '../auth.js';
import { unauthorized } from '../errors.js';
import { toPublicUser } from '../presenters.js';
import type { Store } from '../store.js';
import { parseCredentials } from '../validation.js';

export function sessionRoutes(store: Store): Router {
  const router = Router();
  const requireAuth = authenticate(store);

  router.post('/auth/login', (req, res) => {
    const { email, password } = parseCredentials(req.body);
    const user = store.findUserByEmail(email);
    if (!user) {
      simulatePasswordCheck(password);
      throw unauthorized('invalid email or password');
    }
    if (!verifyPassword(user, password) || !user.active) {
      throw unauthorized('invalid email or password');
    }

    const token = createSession(store, user.id);
    store.record({ orgId: user.orgId, actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id });
    res.json({ token, expiresInSeconds: SESSION_TTL_MS / 1000, user: toPublicUser(user) });
  });

  router.post('/auth/logout', requireAuth, (req, res) => {
    revokeSession(store, req.auth!.token);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = currentUser(req);
    const org = store.orgs.get(user.orgId);
    res.json({ user: toPublicUser(user), organization: org ? { id: org.id, name: org.name } : null });
  });

  return router;
}
