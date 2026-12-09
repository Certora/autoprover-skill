import { badRequest } from './errors.js';
import { normalizeEmail, REPORT_STATUSES, ROLES, type ReportStatus, type Role } from './store.js';

export type Body = Record<string, unknown>;

export const MAX_AMOUNT_CENTS = 100_000_000;

const CATEGORY_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Length {
  min: number;
  max: number;
}

export function asObject(body: unknown): Body {
  if (body === undefined) return {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw badRequest('request body must be a JSON object');
  }
  return body as Body;
}

function optionalText(body: Body, key: string, length: Length): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw badRequest(`${key} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length < length.min || trimmed.length > length.max) {
    throw badRequest(`${key} must be between ${length.min} and ${length.max} characters`);
  }
  return trimmed;
}

function requiredText(body: Body, key: string, length: Length): string {
  const value = optionalText(body, key, length);
  if (value === undefined) throw badRequest(`${key} is required`);
  return value;
}

export function parseAmount(value: unknown, key = 'amountCents'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_AMOUNT_CENTS) {
    throw badRequest(`${key} must be a positive integer number of cents, at most ${MAX_AMOUNT_CENTS}`);
  }
  return value;
}

export function parseCategory(value: unknown): string {
  if (typeof value !== 'string' || !CATEGORY_PATTERN.test(value)) {
    throw badRequest('category must be a lowercase slug of 2 to 32 characters');
  }
  return value;
}

export function parseDate(value: unknown, key: string): string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw badRequest(`${key} must be a date in YYYY-MM-DD format`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw badRequest(`${key} is not a valid calendar date`);
  }
  return value;
}

export function parseRole(value: unknown): Role {
  if (typeof value !== 'string' || !(ROLES as readonly string[]).includes(value)) {
    throw badRequest(`role must be one of ${ROLES.join(', ')}`);
  }
  return value as Role;
}

export function parseStatusFilter(value: unknown): ReportStatus | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !(REPORT_STATUSES as readonly string[]).includes(value)) {
    throw badRequest(`status must be one of ${REPORT_STATUSES.join(', ')}`);
  }
  return value as ReportStatus;
}

export function parseQueryValue(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) throw badRequest(`${key} must be a single non-empty value`);
  return value;
}

function parseManagerId(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0) throw badRequest('managerId must be a user id or null');
  return value;
}

export interface ReportInput {
  title: string;
  notes: string;
}

export function parseNewReport(raw: unknown): ReportInput {
  const body = asObject(raw);
  return {
    title: requiredText(body, 'title', { min: 1, max: 120 }),
    notes: optionalText(body, 'notes', { min: 0, max: 2000 }) ?? '',
  };
}

export function parseReportPatch(raw: unknown): Partial<ReportInput> {
  const body = asObject(raw);
  const patch: Partial<ReportInput> = {};
  const title = optionalText(body, 'title', { min: 1, max: 120 });
  const notes = optionalText(body, 'notes', { min: 0, max: 2000 });
  if (title !== undefined) patch.title = title;
  if (notes !== undefined) patch.notes = notes;
  return patch;
}

export interface ItemInput {
  description: string;
  category: string;
  amountCents: number;
  incurredOn: string;
}

export function parseNewItem(raw: unknown): ItemInput {
  const body = asObject(raw);
  return {
    description: requiredText(body, 'description', { min: 1, max: 200 }),
    category: parseCategory(body.category),
    amountCents: parseAmount(body.amountCents),
    incurredOn: parseDate(body.incurredOn, 'incurredOn'),
  };
}

export function parseItemPatch(raw: unknown): Partial<ItemInput> {
  const body = asObject(raw);
  const patch: Partial<ItemInput> = {};
  const description = optionalText(body, 'description', { min: 1, max: 200 });
  if (description !== undefined) patch.description = description;
  if (body.category !== undefined) patch.category = parseCategory(body.category);
  if (body.amountCents !== undefined) patch.amountCents = parseAmount(body.amountCents);
  if (body.incurredOn !== undefined) patch.incurredOn = parseDate(body.incurredOn, 'incurredOn');
  return patch;
}

export interface NewUserInput {
  email: string;
  name: string;
  password: string;
  role: Role;
  managerId: string | null;
}

export function parseNewUser(raw: unknown): NewUserInput {
  const body = asObject(raw);
  const email = requiredText(body, 'email', { min: 3, max: 254 });
  if (!EMAIL_PATTERN.test(email)) throw badRequest('email is not a valid address');
  if (typeof body.password !== 'string' || body.password.length < 10 || body.password.length > 200) {
    throw badRequest('password must be between 10 and 200 characters');
  }
  return {
    email: normalizeEmail(email),
    name: requiredText(body, 'name', { min: 1, max: 80 }),
    password: body.password,
    role: parseRole(body.role),
    managerId: body.managerId === undefined ? null : parseManagerId(body.managerId),
  };
}

export interface UserPatch {
  name?: string;
  role?: Role;
  managerId?: string | null;
}

export function parseUserPatch(raw: unknown): UserPatch {
  const body = asObject(raw);
  const patch: UserPatch = {};
  const name = optionalText(body, 'name', { min: 1, max: 80 });
  if (name !== undefined) patch.name = name;
  if (body.role !== undefined) patch.role = parseRole(body.role);
  if (body.managerId !== undefined) patch.managerId = parseManagerId(body.managerId);
  return patch;
}

export function parseRejection(raw: unknown): string {
  return requiredText(asObject(raw), 'reason', { min: 1, max: 500 });
}

export function parseCommentBody(raw: unknown): string {
  return requiredText(asObject(raw), 'body', { min: 1, max: 2000 });
}

export function parseCredentials(raw: unknown): { email: string; password: string } {
  const body = asObject(raw);
  if (typeof body.email !== 'string' || typeof body.password !== 'string' || !body.email || !body.password) {
    throw badRequest('email and password are required');
  }
  return { email: body.email, password: body.password };
}
