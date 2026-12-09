import { hashPassword } from './auth.js';
import type { ExpenseItem, Report, Role, Store } from './store.js';

/**
 * Development and test fixture data. Every store created by createApp() starts
 * from this state. Passwords are for local use only.
 */

interface SeedUser {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: Role;
  managerId: string | null;
  password: string;
}

const SEED_TIME = '2026-10-01T09:00:00.000Z';

export const SEED_ORGS = [
  { id: 'org_acme', name: 'Acme Logistics' },
  { id: 'org_globex', name: 'Globex Retail' },
];

export const SEED_USERS: SeedUser[] = [
  { id: 'usr_acme_alice', orgId: 'org_acme', email: 'alice@acme.test', name: 'Alice Moreno', role: 'admin', managerId: null, password: 'alice-expenses-pw' },
  { id: 'usr_acme_mark', orgId: 'org_acme', email: 'mark@acme.test', name: 'Mark Chen', role: 'manager', managerId: 'usr_acme_alice', password: 'mark-expenses-pw' },
  { id: 'usr_acme_maria', orgId: 'org_acme', email: 'maria@acme.test', name: 'Maria Lopez', role: 'manager', managerId: 'usr_acme_alice', password: 'maria-expenses-pw' },
  { id: 'usr_acme_erin', orgId: 'org_acme', email: 'erin@acme.test', name: 'Erin Walsh', role: 'employee', managerId: 'usr_acme_mark', password: 'erin-expenses-pw' },
  { id: 'usr_acme_evan', orgId: 'org_acme', email: 'evan@acme.test', name: 'Evan Brooks', role: 'employee', managerId: 'usr_acme_maria', password: 'evan-expenses-pw' },
  { id: 'usr_acme_fiona', orgId: 'org_acme', email: 'fiona@acme.test', name: 'Fiona Park', role: 'finance', managerId: 'usr_acme_alice', password: 'fiona-expenses-pw' },
  { id: 'usr_acme_frank', orgId: 'org_acme', email: 'frank@acme.test', name: 'Frank Ito', role: 'finance', managerId: 'usr_acme_alice', password: 'frank-expenses-pw' },
  { id: 'usr_globex_gary', orgId: 'org_globex', email: 'gary@globex.test', name: 'Gary Novak', role: 'admin', managerId: null, password: 'gary-expenses-pw' },
  { id: 'usr_globex_gina', orgId: 'org_globex', email: 'gina@globex.test', name: 'Gina Rossi', role: 'manager', managerId: 'usr_globex_gary', password: 'gina-expenses-pw' },
  { id: 'usr_globex_gus', orgId: 'org_globex', email: 'gus@globex.test', name: 'Gus Patel', role: 'employee', managerId: 'usr_globex_gina', password: 'gus-expenses-pw' },
  { id: 'usr_globex_gwen', orgId: 'org_globex', email: 'gwen@globex.test', name: 'Gwen Adler', role: 'finance', managerId: 'usr_globex_gary', password: 'gwen-expenses-pw' },
];

const SEED_POLICIES: Array<{ orgId: string; category: string; maxAmountCents: number }> = [
  { orgId: 'org_acme', category: 'travel', maxAmountCents: 250_000 },
  { orgId: 'org_acme', category: 'lodging', maxAmountCents: 40_000 },
  { orgId: 'org_acme', category: 'meals', maxAmountCents: 7_500 },
  { orgId: 'org_acme', category: 'software', maxAmountCents: 20_000 },
  { orgId: 'org_acme', category: 'office-supplies', maxAmountCents: 15_000 },
  { orgId: 'org_globex', category: 'travel', maxAmountCents: 300_000 },
  { orgId: 'org_globex', category: 'meals', maxAmountCents: 10_000 },
  { orgId: 'org_globex', category: 'equipment', maxAmountCents: 150_000 },
];

function seedReport(fields: Partial<Report> & Pick<Report, 'id' | 'orgId' | 'ownerId' | 'title' | 'status'>): Report {
  return {
    notes: '',
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
    submittedAt: null,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectionReason: null,
    paidBy: null,
    paidAt: null,
    paidAmountCents: null,
    ...fields,
  };
}

function seedItem(fields: Omit<ExpenseItem, 'createdAt' | 'updatedAt'>): ExpenseItem {
  return { ...fields, createdAt: SEED_TIME, updatedAt: SEED_TIME };
}

const SEED_REPORTS: Report[] = [
  seedReport({
    id: 'rpt_acme_denver',
    orgId: 'org_acme',
    ownerId: 'usr_acme_erin',
    title: 'Customer visit - Denver',
    notes: 'Quarterly review with the Denver distribution center.',
    status: 'submitted',
    submittedAt: '2026-10-06T15:12:00.000Z',
  }),
  seedReport({
    id: 'rpt_acme_offsite',
    orgId: 'org_acme',
    ownerId: 'usr_acme_evan',
    title: 'Team offsite supplies',
    status: 'draft',
  }),
  seedReport({
    id: 'rpt_acme_conference',
    orgId: 'org_acme',
    ownerId: 'usr_acme_mark',
    title: 'LogiCon registration',
    status: 'approved',
    submittedAt: '2026-10-02T10:00:00.000Z',
    approvedBy: 'usr_acme_alice',
    approvedAt: '2026-10-03T08:30:00.000Z',
  }),
  seedReport({
    id: 'rpt_globex_opening',
    orgId: 'org_globex',
    ownerId: 'usr_globex_gus',
    title: 'Store opening - Austin',
    status: 'approved',
    submittedAt: '2026-10-04T12:00:00.000Z',
    approvedBy: 'usr_globex_gina',
    approvedAt: '2026-10-05T09:45:00.000Z',
  }),
  seedReport({
    id: 'rpt_globex_fixtures',
    orgId: 'org_globex',
    ownerId: 'usr_globex_gina',
    title: 'Display fixtures',
    status: 'draft',
  }),
];

const SEED_ITEMS: ExpenseItem[] = [
  seedItem({ id: 'itm_acme_denver_flight', reportId: 'rpt_acme_denver', description: 'Round-trip flight SFO-DEN', category: 'travel', amountCents: 38_900, incurredOn: '2026-10-02' }),
  seedItem({ id: 'itm_acme_denver_dinner', reportId: 'rpt_acme_denver', description: 'Client dinner', category: 'meals', amountCents: 4_250, incurredOn: '2026-10-03' }),
  seedItem({ id: 'itm_acme_offsite_paper', reportId: 'rpt_acme_offsite', description: 'Flip charts and markers', category: 'office-supplies', amountCents: 8_999, incurredOn: '2026-10-08' }),
  seedItem({ id: 'itm_acme_conference_pass', reportId: 'rpt_acme_conference', description: 'Conference pass', category: 'travel', amountCents: 120_000, incurredOn: '2026-09-28' }),
  seedItem({ id: 'itm_globex_opening_flight', reportId: 'rpt_globex_opening', description: 'Flight to Austin', category: 'travel', amountCents: 54_000, incurredOn: '2026-10-01' }),
  seedItem({ id: 'itm_globex_opening_lunch', reportId: 'rpt_globex_opening', description: 'Staff lunch', category: 'meals', amountCents: 6_000, incurredOn: '2026-10-02' }),
  seedItem({ id: 'itm_globex_fixtures_rack', reportId: 'rpt_globex_fixtures', description: 'Shelving rack', category: 'equipment', amountCents: 42_500, incurredOn: '2026-10-07' }),
];

const SEED_COMMENTS = [
  { id: 'cmt_acme_denver_1', reportId: 'rpt_acme_denver', authorId: 'usr_acme_erin', body: 'Receipts are in the shared travel folder.', createdAt: '2026-10-06T15:13:00.000Z' },
  { id: 'cmt_acme_denver_2', reportId: 'rpt_acme_denver', authorId: 'usr_acme_mark', body: 'Looks fine, will review after the quarter close.', createdAt: '2026-10-07T09:02:00.000Z' },
  { id: 'cmt_globex_opening_1', reportId: 'rpt_globex_opening', authorId: 'usr_globex_gina', body: 'Approved. Please pay with the October batch.', createdAt: '2026-10-05T09:46:00.000Z' },
];

// Password hashing is deliberately slow, so seed credentials are hashed once per process.
let seedCredentials: Map<string, { hash: string; salt: string }> | undefined;

function credentialsFor(userId: string, password: string): { hash: string; salt: string } {
  seedCredentials ??= new Map();
  let credentials = seedCredentials.get(userId);
  if (!credentials) {
    credentials = hashPassword(password);
    seedCredentials.set(userId, credentials);
  }
  return credentials;
}

export function seedStore(store: Store): void {
  for (const org of SEED_ORGS) store.orgs.set(org.id, { ...org, createdAt: SEED_TIME });

  for (const seed of SEED_USERS) {
    const { hash, salt } = credentialsFor(seed.id, seed.password);
    store.addUser({
      id: seed.id,
      orgId: seed.orgId,
      email: seed.email,
      name: seed.name,
      role: seed.role,
      managerId: seed.managerId,
      active: true,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: SEED_TIME,
    });
  }

  for (const policy of SEED_POLICIES) {
    store.setPolicy({ ...policy, updatedBy: null, updatedAt: SEED_TIME });
  }

  for (const report of SEED_REPORTS) store.reports.set(report.id, { ...report });
  for (const item of SEED_ITEMS) store.items.set(item.id, { ...item });
  for (const comment of SEED_COMMENTS) store.comments.set(comment.id, { ...comment });
}
