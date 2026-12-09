# Go language guide: web backends and cryptographic clients

This guide maps Phases 0 through 7 of `certora-autoprover-web2` to Go services (`net/http`, `chi`, `gin`, `echo`, `fiber`, `gRPC`) and Go cryptographic clients (`crypto/cipher`, `crypto/rand`, `crypto/tls`, `crypto/subtle`, `crypto/mlkem` in Go 1.24+, `golang.org/x/crypto/*`, and BoringCrypto).

The working reference fixture is `evals/fixtures/notes-api-go/`. Its harness and checks run with Go stdlib only (`go 1.22+`) and no network access.

## Layout under `autoprover/`

| Path | Purpose |
|---|---|
| `autoprover/harness/bounded.go` | Copied unchanged from `<skill>/assets/bounded.go` (`package harness`): `Explore[M, R]`, bounded sequence search with shortest-counterexample reporting and `AUTOPROVER_SEQUENCE` replay. |
| `autoprover/harness/app.go` | `Boot()`: fresh production handler and store, principal pool minted through the real auth routes, `Call()`, `Routes()`, and `Snapshot()`. |
| `autoprover/harness/runs.go` | `Finding(t, fn)` helper handling `AUTOPROVER_SHOW_FINDINGS=1` and `AUTOPROVER_MUTATION=1`, plus shared `rapid` / bounded defaults. |
| `autoprover/harness/egress.go` | Custom `http.Transport` whose `DialContext` refuses every non-loopback address. |
| `autoprover/checks/*_test.go` | Sanity suite (`sanity_test.go`) and one check file per component (`<slug>_test.go`). |
| `autoprover/logs/` | Machine-readable `go test -json` logs, `bounded.jsonl`, gatekeeper output, and mutation reports. Add `autoprover/logs/` and `autoprover/.replay/` to `.gitignore`. |

If checks need package-private access to inspect stored password hashes or deep-copy unexported store maps, place the check file in the target package (`autoprover_test.go` in `package <target>`) and import `<module>/autoprover/harness` for `bounded.go`.

## Phase 0: Preflight and toolchain

Check what is installed and verify the project builds and passes its own tests before writing any harness code:

```bash
go version
go test -count=1 ./...
go test -race -count=1 ./...
```

Record the exact commands and available tools in `autoprover/analysis/toolchain.json`:

- **Test runner:** `go test -count=1 -json ./...` (always pass `-count=1` so Go's test cache never replays stale passes).
- **Property-based testing:** prefer `pgregory.net/rapid` (supports stateful state machines via `rapid.StateMachineActions`, automatic shrinking, and deterministic replay via `-rapid.seed=<N> -rapid.checks=<N>`). When external dependencies cannot be added, use Go's stdlib `testing/quick` for stateless properties and `assets/bounded.go` for stateful sequences.
- **Mutation testing (vacuity gate):** check for `gremlins` (`command -v gremlins`) or `go-mutesting` (`command -v go-mutesting`). If neither is installed, note the gap in `toolchain.json` and pair checks with planted-fault `[control]` tests where applicable.
- **Static analysis (optional leads):** `gosec ./...`, `govulncheck ./...`, `semgrep --config p/golang`, or `codeql` (`--language=go`). Static findings are leads until confirmed by a dynamic check or documented as unconfirmed.

## Phases 1 and 2: Target analysis and attack surface

Extract the live route or RPC inventory directly from the router rather than trusting documentation alone:

- **`net/http` (`http.ServeMux`, Go 1.22+):** `ServeMux` does not expose its registered patterns reflectively. If the app mounts routes through a thin registration helper or wrapper, inspect that table; otherwise enumerate every `Handle` / `HandleFunc` call and verify it against the sanity witness table.
- **`chi`:** `chi.Walk(router, func(method, route string, ...)` enumerates every mounted route across nested sub-routers.
- **`gin`:** `engine.Routes()` returns every registered `(Method, Path)` pair.
- **`echo`:** `e.Routes()` returns every registered route.
- **`fiber`:** `app.GetRoutes()` returns every registered route across groups.
- **`gRPC`:** `srv.GetServiceInfo()` returns every registered service and unary/streaming method.

Audit middleware attachment per group (`chi.Group`, `gin.RouterGroup`, `echo.Group`, gRPC `UnaryInterceptor` / `StreamInterceptor`). A frequent Go defect is mounting auth middleware on one group while registering a sibling route on the root router. Also scan for package-level mutable state (`http.DefaultServeMux`, package `var` caches, global `sync.Map`, singleton `*sql.DB`).

## Phase 3: In-process harness setup

Assemble the service through the exact production constructor (`NewHandler`, `NewRouter`, `NewServer`). Do not call individual handler functions directly; that bypasses middleware, path-parameter extraction, body-size limits, and panic recovery.

### In-process entry by framework

| Framework | In-process entry | What a careless harness skips |
|---|---|---|
| `net/http` (stdlib `ServeMux`) | Build the production `http.Handler` and call `h.ServeHTTP(httptest.NewRecorder(), req)` (zero sockets). Use one shared `httptest.NewServer(h)` on `127.0.0.1` only when real HTTP/1.1 framing, chunked streaming, or `r.RemoteAddr` matters. | Top-level middleware wrapped in `main()` around the mux, or `http.HandleFunc` calls on `http.DefaultServeMux`. |
| `chi` | `chi.NewRouter()` implements `http.Handler`: drive with `httptest.NewRecorder()`. | Middleware applied in `main()` before `http.ListenAndServe`. |
| `gin` | Call the production engine factory (`gin.SetMode(gin.TestMode)`), drive `engine.ServeHTTP(httptest.NewRecorder(), req)`. | Global middleware registered outside the factory, or trusted-proxy / recovery configuration. |
| `echo` | Call the production `echo.Echo` factory, drive `e.ServeHTTP(httptest.NewRecorder(), req)`. | `e.Use(...)` middleware or custom `HTTPErrorHandler` attached in `main()`. |
| `fiber` | `resp, err := app.Test(req, -1)` runs in-process over `fasthttp` with no socket (`fiber.App` does not implement `net/http.Handler`). | Global middleware or `fiber.Config` error handlers configured only in `main()`. |
| `gRPC` | `lis := bufconn.Listen(1 << 20)` with `grpc.NewServer(opts...)` and `grpc.NewClient("passthrough:///bufnet", grpc.WithContextDialer(dialer), grpc.WithTransportCredentials(insecure.NewCredentials()))`. | Production `UnaryServerInterceptor` / `StreamServerInterceptor` chains (auth, rate limit, metadata extraction) if you call the service struct methods directly instead of going through `bufconn`. |
| Crypto client / SDK | Instantiate the exported client or vault constructor with fresh in-memory storage and real `crypto/*` or `x/crypto/*` primitives. | Mocking `crypto/cipher` or bypassing key derivation, nonce generation, or header validation helpers. |

If `main()` builds the router and calls `http.ListenAndServe` in one function, ask the user for the single split that extracts `NewHandler(...) http.Handler`, and record it in `project_edits.json`.

### Fresh state per run and snapshots

- **Fresh state per execution:** call `Boot()` inside every test and inside every `rapid.Check` iteration, never once in `TestMain` or a shared package variable.
- **In-memory snapshots:** for bounded checks, deep-copy every map and slice field in the store (under the store's mutex if present) and return a restore closure that writes clean copies back. Never copy a struct containing a `sync.Mutex` by value.
- **Database snapshots:** when all requests in a bounded check execute against one `*sql.Tx`, wrap each step in `SAVEPOINT sp_N` and restore with `ROLLBACK TO SAVEPOINT sp_N`. If handlers open independent connections from `*sql.DB`, omit `Snapshot` and let `harness.Explore` replay from `Init`.
- **Rewind proof:** the sanity suite must mutate every kind of state the service stores (create, update, delete a record; log out a session; register a new account), call `restore()`, and verify that read-back state matches before, the logged-out token works again, and the new email can sign up again.

### Egress blocking

Replace `http.DefaultTransport` (and any `*http.Client` injected into the service) with a transport whose `DialContext` rejects every destination except loopback:

```go
func NoEgressTransport() *http.Transport {
	dialer := &net.Dialer{}
	return &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, fmt.Errorf("egress refused by the harness: bad address %q", addr)
			}
			if host != "localhost" {
				ip := net.ParseIP(host)
				if ip == nil || !ip.IsLoopback() {
					return nil, fmt.Errorf("egress refused by the harness: %s", addr)
				}
			}
			return dialer.DialContext(ctx, network, addr)
		},
	}
}
```

Note what this does not intercept: direct `net.Dial` calls that bypass `http.Transport`, CGO/native libraries opening sockets directly, and external subprocesses. If the service uses any of those, record it in `scene.json`.

### Sanity checks before Phase 4

Verify all five before writing security properties:

1. Live route inventory equals the witness table in both directions.
2. Every route returns `2xx` for its witness request.
3. Egress to a non-loopback host (`http://example.com/`, `https://93.184.216.34/`) is refused.
4. Snapshot restore rewinds every kind of state (if `Snapshot` is used).
5. Parallel determinism holds under the race detector:

```bash
go test -race -count=5 -parallel=8 ./...
```

## Phases 4, 5, and 6: Checks, iteration, vacuity, gatekeeper, and replay

### 1. Exhaustive table-driven checks

When a domain is finite (routes x credential shapes, roles x actions, JWT tamper cases), enumerate every combination instead of sampling, and assert the exact count of checks executed:

```go
checked := 0
for _, r := range routes {
	if public[r.Method+" "+r.Path] {
		continue
	}
	for _, hdr := range badCredentials {
		res := h.call(r.Method, fillParams(r.Path), -1, hdr, bodyFor(r.Method))
		if res.status != http.StatusUnauthorized {
			t.Fatalf("%s %s with %v: got %d, want 401", r.Method, r.Path, hdr, res.status)
		}
		checked++
	}
}
want := (len(routes) - len(public)) * len(badCredentials)
if checked != want || checked == 0 {
	t.Fatalf("checked %d cases, want %d", checked, want)
}
```

### 2. Bounded sequence exploration (`assets/bounded.go`)

Copy `<skill>/assets/bounded.go` unchanged into `autoprover/harness/bounded.go`. Wire a `harness.Space[M, R]` with:

- `Init`: boots a fresh service with real authenticated principals and returns an empty reference model `M`.
- `Steps(model M)`: returns a finite, deterministic slice of `harness.Step[M, R]` derived strictly from `model` (never from responses or wall clock; sort any map keys before iterating). Each `Label` must be unique in that state (for example `"Create(p0)"`, `"Patch(p1, #0)"`).
- `Invariant(model M, real R)`: reads state back through the service's HTTP/RPC API and compares against `model`.
- `CloneModel(model M) M`: deep-copies any slices, maps, or pointers in `M` so snapshot branches do not alias each other.
- `Snapshot(real R)`: optional rewind hook proven by sanity.

When a violation occurs, `Explore` searches every shorter depth and returns a shortest counterexample with its replay command:

```text
bounded: "note_isolation_between_accounts" is violated by a sequence of 2 step(s), a shortest one (every shorter sequence was checked):
  1. Create(p0)
  2. Patch(p1, #0)
cause: PATCH /notes/... as p1: expected 404, got 200
replay: AUTOPROVER_SEQUENCE='Create(p0) | Patch(p1, #0)'
```

Replay a single sequence with:

```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Create(p0) | Patch(p1, #0)' \
  go test -count=1 -v -run Test_note_isolation_between_accounts_bounded ./...
```

Passing runs append one JSON record (`at`, `name`, `depth`, `sequences`, `byLength`, `mode`, `ms`) to `autoprover/logs/bounded.jsonl` unless `AUTOPROVER_MUTATION=1` is set.

### 3. Stateful randomized checks (`pgregory.net/rapid`) and `-race`

Use `pgregory.net/rapid` to vary payloads, user counts, and longer command sequences beyond the bounded alphabet:

```go
func Test_note_isolation_between_accounts_rapid(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		h, err := boot(2, nil)
		if err != nil {
			rt.Fatal(err)
		}
		sm := &noteMachine{h: h}
		rt.Repeat(rapid.StateMachineActions(sm))
	})
}
```

Replay a `rapid` counterexample deterministically using the seed printed in the failure output:

```bash
go test -count=1 -v -run Test_note_isolation_between_accounts_rapid -rapid.seed=<SEED> ./...
```

Run concurrency properties (concurrent token revocation, parallel nonce allocation, simultaneous balance updates) with `go test -race -count=1 ./...`. The Go race detector catches unsynchronized map reads/writes, racy counter increments on AEAD nonces, and shared mutable middleware state that single-threaded tests miss.

### 4. Recording findings with `AUTOPROVER_SHOW_FINDINGS=1`

Wrap checks that expose a confirmed bug in a `finding` helper so normal runs stay green while the bug exists, fail if the bug is fixed without updating the record, skip under mutation runs, and fail with the full counterexample under `AUTOPROVER_SHOW_FINDINGS=1`:

```go
func finding(t *testing.T, fn func() error) {
	t.Helper()
	if os.Getenv("AUTOPROVER_MUTATION") == "1" {
		t.Skip("expected finding skipped under AUTOPROVER_MUTATION=1")
	}
	err := fn()
	if os.Getenv("AUTOPROVER_SHOW_FINDINGS") == "1" {
		if err != nil {
			t.Fatal(err)
		}
		return
	}
	if err == nil {
		t.Fatal("stale finding: check passed without exposing the recorded bug")
	}
	t.Logf("expected finding reproduced:\n%v", err)
}
```

### 5. Gatekeeper verification with `go test -json`

Run the gatekeeper check with `-count=1 -json` and `AUTOPROVER_SHOW_FINDINGS=1`:

```bash
AUTOPROVER_SHOW_FINDINGS=1 go test -count=1 -json ./... > autoprover/logs/<slug>_gate<N>.jsonl
```

`scripts/gatekeeper.mjs` auto-detects `go test -json` NDJSON events (`Action: "pass"|"fail"|"skip"` with `Test` names) directly:

```bash
node <skill>/scripts/gatekeeper.mjs verify \
  --properties autoprover/properties/<slug>.properties.json \
  --checks autoprover/properties/<slug>.property_checks.json \
  --results autoprover/logs/<slug>_gate<N>.jsonl \
  --lock autoprover/properties/properties.lock.json
```

Pay attention to test naming for `scripts/gatekeeper.mjs`, which attributes a test to a property when the test name contains `<property_title>` as a whole word (bounded by characters outside `[A-Za-z0-9_]`):

- Preferred naming for subtests: `t.Run("<property_title>", ...)` inside a top-level `Test<Component>` produces `TestNotes/note_isolation_between_accounts`, where `/` is a word boundary.
- A top-level test like `Test_note_isolation_between_accounts` puts `_` directly before the title, which does not match whole-word attribution; wrap checks in `t.Run("<property_title>", ...)` when wiring them to `gatekeeper.mjs`.

### 6. Vacuity gating (`gremlins` / `go-mutesting`) and planted-fault controls

- **With `gremlins`:** run under `AUTOPROVER_MUTATION=1` (and lower `AUTOPROVER_DEPTH=3`) so recorded findings are skipped and the baseline run is green:

```bash
AUTOPROVER_MUTATION=1 AUTOPROVER_DEPTH=3 gremlins unleash --output-statuses=lk ./... > autoprover/logs/<slug>_mutation<N>.log 2>&1
```

- **With `go-mutesting`:** scope to the enforcement files:

```bash
AUTOPROVER_MUTATION=1 AUTOPROVER_DEPTH=3 go-mutesting ./notes.go > autoprover/logs/<slug>_mutation<N>.log 2>&1
```

Inspect every surviving mutant on the property's enforcement lines (ownership comparison, token validation, length check, constant-time compare). Either strengthen the check or record a disposition (`equivalent`, `only tightens`, or `outside the property`) in the commentary.

- **Planted-fault `[control]` tests:** for properties about something that must never appear (password hashes or salts never appearing in responses, keys never written to logs), no source mutant makes a handler emit a field it never touched. Write a companion control test (such as `Test_password_material_never_leaves_the_service_control` or `t.Run("password_material_never_leaves_the_service [control]", ...)`) that wraps the handler to inject a stored secret into a response and asserts that the exact same check function rejects it. Mark the mapping entry `"control": "planted"`.

### 7. Known-bug replay

Search git history for past security fixes touching the target files, then replay each fix in an isolated shared clone using `go test -count=1 -json`:

```bash
sha=<fix-commit>
root=$(git rev-parse --show-toplevel)
rel=$(git rev-parse --show-prefix)
dir="autoprover/.replay/$sha"
git clone -q --shared "$root" "$dir"
cp -r autoprover "$dir/${rel}"
( cd "$dir/$rel"
  AUTOPROVER_SHOW_FINDINGS=1 go test -count=1 -json ./... > "$OLDPWD/autoprover/.replay/$sha.head.jsonl"
  git revert --no-commit "$sha" &&
  AUTOPROVER_SHOW_FINDINGS=1 go test -count=1 -json ./... > "$OLDPWD/autoprover/.replay/$sha.reverted.jsonl" )
node <skill>/scripts/replay-diff.mjs \
  --head "autoprover/.replay/$sha.head.jsonl" \
  --reverted "autoprover/.replay/$sha.reverted.jsonl"
rm -rf "$dir"
```

If `git revert` hits a conflict at HEAD, check out `$sha` first in the clone (`git checkout -q "$sha"`), run the baseline at `$sha`, then revert `$sha` and run again. Record each candidate's verdict (`CAUGHT`, `MISSED`, `BROKEN`) in `autoprover/analysis/known_bugs.json`.

## Go cryptographic and post-quantum checks

Inspect and dynamically test every cryptographic touchpoint in Go services and crypto clients:

| Risk area | What to look for in Go | Required behavior / check |
|---|---|---|
| Weak PRNG | `math/rand` or `math/rand/v2` used for keys, nonces, IVs, salts, session tokens, CSRF tokens, or password resets. Even though `math/rand/v2` auto-seeds, it is not a CSPRNG. | Use `crypto/rand.Read` / `io.ReadFull(rand.Reader, buf)`, `crypto/rand.Int`, or Go 1.24+ `crypto/rand.Text`. Fail static checks (`gosec G404`) and verify output entropy/uniqueness dynamically. |
| Ignored RNG errors | `rand.Read(buf)` or `io.ReadFull(rand.Reader, buf)` with ignored error return. On Go < 1.24 (or custom `io.Reader` injections), a failed read leaves `buf` zeroed. | Always check the returned `error` (Go 1.24+ panics/crashes inside `crypto/rand.Read` on OS failure, but libraries targeting Go 1.22/1.23 or accepting `randReader io.Reader` must still handle errors). |
| AEAD nonce reuse (`cipher.NewGCM`) | `cipher.NewGCM(block)` uses a 12-byte (96-bit) nonce. Reusing `(key, nonce)` breaks both confidentiality and GHASH authentication. Also watch `cipher.NewGCMWithNonceSize` (non-standard nonce size) and `cipher.NewGCMWithTagSize` (truncated tag). | Assert via dynamic tests (including `go test -race`) that repeated or concurrent encryptions under the same key never reuse a nonce and always fail decryption on 1-bit ciphertext, tag, or AAD tampering. For high-volume random nonces (> 2^32 messages per key), prefer `golang.org/x/crypto/chacha20poly1305.NewX` (XChaCha20-Poly1305, 24-byte nonce) or HKDF key rotation. |
| Timing leaks in secret comparison | Comparing MACs, HMACs, session tokens, API keys, or password hashes with `==` or `bytes.Equal`. | Require `crypto/subtle.ConstantTimeCompare(a, b) == 1` (or `hmac.Equal(a, b)` for HMACs) on fixed-length digests. Note that `subtle.ConstantTimeCompare` returns `0` immediately when `len(a) != len(b)`. |
| Weak TLS configuration | `tls.Config{InsecureSkipVerify: true}` without a pinned `VerifyPeerCertificate`, `MinVersion` below `tls.VersionTLS12` (or `tls.VersionTLS13` for PQ readiness), or `CipherSuites` including `TLS_RSA_*` / `CBC` suites. | Assert `InsecureSkipVerify == false` and `MinVersion >= tls.VersionTLS13` (or `TLS 1.2` with AEAD-only suites when legacy peers require it). |
| Password hashing | Unsalted `sha256.Sum256`, `md5.Sum`, or low-cost KDF parameters for user passwords. | Use `golang.org/x/crypto/argon2.IDKey`, `golang.org/x/crypto/scrypt.Key`, or Go 1.24+ `crypto/pbkdf2.Key` with a fresh 16-byte `crypto/rand` salt. |
| `golang.org/x/crypto/nacl` | `nacl/secretbox` (XSalsa20-Poly1305, 256-bit key) is symmetric and PQ-safe. `nacl/box` (X25519 + XSalsa20-Poly1305) uses classical X25519 key agreement and is vulnerable to Harvest Now, Decrypt Later (HNDL). | Keep `nacl/secretbox` or migrate to `chacha20poly1305.NewX` for symmetric data; replace long-lived `nacl/box` envelopes with hybrid X25519 + ML-KEM-768. |
| Go 1.24+ post-quantum primitives | Native `crypto/mlkem` (FIPS 203: `mlkem.GenerateKey768`, `mlkem.GenerateKey1024`) and default TLS 1.3 hybrid key exchange `tls.X25519MLKEM768`. | Check `go.mod` and container base images: Go 1.22/1.23 lack native `crypto/mlkem` and default `X25519MLKEM768`. Verify production configs do not set `GODEBUG=tlsmlkem=0` and do not hard-code `tls.Config.CurvePreferences` to `{tls.X25519, tls.CurveP256}`, which strips `tls.X25519MLKEM768`. |
| BoringCrypto / FIPS builds | `GOEXPERIMENT=boringcrypto` (CGO Linux `amd64`/`arm64`) routes stdlib AES, SHA, HMAC, RSA, ECDSA, and TLS through a FIPS-validated BoringCrypto module; Go 1.24+ adds pure-Go `GOFIPS140=v1.0.0` / `GODEBUG=fips140=on`. | Remember that `GOEXPERIMENT=boringcrypto` does not govern `golang.org/x/crypto/*` (`argon2`, `chacha20poly1305`, `nacl`). If FIPS compliance is a stated requirement, add a sanity check asserting `boring.Enabled()` or `fips140.Enabled()` and verify no non-FIPS `x/crypto` primitive handles FIPS-scoped data. |

## Phase 7: Reporting and Go-specific pitfalls

Report every check with its exact evidence class and bounds (for example: `HELD (exhaustive over 6 routes x 5 credential shapes = 30 cases)` or `VIOLATED (bounded, shortest sequence of 2 steps: Create(p0) | Patch(p1, #0))`).

Common Go pitfalls to avoid during verification:

- **Cached `go test` passes:** `go test ./...` caches passing package results. Always pass `-count=1` for verification, gatekeeper, and replay runs.
- **Package-level global state and `http.DefaultServeMux`:** `http.HandleFunc` mutates a process-wide mux, causing panics on duplicate registration and cross-test contamination. Always construct a fresh `http.NewServeMux()` (or framework router) inside the factory.
- **Goroutine leaks:** unclosed `httptest.Server` (`defer srv.Close()`), unread/unclosed `resp.Body` (`defer resp.Body.Close()`), and background goroutines without `context.Context` cancellation accumulate across property iterations and trigger timeouts or race failures. Register teardown with `t.Cleanup` and check goroutine stability when testing long-lived services.
- **Randomized map iteration in bounded `Steps`:** Go randomizes `for k := range m` order on every run. Always sort keys before constructing the `[]Step` slice returned by `Space.Steps`, or sequence order will drift between runs.
- **Shallow struct copies in `Space.CloneModel`:** Go copies struct values shallowly. If `M` contains slices, maps, or pointers, omitting `CloneModel` lets one branch mutate sibling branches silently.
- **Copying `sync.Mutex` in snapshots:** never copy a store struct by value when it embeds or contains a `sync.Mutex` (`go vet` flags `copylocks`); snapshot only the underlying data maps and slices under the lock.
