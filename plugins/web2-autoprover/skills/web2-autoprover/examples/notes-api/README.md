# Worked example: notes-api

The artifacts a run of this skill leaves in `autoprover/`, for the fixture in `evals/fixtures/notes-api/`. Every file under `autoprover/harness/`, `autoprover/checks/` and the two config files was run as it stands here, with Express 5, Vitest 5, fast-check 4 and Stryker 10 on Node 24, and the numbers in `report/report.md` are from those runs.

To run it: copy the fixture somewhere, copy this `autoprover/` directory into the copy, then from the copy's root:

```bash
npm install
npm install -D vitest fast-check @stryker-mutator/core @stryker-mutator/vitest-runner
cp <skill>/assets/bounded.ts autoprover/harness/bounded.ts
npx vitest run --config autoprover/vitest.config.ts
```

Use it for the *shape* of a harness (with a snapshot and its rewind test), a stateful check, a bounded check, an exhaustive check and the property files. `harness/bounded.ts` is not in this directory: it is `assets/bounded.ts`, copied unchanged, as a real run does. Copy it in before running. Do not copy its content into another project.

What it leaves out, so that it stays small:

- The service has one component, so the reference model lives inside `checks/notes.check.ts`. A real target gets `checks/model.ts` and `checks/invariants.check.ts` first (Phase 5), shared by every component.
- `routes()` in `harness/app.ts` reads only routes registered on the top-level Express router. An app that mounts routers inside routers needs it to recurse.
- Only three properties are formalized. A real run of Phase 4 on this service produces more: logout ends the token, limits on title and body, a stranger cannot tell a foreign note from a missing one. (An agent running the skill on this fixture formulated fourteen.)
- There is no `report.json`, no judge verdict file, and no static rule.
- The property list was frozen without a user review, and the known-bug replay did not run: the fixture has no git history. The replay was exercised on a scratch copy with a history instead, where reverting the ownership fix was `CAUGHT` by `note_isolation_between_accounts` and reverting an uncovered fix was `MISSED`.
