import { Router } from 'express';
import { assertDraft, assertOwner, canViewReport, hasRole, isManagerOf, loadVisibleReport, requireRole } from '../access.js';
import { currentUser } from '../auth.js';
import { badRequest, conflict, forbidden } from '../errors.js';
import { presentReport, presentReportDetail } from '../presenters.js';
import { newId, now, type Report, type Store } from '../store.js';
import { parseNewReport, parseQueryValue, parseRejection, parseReportPatch, parseStatusFilter } from '../validation.js';

export function reportRoutes(store: Store): Router {
  const router = Router();

  router.get('/reports', (req, res) => {
    const actor = currentUser(req);
    const status = parseStatusFilter(req.query.status);
    const ownerId = parseQueryValue(req.query.ownerId, 'ownerId');

    const reports = [...store.reports.values()]
      .filter((r) => canViewReport(store, actor, r))
      .filter((r) => status === undefined || r.status === status)
      .filter((r) => ownerId === undefined || r.ownerId === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => presentReport(store, r));
    res.json({ reports });
  });

  router.post('/reports', (req, res) => {
    const actor = currentUser(req);
    const input = parseNewReport(req.body);
    const timestamp = now();
    const report: Report = {
      id: newId('rpt'),
      orgId: actor.orgId,
      ownerId: actor.id,
      title: input.title,
      notes: input.notes,
      status: 'draft',
      createdAt: timestamp,
      updatedAt: timestamp,
      submittedAt: null,
      approvedBy: null,
      approvedAt: null,
      rejectedBy: null,
      rejectionReason: null,
      paidBy: null,
      paidAt: null,
      paidAmountCents: null,
    };
    store.reports.set(report.id, report);
    res.status(201).json(presentReportDetail(store, report));
  });

  router.get('/reports/:id', (req, res) => {
    const actor = currentUser(req);
    res.json(presentReportDetail(store, loadVisibleReport(store, actor, req.params.id)));
  });

  router.patch('/reports/:id', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    assertOwner(actor, report);
    assertDraft(report);

    const patch = parseReportPatch(req.body);
    if (patch.title !== undefined) report.title = patch.title;
    if (patch.notes !== undefined) report.notes = patch.notes;
    report.updatedAt = now();
    res.json(presentReportDetail(store, report));
  });

  router.delete('/reports/:id', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    assertOwner(actor, report);
    assertDraft(report);

    store.deleteReport(report.id);
    res.status(204).end();
  });

  router.post('/reports/:id/submit', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    assertOwner(actor, report);
    assertDraft(report);
    if (store.itemsOf(report.id).length === 0) throw badRequest('cannot submit a report without items');

    const timestamp = now();
    report.status = 'submitted';
    report.submittedAt = timestamp;
    report.updatedAt = timestamp;
    store.record({ orgId: report.orgId, actorId: actor.id, action: 'report.submit', targetType: 'report', targetId: report.id });
    res.json(presentReportDetail(store, report));
  });

  router.post('/reports/:id/approve', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    if (report.ownerId === actor.id) throw forbidden('you cannot approve your own report');
    if (!hasRole(actor, 'admin') && !isManagerOf(store, actor, report.ownerId)) {
      throw forbidden("only the submitter's manager or an admin can approve this report");
    }
    if (report.status !== 'submitted') throw conflict(`report is ${report.status}; only submitted reports can be approved`);

    const timestamp = now();
    report.status = 'approved';
    report.approvedBy = actor.id;
    report.approvedAt = timestamp;
    report.rejectedBy = null;
    report.rejectionReason = null;
    report.updatedAt = timestamp;
    store.record({ orgId: report.orgId, actorId: actor.id, action: 'report.approve', targetType: 'report', targetId: report.id });
    res.json(presentReportDetail(store, report));
  });

  router.post('/reports/:id/reject', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    if (report.ownerId === actor.id) throw forbidden('you cannot reject your own report');

    if (report.status === 'submitted') {
      if (!hasRole(actor, 'admin') && !isManagerOf(store, actor, report.ownerId)) {
        throw forbidden("only the submitter's manager or an admin can reject a submitted report");
      }
    } else if (report.status === 'approved') {
      if (!hasRole(actor, 'finance', 'admin')) throw forbidden('only finance or an admin can reject an approved report');
    } else {
      throw conflict(`report is ${report.status}; only submitted or approved reports can be rejected`);
    }
    const reason = parseRejection(req.body);

    report.status = 'draft';
    report.submittedAt = null;
    report.approvedBy = null;
    report.approvedAt = null;
    report.rejectedBy = actor.id;
    report.rejectionReason = reason;
    report.updatedAt = now();
    store.record({ orgId: report.orgId, actorId: actor.id, action: 'report.reject', targetType: 'report', targetId: report.id });
    res.json(presentReportDetail(store, report));
  });

  router.post('/reports/:id/pay', (req, res) => {
    const actor = currentUser(req);
    requireRole(actor, 'finance');
    const report = loadVisibleReport(store, actor, req.params.id);
    if (report.status !== 'approved') throw conflict(`report is ${report.status}; only approved reports can be paid`);
    if (report.ownerId === actor.id) throw forbidden('you cannot pay your own report');
    if (report.approvedBy === actor.id) throw forbidden('you cannot pay a report you approved');

    const timestamp = now();
    report.status = 'paid';
    report.paidBy = actor.id;
    report.paidAt = timestamp;
    report.paidAmountCents = store.reportTotal(report.id);
    report.updatedAt = timestamp;
    store.record({ orgId: report.orgId, actorId: actor.id, action: 'report.pay', targetType: 'report', targetId: report.id });
    res.json(presentReportDetail(store, report));
  });

  return router;
}
