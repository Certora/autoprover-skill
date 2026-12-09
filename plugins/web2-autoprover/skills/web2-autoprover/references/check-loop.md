# Running the checks and iterating on results

The commands below are the Vitest form, run from the target package root. `autoprover/analysis/toolchain.json` records the exact form for this project; use that. Each check run writes a log under `autoprover/logs/`, numbered per component and iteration.

## Running

Typecheck first. It is fast, and a check that does not compile verifies nothing:

```bash
npx tsc --noEmit -p autoprover/tsconfig.json
```

(If the project has no tsconfig that covers `autoprover/`, write a small one there that extends the project's.)

Run one component's checks, with machine-readable results beside the log:

```bash
npx vitest run --config autoprover/vitest.config.ts autoprover/checks/<slug>.check.ts --reporter=default --reporter=json --outputFile.json=autoprover/logs/<slug>_run<N>.json > autoprover/logs/<slug>_run<N>.log 2>&1
```

To iterate on one failing property cheaply, add `-t "<property_title>"`. The completion gate requires a final run of the whole file with **no** filter.

The shared run parameters come from the environment, through `harness/runs.ts`:

| Variable | Meaning |
|---|---|
| `AUTOPROVER_SEED` | The fast-check seed. Fixed by default, so a run is reproducible. |
| `AUTOPROVER_RUNS` | Overrides every property's run count. Lower it for mutation runs, raise it for a final deep run. |
| `AUTOPROVER_PATH`, `AUTOPROVER_REPLAY_PATH` | Replay one counterexample (below). |
| `AUTOPROVER_DEPTH` | Overrides every bounded check's depth. Lower it for mutation runs. |
| `AUTOPROVER_SEQUENCE` | Replays one bounded counterexample: its step labels, separated by `|`. |
| `AUTOPROVER_MUTATION=1` | Skips checks marked `finding`, so Stryker's first run is green. |
| `AUTOPROVER_SHOW_FINDINGS=1` | Runs checks marked `finding` as ordinary tests, so their failure message prints. |

Aim for a component's check file to finish in a few minutes. When it runs long, lower sequence lengths and value sizes before lowering run counts, and split a slow property into its own file. Record the run count, seed and bounds that produced each final verdict: they *are* the evidence strength of a sampled result.

## Reading results

The runner's JSON has one entry per test, with `fullName`, `status` and `failureMessages`. Map tests to properties by title prefix. Two things to know:

- A check registered with `finding` reports `passed` while it still fails. Its real outcome is `VIOLATED`. Take that from `expected_fail` in `property_checks.json`, never from the status alone.
- The runner's exit code is 0 when every failure is an expected one. It says "nothing unexpected happened", not "everything holds".

A fast-check failure message has four parts worth keeping:

```
Error: Property failed after 2 tests
{ seed: 1, path: "1:3:2:2:2:2:2:2", endOnFailure: true }
Counterexample: [Create(p1, " "),Update(p0, #0, " ") /*replayPath="U:B"*/]
Shrunk 7 time(s)

Caused by: AssertionError: expected 200 to be 404
```

The counterexample is already minimal: here, account 1 creates a note and account 0 updates it. The `Caused by` line names the assertion. Give your commands a `toString()` that reads like the request they send, because this line is what goes into the report.

A bounded failure prints the sequence and its own replay line:

```
Error: bounded: "note_isolation_between_accounts" is violated by a sequence of 2 step(s), a shortest one (every shorter sequence was checked):
  1. Create(p0, "t")
  2. Update(p1, #0, "edit-p1")
cause: expected 200 to be 404 // Object.is equality
replay: AUTOPROVER_SEQUENCE='Create(p0, "t") | Update(p1, #0, "edit-p1")'
```

It is a shortest violating sequence over the alphabet, not a shrunk one: after finding a violation, `explore()` searches every shorter sequence. Each step's assertions run as well as the invariant, so `cause` may be a status check in the step or the read-back. A passing bounded check appends its depth, sequence count and time to `autoprover/logs/bounded.jsonl`; the report takes them from there.

## Replay first

Before you analyze a failure, reproduce it. A failure that does not replay is a harness problem, not a finding.

```bash
AUTOPROVER_SEED=1 AUTOPROVER_PATH="1:3:2:2:2:2:2:2" AUTOPROVER_REPLAY_PATH="U:B" npx vitest run --config autoprover/vitest.config.ts autoprover/checks/<slug>.check.ts -t "<property_title>"
```

`AUTOPROVER_REPLAY_PATH` is needed for `fc.commands` properties only, and for those it is required: seed and path alone fail with `Unable to replay, got wrong path`. A replayed failure reports `Property failed after 1 tests` and `Shrunk 0 time(s)` with the same counterexample. Replay it three times. Put the full command in the commentary and, for a finding, in the report.

Once a check is marked `finding`, a replay prints only "expected fail". Add `AUTOPROVER_SHOW_FINDINGS=1` to see the counterexample again; the replay command in the report carries it.

A bounded counterexample replays from its labels, with no seed:

```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Create(p0, "t") | Update(p1, #0, "edit-p1")' npx vitest run --config autoprover/vitest.config.ts autoprover/checks/<slug>.check.ts -t "<bounded test title>"
```

It fails with `bounded replay: violated at step N`. A label the model does not offer at that point fails with the labels it does offer, which is how a changed alphabet shows up.

## Counterexample analysis (per failing check)

Reconstruct the concrete scenario — which principals, which requests in which order, what the service answered, what the model expected — keeping the original property in mind. Then classify the root cause; that decides the fix:

| Root cause | Fix |
|---|---|
| **It does not replay** | Shared or leaked state, the clock, load. Fix the harness (by request, at the barrier). Never retry until green. |
| **Harness artifact** — a fake does something the real actor cannot, or lacks something it guarantees (a unique constraint, a transaction) | Make the fake faithful, or run the real thing. Record what changed in `scene.json`. |
| **The harness is not the production app** — middleware missing, a different validation layer | Fix `boot()` to use the production assembly. Every check that passed on the wrong app is suspect: re-run them. |
| **Over-privileged adversary** — the "attacker" holds a role or a relation that makes the access legitimate | Constrain the generator to what an attacker has. If the design is unclear about whether that principal may do this, that is a question for the user, not a call for you. |
| **Infeasible seeded state** | Reach the state through entry points instead, or make the seed satisfy the data invariants. |
| **The model is wrong** — the reference model misreads the design | Fix the model against the design document. If there is no document and the code is the only statement of intent, say so: the check can then only be as right as your reading. |
| **The counterexample exposes a genuine security bug** — of *any* property sort, including fail-open intended behavior (e.g., an unprotected SQL console, cookie-only logout, missing authz, data leak, broken crypto, or adversary-triggered DoS/lockout) | Mark the check with `finding`, set `"expected_fail": "genuine_issue"` in `property_checks.json`, and write the scenario, the replay command and the impact in the commentary (noting if the behavior appears intentional so the team can confirm accepted risk). Do NOT weaken the check or amend the property away. A red check exposing a real security issue is the intended result. |
| **A strictly fail-closed or non-adversarial design/contract discrepancy** — meets ALL FOUR judge criteria (`check-writing.md`, criterion 8): (1) fails closed with zero unauthorized access or leak, (2) no adversarial exploit path, (3) explicitly implemented in code (e.g., extra `human_session_required` gate, negative refusal cache on relaxation, multi-step workflow with working workaround, non-leaking 404 vs 403), (4) counterexample/doc conflict preserved | Mark the check with `finding`, set `"expected_fail": "design_discrepancy"` in `property_checks.json`, and record the scenario, code mechanism, workaround (if any), and doc-vs-code conflict in the commentary. If the same property also contains passing fail-open safety checks, propose splitting the discrepancy out (or confirming a fail-closed scope amendment with the user) so the security checks stay mutation-gated rather than becoming `NOT_GATED`. |
| **A failure that survives every sound reformulation and is not the service's fault** — the tool cannot express the property, or cannot reach the state | Mark `finding` with `"expected_fail": "tool_limit"`, only after genuinely exhausting principled fixes. This is a coverage gap in the report, not a finding. |
| **The property itself is wrong** | Skip it with justification (the judge must accept); remove its checks. |
| **TIMEOUT** | Shrink the bounds, split the property, or find the entry point that hangs. A request that never gets a response can itself be a finding. |
| **ERROR** — the check threw before asserting | Read the stack. Usually the harness, a wrong path, or a response shape the check assumed. |

Anything else: consult the docs and make *principled* changes — never edit at random hoping the run turns green.

A static rule that fires is a **lead**, not a verdict. Confirm it with a dynamic check that drives the flow end to end. If the flow is real, the dynamic check fails and is handled by the table above. If you cannot drive it, report the lead as unconfirmed, with the path the engine printed.

## The vacuity gate

A green check has to earn its green. For every property that is held by an `exhaustive`, `bounded` or `sampled` check:

1. In `property_checks.json`, name the **targets**: the lines that are supposed to enforce the property — the ownership comparison, the middleware body, the query's tenant clause. Use a line pattern where you can; line numbers go stale. Name the enforcement, not the whole handler: the gate asks whether the check notices when the guard changes.
2. Run Stryker over the component's files, with fewer runs per property so each mutant is cheap:

```bash
AUTOPROVER_MUTATION=1 AUTOPROVER_RUNS=25 AUTOPROVER_DEPTH=3 npx stryker run autoprover/stryker.config.json > autoprover/logs/<slug>_mutation<N>.log 2>&1
```

A mutant that empties a whole handler leaves the request without a response, and Stryker reports it as `Timeout`. That is expected: the gate counts a timeout as detected. Check that the timed-out mutants are of that kind (`BlockStatement` on a handler, or a removed `res.json(...)` call) before accepting the count; a timeout anywhere else is a hang worth reading.

3. Read the report with the bundled script (`<skill>` is this skill's directory):

```bash
node <skill>/scripts/mutation-gate.mjs --report autoprover/logs/mutation.json --checks autoprover/properties/<slug>.property_checks.json
```

It prints one line per property, and under it every mutant in the targets that the property's own tests did not kill:

```
NOT_GATED  note_isolation_between_accounts  (expected to fail: genuine_issue)
WEAK       every_route_requires_a_token  tests=1 target_mutants=16 killed_by_own=6 killed_by_others=3 timeout=3 undetected=4
    Survived src/app.ts:22 StringLiteral -> "Stryker was here!"   | const header = req.header("authorization") ?? "";
```

| Verdict | Meaning | What to do |
|---|---|---|
| `SANE` | Every mutant in the targets was detected, at least one by this property's tests. | Nothing. |
| `WEAK` | Some mutants in the targets survived, were never executed, or were killed only by other properties' tests. | For each: strengthen the check, or write a disposition in the commentary — **equivalent** (say why no input tells them apart), **only tightens** (the mutant refuses more, and a liveness check kills it), or **outside the property** (an error message the property says nothing about). The judge reviews each one. |
| `VACUOUS` | The property's tests killed nothing in the targets. | Rewrite the check. If the targets were wrong, fix them and run again. |
| `NO_MUTANTS` | The targets matched no mutant. | The targets are wrong. |
| `UNSTABLE` | With `--confirm`: a mutant in the targets changed status, or was killed by different tests, between two identical runs. | A test worker crashed (search the Stryker logs for `exited unexpectedly`): take the verdict from a run without a crash, confirmed by a second one. Otherwise the harness is not deterministic: stop and fix it (`harness-setup.md`). |
| `NOT_GATED` | The check is expected to fail and was skipped. | Its counterexample is the evidence that it can fail. |
| `PLANTED` | The entry has `"control": "planted"`, and tests named `<title> … [control]` exist. | Nothing here: the gatekeeper run shows whether the controls pass. Use it only for a property about something that must never appear, where no mutant can break the check (`check-writing.md`, rule 21). The judge rejects it anywhere else. |

The script lists, under each `WEAK` property, every undetected mutant and every mutant killed only by other properties' tests, with the names of the tests that killed it. Each one needs its disposition. A mutant that spans several targets is counted once.

Mutation runs load every core. Run one at a time, never beside another mutation run or a long check run, and compare two runs with `--confirm` whenever the harness has changed.

The gate has a blind spot worth stating in the report: it shows that a check notices when the guard *that exists* is changed. It cannot show that a check would notice a guard that was never written, on a route nobody listed. That is what the exhaustive checks over the live inventory are for.

A static rule has no mutants. Its gate is its fixture pair: it fires on the file where it must, and stays silent on the file where it must not.

## The gatekeeper run

The orchestrator's own run, for each component whose judge accepted it. It uses nothing the generator reported: not its run status, not its mutation report, not its commentary. `<N>` is the round.

```bash
sha256sum -c --quiet autoprover/logs/barrier<N>.sha256
AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/<slug>.check.ts --reporter=json --outputFile=autoprover/logs/<slug>_gate<N>.json > autoprover/logs/<slug>_gate<N>.log 2>&1
node <skill>/scripts/gatekeeper.mjs verify --properties autoprover/properties/<slug>.properties.json --checks autoprover/properties/<slug>.property_checks.json --results autoprover/logs/<slug>_gate<N>.json --lock autoprover/properties/properties.lock.json > autoprover/logs/<slug>_gatekeeper<N>.txt; echo "gatekeeper exit $?"
```

- A failed hash check means a generator edited a shared file. Restore it from the barrier, and send the component back.
- With `AUTOPROVER_SHOW_FINDINGS=1` a recorded finding runs as an ordinary test, so the runner exits 1 whenever there is a finding. That exit code is not the verdict: the gatekeeper's is.
- `gatekeeper.mjs verify` prints one line for the property file and one per property:

| Verdict | Meaning |
|---|---|
| `FROZEN` / `TAMPERED` / `NOT_FROZEN` | The file's statements match the lock / differ from it / were never frozen. Anything but `FROZEN` fails the gate. |
| `PASSES` | Its tests ran and passed. |
| `FAILS_AS_RECORDED` | Marked `expected_fail`, and a test fails. |
| `SKIPPED` | The mapping records a skip and its reason. |
| `FAILS` | A test fails and nothing records that it should. |
| `STALE_FINDING` | Marked `expected_fail`, but every test passes: the run was made without `AUTOPROVER_SHOW_FINDINGS=1`, or the service was fixed and the record is stale. |
| `NOT_RUN` / `MISSING` / `UNMAPPED` | Its tests were skipped / no test title contains the property title / the mapping has no entry. |

Exit code 0 only when the file is `FROZEN` and every property is `PASSES`, `FAILS_AS_RECORDED` or `SKIPPED`.

Then the mutation run that counts, scoped to the component's files, one at a time:

```bash
AUTOPROVER_MUTATION=1 AUTOPROVER_RUNS=25 AUTOPROVER_DEPTH=3 npx stryker run autoprover/stryker.config.json --mutate "<the component's source files>" > autoprover/logs/<slug>_mutation<N>.log 2>&1
node <skill>/scripts/mutation-gate.mjs --report autoprover/logs/mutation.json --checks autoprover/properties/<slug>.property_checks.json > autoprover/logs/<slug>_mutation_gate<N>.txt; echo "gate exit $?"
```

Compare its verdicts with the generator's. A generator that reported `SANE` for a property your run calls `WEAK` or `VACUOUS` gets that difference back as feedback, verbatim.

## Known-bug replay

Once, after every component has closed. It asks one question of each past security fix: would the suite have caught the bug the fix removed?

**Find candidates.** Search the history of the target's files:

```bash
git log --format='%h %ad %s' --date=short -i -E --grep='secur|vuln|CVE|auth|permission|owner|access|inject|xss|csrf|ssrf|travers|sanitiz|escap|leak|bypass' -- <target paths>
```

Keywords over-match ("auth" matches "author"). Read each candidate's diff and keep a fix only when it changes behavior a request can observe. Add fixes named in a CHANGELOG, a SECURITY file or a published advisory, and ask the user which past bugs they know of. Take up to five, most recent first.

**Replay each one** in a shared clone inside the package. The clone reads the repository's objects and writes nothing to it, and because it sits inside the package, the checks in it resolve packages from the package's own `node_modules`:

```bash
sha=<the fix commit>
root=$(git rev-parse --show-toplevel)
rel=$(git rev-parse --show-prefix)
VITEST="$PWD/node_modules/vitest/vitest.mjs"
dir="autoprover/.replay/$sha"
git clone -q --shared "$root" "$dir"
mkdir -p "$dir/${rel}autoprover"
cp -r autoprover/harness autoprover/checks autoprover/vitest.config.ts "$dir/${rel}autoprover/"
( cd "$dir/$rel"
  AUTOPROVER_SHOW_FINDINGS=1 node "$VITEST" run --config autoprover/vitest.config.ts --reporter=json --outputFile="$OLDPWD/autoprover/.replay/$sha.head.json" > /dev/null 2>&1
  git revert --no-commit "$sha" &&
  AUTOPROVER_SHOW_FINDINGS=1 node "$VITEST" run --config autoprover/vitest.config.ts --reporter=json --outputFile="$OLDPWD/autoprover/.replay/$sha.reverted.json" > /dev/null 2>&1 )
node <skill>/scripts/replay-diff.mjs --head autoprover/.replay/$sha.head.json --reverted autoprover/.replay/$sha.reverted.json
rm -rf "$dir"
```

(`$OLDPWD` inside the subshell is the package root you started from.) If `git revert` stops with a conflict, the fix does not revert cleanly at HEAD. Replay it once more with `git checkout -q "$sha"` as the first command in the subshell: the clone then starts at the fix itself, where its revert always applies, and the baseline run shows whether the checks still fit the code of that time. If they do not, the verdict is `BROKEN`; record it.

| Verdict | Meaning | What to do |
|---|---|---|
| `CAUGHT` | A test passes at the clone's HEAD and fails with the fix reverted. | Record the properties that caught it. |
| `MISSED` | No test does. | Formulate the property the bug reveals, add it by amendment, reopen its component for one more round. Or record why no checker here can express it. |
| `BROKEN` | Nothing caught it, and either a test present at HEAD vanished after the revert (a check file that no longer loads hides whatever it would have caught) or no test passed at HEAD. | The comparison cannot be read: record it. A test that already fails at HEAD, such as a recorded finding run with findings shown, is listed but does not make the result `BROKEN`. |

The clone holds committed code only, so its HEAD can differ from the working tree the suite was built on. That is why the comparison uses the clone's own HEAD run as the baseline, never the earlier runs. Record each candidate, its verdict and the catching properties in `autoprover/analysis/known_bugs.json`.

## The generator's inner loop

1. Edit checks → typecheck → run the component's file.
2. Replay and analyze every failure per the table; apply the fix; re-run.
3. When the file is clean (every check passing or marked `finding`), run the vacuity gate; fix `VACUOUS`, disposition `WEAK`.
4. Stop when a full unfiltered run is clean and the gate is settled, or you've exhausted principled fixes. Hand over the checks, `property_checks.json`, the run status and the gate output; the judging step reviews them, and its written feedback is the input to the next round.

Keep the per-component commentary (`autoprover/properties/<slug>.commentary.md`): decisions, fakes relied on and what they do not model, seeds and narrowed generators with their reasons, mutant dispositions, and each expected failure with its scenario, replay command and classification (`genuine_issue`, `design_discrepancy`, or `tool_limit`). This becomes the raw material for the report.

## Outcome mapping for the report

| Run result | Gate | Outcome |
|---|---|---|
| Fails, replayed, marked `genuine_issue` | — | `VIOLATED` — **Security Finding** (with severity per Phase 7 rubric; tagged `appears intentional — confirm accepted risk` if deliberate) |
| Fails, replayed, marked `design_discrepancy` (judge-verified against all 4 criteria) | — | `VIOLATED` — **Design / Contract Discrepancy** (Informational; or Low only on unworked-around availability breakage — never counted as a Security Finding) |
| Fails, marked `tool_limit` | — | `UNKNOWN` (a coverage gap) |
| Passes | `SANE`, `WEAK` with accepted dispositions, or `PLANTED` with its controls passing | `HELD`, with its strength: `exhaustive` over the named set, `bounded` with depth / alphabet / sequences checked, `sampled` with runs / seed / bounds, or `static` with engine and rule |
| Passes | `VACUOUS`, `NO_MUTANTS`, `UNSTABLE` | `VACUOUS` — not a result |
| Threw before asserting | — | `ERROR` |
| Did not finish | — | `TIMEOUT` |

Never round a result up. `HELD (sampled, 200 runs)`, `HELD (bounded, every sequence of up to 5 requests by 2 accounts over 2 notes: 13,798 sequences)` and `HELD (exhaustive over 6 routes × 5 credential shapes)` are different claims, and the report says which one it is making. A bounded pass is not a proof beyond its depth or outside its alphabet.
