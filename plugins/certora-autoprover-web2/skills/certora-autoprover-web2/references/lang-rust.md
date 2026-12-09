# Rust backend and crypto-client guide

This guide adapts the `certora-autoprover-web2` flow (Phases 0 to 7) to Rust web services (`axum`, `actix-web`, `rocket`, `warp`, `tonic`) and Rust cryptographic crates (`ring`, `aws-lc-rs`, `openssl`, `boring`, `rustls`, `chacha20poly1305`, `aes-gcm`, `ed25519-dalek`, `argon2`, `scrypt`, `subtle`, `zeroize`). The phase rules, property standards, judging criteria, and report structure from `SKILL.md` stay the same. Only the toolchain, harness mechanics, checkers, and Rust-specific pitfalls change.

`evals/fixtures/notes-api-rust/` is a zero-dependency Rust fixture that exercises `assets/bounded.rs` directly, including sanity checks, an exhaustive token-gate check, a bounded isolation check that finds a shortest 2-step counterexample, and a planted-fault secret-leak control.

## Where files live in a Rust crate

Keep `autoprover/` analysis, property files, logs, and reports at the target crate root, matching the TypeScript layout. Place Rust check code under Cargo's `tests/` directory so `cargo test` compiles it against the crate's public library interface without modifying `src/`:

| Path | What / why |
|---|---|
| `tests/autoprover/bounded.rs` | Copied unchanged from `<skill>/assets/bounded.rs` (`std`-only bounded sequence explorer). |
| `tests/autoprover/harness.rs` | `boot()`, principal pool, request helper, fakes, `snapshot()` / restore, and `run_finding()`. |
| `tests/autoprover/model.rs` | Reference model, bounded alphabet, and shared state invariants (Phase 5). |
| `tests/autoprover_check.rs` | Integration test entry point (`#[path = "autoprover/bounded.rs"] mod bounded;`), run via `cargo test --test autoprover_check`. |
| `autoprover/analysis/...` | `application.json`, `crypto_spec.json`, `scene.json`, `toolchain.json`, `project_edits.json`, `known_bugs.json`. |
| `autoprover/properties/...` | `<slug>.properties.json`, `properties.lock.json`, `<slug>.property_checks.json`, commentary, and judge verdicts. |
| `autoprover/logs/` | `bounded.jsonl`, test logs, and `cargo-mutants` output. |
| `autoprover/report/` | `report.json`, `report.md`, and (for crypto targets) `pq_readiness.json` / `pq_readiness.md`. |

Add `autoprover/logs/` and `autoprover/.replay/` to `.gitignore` and record the edit in `autoprover/analysis/project_edits.json`.

## Phase 0: Preflight

Check the Rust environment before writing anything:

- **Toolchain and baseline.** Confirm `rustc --version` and `cargo --version`. Run `cargo check --tests` (and `cargo test` to note baseline test status). For a workspace, scope commands with `-p <crate>`.
- **Library entry point.** Integration tests in `tests/` can only import items exposed by `src/lib.rs`. If the service builds its router or state inside `src/main.rs` right next to `bind`/`serve`, ask the user before making the minimal split that exposes a factory (for example `pub fn build_app(state: AppState) -> Router` in `src/lib.rs` called by `src/main.rs`), and record the edit in `project_edits.json`.
- **Crypto dependency inventory.** Read `Cargo.toml` and `Cargo.lock` (including feature flags such as `ring`, `aws-lc-rs`, `fips`, `vendored`) to list every crypto crate in play: `ring`, `aws-lc-rs`, `openssl`, `boring`, `rustls`, `chacha20poly1305`, `aes-gcm`, `ed25519-dalek`, `argon2`, `scrypt`, `subtle`, `zeroize`, `rand`, `getrandom`, `jsonwebtoken`, `sha2`, `hmac`, `hkdf`, `pbkdf2`, `p256`, `rsa`. Record them in `toolchain.json` in Phase 3.
- **Dev dependencies (ask first).** `assets/bounded.rs` needs zero crates. For sampled property tests, ask the user before adding `proptest` (and `proptest-state-machine` when modeling stateful sequences) under `[dev-dependencies]` in `Cargo.toml`. Record the `Cargo.toml` and `Cargo.lock` changes in `project_edits.json`.
- **Optional checkers on PATH:**
  - `cargo mutants --version` (`cargo-mutants`) for Phase 5/6 mutation vacuity gating.
  - `semgrep` or `codeql` (confirm CodeQL license on private repos) for static pattern and data-flow rules.
  - `cargo kani --version` (`kani`) for bounded model checking of pure-Rust state machines, bounds, panic freedom, and small crypto wrapper invariants.
  - `cbmc` if the crate wraps C libraries (`openssl-sys`, `boring-sys`, or custom C FFI shims) where symbolic API contract checking applies.
- **Isolation and git history.** List environment variables and external services read at startup. Note whether git history is present for Phase 6 known-bug replay.

## Phase 1 and Phase 2: Architecture and crypto specification

Follow `SKILL.md` Phases 1 and 2 with two Rust-specific checks:

- **Feature flags and conditional compilation.** Check `[features]` in `Cargo.toml` and `#[cfg(feature = "...")]` blocks. A TLS or crypto crate often compiles a different backend depending on features (for example `rustls` with `ring` versus `aws_lc_rs`). Verify against the feature set production builds with.
- **Trait boundaries.** When `src/lib.rs` injects storage, clock, or external clients via traits (`Arc<dyn Repo>`, `Arc<dyn Mailer>`), record each trait boundary in `application.json` and `scene.json`. Do not replace a real SQL repository with a trivial HashMap fake if the property depends on SQL filtering, locking, or unique constraints.

## Phase 3: In-process harness

Build the service through the exact production factory so middleware, extractors, guards, and error handlers run unchanged.

| Framework / target | In-process entry | What a careless harness skips |
|---|---|---|
| `axum` | `tower::ServiceExt::oneshot(app.clone(), req)` (or `ready().await?.call(req)` on a cloned `Router`) | `.layer(...)` middleware (auth, CORS, trace, body limits) added in `main.rs` after calling the router builder. |
| `actix-web` | `actix_web::test::init_service(build_app(state))` then `actix_web::test::call_service(&app, req)` | `.wrap(...)` middleware or `.app_data(...)` attached inside the `HttpServer::new` closure in `main.rs`. |
| `rocket` | `rocket::local::blocking::Client::tracked(build_rocket(cfg))` (or `local::asynchronous::Client`) | Fairings (`.attach(...)`) and catchers registered only in `#[launch]`. |
| `warp` | `warp::test::request().method(...).path(...).reply(&routes)` | Top-level `.recover(...)`, `.with(cors)`, or auth wrappers composed only in `main.rs`. |
| `tonic` | In-memory channel via `tokio::io::duplex` + `tonic::transport::Endpoint::connect_with_connector(tower::service_fn(...))`, or `tower::ServiceExt::oneshot` directly on `tonic::service::Routes` | Tower layers and `tonic::service::interceptor` hooks wired in `Server::builder()` inside `main.rs`. |
| Standalone crypto crate (`ring`, `aws-lc-rs`, `openssl`, `boring`, `rustls`, `chacha20poly1305`, `aes-gcm`, `ed25519-dalek`, `argon2`, `scrypt`) | Instantiate the crate's public client, vault, or session struct with fresh in-memory storage and the real crypto backend | Mocking crypto traits, bypassing key derivation or validation entry points, or compiling with a different crypto feature than production. |

### Fresh state per run

Construct a fresh service and state inside every test, every `proptest!` iteration, and `Space::init`. Watch for module-level globals that survive across boots:

- `std::sync::OnceLock`, `std::sync::LazyLock`, `once_cell::sync::Lazy`, `lazy_static!`, and `static` `Mutex`/`RwLock` maps (JWKS caches, rate limiters, nonce counters, revoked-token sets). Move them into the app state struct or expose a reset hook; otherwise state leaks between `proptest` shrinks and bounded branches.
- Database-backed services: run against a local throw-away database (Postgres template DB / rolled-back transaction, or fresh SQLite `:memory:` per boot).
- Mint principals through the real signup/login or token-signing path. Never insert session rows directly into storage to bypass authentication middleware.

### Snapshots and rewind

`assets/bounded.rs` supports an optional `.with_snapshot(...)` closure returning `Box<dyn FnOnce(&mut R) -> Result<(), String>>`:

- **In-memory state (`Clone`).** If the service or store derives `Clone` (either an owned `NotesService` or `Arc<RwLock<Store>>`), snapshot clones the inner state and restore writes it back:
  ```rust
  .with_snapshot(|h| {
      let saved = h.service.clone();
      Ok(Box::new(move |h| {
          h.service = saved;
          Ok(())
      }))
  })
  ```
- **SQL databases (`sqlx`, `diesel`).** If every operation in the check runs on one connection inside an open transaction, issue `SAVEPOINT ap_<depth>` on snapshot and `ROLLBACK TO SAVEPOINT ap_<depth>` on restore. If handlers check out independent connections from a pool, omit `.with_snapshot(...)` and let `explore()` replay each sequence from `init()`.
- **Mandatory sanity proof.** Before relying on snapshots in any check, write `sanity_snapshot_rewinds`: mutate every kind of state the service holds (create, edit, delete a record, revoke a session, register an account, advance any fake's log), restore, and assert the service answers identically to before, including the revoked session working again and the added account email being available again.

### Egress blocking

Rust binaries call OS sockets directly through `libc`, `mio`, `tokio`, `reqwest`, or `openssl`, so a test process cannot monkey-patch a single runtime socket prototype the way Node.js does. Enforce no-egress at three layers:

1. **Dependency and config injection.** Point every external endpoint URL in the harness config to a dead loopback address (such as `http://127.0.0.1:1`) or an in-memory fake implementing the client trait.
2. **Environment scrubbing.** Do not read `.env` files. Explicitly supply dummy values for every env var the crate reads and clear `HTTP_PROXY` / `HTTPS_PROXY` if an HTTP client reads them.
3. **OS-level network isolation.** Run `cargo test` inside an isolated network namespace where available (Linux `unshare -rn`, container `--network=none`, or a macOS `sandbox-exec` profile denying non-loopback `network-outbound`). Add a `sanity_no_egress` test that attempts a TCP connection to a non-loopback address (`93.184.216.34:443`) with a short timeout and asserts it fails immediately, or record in `scene.json` if OS isolation is unavailable on the host.

## Phases 4 to 6: Checkers, findings, mutation gate, and replay

Route each property to the strongest checker that can express it, using the same order as `SKILL.md`:

### 1. Exhaustive tests

Plain `#[test]` loops over the entire finite domain: every route or service method crossed with every credential shape (empty, malformed, unknown, revoked, wrong tenant) and ownership relation, or every crypto API crossed with every tamper class (flipped ciphertext byte, flipped tag byte, truncated tag, wrong AAD, wrong key, cross-owner blob swap). Assert both the refusal error and that stored state did not change.

### 2. Bounded sequence exploration (`assets/bounded.rs`)

Copy `<skill>/assets/bounded.rs` unchanged into `tests/autoprover/bounded.rs` and include it from `tests/autoprover_check.rs` via `#[path = "autoprover/bounded.rs"] mod bounded;`.

- Define `Step::new(label, |model, real| -> Result<(), String> { ... })` for every operation offered in the current model state. Return `Err(...)` instead of panicking inside `Step::run` and `invariant` so `explore()` can search shorter depths and report a shortest counterexample.
- Labels must be deterministic and derived solely from the model state (for example `Create(p0)`, `Patch(p1, #0)`). Duplicate labels in one state fail immediately as a harness error.
- Run with `bounded::explore(&space)`:
  - `AUTOPROVER_DEPTH=<N>` overrides `space.depth` (used during mutation runs).
  - `AUTOPROVER_SEQUENCE='Create(p0) | Patch(p1, #0)'` replays one exact sequence and stops at the violating step.
  - Passing runs append `{"at":...,"name":...,"depth":...,"sequences":...,"byLength":[...],"mode":"snapshot"|"replay","ms":...}` to `autoprover/logs/bounded.jsonl` unless `AUTOPROVER_MUTATION=1`.

### 3. Sampled property tests (`proptest` and `proptest-state-machine`)

Use `proptest` to vary payloads, user counts, and longer command sequences beyond the bounded alphabet:

- Configure `ProptestConfig::with_cases(cases)` (respecting `AUTOPROVER_RUNS` when set, e.g. `25` during mutation runs and `200+` for final checks).
- For stateful request sequences, implement `proptest_state_machine::ReferenceStateMachine` and `StateMachineTest` against the same reference model used by `bounded.rs`.
- `proptest` writes failing seeds to `proptest-regressions/` so counterexamples replay deterministically. Record the exact shrunk input sequence and reproduction command in commentary and the report.

### 4. Handling expected findings (`AUTOPROVER_SHOW_FINDINGS` and `AUTOPROVER_MUTATION`)

Wrap checks that expose a confirmed finding (or documented tool limit) in a small helper `run_finding` matching the semantics of `finding()` in TypeScript:

```rust
fn run_finding<T, F: FnOnce() -> Result<T, String>>(check: F) {
    if std::env::var("AUTOPROVER_MUTATION").as_deref() == Ok("1") {
        return; // skip so mutation baseline is green
    }
    let show = std::env::var("AUTOPROVER_SHOW_FINDINGS").as_deref() == Ok("1");
    match check() {
        Ok(_) if !show => panic!("expected finding to fail, but it passed (stale finding)"),
        Err(msg) if show => panic!("{msg}"),
        _ => {}
    }
}
```

- Default `cargo test --test autoprover_check`: exits 0 when every failure is a recorded finding, and fails loudly if a recorded finding stops failing (stale finding).
- Gatekeeper / replay run `AUTOPROVER_SHOW_FINDINGS=1 cargo test --test autoprover_check -- --nocapture`: panics on every finding and prints the full counterexample and replay line.
- Exact bounded replay:
  ```bash
  AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Create(p0) | Patch(p1, #0)' \
    cargo test --test autoprover_check note_isolation_between_accounts_bounded -- --exact --nocapture
  ```

### 5. Vacuity gate (`cargo-mutants` and planted-fault controls)

Run `cargo-mutants` scoped to the component's source files and the autoprover integration test binary:

```bash
AUTOPROVER_MUTATION=1 AUTOPROVER_DEPTH=3 AUTOPROVER_RUNS=25 \
  cargo mutants --file src/<target>.rs --output autoprover/logs/mutants \
  --timeout 60 -- --test autoprover_check
```

Read `autoprover/logs/mutants/mutants.out/outcomes.json` (and `missed.txt` / `caught.txt` / `timeout.txt`):

- `caught` and `timeout` (verify timeouts come from infinite loops or dropped responses, not an undersized `--timeout`) count as detected.
- `unviable` mutants failed to compile and are excluded.
- `missed` mutants inside the enforcement lines listed in `property_checks.json` make the property `WEAK` or `VACUOUS`. Strengthen the check or record a disposition (`equivalent`, `only tightens`, or `outside the property`) for the judge.
- **Planted-fault `[control]` tests.** For properties about something that must never appear (such as password hashes or secret keys never appearing in responses or logs), no source mutant of a clean handler will leak a secret it never formats. Write a companion `<property_title>_control` test that plants a real stored secret into the response path and asserts the exact same check function rejects it, and record `"control": "planted"` in `property_checks.json`.

### 6. Static and symbolic checks (optional)

- **Semgrep / CodeQL:** run pattern and taint rules over `src/` for hardcoded keys/nonces, weak RNGs, unverified TLS configs, and `==` on secrets. Treat every static hit as a lead and confirm it dynamically where reachable.
- **Kani (`cargo kani`):** for pure-Rust state transitions, bounds checks, constant-time helpers, or crypto wrappers without FFI, a `#[kani::proof]` harness gives a bounded symbolic proof over all inputs up to the unwind bound.
- **CBMC:** for crates that bind C code (`openssl-sys`, `boring-sys`, custom `extern "C"` wrappers), check the C shim against stubbed API state machines as in `references/crypto-static-symbolic.md`.

### 7. Known-bug replay in Rust

After all components close, search git history for past security fixes touching target files, then replay up to five candidates in a shared clone without re-downloading crates:

```bash
sha=<fix_commit>
root=$(git rev-parse --show-toplevel)
rel=$(git rev-parse --show-prefix)
dir="autoprover/.replay/$sha"
target_dir="$PWD/target"

git clone -q --shared "$root" "$dir"
cp -r tests/autoprover tests/autoprover_check.rs "$dir/${rel}tests/"

( cd "$dir/$rel"
  AUTOPROVER_SHOW_FINDINGS=1 CARGO_TARGET_DIR="$target_dir" \
    cargo test --offline --test autoprover_check -- --nocapture \
    > "$OLDPWD/autoprover/.replay/$sha.head.log" 2>&1 || true
  git revert --no-commit "$sha" &&
  AUTOPROVER_SHOW_FINDINGS=1 CARGO_TARGET_DIR="$target_dir" \
    cargo test --offline --test autoprover_check -- --nocapture \
    > "$OLDPWD/autoprover/.replay/$sha.reverted.log" 2>&1 || true )
rm -rf "$dir"
```

Compare per-test `ok` / `FAILED` lines between `head.log` and `reverted.log` (or pass `-Z unstable-options --format json` on nightly). Classify each candidate as `CAUGHT`, `MISSED`, or `BROKEN` per `references/check-loop.md` and record it in `autoprover/analysis/known_bugs.json`.

## Phase 7: Report notes

Follow `SKILL.md` Phase 7. For each held property, state the exact Rust evidence strength:

- `exhaustive` over the named domain (for example `6 protected ops x 4 invalid token shapes`).
- `bounded` with depth, alphabet, mode, and sequence count read from `autoprover/logs/bounded.jsonl`.
- `sampled` with `proptest` case count and maximum sequence length.
- `static` or `bounded-symbolic` with engine, rule or Kani unwind bound.

When `crypto_spec.json` is present, include every crypto crate from `Cargo.toml` and `Cargo.lock` (including transitive providers such as `rustls` -> `aws-lc-rs` vs `ring`) in the CBOM and post-quantum readiness review.

## Rust cryptographic and post-quantum pitfalls

Check these patterns during Phase 2 (`crypto_spec.json`) and turn every exposed obligation into an executable check in Phase 6:

- **Predictable or non-cryptographic RNGs.** `rand::rngs::SmallRng`, `StdRng::seed_from_u64(...)`, `ChaCha20Rng::seed_from_u64(...)` with fixed, counter, or `SystemTime` seeds, and custom hash-based counters must never generate keys, nonces, salts, or session tokens. Require `rand_core::OsRng`, `getrandom::getrandom`, `ring::rand::SystemRandom`, or `aws_lc_rs::rand::SystemRandom`.
- **Non-constant-time secret comparison.** Comparing MACs, HMAC tags, password digests, API keys, or session tokens with `==` or `!=` on `&[u8]`, `Vec<u8>`, or `String` short-circuits on the first differing byte. Require `subtle::ConstantTimeEq::ct_eq`, `ring::constant_time::verify_slices_are_equal`, or `aws_lc_rs::constant_time::verify_slices_are_equal`. Note that `HashMap<String, _>::get(token)` also leaks timing on raw secrets unless tokens are hashed first or compared in constant time.
- **Secret memory retention and `Debug` leaks.** Holding keys, seeds, or passwords in plain `String` or `Vec<u8>` leaves copies in heap memory after drop and across reallocations; deriving `Debug` or `Clone` on structs holding secrets leaks them into logs and panic output. Require `zeroize::{Zeroize, ZeroizeOnDrop}` or `zeroize::Zeroizing<T>` (or `secrecy::SecretBox`) and manual redacted `Debug` implementations.
- **Post-quantum hybrid TLS in `rustls` and `aws-lc-rs`.** `rustls` 0.23+ with the `aws_lc_rs` provider enables `X25519MLKEM768` (`aws_lc_rs::kx_group::X25519MLKEM768`) by default, mitigating harvest-now-decrypt-later (HNDL) attacks on TLS sessions carrying long-lived secrets or PII. Switching `rustls` to the `ring` feature, pinning classical `kx_groups` (`X25519`, `SECP256R1`), or terminating TLS via older `openssl`/`boring` configs without `X25519MLKEM768` silently drops PQ hybrid key exchange. Check both `Cargo.toml` features and runtime `CryptoProvider` setup.
- **Nonce reuse and missing AAD in AEAD crates.** `aead::AeadInPlace` (`chacha20poly1305`, `aes-gcm`) and `ring::aead::LessSafeKey` / `aws_lc_rs::aead::LessSafeKey` accept arbitrary caller-built nonces (`Nonce::from_slice`, `Nonce::assume_unique_for_key`) with no uniqueness enforcement (unlike `SealingKey<N: NonceSequence>`). Check for counter resets on restart, constant zero nonces, random 96-bit nonces reused across high message volumes (prefer `XChaCha20Poly1305` for random nonces or counter-based unique nonces), and empty AAD (`Aad::empty()`, `Payload { aad: b"", .. }`) that allows cross-owner or cross-record ciphertext substitution.
- **`openssl` and `boring` error handling and unsafe defaults.** Check for discarded `Result` or ignored `ErrorStack`, `Verifier::verify` returning `Ok(false)` treated carelessly, unauthenticated `Cipher::aes_256_cbc()` without Encrypt-then-MAC, and disabled certificate or hostname verification (`SslVerifyMode::NONE`, `set_verify_hostname(false)`).
- **Signature malleability and weak password KDFs.** With `ed25519-dalek`, check `verify_strict` versus `verify` when signature uniqueness matters (for example replay protection keyed by signature bytes). With `argon2` and `scrypt`, check that custom `Params` do not downgrade memory or work cost below safe baselines, and flag raw `sha2::Sha256` / `blake3` used directly for password hashing.

## Pitfalls

- **Async runtime per test or per iteration.** Building a `tokio::runtime::Runtime` inside every `proptest!` case or `bounded::Step` spawns threads rapidly and stalls under load. Create one single-threaded runtime (`tokio::runtime::Builder::new_current_thread().enable_all().build()`) per test or inside the harness and reuse `rt.block_on(...)`. Never nest `rt.block_on(...)` inside an already-running `#[tokio::test]`.
- **Global `OnceLock` / `LazyLock` caches surviving boots.** Static caches, metrics registries, and connection pools persist across every test in the same integration test binary and across every `proptest` shrink. Inject them via app state instead of globals, or document the leak as a harness limit.
- **`cargo-mutants` timeouts and compile overhead.** Running `cargo mutants` across a whole workspace with default `proptest` case counts and deep bounded checks triggers false timeouts. Always pass `AUTOPROVER_MUTATION=1 AUTOPROVER_DEPTH=3 AUTOPROVER_RUNS=25`, narrow `--file` to the component's source files, filter to `-- --test autoprover_check`, and set `--timeout` based on a timed baseline run.
- **Process-global environment variables under parallel `cargo test`.** Rust runs `#[test]` functions on multiple threads in one process (`std::env::set_var` is race-prone and `unsafe` in Rust 2024). Never mutate `AUTOPROVER_*` variables inside test code; pass them in the shell per command invocation.
- **Leftover `target/` artifacts in eval or replay trees.** Set `CARGO_TARGET_DIR` to a shared build directory during replay or fixture runs so throw-away clones do not duplicate gigabytes of compiled dependencies or dirty the source tree.
