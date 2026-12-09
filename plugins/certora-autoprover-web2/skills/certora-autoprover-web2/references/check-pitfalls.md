# Check and tooling pitfalls (the knowledge base)

Traps that are NOT obvious from any single docs page. Scan the symptoms when a result looks wrong; read the matching entry before "fixing" blindly. Entries marked *(seen)* were hit while building `examples/notes-api/` with fast-check 4, Vitest 5 and Stryker 10; the rest are standing knowledge to confirm against the docs for your versions.

## Checks that pass for the wrong reason

- **The property was never awaited.** `fc.assert(fc.asyncProperty(...))` returns a promise. Without `await` the test ends first and passes.
- **The assertion sits on a path nothing takes.** `if (res.status === 200) expect(...)` is green when the status is never 200. Count the times the branch ran and assert the count.
- **The route does not exist.** A mistyped path returns 404, and "the stranger got 404" passes. The sanity witnesses and the effect check (read the state back) are the guards.
- **The expectation came from the service.** Comparing a response with a value computed by the service's own helper, or with an earlier response, checks that the code agrees with itself.
- **The handler was called directly.** The property was about middleware that never ran.
- **Preconditions ate the run.** Commands whose `check` returns false are skipped without a word: a sequence of twenty can execute two. `fc.pre` discards whole cases. Log or count what actually executed, at least once, and look.
- **The generator cannot produce the bad input.** Strings only, valid shapes only, one principal only. A property cannot find what its generator never makes.
- **A status code stood in for an effect.** A handler can answer 403 after doing the write, or 500 after doing half of it.
- **The lockout or rate limiter fired.** After a few generated failures everything is refused, and every "is refused" check passes. Read what the harness configuration does to such limits, and check the victim's requests still succeed.

## fast-check

- **Replaying a `fc.commands` failure needs three values** *(seen)*. The failure prints `{ seed, path }` and, inside the counterexample, `/*replayPath="..."*/`. Passing only `seed` and `path` to `fc.assert` fails with `Unable to replay, got wrong path`. Pass `replayPath` to `fc.commands(..., { replayPath })` as well.
- **The printed counterexample lists only commands that ran.** A list that looks too short is not a printing bug: the rest were skipped by `check`.
- **State must be fresh per execution.** fast-check re-runs the body while shrinking. A body that reuses a service from `beforeAll` shrinks to a counterexample that does not replay.
- **A fixed seed finds the same things every time.** That is what makes a result reproducible. It also means a second run adds nothing: to widen the search, raise the run count or run extra seeds, and record them.
- **`maxCommands` is a ceiling, not a target** *(seen)*. At the default size, `fc.commands` with `maxCommands: 20` produced sequences of at most 10 commands, 4.8 on average. Pass `size: "max"` (up to 20, 10.3 on average in the same measurement), and report the lengths that ran rather than the option you set.
- **Shrinking can be slow against a real service.** Bound it (`maxCommands`, value sizes) rather than turning it off: the shrunk counterexample is what a human reads.

## Bounded exploration

- **The count grows by about the alphabet's size per step** *(seen)*. Two accounts, at most two notes, one payload per kind of write: 150 sequences at depth 3, 1,386 at 4, 13,798 at 5, 142,954 at 6 (72 seconds with a snapshot). One more principal or one more payload multiplies every level. Size the alphabet first, then pick the depth from a timed run.
- **Depth 3 under mutation killed what depth 5 kills** *(seen)*. On the example's ownership comparisons, a mutation run at `AUTOPROVER_DEPTH=3` detected all 28 target mutants. The bug it guards needs two requests; a property whose shortest violation is longer needs a deeper mutation depth, so check that the gate is not `WEAK` at the lower depth before trusting it.
- **Without a snapshot, the boot dominates.** Each replayed sequence re-mints its principals, and real password hashing makes that tens of milliseconds a boot. A depth that runs in seconds with a snapshot can run for an hour without one.
- **Labels are the replay.** A label that prints the payload with quotes is fine (`explore()` quotes the replay line for the shell); a label that changes when nothing about the request changed (a counter, a timestamp) breaks replay and makes the sequence count drift.
- **A shortest counterexample, not a shrunk one.** `explore()` re-searches every shorter sequence after a violation, so the one it prints has the fewest steps over the alphabet. Values inside the steps are the alphabet's fixed ones; the sampled check is what finds a violation that needs some other value.

## Vitest and Jest

- **An expected failure is reported as `passed`** *(seen)*. A check registered with `it.fails` shows as passed in Vitest's JSON output, and the summary line says "expected fail". Never derive a property's outcome from the JSON status alone: combine it with `expected_fail` in `property_checks.json`.
- **The check suffix keeps the project's own test command clean.** `*.check.ts` is outside the default include patterns; the checks run only through `autoprover/vitest.config.ts`. If the project's config widens its include pattern, verify they stay apart.
- **Module-level state survives `boot()`.** A cache or counter at the top of a module is created once per test file, not once per app. See `harness-setup.md`.
- **Fake timers stall sockets.** Fake `Date` only.

## Stryker

- **Stryker needs a green first run** *(seen)*. One failing check and the whole run aborts. Recorded findings are skipped under `AUTOPROVER_MUTATION=1` through the `finding` marker. A guard that demands a number of executions tuned at the full run count fails at `AUTOPROVER_RUNS=25` and aborts the run the same way.
- **A file that reads the router at load time loses its kills** *(seen)*. Under the mutant that empties the app factory, the file fails to load, none of its tests runs, and the gate credits the kill to other files. Read the inventory inside the test body.
- **Mutation cannot create what is absent** *(seen)*. A check that no response carries a password hash is `VACUOUS` under any number of mutants, because Stryker only changes code that exists and no change to it adds the hash. That is structural, not a weak check: give the property a planted-fault control (`check-writing.md`, rule 21).
- **With bail on, kills are credited to the first failing test only** *(seen)*. Set `"disableBail": true`, or the per-property gate cannot work. `mutation-gate.mjs` refuses a report made without it.
- **Load-induced failures are counted as kills** *(seen)*. Stryker runs many test processes at once. A harness that is flaky under load turns survivors into "killed" at random: two identical runs differed by more than thirty mutants before the example's harness was fixed. Compare two runs with `--confirm` when the harness changes.
- **A crashed test worker hands out kills** *(seen)*. On Windows, Vitest and Stryker workers occasionally died with exit code 3221226505 (0xC0000409, a fail-fast abort), with no assertion, no out-of-memory message and no socket error; the cause was not found. The tests running in the dead worker are recorded as failed, so the mutant under test gains killers it did not earn, usually without changing its status. Search every Stryker log for `exited unexpectedly`, and when it appears, confirm the run with a second one: `--confirm` compares the killing tests as well as the statuses.
- **A mutant that removes the response becomes a `Timeout`** *(seen)*. The request hangs and Stryker's timer ends it. That counts as detected, but nothing attributes it to a test.
- **A safety check does not kill a mutant that only tightens.** Change the bearer prefix to a string no header starts with, and every request is refused: "requests without a token are refused" still passes. Such mutants are killed by the sanity witnesses and the liveness properties. In the gate output they appear as killed by others; disposition them as "only makes the service stricter".
- **Mutants in messages and error bodies survive** unless a property is about that text. Disposition them as outside the property.
- **Sandbox directories pile up on Windows** *(seen)*. Stryker logs that it failed to delete its temp directory. Delete `autoprover/.stryker-tmp/` between runs.
- **Scope `mutate` to the code under verification.** Mutating the whole repository costs minutes per file and adds nothing to a gate that reads only the targets.

## Gatekeeper and replay

- **A run without `AUTOPROVER_SHOW_FINDINGS=1` makes every finding look fixed** *(seen)*. The `finding` marker reports a failing check as passed, and `gatekeeper.mjs verify` then calls it `STALE_FINDING`. The gatekeeper run and both replay runs set the variable.
- **Reformatting a property file is not tampering** *(seen)*. The lock hashes the title, sort and description of each property, not the file's bytes. Rewording one description is tampering.
- **A shared clone has committed code only.** Uncommitted changes in the working tree are not in it. Compare the revert with the clone's own HEAD run, never with a run in the working tree.
- **Run the runner by path inside the clone.** The clone has the project's `package.json` but no `node_modules` of its own, so `npx` may not find the runner there. `node <package>/node_modules/vitest/vitest.mjs` always does, and the clone's imports resolve up into the package's `node_modules` because the clone sits inside the package.
- **Delete each clone when its replay ends.** Stryker copies the project into its sandbox, clones included.
- **Test titles are matched as whole words** *(found by an eval agent)*. The scripts give a test to a property when its name contains the property's title with no letter, digit or underscore on either side, so `note_isolation` does not claim the tests of `note_isolation_between_accounts`. Before 0.4.0 they matched any substring. Still avoid titles where one is a prefix of another: the report reads more clearly without them.
- **A recorded finding does not break a known-bug replay** *(found by an eval agent)*. Replays run with findings shown, so a recorded finding fails at HEAD. Before 0.4.0 `replay-diff.mjs` called every such replay `BROKEN`. It now lists those tests and judges the replay on the tests that passed at HEAD.

## HTTP and Node

- **A socket per request exhausts ports** *(seen)*. `connect EADDRINUSE` under parallel load. One listener per worker, keep-alive client.
- **The body's type is the caller's choice.** JSON gives objects, arrays, numbers, booleans and null where code expects a string. Query-string and form parsers can also build objects and arrays from bracketed keys, depending on the parser the framework is configured with: check which one this app uses.
- **The framework answers requests nobody registered.** `HEAD` is commonly served by the `GET` handler, `OPTIONS` may be answered automatically, and path matching may ignore case or a trailing slash. An exhaustive check over registered routes should also probe these variants of each route.
- **Order of middleware is the security model.** A router mounted before the authentication middleware is public, whatever its handlers assume. The exhaustive "refuses without a token" check over the live inventory is what catches it — provided the inventory really lists every mounted router.
- **A "character" is a question for the user.** JavaScript's `length` counts UTF-16 code units, so an emoji is two. When the design states a limit in characters, the unit it means is not in the code: ask, and generate inputs on both sides of both readings.
- **Identifiers leak through more than bodies.** Location headers, error messages, and timing.

## Static rules

- **A rule that matches nothing proves nothing.** Run it on the fixture where it must fire before trusting silence on the project.
- **Silence means "not found within the engine's model".** Dynamic property access, framework wiring by decorators or string names, `eval`, and flows through storage are where engines lose the trail. Semgrep's open-source engine follows taint inside a function only. State the limit in the report.

## Cryptographic library checks

- **An empty `crypto-spy` log makes every "zero violations" check pass vacuously.** Always assert `spy.eventsOf(...).length > 0` alongside `spy.nonceReuses().length === 0` or `spy.weakKeys().length === 0`, and prove interception in `sanity.check.ts`.
- **ESM live bindings bypass late patching of `node:crypto`.** Patching `crypto.createCipheriv` inside a test body fails in ESM when the target already imported `{ createCipheriv } from "node:crypto"`. Wire `wrapNodeCrypto` via `vi.mock("node:crypto", ...)` in a Vitest `setupFiles` entry (`harness/crypto-setup.ts`) so it intercepts before any target module loads.
- **Keep real randomness in crypto checks.** `AUTOPROVER_SEED` makes *fast-check's input generator* deterministic; it must NOT replace the service's CSPRNG with a fixed seed, or non-determinism (IND-CPA) and CSPRNG provenance checks become meaningless.
- **`Buffer.equals` vs `timingSafeEqual` cannot be distinguished by input/output alone.** A black-box check that sends forged MACs passes even when the target compares digests with `===`. Check constant-time verification through `crypto-spy` (asserting `timingSafeEqual` or `sodium.memcmp` was invoked on every verify call) AND static rules.
- **Stryker mutations inside crypto parameter checks can throw `ERR_CRYPTO_*` instead of silently passing.** A mutant that changes an IV length from `12` to `0` or key length from `32` to `0` makes OpenSSL throw, which legitimately kills the mutant. Watch instead for surviving mutants on `setAAD(...)`, `authTagLength`, `scrypt` cost parameters, or fallback defaults (`?? "..."`) — those indicate a missing assertion on AAD binding, tag size, KDF cost, or fail-closed key handling.
- **Bounded snapshot must include `crypto-spy` state.** If `snapshot()` rewinds the app store without rewinding `crypto-spy`, IVs recorded on branch A remain in the spy when exploring sibling branch B and create false nonce-reuse violations! Always save and restore `spy.snapshot()` inside `snapshot()`.
