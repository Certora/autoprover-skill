# Verification report: notes-api

Target: `src/` (the whole service). Design document: `docs/design.md`. Checked in-process against `createApp()`, with accounts created through `/signup` and `/login`. Nothing left the machine.

## Summary

| Outcome | Count |
|---|---|
| VIOLATED (finding) | 1 |
| HELD, exhaustive | 1 |
| HELD, sampled | 1 |
| VACUOUS / ERROR / TIMEOUT / SKIPPED | 0 |

`HELD` means no counterexample was found by the stated check. An exhaustive result covers its whole domain and a bounded result covers every sequence up to its depth over its alphabet, both inside this harness; a sampled result covers the runs it made.

## Finding: any account can overwrite another account's note

**Property** `note_isolation_between_accounts` (safety property, component Notes) — **VIOLATED**.
Checkers: bounded, every sequence of up to 5 requests by two accounts over at most two notes; and sampled, a stateful model, 200 runs, seed 1, up to 20 requests per sequence (10 on average). Both fail. The bounded check's counterexample is a shortest one: two requests.

Scenario: account 0 creates a note; account 1 sends `PATCH /notes/<id>` with a new body. The design requires 404 and no change. The service answers 200 and overwrites the note. `GET` and `DELETE` on the same path compare the note's owner with the caller; `PATCH` does not.

Impact: an account that knows a note's id can replace its content. It can also read it: a `PATCH` with an empty body changes nothing and returns the note's title and body. Ids are random and are not listed to other accounts, so the attacker needs the id from another source.

Replay:

```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Create(p0, "t") | Update(p1, #0, "edit-p1")' npx vitest run --config autoprover/vitest.config.ts autoprover/checks/notes.check.ts -t "note_isolation_between_accounts: bounded"
```

## Held

### Every notes and session route requires a token

**Property** `every_route_requires_a_token` (safety property) — **HELD, exhaustive** over the 6 routes of the live router that are not public × 5 credential shapes (none; empty bearer; unknown bearer; a live token with no scheme; a live token behind a non-Bearer scheme): 30 cases, all answered 401.

### Password material never leaves the service

**Property** `password_material_never_leaves_the_service` (safety property) — **HELD, sampled** over a listed set of 14 requests: the success path and the refusals of every route. No response contains a stored hash or salt. Vacuity control: `PLANTED`. With a hash planted in the responses the same check fails, which is the evidence that it can; mutation cannot provide that for a property about something absent.

### Mutation gate of the token property

Mutation gate: `WEAK`, accepted. 16 mutants in the authentication middleware: 6 killed by this check, 3 timeouts, 3 killed only by the sanity checks (they make the middleware refuse valid tokens), 4 survived (2 equivalent, 2 in the error body, which the property does not state). Details in `properties/notes.commentary.md`.

## Coverage and limits

- Property list: frozen in `properties/properties.lock.json`, no amendments. **Not reviewed by a user**: this is a worked example.
- Gatekeeper: the orchestrator's own run, read by `gatekeeper.mjs verify`, gives `FROZEN`, `FAILS_AS_RECORDED` for the finding and `PASSES` for both held properties. Two mutation runs agree (`--confirm`, no unstable mutant, no worker crash).
- Known-bug replay: not run. The fixture has no git history.
- Three properties were formalized. This example stops there; see its README for what a full Phase 4 adds.
- The route inventory is read from the top-level router. This service mounts no nested router.
- The bounded check covers sequences of up to 5 requests, two accounts, at most two live notes, and one fixed payload per kind of write. The sampled check uses two accounts and strings of 1 to 40 characters for titles and bodies. Neither sends malformed bodies: input validation is not covered by either property.
- The bounded check rewinds the in-memory store between branches. `sanity_snapshot_rewinds` proves a restore undoes an edit, a create, a delete, a logout and a signup.
- Property classes that produced no property: tenant boundary (the service has no tenants); conservation (no amounts); messages from outside (no webhooks or callbacks); where the server can be sent (it makes no outbound request).
- Changes outside `autoprover/`: four devDependencies, the lockfile, three `.gitignore` lines. No source file was changed.
