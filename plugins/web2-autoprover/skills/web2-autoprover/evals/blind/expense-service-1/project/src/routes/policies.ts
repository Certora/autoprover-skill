import { Router } from 'express';
import { requireRole } from '../access.js';
import { currentUser } from '../auth.js';
import { upsertPolicy } from '../policies.js';
import type { Store } from '../store.js';
import { asObject, parseAmount, parseCategory } from '../validation.js';

export function policyRoutes(store: Store): Router {
  const router = Router();

  router.get('/policies', (req, res) => {
    const actor = currentUser(req);
    res.json({ policies: store.policiesOf(actor.orgId) });
  });

  router.put('/policies/:category', (req, res) => {
    const actor = currentUser(req);
    requireRole(actor, 'admin');
    const category = parseCategory(req.params.category);
    const maxAmountCents = parseAmount(asObject(req.body).maxAmountCents, 'maxAmountCents');
    const existed = store.policy(actor.orgId, category) !== undefined;

    const policy = upsertPolicy(store, actor, category, maxAmountCents);
    res.status(existed ? 200 : 201).json(policy);
  });

  return router;
}
