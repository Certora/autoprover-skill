# Static rules and native-boundary symbolic checking for crypto usage

Dynamic checks (`crypto-spy.ts`, `bounded.ts`, `fast-check`) prove behavior along executed paths and catch cross-call misuse such as nonce reuse, deterministic seeds, and missing AAD binding. They cannot inspect code paths that no test reached (for example, a rarely hit error fallback that substitutes a hardcoded key or falls back to `Math.random()`).

Two complementary checkers close that gap:

1. **Static taint & pattern rules** (Semgrep / CodeQL) over the TypeScript/JavaScript source — bundled in `assets/crypto-rules/semgrep/crypto-usage.yaml` with its required bad/ok fixture pair.
2. **Symbolic / bounded model checking (CBMC / KLEE)** — an optional extension when a Node/TypeScript project includes a **native C/C++ addon** (N-API / node-gyp) calling OpenSSL, BoringSSL, or libsodium C APIs directly.

**Status notice:** Neither `semgrep`, `codeql`, `cbmc`, nor `klee` was installed on the machine where v0.5.0 was authored. The Semgrep rule pack and its bad/ok fixtures are syntactically complete starting artifacts, but **not yet exercised on a live Semgrep binary here**; verify them on their fixture pair (`semgrep --test` or running against `crypto-usage.bad.ts` and `crypto-usage.ok.ts`) before relying on silence on any target. The CBMC/KLEE native-addon workflow is likewise **unexercised guidance**.

---

## 1. Static taint & typestate rules (Semgrep / CodeQL)

### Bundled Semgrep rule pack

Copy `assets/crypto-rules/semgrep/crypto-usage.yaml` (and its fixture pair `crypto-usage.bad.ts` / `crypto-usage.ok.ts`) into `autoprover/rules/crypto/` and verify the control first:

```bash
# Control check: every rule MUST fire on bad.ts and stay silent on ok.ts
semgrep --config autoprover/rules/crypto/crypto-usage.yaml autoprover/rules/crypto/crypto-usage.bad.ts
semgrep --config autoprover/rules/crypto/crypto-usage.yaml autoprover/rules/crypto/crypto-usage.ok.ts

# Target scan:
semgrep --config autoprover/rules/crypto/crypto-usage.yaml --json --output autoprover/logs/crypto_semgrep.json src/
```

What the bundled rule pack checks across OpenSSL (`node:crypto`), BoringSSL/TLS options, and libsodium (`libsodium-wrappers` / `sodium-native`):

| Rule ID | Kind | What it catches |
|---|---|---|
| `crypto-non-random-seed-or-iv` | taint | `Math.random()`, `Date.now()`, `performance.now()`, or string/buffer literals flowing into `createCipheriv` IV, `scrypt`/`pbkdf2` salt, `crypto_sign_seed_keypair`, `crypto_box_seed_keypair`, `randombytes_buf_deterministic`, or `crypto_aead_*`/`crypto_secretbox_*` nonce |
| `crypto-hardcoded-or-fallback-key` | taint | String/Buffer literals or `env.X ?? "literal"` / `env.X \|\| "literal"` flowing into cipher keys, HMAC keys, `crypto_aead_*`, or `crypto_secretbox_*` |
| `crypto-weak-password-kdf` | pattern | Single-pass `createHash("sha256"\|"sha512"\|"md5"\|"sha1")` used to derive a key directly into `createCipheriv` / `crypto_secretbox` / `crypto_aead_*`, or `pbkdf2*` with iterations < 600000 |
| `crypto-weak-cipher-or-hash` | pattern | `aes-*-ecb`, `des*`, `rc4`, `bf*`, unauthenticated `aes-*-cbc` / `aes-*-ctr`, or `md5`/`sha1` in `createHmac`/`createSign` |
| `crypto-non-constant-time-mac-compare` | pattern | `===`, `!==`, or `.equals()` comparing `.digest(...)`, `hmac`, `mac`, `signature`, `authTag`, or `token` instead of `timingSafeEqual` / `sodium.memcmp` |
| `crypto-tls-verification-disabled` | pattern | `rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED = "0"`, or `checkServerIdentity: () => undefined` |
| `crypto-gcm-missing-auth-tag` | pattern | `createDecipheriv` with `gcm`/`ccm`/`ocb` where `setAuthTag` is never called in the same function |
| `crypto-rsa-unsafe-padding` | pattern | `RSA_NO_PADDING` or `RSA_PKCS1_PADDING` in `publicEncrypt`/`privateDecrypt` |

Remember the Semgrep OSS limit (`references/static-flow.md`): open-source Semgrep tracks taint **intra-procedurally** (within one function). If a predictable seed or hardcoded key is produced in helper `A()` and passed into `createCipheriv` in function `B()`, Semgrep OSS will miss it — `crypto-spy.ts` dynamic provenance tracking AND/OR CodeQL inter-procedural taint are what catch cross-function flows.

### CodeQL inter-procedural queries (optional; check license first)

When the project is open source (or the user confirms CodeQL licensing) and `codeql` is installed, write a JS/TS `TaintTracking::Configuration` query for cross-file flows:

- **Source:** `Math.random()`, `Date.now()`, string/buffer literals, `process.env.X ?? <literal>`, or un-salted `createHash(...)`.
- **Sink:** key/IV/nonce/salt/seed parameters of `node:crypto` and `libsodium-wrappers`/`sodium-native` calls.
- **Sanitizer:** `crypto.randomBytes`, `crypto.scrypt*`, `crypto.pbkdf2*` (with high iteration count), `crypto.hkdf*`, `sodium.randombytes_buf`, `sodium.crypto_pwhash`, `sodium.crypto_kdf_derive_from_key`.

Confirm every static match by driving it with a dynamic check; report unconfirmed static leads separately from confirmed findings.

---

## 2. Symbolic / bounded model checking for native C/C++ crypto addons (CBMC / KLEE)

Some Node/TypeScript applications invoke **OpenSSL**, **BoringSSL**, or **libsodium** through a native C/C++ addon (`binding.gyp`, N-API, `node-addon-api`) rather than (or in addition to) `node:crypto` and `libsodium-wrappers`. Stryker and `crypto-spy.ts` cannot mutate or instrument inside a compiled `.node` binary.

When Phase 0 finds C/C++ crypto glue in the target and `cbmc` (or `klee`) is installed, treat the C/C++ wrapper as its own component and verify its library-usage contracts by **replacing the crypto library with ghost-state contract stubs** and running a bounded model checker over the wrapper's entry points:

### Ghost-state contract stubs (the pattern)

Instead of symbolically executing AES or SHA-256 internals (which causes immediate state explosion), link the client wrapper against small C stub models of OpenSSL/BoringSSL/libsodium that track **usage ghost state** and assert the feature obligations from `references/crypto-libraries.md`:

```c
/* Example CBMC ghost-state model for OpenSSL / BoringSSL / libsodium usage */
#include <assert.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* Ghost state: track which buffers hold CSPRNG bytes and which (key, iv) pairs were used */
static bool csprng_tag[MAX_ALLOCS];
static uint8_t used_ivs[MAX_OPS][12];
static int used_iv_count = 0;

int RAND_bytes(unsigned char *buf, int num) {
    /* Non-deterministically model both success (1) and failure (0) in OpenSSL */
    int ok = nondet_int() ? 1 : 0;
    if (ok == 1) {
        for (int i = 0; i < num; i++) buf[i] = nondet_uchar();
        mark_csprng(buf, num);
    }
    return ok;
}

int EVP_EncryptInit_ex(EVP_CIPHER_CTX *ctx, const EVP_CIPHER *type,
                       ENGINE *impl, const unsigned char *key,
                       const unsigned char *iv) {
    /* Obligation 1: forbidden weak ciphers */
    __CPROVER_assert(!is_weak_cipher(type), "cipher must be authenticated AEAD");
    /* Obligation 2: key must come from CSPRNG or KDF, never hardcoded/low-entropy */
    __CPROVER_assert(is_csprng_or_kdf(key), "key must not be hardcoded or predictable");
    /* Obligation 3: IV must come from CSPRNG and never repeat under the same key */
    __CPROVER_assert(is_csprng(iv), "IV must be selected from CSPRNG");
    __CPROVER_assert(!iv_already_used(key, iv), "IV must never be reused under same key");
    record_iv(key, iv);
    return 1;
}
```

Similarly, stub:
- **`EVP_DigestVerifyFinal` / `ECDSA_verify` (OpenSSL):** non-deterministically return `-1` (error), `0` (invalid), or `1` (valid), and assert the client rejects both `0` and `-1` (catches `if (verify(...))` truthy bugs!).
- **`EVP_DecryptUpdate` + `EVP_DecryptFinal_ex` (OpenSSL) / `EVP_AEAD_CTX_open` (BoringSSL):** taint the output buffer until `final`/`open` returns `1`; assert the client never returns or branches on tainted plaintext when verification fails.
- **`sodium_init()` + `crypto_aead_*` / `crypto_sign_seed_keypair` (libsodium):** assert `sodium_init()` was called and checked `>= 0` before any `crypto_*` call; assert seed passed to `crypto_sign_seed_keypair` carries the `csprng` ghost tag; assert `sodium_memzero` was called on secret stack buffers before return.

### Running CBMC / KLEE

```bash
# CBMC: bounded proof up to --unwind K over client harness driver
cbmc --unwind 8 --unwinding-assertions --trace \
  autoprover/native/crypto_stubs.c \
  autoprover/native/driver.c \
  src/native/crypto_wrapper.c
```

- **Evidence strength:** Report CBMC passes as `bounded-symbolic (CBMC, unwind=K, abstract crypto stubs)` — never as an unbounded proof or a proof of the underlying OpenSSL/BoringSSL/libsodium implementation itself (which is abstracted by the stubs).
- **Vacuity control:** Plant a fault in the driver or wrapper copy (or negate one guard) and confirm CBMC produces a `--trace` counterexample.
- **When CBMC/KLEE is unavailable:** Record native C/C++ crypto internals as a coverage gap in `scene.json` and `report.md`, and verify the addon dynamically from Node via `crypto-spy.ts` (at the JS↔N-API boundary) plus Semgrep C/C++ rules.
