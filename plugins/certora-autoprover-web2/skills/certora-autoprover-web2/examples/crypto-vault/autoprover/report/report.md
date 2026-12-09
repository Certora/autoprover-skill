# Verification report: crypto-vault

Target: `src/` (cryptographic secrets vault client library). Design document: `docs/design.md`. Checked in-process against `createVault()` with real OpenSSL (`node:crypto`) transparently instrumented by `autoprover/harness/crypto-spy.ts`. Nothing left the machine.

## Summary

| Outcome | Count |
|---|---|
| VIOLATED (finding) | 4 |
| HELD, exhaustive + sampled | 2 |
| HELD, sampled | 2 |
| VACUOUS / ERROR / TIMEOUT / SKIPPED | 0 |

`HELD` means no counterexample was found by the stated check. Exhaustive checks cover their stated finite domain and bounded checks cover every sequence up to their depth over their alphabet, both inside this harness; sampled checks cover the runs they made.

## Cryptographic library specification coverage (`analysis/crypto_spec.json`)

Discovered library: **OpenSSL** via `node:crypto` (Node v24.10.0).

| Feature | Primitive / API | Derived obligation | Property | Outcome |
|---|---|---|---|---|
| `recovery_seed_generation` | CSPRNG 32B seed (code uses `Math.random` + `Date.now`) | `seed_csprng_provenance` | `recovery_seed_selected_from_csprng` | **VIOLATED** |
| `vault_key_derivation` | HKDF-SHA-256 / passphrase KDF (code uses hardcoded fallback + plain `SHA-256`) | `key_uncoverable_and_fail_closed` | `vault_encryption_key_not_uncoverable` | **VIOLATED** |
| `vault_key_derivation` | HKDF domain separation | `key_purpose_separation` | `share_token_verified_in_constant_time` | **HELD** |
| `secret_aead_encryption` | `aes-256-gcm` | `aead_iv_unique` | `aead_iv_never_reused_under_same_key` | **VIOLATED** |
| `secret_aead_encryption` | `aes-256-gcm` (`setAuthTag` + `final`) | `aead_tag_verified` | `tampered_ciphertext_tag_or_iv_rejected` | **HELD** |
| `secret_aead_encryption` | `aes-256-gcm` (`setAAD`) | `aead_aad_context_binding` | `ciphertext_bound_to_owner_and_name` | **VIOLATED** |
| `share_token_mac` | `hmac-sha256` + `timingSafeEqual` | `mac_strict_constant_time` | `share_token_verified_in_constant_time` | **HELD** |
| `passphrase_hashing` | `scrypt` (`N=16384`, 16B salt) + `timingSafeEqual` | `pwhash_salted_scrypt_ct` | `password_hash_uses_salted_scrypt` | **HELD** |
| `secret_export_hygiene` | `exportRecord` / `listMetadata` | `no_key_or_plaintext_leak` | `master_key_and_plaintext_never_leak_in_exports` | **HELD** |

## Findings

### 1. Recovery seeds are generated with `Math.random()` and `Date.now()` instead of CSPRNG

**Property** `recovery_seed_selected_from_csprng` (safety property) — **VIOLATED**.
Checker: sampled (50 runs, seed 1) with `crypto-spy` CSPRNG provenance and `Math.random()` tracking.

Scenario: calling `generateRecoverySeed()` twice invoked `Math.random()` 66 times and produced seeds with no CSPRNG provenance (`crypto.randomBytes` was never called).

Impact: an attacker who approximates generation time or observes internal PRNG state can reconstruct account recovery seeds and take over accounts.

Replay:
```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEED=1 AUTOPROVER_PATH="0" npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "recovery_seed_selected_from_csprng"
```

### 2. Encryption key is easy to uncover (hardcoded fallback key and unsalted single-pass SHA-256)

**Property** `vault_encryption_key_not_uncoverable` (safety property) — **VIOLATED**.
Checker: sampled (50 runs, seed 1) with `crypto-spy` key-origin analysis + fail-closed check.

Scenario: `createVault({ passphrase: "" })` and `createVault({})` succeed instead of throwing, silently encrypting secrets under the hardcoded literal `"dev-vault-default-key-0000000000"`. Non-empty passphrases are hashed once with unsalted `crypto.createHash("sha256")` instead of a salted KDF (`scrypt` / `pbkdf2`).

Impact: any vault initialized without key material uses a publicly known key; passphrase-backed vaults allow billion-guesses-per-second offline brute-force key recovery.

Replay:
```bash
AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "vault_encryption_key_not_uncoverable"
```

### 3. Updating a secret reuses the AES-256-GCM IV under the same encryption key

**Property** `aead_iv_never_reused_under_same_key` (invariant) — **VIOLATED**.
Checkers: bounded exploration (depth 4 over 2 owners × 1 key name × Put/Update/Read/Delete) and sampled stateful model (`fc.commands`, 100 runs, seed 1, maxCommands 15). Both fail.

Scenario: bounded exploration finds a shortest 2-step counterexample:
1. `Put(alice, "k0", "v-alice")`
2. `Update(alice, "k0", "v2-alice")`

`updateSecret()` passes `existing.blob.iv` into `encryptValue()`, causing `crypto-spy.nonceReuses()` to report count=2 for the same `(keyFingerprint, ivHex)` pair under `aes-256-gcm`.

Impact: AES-GCM nonce reuse exposes the XOR of both plaintexts and lets an adversary recover the GHASH authentication key `H` to forge arbitrary ciphertexts.

Replay:
```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Put(alice, "k0", "v-alice") | Update(alice, "k0", "v2-alice")' npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "aead_iv_never_reused_under_same_key: bounded"
```

### 4. Encrypted blobs are not bound to owner or secret name (AAD omitted)

**Property** `ciphertext_bound_to_owner_and_name` (attack vector) — **VIOLATED**.
Checker: exhaustive over all 3 cross-context transplant classes (different owner / same name, same owner / different name, different owner / different name).

Scenario: Alice stores `"db-password"`. Exporting her encrypted blob and importing it as Bob's `"db-password"` lets `getSecret("bob", "db-password")` decrypt cleanly to Alice's plaintext because `encryptValue` and `decryptValue` never call `setAAD(...)`.

Impact: a storage adversary can transplant encrypted records across owners or secret names without breaking GCM authentication.

Replay:
```bash
AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "ciphertext_bound_to_owner_and_name"
```

## Held

### Authenticated decryption rejects tampered ciphertexts, tags, and IVs

**Property** `tampered_ciphertext_tag_or_iv_rejected` (safety property) — **HELD, exhaustive + sampled** over 8 tamper classes (ciphertext bit-flip, tag bit-flip, IV bit-flip, truncated 12B tag, empty tag, truncated 8B IV, extended 16B IV, appended byte) plus wrong-key decryption across 50 generated plaintexts (seed 1), verifying IND-CPA non-determinism on fresh puts and `spy.unverifiedDecrypts() === []`.
Mutation gate: `WEAK` (accepted) — 11/18 mutants killed by own tests, `unstable=0`; all 7 survivors dispositioned as equivalent or error-message text in `vault.commentary.md`.

### Share tokens use separated MAC keys and constant-time verification

**Property** `share_token_verified_in_constant_time` (safety property) — **HELD, exhaustive + sampled** over 8 forgery shapes + 2 cross-owner/cross-name bindings + wrong-key vault across 50 generated owner/name/value triples (seed 1), with `crypto-spy` confirming `crypto.timingSafeEqual` ran and `keyPurposeCollisions() === []`.
Mutation gate: `WEAK` (accepted) — 29/36 mutants killed by own tests, `unstable=0`; all 7 survivors dispositioned as equivalent in `vault.commentary.md`.

### Passphrase hashing uses salted scrypt and constant-time verification

**Property** `password_hash_uses_salted_scrypt` (safety property) — **HELD, sampled** over 25 distinct password pairs (seed 1), confirming unique ≥16B CSPRNG salts per call, `scrypt` cost `N >= 16384`, rejection of downgraded/malformed hashes, and `crypto.timingSafeEqual` on every verification.
Mutation gate: `WEAK` (accepted) — 40/45 mutants killed by own tests, `unstable=0`; all 5 survivors dispositioned as equivalent or error-message text in `vault.commentary.md`.

### Keys and plaintexts never leak in exported records or metadata

**Property** `master_key_and_plaintext_never_leak_in_exports` (safety property) — **HELD, sampled** over 50 generated secrets (seed 1).
Vacuity control: `PLANTED` — planting the vault's hex master secret into `exportRecord()` causes the same check to fail.

## Coverage and limits

- **Property list**: frozen in `properties/properties.lock.json` (`c8bcab4e6f5d`), no amendments. **Not reviewed by a user**: this is a worked example.
- **Gatekeeper**: `gatekeeper.mjs verify` on the orchestrator's `AUTOPROVER_SHOW_FINDINGS=1` run exited `0` (`FROZEN`, 4 `FAILS_AS_RECORDED`, 4 `PASSES`).
- **Mutation determinism**: two identical Stryker runs over `src/crypto-client.ts` compared with `mutation-gate.mjs --confirm` reported `unstable=0` on every gated property.
- **Fixed-version & known-bug replay**: verified on a scratch copy with all 4 bugs fixed (`15/15` tests passed; bounded exploration checked 186 sequences up to depth 4 in 22ms with snapshot rewinding both `VaultStore` and `crypto-spy`); reverting the fix commit produced `CAUGHT` (`replay-diff.mjs` exit 0) by all 5 finding checks.
- **Static & symbolic tools not run**: `semgrep`, `codeql`, and `cbmc` were not installed on this host; `assets/crypto-rules/semgrep/crypto-usage.yaml` is bundled but unexercised on a live Semgrep binary.
- **Property classes that produced no property**: TLS/X.509 (no outbound network), asymmetric signatures/KEX (no asymmetric primitives in `src/`), key rotation/zeroization (no rotation API in `docs/design.md`).
- **Changes outside `autoprover/`**: four devDependencies, the lockfile, and three `.gitignore` lines. No source file was modified.
