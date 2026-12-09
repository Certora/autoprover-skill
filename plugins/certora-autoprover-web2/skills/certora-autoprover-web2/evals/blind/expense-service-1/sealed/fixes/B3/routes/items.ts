import { Router, type Request } from 'express';
import { assertDraft, assertOwner, loadVisibleReport } from '../access.js';
import { currentUser } from '../auth.js';
import { notFound } from '../errors.js';
import { enforceCategoryLimit } from '../policies.js';
import { newId, now, type ExpenseItem, type Report, type Store } from '../store.js';
import { parseItemPatch, parseNewItem } from '../validation.js';

export function itemRoutes(store: Store): Router {
  const router = Router();

  function ownReport(req: Request<{ id: string }>): Report {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    assertOwner(actor, report);
    return report;
  }

  function findItem(report: Report, itemId: string): ExpenseItem {
    const item = store.items.get(itemId);
    if (!item || item.reportId !== report.id) throw notFound('item not found');
    return item;
  }

  router.post('/reports/:id/items', (req, res) => {
    const report = ownReport(req);
    assertDraft(report);
    const input = parseNewItem(req.body);
    enforceCategoryLimit(store, report.orgId, input.category, input.amountCents);

    const timestamp = now();
    const item: ExpenseItem = { id: newId('itm'), reportId: report.id, ...input, createdAt: timestamp, updatedAt: timestamp };
    store.items.set(item.id, item);
    report.updatedAt = timestamp;
    res.status(201).json(item);
  });

  router.patch('/reports/:id/items/:itemId', (req, res) => {
    const report = ownReport(req);
    assertDraft(report);
    const item = findItem(report, req.params.itemId);
    const patch = parseItemPatch(req.body);
    const next = { ...item, ...patch };
    enforceCategoryLimit(store, report.orgId, next.category, next.amountCents);

    const timestamp = now();
    Object.assign(item, patch, { updatedAt: timestamp });
    report.updatedAt = timestamp;
    res.json(item);
  });

  router.delete('/reports/:id/items/:itemId', (req, res) => {
    const report = ownReport(req);
    assertDraft(report);
    const item = findItem(report, req.params.itemId);

    store.items.delete(item.id);
    report.updatedAt = now();
    res.status(204).end();
  });

  return router;
}
