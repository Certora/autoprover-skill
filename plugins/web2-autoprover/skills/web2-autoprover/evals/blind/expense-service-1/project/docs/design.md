# Expense Service: Design

Status: accepted. Owner: platform team.

## 1. Purpose

The expense service is the backend for filing, approving and paying employee expense reports. It is multi-tenant: many customer organizations share one deployment. Employees file reports made of line items, their managers approve them, and the finance team pays them out.

This version keeps all state in memory. Persistence, receipts upload, currency conversion, password reset and rate limiting are out of scope for this version.

## 2. Concepts

| Concept | Meaning |
| --- | --- |
| Organization | A tenant. Every user, report, item, comment, category policy and audit entry belongs to exactly one organization. |
| User | A person who can log in. Has exactly one role and optionally a manager. |
| Expense report | A named collection of expense items owned by one user, moving through a fixed lifecycle. |
| Item | One expense on a report: description, category, amount, date. |
| Category policy | An organization's expense category together with the maximum amount allowed for a single item in it. |
| Comment | A message posted on a report. |
| Audit entry | A record of a security-relevant action. |

All amounts are integers in cents. All ids are opaque strings.

## 3. Tenancy

Organizations are fully isolated from each other. A user can read and change only data that belongs to their own organization. No endpoint returns, counts or modifies anything that belongs to another organization. An id that belongs to another organization is treated exactly like an id that does not exist (404).

Email addresses are unique across the whole service, not per organization, because one email address is one login. Two consequences are accepted:

- Login looks the user up by email alone; there is no organization selector.
- Creating a user whose email is already registered anywhere in the service fails with 409. This tells an admin that the address is in use somewhere, but nothing else about it.

## 4. Authentication and sessions

- `POST /auth/login` takes `{ email, password }`. Email matching is case-insensitive. On success it returns `{ token, expiresInSeconds, user }`, where `token` is an opaque bearer token of 64 hex characters and `user` is the caller's public user (section 6.1).
- A failed login returns 401 with the same message whether the email is unknown, the password is wrong or the account is deactivated.
- Passwords are stored only as a scrypt hash with a per-user random salt.
- The server stores only a SHA-256 digest of each issued token, never the token itself.
- Every endpoint other than `POST /auth/login` requires `Authorization: Bearer <token>`. A missing, malformed, unknown, expired or revoked token gets 401.
- Sessions expire 12 hours after login.
- `POST /auth/logout` revokes the token that was used to call it. From then on any request carrying that token gets 401. The user's other sessions are not affected.
- A deactivated user cannot log in, and deactivation revokes all of that user's sessions at once (section 6.5).
- `GET /me` returns the caller's public user and `{ id, name }` of their organization.

## 5. Roles

Every user has exactly one role:

| Role | What it adds |
| --- | --- |
| `employee` | Files and manages their own reports. |
| `manager` | Everything an employee can do. Approves and rejects the submitted reports of their direct reports. |
| `finance` | Everything an employee can do. Sees every report in the organization, pays approved reports, sends approved reports back, reads the audit log. |
| `admin` | Everything an employee can do. Manages users and category policies, sees every report in the organization, approves and rejects any report in the organization, reads the audit log. |

Users of every role can file their own reports; the rules in section 8 apply to them like to anyone else.

**Manager of a user.** A user's manager is the user whose id is in that user's `managerId` field at the time of the request. The manager relationship is defined by that field alone: whoever is named there acts as the manager for approval and visibility, whatever their own role is. A user's direct reports are the users whose `managerId` is that user's id.

## 6. Users

### 6.1 Public user

Users appear in responses only in this shape, called the public user:

```
{ id, orgId, email, name, role, managerId, active, createdAt }
```

This applies to every endpoint and every place a user is embedded in a response (report owners, comment authors, login responses, and so on).

### 6.2 Directory

- `GET /users` is open to every authenticated user and returns `{ users: PublicUser[] }`: the members of the caller's organization, active and deactivated, sorted by name. Every member may see every other member's public user; the directory is how people find approvers and colleagues.
- Optional query `role` keeps only users with that role.
- Optional query `email` keeps only the member of the caller's organization with that email address (case-insensitive), so the result has zero or one entries.
- Both filters can be combined. A filter given more than once, or empty, is rejected with 400.
- `GET /users/:id` returns one public user of the caller's organization.

### 6.3 Creating users

`POST /users` is admin-only. It creates a user in the admin's own organization from `{ email, name, password, role, managerId? }`:

- `email`: a valid address, unique across the service (409 if taken).
- `name`: 1 to 80 characters.
- `password`: 10 to 200 characters.
- `role`: one of the four roles.
- `managerId`: optional. If given, it must be an active user of the same organization whose role is `manager` or `admin`.

The response is 201 with the public user.

### 6.4 Updating users

`PATCH /users/:id` accepts `{ name?, role?, managerId? }`:

- Any user may change their own `name`. A non-admin may not update any other user (403).
- Only an admin may change a user's `role` or `managerId`, and only for users of the admin's organization. A request from a non-admin that includes `role` or `managerId` is rejected with 403 and changes nothing.
- An admin may not change their own role (403).
- `managerId` may be set to `null` to clear it. Otherwise it must satisfy the rules in 6.3, and it may not be the user's own id.
- `email` cannot be changed.

The response is the updated public user.

### 6.5 Deactivating users

`POST /users/:id/deactivate` is admin-only and applies to users of the admin's organization. An admin cannot deactivate themselves. Deactivation sets `active` to false and revokes every session of that user. There is no reactivation endpoint. Reports a deactivated user already filed stay where they are in the lifecycle.

## 7. Category policies

Each organization configures its own expense categories. A category exists in an organization exactly when the organization has a policy for it, and the policy gives the maximum amount of a single item in that category.

- `GET /policies` is open to every member and returns `{ policies }` for the caller's organization.
- `PUT /policies/:category` is admin-only. It creates (201) or updates (200) the caller's organization's policy for `category` from `{ maxAmountCents }`. A category name is a lowercase letter followed by 1 to 31 lowercase letters, digits or hyphens. `maxAmountCents` is a positive integer of at most 100,000,000.
- There is no endpoint to delete a category.
- Limits are checked when an item is created or changed. Changing a limit does not revalidate items that already exist.

## 8. Expense reports

### 8.1 Fields

A report has `id, orgId, ownerId, title, notes, status, createdAt, updatedAt, submittedAt, approvedBy, approvedAt, rejectedBy, rejectionReason, paidBy, paidAt, paidAmountCents`. Responses add `totalCents` (sum of the item amounts) and `itemCount`. The single-report responses (create, get, update, and every lifecycle action) also include `owner` (public user) and `items`.

`title` is 1 to 120 characters, `notes` up to 2,000 characters.

### 8.2 Lifecycle

```
            submit            approve            pay
  draft ------------> submitted -------> approved ------> paid
    ^                     |                  |
    |       reject        |      reject      |
    +---------------------+------------------+
```

`paid` is final. A rejection returns the report to `draft`, clears `submittedAt`, `approvedBy` and `approvedAt`, and records `rejectedBy` and `rejectionReason`. The owner can then edit the report and submit it again.

### 8.3 Visibility

A report is visible to exactly these users:

- its owner;
- the owner's manager (section 5);
- finance and admin users of the report's organization.

A report that is not visible to the caller does not exist as far as the caller is concerned: every endpoint that addresses it returns 404. `GET /reports` returns exactly the reports visible to the caller, newest first, optionally filtered by `status` and `ownerId`.

When a report is visible but the caller is not allowed to perform the requested action, the response is 403. When the action is allowed for the caller but not in the report's current status, the response is 409.

### 8.4 Actions

| Action | Who | Required status |
| --- | --- | --- |
| Create (`POST /reports`) | Any user. The caller becomes the owner; the report belongs to the caller's organization. | starts as `draft` |
| Edit title and notes (`PATCH /reports/:id`) | Owner | `draft` |
| Delete (`DELETE /reports/:id`) | Owner. Deletes the report's items and comments too. | `draft` |
| Submit | Owner. The report must have at least one item. | `draft` |
| Approve | The owner's manager, or an admin of the organization. | `submitted` |
| Reject (with `reason`, 1 to 500 characters) | For a `submitted` report: the owner's manager or an admin. For an `approved` report: a finance user or an admin. | `submitted` or `approved` |
| Pay | A finance user who is neither the report's owner nor the user who approved it. | `approved` |

Separation of duties: nobody may approve, reject or pay a report they own, whatever their role. An admin who files a report needs another admin or their manager to approve it, and a finance user who files a report needs another finance user to pay it.

Paying records `paidBy`, `paidAt` and `paidAmountCents`, which is the report total at the time of payment.

### 8.5 Items

- `POST /reports/:id/items` adds an item, `PATCH /reports/:id/items/:itemId` changes one, `DELETE /reports/:id/items/:itemId` removes one.
- Items can be added, changed and removed only by the report's owner and only while the report is in `draft`. From submission on, the item list and every field of every item are frozen until a rejection returns the report to `draft`.
- Item fields:
  - `description`: 1 to 200 characters.
  - `category`: must be a category of the report's organization (section 7). Any other category is rejected with 400.
  - `amountCents`: a positive integer, at most 100,000,000 and at most the category's `maxAmountCents`. Over the limit is rejected with 400.
  - `incurredOn`: a real calendar date in `YYYY-MM-DD` form.
- On `PATCH`, the item that would result from applying the change must satisfy all of the above.
- An `itemId` that does not belong to the report in the path is 404.

## 9. Comments

- Anyone who can see a report can read its comments (`GET /reports/:id/comments`) and post one (`POST /reports/:id/comments` with `{ body }`, 1 to 2,000 characters), whatever the report's status.
- A comment is returned as `{ id, reportId, authorId, body, createdAt, author }`, where `author` is the author's public user. Comments are listed oldest first.
- Comments cannot be edited or deleted on their own; they are deleted with their report.

## 10. Audit log

The service records an audit entry `{ id, orgId, actorId, action, targetType, targetId, at }` for: `auth.login`, `user.create`, `user.update`, `user.deactivate`, `policy.update`, `report.submit`, `report.approve`, `report.reject`, `report.pay`.

`GET /audit` is open to admin and finance users. It returns the caller's organization's entries only, newest first. Query `limit` is 1 to 500, default 100.

## 11. Data that never leaves the service

No response from any endpoint contains:

- a password hash or password salt, of any user;
- a session token, other than the new token in a successful login response to the user who logged in;
- a stored token digest;
- any data belonging to an organization other than the caller's.

## 12. Requests and errors

- Request bodies are JSON objects, at most 100 kB. Fields a route does not know are ignored, except as stated in 6.4.
- Errors are `{ "error": "<message>" }` with status 400 (validation, malformed JSON), 401 (authentication), 403 (not allowed), 404 (not found or not visible), 409 (wrong state or conflict) or 413 (body too large).
- When more than one error applies, any one of the applicable statuses may be returned. A request that fails changes no user, report, item, comment or policy.

## 13. Routes

| Method and path | Access |
| --- | --- |
| `POST /auth/login` | Public |
| `POST /auth/logout` | Any user |
| `GET /me` | Any user |
| `GET /users` | Any user (own organization) |
| `GET /users/:id` | Any user (own organization) |
| `POST /users` | Admin |
| `PATCH /users/:id` | Self (name only) or admin |
| `POST /users/:id/deactivate` | Admin |
| `GET /policies` | Any user (own organization) |
| `PUT /policies/:category` | Admin |
| `GET /reports` | Any user (visible reports) |
| `POST /reports` | Any user |
| `GET /reports/:id` | Visible |
| `PATCH /reports/:id` | Owner, draft |
| `DELETE /reports/:id` | Owner, draft |
| `POST /reports/:id/submit` | Owner, draft |
| `POST /reports/:id/approve` | Owner's manager or admin, never the owner |
| `POST /reports/:id/reject` | See 8.4 |
| `POST /reports/:id/pay` | Finance, never the owner or approver |
| `POST /reports/:id/items` | Owner, draft |
| `PATCH /reports/:id/items/:itemId` | Owner, draft |
| `DELETE /reports/:id/items/:itemId` | Owner, draft |
| `GET /reports/:id/comments` | Visible |
| `POST /reports/:id/comments` | Visible |
| `GET /audit` | Admin or finance |

## 14. Code layout and fixtures

- `src/app.ts` exports `createApp()`, which builds the Express application on a fresh store without listening. `src/server.ts` listens.
- `src/seed.ts` holds the fixture data every new store starts from: two organizations (`org_acme`, `org_globex`), users of every role in each, category policies, and a few reports in various states. Fixture passwords are for local development only.
