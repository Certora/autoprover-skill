import { conflict, forbidden, notFound } from './errors.js';
import type { Report, Role, Store, User } from './store.js';

export function hasRole(user: User, ...roles: Role[]): boolean {
  return roles.includes(user.role);
}

export function requireRole(user: User, ...roles: Role[]): void {
  if (!hasRole(user, ...roles)) throw forbidden(`requires role: ${roles.join(' or ')}`);
}

export function isManagerOf(store: Store, user: User, ownerId: string): boolean {
  const owner = store.users.get(ownerId);
  return owner !== undefined && owner.managerId === user.id;
}

export function canViewReport(store: Store, user: User, report: Report): boolean {
  if (report.orgId !== user.orgId) return false;
  if (report.ownerId === user.id) return true;
  if (hasRole(user, 'finance', 'admin')) return true;
  return isManagerOf(store, user, report.ownerId);
}

export function loadVisibleReport(store: Store, user: User, reportId: string): Report {
  const report = store.reports.get(reportId);
  if (!report || !canViewReport(store, user, report)) throw notFound('report not found');
  return report;
}

export function assertOwner(user: User, report: Report): void {
  if (report.ownerId !== user.id) throw forbidden('only the owner can modify this report');
}

export function assertDraft(report: Report): void {
  if (report.status !== 'draft') throw conflict(`report is ${report.status}; only drafts can be modified`);
}

export function findUserInOrg(store: Store, orgId: string, userId: string): User {
  const user = store.users.get(userId);
  if (!user || user.orgId !== orgId) throw notFound('user not found');
  return user;
}
