import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { unauthorized } from './errors.js';
import type { Store, User } from './store.js';

export interface AuthContext {
  user: User;
  token: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const SCRYPT_KEYLEN = 32;
const SCRYPT_OPTIONS = { N: 1 << 14 };
const TOKEN_PATTERN = /^Bearer ([0-9a-f]{64})$/;

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS).toString('hex');
  return { hash, salt };
}

export function verifyPassword(user: User, password: string): boolean {
  const expected = Buffer.from(user.passwordHash, 'hex');
  const actual = scryptSync(password, user.passwordSalt, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Burns the same CPU as a real verification so unknown emails are not faster to reject. */
export function simulatePasswordCheck(password: string): void {
  scryptSync(password, 'unknown-user-salt', SCRYPT_KEYLEN, SCRYPT_OPTIONS);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(store: Store, userId: string): string {
  const token = randomBytes(32).toString('hex');
  const createdAt = Date.now();
  store.sessions.set(hashToken(token), { userId, createdAt, expiresAt: createdAt + SESSION_TTL_MS });
  return token;
}

export function revokeSession(store: Store, token: string): void {
  store.sessions.delete(hashToken(token));
}

export function revokeUserSessions(store: Store, userId: string): void {
  for (const [key, session] of store.sessions) {
    if (session.userId === userId) store.sessions.delete(key);
  }
}

export function authenticate(store: Store): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const match = TOKEN_PATTERN.exec(req.get('authorization') ?? '');
    if (!match) return next(unauthorized());

    const token = match[1];
    const key = hashToken(token);
    const session = store.sessions.get(key);
    if (!session) return next(unauthorized());
    if (session.expiresAt <= Date.now()) {
      store.sessions.delete(key);
      return next(unauthorized('session expired'));
    }

    const user = store.users.get(session.userId);
    if (!user || !user.active) return next(unauthorized());

    req.auth = { user, token };
    next();
  };
}

export function currentUser(req: Request): User {
  if (!req.auth) throw unauthorized();
  return req.auth.user;
}
