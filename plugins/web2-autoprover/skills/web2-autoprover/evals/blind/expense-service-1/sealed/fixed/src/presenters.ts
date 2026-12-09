import type { ExpenseItem, Report, Role, Store, User } from './store.js';

export interface PublicUser {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: Role;
  managerId: string | null;
  active: boolean;
  createdAt: string;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    orgId: user.orgId,
    email: user.email,
    name: user.name,
    role: user.role,
    managerId: user.managerId,
    active: user.active,
    createdAt: user.createdAt,
  };
}

export interface ReportSummary extends Report {
  totalCents: number;
  itemCount: number;
}

export function presentReport(store: Store, report: Report): ReportSummary {
  const items = store.itemsOf(report.id);
  return {
    ...report,
    totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
    itemCount: items.length,
  };
}

export interface ReportDetail extends ReportSummary {
  owner: PublicUser | null;
  items: ExpenseItem[];
}

export function presentReportDetail(store: Store, report: Report): ReportDetail {
  const owner = store.users.get(report.ownerId);
  return {
    ...presentReport(store, report),
    owner: owner ? toPublicUser(owner) : null,
    items: store.itemsOf(report.id),
  };
}
