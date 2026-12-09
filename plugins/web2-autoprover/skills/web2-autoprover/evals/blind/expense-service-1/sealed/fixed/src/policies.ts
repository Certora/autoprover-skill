import { badRequest } from './errors.js';
import { now, type CategoryPolicy, type Store, type User } from './store.js';

export function upsertPolicy(store: Store, actor: User, category: string, maxAmountCents: number): CategoryPolicy {
  const policy: CategoryPolicy = {
    orgId: actor.orgId,
    category,
    maxAmountCents,
    updatedBy: actor.id,
    updatedAt: now(),
  };
  store.setPolicy(policy);
  store.record({
    orgId: actor.orgId,
    actorId: actor.id,
    action: 'policy.update',
    targetType: 'policy',
    targetId: category,
  });
  return policy;
}

export function enforceCategoryLimit(store: Store, orgId: string, category: string, amountCents: number): void {
  const policy = store.policy(orgId, category);
  if (!policy) throw badRequest(`unknown expense category: ${category}`);
  if (amountCents > policy.maxAmountCents) {
    throw badRequest(`amount exceeds the ${category} limit of ${policy.maxAmountCents} cents`);
  }
}
