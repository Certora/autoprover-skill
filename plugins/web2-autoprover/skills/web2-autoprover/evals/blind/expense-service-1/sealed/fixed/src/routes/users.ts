import { Router } from 'express';
import { findUserInOrg, hasRole, requireRole } from '../access.js';
import { currentUser, hashPassword, revokeUserSessions } from '../auth.js';
import { badRequest, conflict, forbidden } from '../errors.js';
import { toPublicUser } from '../presenters.js';
import { newId, now, type Store, type User } from '../store.js';
import { parseNewUser, parseQueryValue, parseRole, parseUserPatch } from '../validation.js';

function assertValidManager(store: Store, orgId: string, managerId: string, subjectId?: string): void {
  if (managerId === subjectId) throw badRequest('a user cannot be their own manager');
  const manager = store.users.get(managerId);
  if (!manager || manager.orgId !== orgId) throw badRequest('managerId does not refer to a user in this organization');
  if (!manager.active) throw badRequest('manager is deactivated');
  if (!hasRole(manager, 'manager', 'admin')) throw badRequest('manager must have the manager or admin role');
}

export function userRoutes(store: Store): Router {
  const router = Router();

  router.get('/users', (req, res) => {
    const actor = currentUser(req);
    const email = parseQueryValue(req.query.email, 'email');
    const role = req.query.role === undefined ? undefined : parseRole(req.query.role);

    let candidates: User[];
    if (email !== undefined) {
      const match = store.findUserByEmail(email);
      candidates = match && match.orgId === actor.orgId ? [match] : [];
    } else {
      candidates = store.usersOf(actor.orgId);
    }

    const users = candidates
      .filter((u) => role === undefined || u.role === role)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(toPublicUser);
    res.json({ users });
  });

  router.get('/users/:id', (req, res) => {
    const actor = currentUser(req);
    res.json(toPublicUser(findUserInOrg(store, actor.orgId, req.params.id)));
  });

  router.post('/users', (req, res) => {
    const actor = currentUser(req);
    requireRole(actor, 'admin');
    const input = parseNewUser(req.body);
    if (store.findUserByEmail(input.email)) throw conflict('email is already in use');
    if (input.managerId !== null) assertValidManager(store, actor.orgId, input.managerId);

    const { hash, salt } = hashPassword(input.password);
    const user: User = {
      id: newId('usr'),
      orgId: actor.orgId,
      email: input.email,
      name: input.name,
      role: input.role,
      managerId: input.managerId,
      active: true,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: now(),
    };
    store.addUser(user);
    store.record({ orgId: actor.orgId, actorId: actor.id, action: 'user.create', targetType: 'user', targetId: user.id });
    res.status(201).json(toPublicUser(user));
  });

  router.patch('/users/:id', (req, res) => {
    const actor = currentUser(req);
    const target = findUserInOrg(store, actor.orgId, req.params.id);
    const isAdmin = hasRole(actor, 'admin');
    if (!isAdmin && target.id !== actor.id) throw forbidden('you can only update your own profile');

    const patch = parseUserPatch(req.body);
    if (patch.role !== undefined) {
      if (!isAdmin) throw forbidden('only admins can change roles');
      if (target.id === actor.id) throw forbidden('admins cannot change their own role');
    }
    if (patch.managerId !== undefined) {
      if (!isAdmin) throw forbidden('only admins can change managers');
      if (patch.managerId !== null) assertValidManager(store, actor.orgId, patch.managerId, target.id);
    }

    if (patch.name !== undefined) target.name = patch.name;
    if (patch.role !== undefined) target.role = patch.role;
    if (patch.managerId !== undefined) target.managerId = patch.managerId;
    store.record({ orgId: actor.orgId, actorId: actor.id, action: 'user.update', targetType: 'user', targetId: target.id });
    res.json(toPublicUser(target));
  });

  router.post('/users/:id/deactivate', (req, res) => {
    const actor = currentUser(req);
    requireRole(actor, 'admin');
    const target = findUserInOrg(store, actor.orgId, req.params.id);
    if (target.id === actor.id) throw forbidden('admins cannot deactivate themselves');

    target.active = false;
    revokeUserSessions(store, target.id);
    store.record({ orgId: actor.orgId, actorId: actor.id, action: 'user.deactivate', targetType: 'user', targetId: target.id });
    res.json(toPublicUser(target));
  });

  return router;
}
