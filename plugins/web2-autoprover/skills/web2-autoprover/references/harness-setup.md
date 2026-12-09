# Harness setup: procedure, framework notes, failure modes

The harness turns "a project and a target" into "a service the checks can drive": assembled the way production assembles it, with fresh state on demand, principals of every kind, stand-ins for everything outside, and no way to reach the network. There is no tool that builds it for you. Build it once per target, before writing any check.

`examples/notes-api/autoprover/` is a complete harness for a small Express service. The mechanics in this file were exercised with Express 5, Vitest 5, fast-check 4 and Stryker 10 on Node 24. Everything said about other frameworks and runners comes from their documentation and has not been run here: confirm it against the docs (`check-writing.md` has the map) before you lean on it.

## What to build

| Path | What / why |
|---|---|
| `autoprover/harness/app.ts` | `boot()`: a fresh service with fresh state, built by the production factory; the principal pool; a `call()` that sends one request as a given principal; `routes()`, the entry-point inventory read from the live router; `snapshot()`, where the state allows one (below). |
| `autoprover/harness/runs.ts` | Seed, run count and replay parameters for every fast-check property, and `finding`, the marker for a check that is expected to fail. |
| `autoprover/harness/bounded.ts` | Copied unchanged from `<skill>/assets/bounded.ts`: `explore()`, which runs every sequence of steps up to a depth. |
| `autoprover/harness/crypto-spy.ts` | *(Crypto targets)* Copied unchanged from `<skill>/assets/crypto-spy.ts`: transparent runtime observer for `node:crypto` (OpenSSL), libsodium (`libsodium-wrappers`/`sodium-native`), and `Math.random()`. |
| `autoprover/harness/no-egress.ts` | Refuses every socket that is not loopback. Loaded by the runner before each check file. |
| `autoprover/harness/fakes/…` | One stand-in per external actor that `scene.json` marks `faithful_fake` or `adversarial_fake`. |
| `autoprover/vitest.config.ts` | Includes only `autoprover/checks/**/*.check.ts`, loads `no-egress.ts`. Run from the package root with `--config`. |
| `autoprover/stryker.config.json` | Mutation run scoped to the target's source, `"disableBail": true`, JSON report into `autoprover/logs/`. |
| `autoprover/checks/sanity.check.ts` | Inventory is classified; every entry point can succeed; egress is refused; a snapshot restore really rewinds. |

Add `autoprover/logs/`, `autoprover/.stryker-tmp/` and `autoprover/.replay/` to `.gitignore` and record the edit. On Windows Stryker often fails to delete its sandbox directories: remove `autoprover/.stryker-tmp/` yourself between runs.

## Assemble the service the way production does

The single most damaging harness mistake is testing an app that production never runs. Import the factory production uses and call it. Do not build a router of your own, do not register middleware yourself, do not call a handler function directly. A property about authorization is a property about the middleware chain as mounted, and a hand-built chain proves something about your harness.

| Framework | In-process entry | What a careless harness skips |
|---|---|---|
| Express, Connect | The app is a request listener: put it behind one `http.createServer` (see below). | Middleware registered in the file that also calls `listen`. |
| Koa | `app.callback()` is the request listener. | The same. |
| Fastify | `await app.ready()`, then `app.inject(...)`: no socket at all. | Plugins and hooks registered in the server entry rather than the app factory. |
| NestJS | `Test.createTestingModule({ imports: [AppModule] })`, `createNestApplication()`, `await app.init()`, then `app.getHttpServer()`. | Global pipes, guards, filters and interceptors applied in `main.ts`: the testing module does not run `main.ts`, so apply the same ones. |
| Hono | `app.request(path, init)` or `app.fetch(request)`. | Middleware attached in the runtime entry file. |
| Next.js route handlers | The exported `GET`/`POST` functions can be called with a `Request`. | `middleware.ts`, rewrites, and config-level headers. A property that depends on them needs the real server: use child-process mode. |
| tRPC | A caller built from the router. | The HTTP adapter and `createContext`: build the context through the real `createContext` from a request you construct. |
| GraphQL | The HTTP endpoint, with the real context function. | Calling resolvers directly skips directives, context and validation rules. |
| Crypto client / SDK module (no HTTP router) | Instantiate the exported factory/class with fresh storage and real crypto libraries wrapped by `crypto-spy.ts`. | Mocking `node:crypto` or libsodium, or calling low-level helpers around the client's key-derivation / validation entry points. |

If the only entry point builds the app and listens in one step, ask the user for the one change that separates them, and record it in `project_edits.json`.

## Wiring `crypto-spy.ts` (for crypto-library targets)

When `autoprover/analysis/crypto_spec.json` is non-empty, copy `<skill>/assets/crypto-spy.ts` unchanged into `autoprover/harness/crypto-spy.ts`. It never alters cryptographic results — every call forwards straight to the real OpenSSL (`node:crypto`) or libsodium implementation while recording:

- CSPRNG outputs (`randomBytes`, `randomFillSync`, `randomInt`, `randombytes_buf`) and any `Math.random()` calls made during crypto operations;
- Cipher/AEAD operations: algorithm, key SHA-256 fingerprint, key byte length, Shannon entropy, provenance (whether key came from CSPRNG or a KDF vs raw literal/hash), IV/nonce hex & length, AAD presence, auth tag length, and whether `setAuthTag` + `final()` completed;
- KDF operations (`scrypt*`, `pbkdf2*`, `hkdf*`, `crypto_pwhash`, `crypto_kdf_derive_from_key`): salt provenance & length, cost parameters, and derived key registration;
- MAC/HMAC, signature sign/verify, `timingSafeEqual` / `sodium.memcmp`, and `sodium.memzero` calls.

**How to wire it in Vitest (ESM-safe):**

- In a Vitest setup file (`autoprover/harness/crypto-setup.ts`, added to `setupFiles` in `autoprover/vitest.config.ts`), use `vi.mock("node:crypto", async (importOriginal) => wrapNodeCrypto(await importOriginal(), globalCryptoSpy))` (and the same for `"libsodium-wrappers"` or `"sodium-native"` if used), plus `installMathRandomSpy(globalCryptoSpy)`.
- Call `globalCryptoSpy.reset()` inside `boot()` so each property run starts with a clean event log; include `globalCryptoSpy.snapshot()` inside `snapshot()` so bounded exploration rewinds spy state cleanly alongside app state.
- **Sanity requirement:** `sanity.check.ts` MUST exercise one real crypto operation through the target and assert `spy.events().length > 0`. If the target imported a cached reference before `vi.mock` ran, `spy.events()` will be empty and sanity catches it immediately instead of letting every `nonceReuses() === []` check pass vacuously.

**Child-process mode** is the fallback when in-process assembly is impossible: build the project, start it as a child on a loopback port with an environment you wrote from scratch, and drive it over HTTP. It costs you the mutation gate, because Stryker mutates the code in the test process and the child runs a different copy. Report every property checked this way as not gated. This mode has not been exercised here.

## One listener, live connections

When the framework has no socket-free injection, serve the app from **one** `http.Server` per test worker, replace the request listener on each `boot()`, and use a client that keeps connections alive (Node's built-in `fetch` does). `examples/notes-api/autoprover/harness/app.ts` shows it.

Do not create a server per request, and do not open a connection per request. A client library that does either (supertest, when handed an app rather than a listening server) is fine for a hundred tests and fatal for a property run: thousands of short-lived sockets exhaust the ephemeral port range, requests fail with `connect EADDRINUSE`, and under a mutation run those failures are counted as kills. This happened while building the example, on Windows, with twelve processes in parallel, and it made a deliberately vacuous check look sound.

## Fresh state per property run

Every execution of a property body starts from a fresh service: call `boot()` *inside* the property, not in `beforeAll`. fast-check re-runs the body many times while shrinking, and state left by one run makes the next one unreproducible.

- In-memory state: a new app from the factory is enough, **unless** modules keep state at top level (a cache, a rate-limiter map, a singleton client). Find those. Reset them through an exported hook if one exists, or re-import the module graph per boot (`vi.resetModules()` plus a dynamic import). If you can do neither, record the leak as a limit.
- A database: prefer the real engine, local and throw-away, over a mocked repository. Give each run a clean slate with whatever is cheapest for that engine: a transaction rolled back at the end, a truncate, a template database, a fresh in-memory file. Starting a container needs Docker and the user's go-ahead.
- Time: inject a fake clock for `Date` only. Faking timers wholesale can stall real socket I/O.
- Randomness in the service (ids, tokens) stays real. The model learns server-generated ids from responses, and nothing else.

## Snapshot and rewind, for bounded checks

A bounded check walks a tree of request sequences. Without a rewind, every sequence is replayed from a fresh `boot()`, and a boot that mints principals through a real login pays for password hashing every time (scrypt, bcrypt, argon2: tens of milliseconds each). With a rewind, each new sequence costs one request. Write `snapshot(h)`, which captures the service's whole state and returns a function that puts it back:

- **In-memory state held in plain fields** (Maps and arrays of records): deep-copy the store's own fields with `structuredClone`, and copy them back on restore. The example's `harness/app.ts` does this. It does not see `#private` fields, closures, or state kept at module level: if the service has any, this kind of snapshot is wrong for it.
- **A database:** a transaction savepoint (`SAVEPOINT s; … ROLLBACK TO SAVEPOINT s`) when every request of the check can run inside one connection's transaction. Otherwise no snapshot: let `explore()` replay.
- **Anything outside the store** that the service changes (a fake's recorded calls, a clock, a module-level cache) belongs in the snapshot too, or the rewind is partial.

A partial rewind makes every bounded result wrong without failing anything, so the sanity suite proves the snapshot before any check relies on it. Change every kind of state the service keeps (create, edit and delete a record; close a session; add an account), restore, and require the service to answer exactly as before, including the closed session working again and the added account being free to sign up again. If you cannot write that test, do not write the snapshot.

## Principals

Mint every principal through the **real authentication path**: the signup and login routes, or tokens signed with a key the harness generated and gave the service through its normal configuration. Never stub the authentication middleware and never write a session row by hand: that removes the code most properties are about.

The pool, at minimum: an anonymous caller; two tenants; two members in each tenant; one principal per role; and where the design has them, a deactivated account, an expired session, and a token for a different audience. When the identity provider is external, the harness *is* the provider: it owns the key pair and publishes it the way the service expects. As an adversarial fake it also issues tokens with the wrong key, an expired time, and a tampered claim.

## Environment and egress

- Set every variable the service reads at start, explicitly, to a dummy or a loopback value. Libraries that load `.env` files leave already-set variables alone, so explicit values are also the guard against a real secret leaking in. Never read the project's `.env*` files yourself, not even to learn the variable names: take the names from the code.
- `no-egress.ts` patches `net.Socket.prototype.connect` and throws for any host that is not loopback. It covers `fetch`, `http`, `https` and raw sockets, and it acts before DNS. It does not cover a child process the service spawns, or a native module that opens its own sockets: if the service has either, say so in `scene.json`.
- The sanity suite proves the guard is active. Keep that test.

## Sanity: verify before proceeding

1. **The inventory is classified.** The entry points read from the live router equal the entry points in `application.json`, both ways. The example's `routes()` reads only routes registered on the top-level Express router. A real app mounts routers inside routers: recurse into them, and count the result against the source once by hand. An entry point missing from the inventory is an entry point no exhaustive check will ever visit.
2. **Every entry point can succeed.** One witness request per entry point, as a principal the design allows, gets a success response. If an entry point cannot succeed in the harness, every "it is refused" check on it passes for the wrong reason.
3. **Egress is refused.**
4. **A restore rewinds**, when the harness has a `snapshot()`: see *Snapshot and rewind*.
5. **Deterministic under load.** Run the suite in several processes at once:

```bash
for i in 1 2 3 4 5 6 7 8; do (npx vitest run --config autoprover/vitest.config.ts > autoprover/logs/par_$i.log 2>&1; echo "run $i exit $?") & done; wait
```

Every run must exit 0, and no log may contain `exited unexpectedly`. Fix the harness until that holds.

The second half of this check needs a property to gate, so it happens at the first mutation run of Phase 5: run Stryker twice and compare the reports with `--confirm`.

```bash
AUTOPROVER_MUTATION=1 npx stryker run autoprover/stryker.config.json && cp autoprover/logs/mutation.json autoprover/logs/mutation_1.json
AUTOPROVER_MUTATION=1 npx stryker run autoprover/stryker.config.json
node <skill>/scripts/mutation-gate.mjs --report autoprover/logs/mutation_1.json --confirm autoprover/logs/mutation.json --checks autoprover/properties/invariants.property_checks.json
```

No property may be `UNSTABLE`. Repeat the pair whenever the harness changes.

## Failure modes

- **`connect EADDRINUSE` / `ECONNRESET` under load** → a socket per request. See *One listener, live connections*.
- **The app starts listening when imported** → the factory and `listen` are in one module. Ask for the split.
- **A check passes for a route that does not exist** → the path was built wrong and the 404 was read as "refused". Sanity's witness requests are the guard; assert on effects, not only on status.
- **Stryker's first run fails** → a check is red without mutation. Stryker needs a green start: mark recorded findings with `finding` so they are skipped under `AUTOPROVER_MUTATION=1`, and fix everything else first.
- **Stryker reports far more kills on one run than the next** → non-determinism, almost always the harness. Do not average the runs. Find the cause.
- **`Unable to replay, got wrong path`** → a `fc.commands` property replayed without its `replayPath`. See `check-loop.md`.
- **Tests leave the process hanging** → an open server or timer. `unref()` the shared listener.
- **A bounded check's sequence count changes between runs** → its alphabet depends on something other than the model (a response, the clock). Labels and steps must come from the model state alone.
- **A bounded check passes too easily after the harness changed** → the snapshot no longer captures some state. Re-run the rewind sanity test; it is the only thing standing between a partial rewind and a false `HELD`.
