import { randomUUID } from 'node:crypto';

export type Role = 'employee' | 'manager' | 'finance' | 'admin';
export const ROLES: readonly Role[] = ['employee', 'manager', 'finance', 'admin'];

export type ReportStatus = 'draft' | 'submitted' | 'approved' | 'paid';
export const REPORT_STATUSES: readonly ReportStatus[] = ['draft', 'submitted', 'approved', 'paid'];

export interface Organization {
  id: string;
  name: string;
  createdAt: string;
}

export interface User {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: Role;
  managerId: string | null;
  active: boolean;
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
}

export interface Report {
  id: string;
  orgId: string;
  ownerId: string;
  title: string;
  notes: string;
  status: ReportStatus;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  paidBy: string | null;
  paidAt: string | null;
  paidAmountCents: number | null;
}

export interface ExpenseItem {
  id: string;
  reportId: string;
  description: string;
  category: string;
  amountCents: number;
  incurredOn: string;
  createdAt: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  reportId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface CategoryPolicy {
  orgId: string;
  category: string;
  maxAmountCents: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface Session {
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface AuditEntry {
  id: string;
  orgId: string;
  actorId: string;
  action: string;
  targetType: 'user' | 'report' | 'policy';
  targetId: string;
  at: string;
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function now(): string {
  return new Date().toISOString();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class Store {
  readonly orgs = new Map<string, Organization>();
  readonly users = new Map<string, User>();
  readonly usersByEmail = new Map<string, string>();
  /** Keyed by the SHA-256 of the bearer token; raw tokens are never stored. */
  readonly sessions = new Map<string, Session>();
  readonly reports = new Map<string, Report>();
  readonly items = new Map<string, ExpenseItem>();
  readonly comments = new Map<string, Comment>();
  readonly policies = new Map<string, CategoryPolicy>();
  readonly audit: AuditEntry[] = [];

  addUser(user: User): void {
    this.users.set(user.id, user);
    this.usersByEmail.set(normalizeEmail(user.email), user.id);
  }

  findUserByEmail(email: string): User | undefined {
    const id = this.usersByEmail.get(normalizeEmail(email));
    return id === undefined ? undefined : this.users.get(id);
  }

  usersOf(orgId: string): User[] {
    return [...this.users.values()].filter((u) => u.orgId === orgId);
  }

  itemsOf(reportId: string): ExpenseItem[] {
    return [...this.items.values()].filter((i) => i.reportId === reportId);
  }

  commentsOf(reportId: string): Comment[] {
    return [...this.comments.values()].filter((c) => c.reportId === reportId);
  }

  reportTotal(reportId: string): number {
    return this.itemsOf(reportId).reduce((sum, item) => sum + item.amountCents, 0);
  }

  deleteReport(reportId: string): void {
    for (const item of this.itemsOf(reportId)) this.items.delete(item.id);
    for (const comment of this.commentsOf(reportId)) this.comments.delete(comment.id);
    this.reports.delete(reportId);
  }

  policy(orgId: string, category: string): CategoryPolicy | undefined {
    return this.policies.get(`${orgId}:${category}`);
  }

  setPolicy(policy: CategoryPolicy): void {
    this.policies.set(`${policy.orgId}:${policy.category}`, policy);
  }

  policiesOf(orgId: string): CategoryPolicy[] {
    return [...this.policies.values()]
      .filter((p) => p.orgId === orgId)
      .sort((a, b) => a.category.localeCompare(b.category));
  }

  record(entry: Omit<AuditEntry, 'id' | 'at'>): void {
    this.audit.push({ ...entry, id: newId('aud'), at: now() });
  }
}
