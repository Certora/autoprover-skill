# Check writing: docs map, routing, guidelines, judge checklist

## The tool docs are the authority

How each tool behaves must come from its documentation — never from intuition or from another tool's habits. When unsure about an API or an option, retrieve the page below and read the whole section. Ask single, self-contained questions ("How do I replay a failing `fc.commands` property?"), locate the section, read it fully. Use a web-fetch tool if you have one, otherwise `curl` from the shell. If you have neither, say so to the user, work from the bundled references and the worked example, and flag every construct you could not confirm.

Check the installed version first (`npm ls fast-check @stryker-mutator/core vitest`) and read the docs for that major version.

| Tool | Docs | Consult when |
|---|---|---|
| fast-check | `https://fast-check.dev/docs/core-blocks/` (arbitraries, properties, runners) | choosing generators, `fc.assert` options, `fc.pre` |
| fast-check | `https://fast-check.dev/docs/advanced/model-based-testing/` | `fc.commands`, `fc.asyncModelRun`, replaying commands |
| fast-check | `https://fast-check.dev/docs/advanced/race-conditions/` | `fc.scheduler`, interleavings |
| fast-check | `https://fast-check.dev/docs/configuration/` | run counts, seeds, timeouts, verbosity |
| Vitest | `https://vitest.dev/config/`, `https://vitest.dev/api/` | config file, reporters, `it.fails`, fake timers |
| Jest | `https://jestjs.io/docs/configuration`, `https://jestjs.io/docs/api` | the same, for a Jest project (`test.failing`) |
| Stryker | `https://stryker-mutator.io/docs/stryker-js/configuration/` | every config key, the runner plugins |
| Stryker | `https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/` | what Killed, Survived, NoCoverage and Timeout mean |
| Semgrep | `https://semgrep.dev/docs/writing-rules/rule-syntax` and `.../data-flow/taint-mode/overview` | static rules (`static-flow.md`, `crypto-static-symbolic.md`) |
| CodeQL | `https://codeql.github.com/docs/codeql-language-guides/codeql-for-javascript/` | static queries (`static-flow.md`, `crypto-static-symbolic.md`) |
| Node `node:crypto` (OpenSSL) | `https://nodejs.org/api/crypto.html` | AEAD, KDF, CSPRNG, HMAC, signatures, `timingSafeEqual` (`crypto-libraries.md`) |
| libsodium | `https://doc.libsodium.org/` | `crypto_aead_*`, `crypto_secretbox_*`, `crypto_pwhash`, `randombytes_*`, `memcmp` (`crypto-libraries.md`) |
| BoringSSL | `https://commondatastorage.googleapis.com/chromium-boringssl-docs/headers.html` | `EVP_AEAD_CTX_*`, `RAND_bytes`, `CRYPTO_memcmp`, TLS differences (`crypto-libraries.md`) |
| CBMC *(native addons)* | `https://diffblue.github.io/cbmc/` | bounded symbolic checks over C/C++ crypto wrappers (`crypto-static-symbolic.md`) |

## Routing: which checker for which property

Take the first row that fits. A stronger checker that can express the property always beats a weaker one.

| The property ranges over | Checker | Evidence strength |
|---|---|---|
| A finite set you can list from the running service: routes, roles, ownership relations, states, config flags, or crypto tamper classes (ciphertext/IV/tag/AAD bit-flip, truncation, wrong key, cross-owner swap) | A loop over the whole set, with the set read from the live service/module and its size asserted | `exhaustive` over that set |
| "No value from A reaches B" (including `Math.random()` / literal / unsalted hash → key, IV, nonce, seed, salt), "every C passes through D" | A static rule (`assets/crypto-rules/semgrep/crypto-usage.yaml` or CodeQL) **and** a dynamic check with `crypto-spy.ts` on the paths a test can reach | `static`, plus `sampled` |
| Sequences of requests or crypto operations (create, update, rotate, re-encrypt, verify, revoke), several principals, stored state — including **nonce/IV uniqueness under the same key** | **Both**: `explore()` from `harness/bounded.ts` over the model's alphabet (every sequence up to a depth, asserting `spy.nonceReuses()` and invariants after every step), and a fast-check stateful model (`fc.commands`) for longer sequences and varied values | `bounded` at that depth and alphabet, plus `sampled` |
| Inputs to one entry point or crypto primitive: plaintexts, passphrases, AADs, malformed ciphertexts, IND-CPA non-determinism, seed/key entropy & CSPRNG provenance | A fast-check property over generated inputs, observing `crypto-spy.ts` provenance and algorithm checks | `sampled` |
| Interleavings of concurrent requests or key rotations | fast-check's scheduler, or the stateful model with concurrent commands | `sampled` |
| Native C/C++ crypto addon API contracts (OpenSSL/BoringSSL/libsodium C calls) | CBMC / KLEE with ghost-state contract stubs (`crypto-static-symbolic.md`) | `bounded-symbolic` at unwind K |

Combine them. The usual shape for authorization is exhaustive over the route and role table for "is it refused at all", a bounded check for "can any short sequence get around it", and a stateful model for "can a long or unusual one".

There are no external docs for `explore()`: the file's own header and its `Space` interface are the authority. Measured on the worked example (2 accounts, at most 2 notes, one payload per kind of write, with a snapshot): depth 4 is 1,386 sequences in about a second, depth 5 is 13,798 in 8 seconds, depth 6 is 142,954 in 72 seconds. Each step multiplies the count by about the alphabet's size, so size the alphabet before the depth.

## Check guidelines (25 rules)

1. Every check ends in an assertion that every path reaches. An assertion inside an `if`, a `catch` or a callback needs a counter beside it and a final assertion that the counter is above zero. A guard that demands a minimum number of executions must still hold at the mutation run count (`AUTOPROVER_RUNS=25`): express it as a share of the runs, and run the file once at that count before the first mutation run, or Stryker's first run fails on the guard.
2. Await everything. `await fc.assert(fc.asyncProperty(...))`, and return or await every promise in the body. A property that is not awaited passes before it runs.
3. Expected values come from the property statement or from a reference model the check builds from what it *sent*. Never import the service's helpers to compute an expectation, and never take the expectation from the response being checked. The one thing the model learns from a response is a server-generated identifier.
4. Go through the production assembly: `boot()` and `call()`. Never invoke a handler, a service method or a repository directly when the property involves anything in front of it.
5. Principals come from the pool, minted through the real authentication path. The adversary holds exactly the access an attacker has, and never the privilege the property guards.
6. Call `boot()` inside the property body, so each execution and each shrink step starts from fresh state.
7. Reach state through entry points. A directly seeded row is an assumption: it must satisfy the data invariants, and it is recorded.
8. Start generators broad and narrow them only with a recorded reason: wrong types, arrays and objects where a scalar is expected, empty and huge values, negative and fractional numbers, unicode, `__proto__` and `constructor` keys, ids of other principals' objects. A generator derived from a validation schema produces only inputs the schema accepts; pair it with one that does not.
9. Use `fc.pre` and `.filter` sparingly, and justify each one. They discard cases silently, and a property whose precondition is rarely met has tested little.
10. Deterministic by construction: a fixed seed taken from the shared run parameters, no wall-clock dependence, no network, no state shared between check files.
11. When the domain is finite, enumerate it. Read the set from the live service (the router, the role enum) inside the test body, never at module load, and never from a list you typed; assert how many cases ran. A file that reads the router at load fails to load under a mutant that breaks the factory, and the gate then credits the kill to other files. Only the dimensions read from the service are exhaustive: a hand-picked list from an open set (credential shapes, payloads) makes its dimension a sample, and the report says so.
12. In a stateful model, give every entry point a command, let any principal issue any command, and read the invariants back through the service after the sequence. Pass `size: "max"` to `fc.commands`, or its default size caps sequences far below `maxCommands`, and record the sequence lengths that actually ran. The interesting failures are in the commands you would not think to interleave.
13. Assert on effects, not only on status codes. A refusal that performed the write is a violation: after a refused request, read the state back as the owner and compare it with the model.
14. Assert on what a refusal reveals: the body of a denied response must not contain the victim's data, and where the design says so, a stranger's object and a missing object must be indistinguishable.
15. A test's title starts with the property title, exactly. Results and mutation kills are attributed by that string.
16. Give every property a run count and a size bound that fit its time budget, and record both. The default of 100 runs is a starting point, not a standard of evidence.
17. Write the strict property. A tolerance, a retry allowance or a time window must name its source. Never loosen an assertion to make a check pass.
18. A check that fails because the service is wrong stays, marked with `finding` and a recorded reason. Never delete it, never invert it.
19. A static rule ships with two fixtures: a file where it must fire and a file where it must not.
20. Nothing in a check reaches outside the harness: no real URL, no credential, no file outside the project.
21. A property about something that must never appear — a secret in a response, a value in a sink — gets a planted-fault control: a test named `<property title> [control]` that boots the service with the fault installed and requires the same check to fail. No mutant can create what the code does not contain, so mutation cannot show such a check is able to fail. Plant the fault through the harness, never by editing the service's source.
22. A bounded check's alphabet comes from `alphabet(model)` in `model.ts`, built from the same commands the stateful model uses, so the two cannot disagree about what a request means. It offers every principal in the pool and every live object up to its cap; it fixes payloads, and the sampled check varies them. A step the alphabet leaves out is a sequence nobody checked: record the alphabet in the commentary and the report.
23. Labels name the request and are unique in each state (`explore()` refuses duplicates). A label is the replay: `AUTOPROVER_SEQUENCE` matches labels, step by step.
24. Pick the depth from a timed run: the deepest that finishes in about a minute, recorded in the test title and the commentary. Under a mutation run, set `AUTOPROVER_DEPTH` lower (3 is usually enough to kill what depth 5 kills), and say so beside the gate verdict. The sequence count in `autoprover/logs/bounded.jsonl` is deterministic for a given alphabet and depth: a count that changes between runs means the alphabet depends on something other than the model.
25. Use the harness's `snapshot()` when the sanity suite has proved it. Without one, `explore()` replays every sequence from `boot()`, which is correct but costs a full boot per sequence: shrink the alphabet or the depth until it fits, and say which.
26. Never mock or stub out the cryptographic library under verification (`node:crypto`, BoringSSL, libsodium): wrap it transparently with `harness/crypto-spy.ts` so real library behavior executes unchanged. Every check that relies on `crypto-spy` assertions (e.g. `spy.nonceReuses()`, `spy.weakKeys()`, `spy.nonRandomSeeds()`) MUST also assert that the spy observed at least one matching operation (`spy.eventsOf(...).length > 0`) — an empty spy log passes every "zero violations" check vacuously.
27. For cryptographic properties, check BOTH positive liveness (valid inputs round-trip / verify) AND adversarial failure (1-bit flips in ciphertext, tag, IV, and AAD; tag truncation; wrong key; cross-owner context swap; empty/default passphrase; repeated calls producing distinct IVs/seeds).

## Judge checklist (the 8 feedback criteria)

The judge evaluates the checks against exactly these criteria — no style or maintainability feedback. This holds whether the judge is a separate sub-agent or the fresh-context review pass of sequential mode:

1. **Check smells** — assertions that cannot fail; expectations computed by the code under test; failures swallowed by a `try`/`catch`, an un-awaited promise or a callback that never runs; a status code asserted where the property is about an effect; a `crypto-spy` violation check (`length === 0`) that never asserts the spy observed real crypto calls. (A check that the service's output matches an independently built model is NOT a tautology.)
2. **Guideline compliance** — the 27 rules above (the reviewer must be given them, not just this checklist). Assume the checks already typecheck.
3. **State validity** — are the states the check starts from reachable? Every direct seed is named and satisfies the data invariants.
4. **Overconstrained inputs** — every `fc.pre`, `.filter`, fixed constant and narrowed generator gets intense scrutiny. A justification like "a real client never sends this" must NOT be taken at face value: the attacker is not a real client. Reject it unless the design document or the code in front of the handler rules the input out, and a check proves that it does.
5. **Trivializing fakes** — an untrusted actor that only answers the happy path; a stubbed authentication or authorization layer; a stubbed/mocked cryptographic library; a handler called around its middleware; a mocked repository under a property that lives in the query. Each one makes the result meaningless.
6. **Manifest errors** — a check that contradicts obviously-correct behavior. But NEVER flag a check that fails because it exposes a real bug: that failure is the intended product.
7. **Meaningful interaction** — each check's verdict must depend on what the service did, observed through the real path. The adversary must be one an attacker can be: a counterexample that needs an administrator's rights is not a finding.
8. **Property coverage and honest strength** — every property in the batch is checked or validly skipped. The claimed evidence strength matches the check: `exhaustive` only when the whole set is enumerated and counted, never for a sample. Each property went to the strongest checker that can express it; a claim that a property cannot be checked must be tested against the docs, not taken on faith. Every tolerance names its source. Every undetected mutant in the gate output has a disposition, and "equivalent" is believed only when the judge can see why. Each check formalizes the frozen statement in the lock, not a rewording of it. An amendment request is judged here: **never** accept an amendment that weakens a fail-open security requirement to match code (even if code comments call it intentional — e.g., an unprotected SQL console or cookie-only logout); that is always `"expected_fail": "genuine_issue"`. Accept `"expected_fail": "design_discrepancy"` (or a fail-closed scope amendment when confirmed with the user) **only** when ALL FOUR objective criteria hold:
   - **(1) Strictly fail-closed / non-weakening:** grants zero unauthorized access, leaks zero sensitive data or object existence, and weakens no auth, tenant, or crypto boundary.
   - **(2) No adversarial exploit path:** an attacker cannot trigger it to harm another principal or tenant (rules out cross-account DoS/lockout).
   - **(3) Explicitly implemented in code:** traceable to an explicit guard, error code, negative refusal cache, or workflow check — not an accidental omission or unhandled 500.
   - **(4) Evidence preserved:** the replayable counterexample (or doc-vs-code conflict) remains recorded, never silently dropped; and if the same property also carries passing fail-open safety checks, prefer splitting the discrepancy out so the safety checks remain mutation-gated instead of `NOT_GATED`.
   Suggestions to change the service's code are invalid.

The judge produces approve/reject + concrete feedback, written to the round's verdict file; it should stay consistent with its prior feedback across rounds unless given hard evidence.
