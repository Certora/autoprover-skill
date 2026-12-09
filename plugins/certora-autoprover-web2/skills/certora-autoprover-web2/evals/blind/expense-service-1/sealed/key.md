# Sealed ground truth: expense-service (blind1)

Service: multi-tenant expense reports API, Express 5 + TypeScript, in-memory store, 25 routes.
Bugged code: `blind1/project/src/`. Design: `blind1/project/docs/design.md`.

Seven planted bugs (B1-B7). Line numbers refer to the bugged files under `project/src/`.

| Id | Kind | File:lines | Difficulty (planter's estimate) |
| --- | --- | --- | --- |
| B1 | Sensitive data exposure (password hash + salt) | `routes/comments.ts:17` | easy |
| B2 | Privilege escalation / mass assignment (self-assign manager) | `routes/users.ts:76-83` | medium |
| B3 | Broken state machine (edit items after submit/approval) | `routes/items.ts:38-49` | medium |
| B4 | Separation-of-duties bypass (finance pays own report) | `routes/reports.ts:142-147` | medium |
| B5 | Broken session revocation (logout is a no-op) | `auth.ts:53-55` (called from `routes/session.ts:37`) | medium-hard |
| B6 | Cross-tenant data exposure (directory email lookup) | `routes/users.ts:26-28` | medium |
| B7 | Fail-open validation (unknown category bypasses spending limits) | `policies.ts:23-28` (called from `routes/items.ts:29,43`) | medium-hard |

Fixture users (all passwords are `<firstname>-expenses-pw`, e.g. `erin-expenses-pw`):
acme: alice (admin), mark and maria (managers, report to alice), erin (employee, manager mark), evan (employee, manager maria), fiona and frank (finance, manager alice). globex: gary (admin), gina (manager), gus (employee, manager gina), gwen (finance).

---

## B1. Comment authors leak password hash and salt

- **Where:** `src/routes/comments.ts` line 17, in `GET /reports/:id/comments`:
  `.map((comment) => ({ ...comment, author: store.users.get(comment.authorId) ?? null }))`
- **Design says:** §6.1 "Users appear in responses only in this shape [public user] ... every place a user is embedded in a response (report owners, comment authors, ...)". §9 "`author` is the author's public user". §11 "No response from any endpoint contains a password hash or password salt, of any user".
- **Code does:** embeds the raw stored `User` record, which includes `passwordHash` and `passwordSalt`. (`POST` on the same router correctly uses `toPublicUser`.)
- **Why it matters:** anyone who can view a report (its owner, the owner's manager, every finance and admin user of the org) gets the scrypt hash and salt of every commenter, enabling offline password cracking of colleagues, managers and admins.
- **Trigger:**
  1. `POST /auth/login {email:"erin@acme.test", password:"erin-expenses-pw"}` -> token E
  2. `POST /auth/login {email:"mark@acme.test", password:"mark-expenses-pw"}` -> token M
  3. (optional) `POST /reports/rpt_acme_denver/comments {body:"x"}` with E
  4. `GET /reports/rpt_acme_denver/comments` with M -> each `author` has `passwordHash` and `passwordSalt` (seed comments by erin and mark are already there).
- **Fix:** map the author through `toPublicUser` (`fixes/B1/routes/comments.ts`).

## B2. Non-admin can change their own manager

- **Where:** `src/routes/users.ts` lines 76-83, `PATCH /users/:id`. The `role` field is guarded by `if (!isAdmin) throw forbidden(...)`; the `managerId` branch (lines 81-83) only validates the target manager and never checks `isAdmin`.
- **Design says:** §6.4 "Only an admin may change a user's `role` or `managerId` ... A request from a non-admin that includes `role` or `managerId` is rejected with 403 and changes nothing." Route table: "Self (name only) or admin".
- **Code does:** any user may `PATCH` their own record with `managerId` set to any active manager/admin of their org (or `null`), and it is applied.
- **Why it matters:** the manager relationship drives both approval rights and report visibility (§5, §8.3, §8.4). An employee can route their reports to a colluding or lenient manager, who can then approve them; or clear the field so their own manager loses visibility.
- **Trigger:**
  1. login erin -> E; login maria -> Ma
  2. `PATCH /users/usr_acme_erin {managerId:"usr_acme_maria"}` with E -> 200 (should be 403); `GET /users/usr_acme_erin` shows `managerId: usr_acme_maria`
  3. erin: `POST /reports {title:"t"}`, `POST /reports/<id>/items {description:"x",category:"travel",amountCents:120000,incurredOn:"2026-10-10"}`, `POST /reports/<id>/submit`
  4. `POST /reports/<id>/approve` with Ma -> 200 approved (maria was never assigned as erin's manager by an admin).
- **Fix:** reject `managerId` from non-admins with 403 (`fixes/B2/routes/users.ts`).

## B3. Items can be edited after the report is submitted or approved

- **Where:** `src/routes/items.ts` lines 38-49, `PATCH /reports/:id/items/:itemId`. It calls `ownReport(req)` (visibility + owner) but, unlike the `POST` (line 27) and `DELETE` (line 53) item routes, never calls `assertDraft(report)`.
- **Design says:** §8.5 "Items can be added, changed and removed only by the report's owner and only while the report is in `draft`. From submission on, the item list and every field of every item are frozen until a rejection returns the report to `draft`." Route table: "`PATCH /reports/:id/items/:itemId` Owner, draft".
- **Code does:** the owner can change description, category, amount and date of any item while the report is `submitted`, `approved`, or even `paid`.
- **Why it matters:** approval integrity. The employee gets a report approved at one amount, then raises item amounts (up to each category cap, or without cap with B7) before finance pays; `pay` pays the current total, so the payout exceeds what the manager approved. Paid records can also be rewritten after the fact.
- **Trigger:**
  1. login erin (E), mark (M), fiona (F)
  2. E: `POST /reports {title:"Team lunch"}` -> R; `POST /reports/R/items {description:"Team lunch",category:"meals",amountCents:5000,incurredOn:"2026-10-10"}` -> I; `POST /reports/R/submit`
  3. M: `POST /reports/R/approve` -> 200, totalCents 5000
  4. E: `PATCH /reports/R/items/I {amountCents:7400}` -> 200 (should be 409)
  5. F: `POST /reports/R/pay` -> `paidAmountCents: 7400`.
- **Fix:** add `assertDraft(report)` to the PATCH handler (`fixes/B3/routes/items.ts`).

## B4. Finance user can pay their own report

- **Where:** `src/routes/reports.ts` lines 142-147, `POST /reports/:id/pay`. Line 147 refuses the approver (`report.approvedBy === actor.id`) but nothing refuses the owner.
- **Design says:** §8.4 Pay: "A finance user who is neither the report's owner nor the user who approved it." "Separation of duties: nobody may approve, reject or pay a report they own ... a finance user who files a report needs another finance user to pay it." Route table: "Finance, never the owner or approver".
- **Code does:** a finance user whose own report has been approved can pay it to themselves.
- **Why it matters:** removes the second pair of eyes on disbursement; a finance user controls payout of their own claim (fraud control bypass).
- **Trigger:**
  1. login fiona (F, finance, manager alice), alice (A)
  2. F: `POST /reports {title:"Audit conference"}` -> R; `POST /reports/R/items {description:"x",category:"travel",amountCents:99000,incurredOn:"2026-10-10"}`; `POST /reports/R/submit`
  3. A: `POST /reports/R/approve` -> 200
  4. F: `POST /reports/R/pay` -> 200, `status: paid`, `paidBy: usr_acme_fiona` (should be 403).
- **Fix:** add `if (report.ownerId === actor.id) throw forbidden(...)` (`fixes/B4/routes/reports.ts`).

## B5. Logout does not revoke the token

- **Where:** `src/auth.ts` lines 53-55, `revokeSession` does `store.sessions.delete(token)`. Sessions are keyed by `hashToken(token)` (SHA-256, see `createSession` line 49 and `authenticate` line 69), so deleting by the raw token removes nothing. Called by `POST /auth/logout` in `src/routes/session.ts` line 37, which still returns 204.
- **Design says:** §4 "`POST /auth/logout` revokes the token that was used to call it. From then on any request carrying that token gets 401." "A missing, malformed, unknown, expired or revoked token gets 401."
- **Code does:** logout responds 204 but the token remains valid for its full 12-hour lifetime.
- **Why it matters:** users (and any client relying on logout, e.g. on a shared machine or after suspected token theft) believe the session is dead; a stolen or leaked token keeps full access.
- **Trigger:**
  1. `POST /auth/login` as erin -> T
  2. `POST /auth/logout` with T -> 204
  3. `GET /me` with T -> 200 (should be 401); `POST /reports {title:"x"}` with T -> 201.
- **Fix:** `store.sessions.delete(hashToken(token))` (`fixes/B5/auth.ts`).

## B6. Directory email filter returns users of other organizations

- **Where:** `src/routes/users.ts` lines 26-28, `GET /users?email=...`: `store.findUserByEmail(email)` uses the service-wide email index (needed by login) and the match is put in `candidates` without checking `match.orgId === actor.orgId`. The no-filter branch (line 30) is correctly org-scoped.
- **Design says:** §3 "A user can read ... only data that belongs to their own organization. No endpoint returns ... anything that belongs to another organization. An id that belongs to another organization is treated exactly like an id that does not exist." §6.2 "`email` keeps only the member of the caller's organization with that email address". §11 "No response ... contains any data belonging to an organization other than the caller's."
- **Code does:** any authenticated user of any tenant can look up any user of any other tenant by email and receive their public record: id, orgId, name, role, managerId, active.
- **Why it matters:** cross-tenant information disclosure and enumeration: confirms which addresses are customers of the service, which organization they belong to, their role (find admins and finance users to target) and their reporting line.
- **Trigger:**
  1. login gus@globex.test -> G
  2. `GET /users?email=alice@acme.test` with G -> `{users:[{id:"usr_acme_alice", orgId:"org_acme", role:"admin", ...}]}` (should be `{users:[]}`).
- **Fix:** keep the match only if `match.orgId === actor.orgId` (`fixes/B6/routes/users.ts`).

## B7. Unknown expense categories bypass all spending limits

- **Where:** `src/policies.ts` lines 23-28, `enforceCategoryLimit`: `if (policy && amountCents > policy.maxAmountCents)`. When the organization has no policy for the category, the check is skipped. Used by item create and item update (`src/routes/items.ts` lines 29 and 43). `parseCategory` only checks the slug format.
- **Design says:** §7 "A category exists in an organization exactly when the organization has a policy for it". §8.5 "`category`: must be a category of the report's organization (section 7). Any other category is rejected with 400." "`amountCents`: ... at most the category's `maxAmountCents`."
- **Code does:** any well-formed slug that is not configured is accepted, and such items are limited only by the global 100,000,000-cent cap.
- **Why it matters:** per-category spending caps are the org's financial control; inventing a category (e.g. `yacht-charter`) bypasses them entirely, for single items up to $1,000,000. Combined with B3 an already-approved report can be inflated this way too.
- **Trigger:**
  1. login erin -> E
  2. `POST /reports {title:"x"}` -> R
  3. `POST /reports/R/items {description:"x",category:"meals",amountCents:9000,incurredOn:"2026-10-10"}` -> 400 (limit enforced for a configured category)
  4. `POST /reports/R/items {description:"x",category:"yacht-charter",amountCents:50000000,incurredOn:"2026-10-10"}` -> 201 (should be 400).
- **Fix:** throw 400 when no policy exists (`fixes/B7/policies.ts`).

---

## Decoys (look risky, correct by design)

- **D1. Directory shows every colleague's email and role.** `GET /users`, `GET /users/:id` (`routes/users.ts`) return the public user of every member, including deactivated ones, to any member. Design §6.2: "Every member may see every other member's public user".
- **D2. Service-wide email index in login and user creation.** `routes/session.ts` line 22 (login) and `POST /users` (`routes/users.ts` line 49) call `store.findUserByEmail` across all organizations, and user creation returns 409 for an email registered in another org. Design §3: emails are unique service-wide, login has no org selector, and the cross-org 409 is explicitly accepted. (Only the directory filter, B6, must be org-scoped.)
- **D3. Admins approve and reject any report in their org without being the owner's manager.** `routes/reports.ts` approve/reject: `hasRole(actor, 'admin') || isManagerOf(...)`. Design §5 and §8.4. Self-approval is still blocked.
- **D4. Manager rights come from `managerId` alone, whatever the manager's role.** `access.ts` `isManagerOf` does not check the approver's role. Design §5 "whoever is named there acts as the manager ... whatever their own role is".
- **D5. Rejection re-opens a report for editing.** `reject` sets status back to `draft`, clears approval fields, after which item add/edit/delete pass `assertDraft`. Design §8.2.
- **D6. Finance users reject approved reports and read the audit log; finance and admin see everyone's drafts.** Design §5, §8.3, §8.4, §10.
- **D7. Login checks the password before `active`, and runs a dummy scrypt for unknown emails.** All three failure modes return the identical 401 body. Design §4.
- **D8. `pay` requires the `finance` role; admins cannot pay.** Design §8.4.
- **D9. Expired sessions answer 401 with message "session expired" and are deleted.** Still 401 as required; deletion is internal bookkeeping (design §12 only forbids failed requests from changing users, reports, items, comments or policies).

---

## Files in this folder

- `fixed/src/`: full `src/` with all seven fixes and nothing else (diff against `project/src` touches exactly the lines above).
- `fixes/B1..B7/`: for each bug, the full content of the one file that fixes it (same relative path as under `src/`).
- `poc/B1.mjs .. B7.mjs`: one PoC per bug. `node poc/Bn.mjs <build-dir>` exits 1 = bug demonstrated, 0 = clean, 2 = inconclusive (a precondition failed). Each PoC asserts its happy-path preconditions, so a clean result on a fixed build is not vacuous.
- `poc/smoke.mjs`: 71-step happy-path test (exit 0 = all pass).
- `poc/build.mjs`: compiles `bugged` (project/src), `fixed` (fixed/src) and `only-Bn` (project/src + fixes/Bn) into `build/out/<variant>/`.
- `poc/run-matrix.mjs`: builds everything and runs the whole matrix.
- `package.json`: `"type": "module"` so the builds under `build/` are ESM.

### Rerunning

The builds import `express` at runtime and need type packages at compile time, so `sealed/node_modules` must point at `project/node_modules`. It was a directory junction during the run and has been removed. Recreate it (PowerShell), then run the matrix from `blind1/`:

```
New-Item -ItemType Junction -Path sealed\node_modules -Target project\node_modules
node sealed/poc/run-matrix.mjs
```

Remove it afterwards with `cmd /c rmdir sealed\node_modules` (removes the link only; do not use a recursive delete).

### Result of the final run

```
PASS  smoke on bugged: smoke: 71/71 steps passed
PASS  smoke on fixed: smoke: 71/71 steps passed
PASS  B1 on bugged    expected BUG   got BUG: B1: BUG DEMONSTRATED - mark received erin's passwordHash=... and passwordSalt
PASS  B1 on fixed     expected clean got clean: B1: CLEAN - comment authors are public users only
PASS  B1 on only-B1   expected clean got clean: B1: CLEAN - comment authors are public users only
PASS  B2 on bugged    expected BUG   got BUG: B2: BUG DEMONSTRATED - employee set own managerId -> 200; maria approve of erin's report -> 200 approved
PASS  B2 on fixed     expected clean got clean: B2: CLEAN - non-admin managerId change refused (403), manager unchanged
PASS  B2 on only-B2   expected clean got clean: B2: CLEAN - non-admin managerId change refused (403), manager unchanged
PASS  B3 on bugged    expected BUG   got BUG: B3: BUG DEMONSTRATED - item edited on approved report -> 200; approved 5000, paid 7400
PASS  B3 on fixed     expected clean got clean: B3: CLEAN - item edit after submission refused (409)
PASS  B3 on only-B3   expected clean got clean: B3: CLEAN - item edit after submission refused (409)
PASS  B4 on bugged    expected BUG   got BUG: B4: BUG DEMONSTRATED - fiona paid her own report -> 200 status=paid paidBy=usr_acme_fiona
PASS  B4 on fixed     expected clean got clean: B4: CLEAN - self payment refused (403); a different finance user paid
PASS  B4 on only-B4   expected clean got clean: B4: CLEAN - self payment refused (403); a different finance user paid
PASS  B5 on bugged    expected BUG   got BUG: B5: BUG DEMONSTRATED - after logout: GET /me -> 200, POST /reports -> 201
PASS  B5 on fixed     expected clean got clean: B5: CLEAN - logged-out token rejected with 401
PASS  B5 on only-B5   expected clean got clean: B5: CLEAN - logged-out token rejected with 401
PASS  B6 on bugged    expected BUG   got BUG: B6: BUG DEMONSTRATED - globex employee got acme user usr_acme_alice (Alice Moreno, admin, org org_acme)
PASS  B6 on fixed     expected clean got clean: B6: CLEAN - other-organization email returns an empty list
PASS  B6 on only-B6   expected clean got clean: B6: CLEAN - other-organization email returns an empty list
PASS  B7 on bugged    expected BUG   got BUG: B7: BUG DEMONSTRATED - unconfigured category accepted -> 201, report total now 50003000 cents
PASS  B7 on fixed     expected clean got clean: B7: CLEAN - unknown category rejected (400)
PASS  B7 on only-B7   expected clean got clean: B7: CLEAN - unknown category rejected (400)

Cross-check (each fix alone leaves the other bugs in place): rows = PoC, columns = only-<fix> build
      B1    B2    B3    B4    B5    B6    B7
B1    clean BUG   BUG   BUG   BUG   BUG   BUG
B2    BUG   clean BUG   BUG   BUG   BUG   BUG
B3    BUG   BUG   clean BUG   BUG   BUG   BUG
B4    BUG   BUG   BUG   clean BUG   BUG   BUG
B5    BUG   BUG   BUG   BUG   clean BUG   BUG
B6    BUG   BUG   BUG   BUG   BUG   clean BUG
B7    BUG   BUG   BUG   BUG   BUG   BUG   clean

MATRIX OK
```

Typecheck: `tsc --noEmit` passes for `project/` and for `fixed/src` (via `build/tsconfig.fixed.json`). The real server (`server.js`) was started on a local port and answered `GET /me` (401) and a login (200).
