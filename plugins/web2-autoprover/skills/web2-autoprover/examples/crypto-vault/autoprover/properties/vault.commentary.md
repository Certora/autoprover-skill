# Component commentary: Vault crypto client

## Feature-to-obligation traceability (`analysis/crypto_spec.json`)

| Obligation ID | Property | Checker | Outcome |
|---|---|---|---|
| `seed_csprng_provenance` | `recovery_seed_selected_from_csprng` | sampled (`crypto-spy`) | `VIOLATED` (genuine_issue) |
| `key_uncoverable_and_fail_closed` | `vault_encryption_key_not_uncoverable` | sampled (`crypto-spy`) | `VIOLATED` (genuine_issue) |
| `aead_iv_unique` | `aead_iv_never_reused_under_same_key` | bounded (depth 4) + sampled (`fc.commands`) | `VIOLATED` (genuine_issue) |
| `aead_aad_context_binding` | `ciphertext_bound_to_owner_and_name` | exhaustive (3 transplant classes) | `VIOLATED` (genuine_issue) |
| `aead_tag_verified` | `tampered_ciphertext_tag_or_iv_rejected` | exhaustive (8 tamper classes) + sampled (50 runs) | `HELD` (`WEAK`, all 7 survivors equivalent/outside-property) |
| `mac_strict_constant_time` + `key_purpose_separation` | `share_token_verified_in_constant_time` | exhaustive (8 forgery + 2 cross-binding classes) + sampled (50 runs) | `HELD` (`WEAK`, all 7 survivors equivalent) |
| `pwhash_salted_scrypt_ct` | `password_hash_uses_salted_scrypt` | sampled (25 runs, `crypto-spy`) | `HELD` (`WEAK`, all 5 survivors equivalent/outside-property) |
| `no_key_or_plaintext_leak` | `master_key_and_plaintext_never_leak_in_exports` | sampled (50 runs) | `HELD` (`PLANTED`, control passes) |

## Findings (genuine issues)

1. **`recovery_seed_selected_from_csprng`** — `src/crypto-client.ts:generateRecoverySeed` calls `Math.random()` 66 times across 2 seed generations (`Date.now() ^ Math.floor(Math.random() * 0xffffffff)` + LCG) instead of `crypto.randomBytes(32)`. Replay:
   ```bash
   AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEED=1 AUTOPROVER_PATH="0" npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "recovery_seed_selected_from_csprng"
   ```
2. **`vault_encryption_key_not_uncoverable`** — `src/crypto-client.ts:deriveDataKey` accepts `{ passphrase: "" }` and `{}` by falling back to hardcoded `DEFAULT_DEV_KEY` (`"dev-vault-default-key-0000000000"`), and derives non-empty passphrases with unsalted single-pass `crypto.createHash("sha256")` instead of a salted KDF. Replay:
   ```bash
   AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "vault_encryption_key_not_uncoverable"
   ```
3. **`aead_iv_never_reused_under_same_key`** — `src/vault.ts:updateSecret` passes `existing.blob.iv` into `encryptValue()`, reusing the exact same 12-byte AES-256-GCM IV under the same DEK. Bounded exploration finds a shortest 2-step counterexample (`Put(alice, "k0", "v-alice") | Update(alice, "k0", "v2-alice")`), and stateful `fast-check` independently shrinks to `[Put(bob, "k1", " "), Update(bob, "k1", " ")]`. Replay:
   ```bash
   AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Put(alice, "k0", "v-alice") | Update(alice, "k0", "v2-alice")' npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "aead_iv_never_reused_under_same_key: bounded"
   ```
4. **`ciphertext_bound_to_owner_and_name`** — `encryptValue`/`decryptValue` never call `setAAD(...)`. Importing Alice's encrypted blob under Bob (or under another secret name) decrypts cleanly to Alice's plaintext. Replay:
   ```bash
   AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts -t "ciphertext_bound_to_owner_and_name"
   ```

## Mutation-gate dispositions (Stryker dual run, `--confirm`, `unstable=0`)

- **`tampered_ciphertext_tag_or_iv_rejected`** (`11/18` killed by own, `7` survived):
  - `src/crypto-client.ts:75` (5 mutants on `if (iv.length !== 12 || tag.length !== 16)`): **equivalent** — Node/OpenSSL's `createDecipheriv("aes-256-gcm", ...)` + `setAuthTag(tag)` + `decipher.final()` independently throws on invalid/empty/truncated IV or tag and fails tag authentication on an extended 16-byte IV.
  - `src/crypto-client.ts:76` (`StringLiteral -> ""` on error message): **outside the property** — the property requires throwing, not a specific error message.
  - `src/crypto-client.ts:78` (`ObjectLiteral -> {}` on `{ authTagLength: 16 }`): **equivalent** — OpenSSL's default `authTagLength` for `aes-256-gcm` in Node is 16 bytes.
- **`share_token_verified_in_constant_time`** (`29/36` killed by own, `7` survived):
  - `src/crypto-client.ts:113,116,118` (6 mutants on early-return guards `dot <= 0`, hex regex anchors, `parts.length !== 3`): **equivalent** — every forgery still reaches `parts` owner/name check or `provided.length === expected.length && crypto.timingSafeEqual(...)` and returns `false`.
  - `src/crypto-client.ts:121` (`StringLiteral -> ""` on `"utf8"` encoding): **equivalent** — UTF-8 is the default string encoding for `hmac.update(payload)`.
- **`password_hash_uses_salted_scrypt`** (`40/45` killed by own, `5` survived):
  - `src/crypto-client.ts:85` (`StringLiteral -> ""` on error message): **outside the property**.
  - `src/crypto-client.ts:87,100` (`ObjectLiteral -> {}` on `{ N: 16384, r: 8, p: 1 }` / `{ N, r, p }`): **equivalent** — Node's default `scryptSync` parameters are `N=16384, r=8, p=1`.
  - `src/crypto-client.ts:99` (`!Number.isInteger(N) -> false`): **equivalent** on the tested stored formats — non-integer `N` fails `N < 16384` or throws in `scryptSync`.
  - `src/crypto-client.ts:101` (`actual.length === expected.length -> true`): **equivalent** — `expected.length !== 32` is enforced on line 99 and `scryptSync(..., 32)` always returns a 32-byte Buffer.
- **`master_key_and_plaintext_never_leak_in_exports`**: `PLANTED` (1 control test plants the vault's hex master secret in `exportRecord()` and confirms the check fails).

## Crypto property classes with no property

- **TLS / X.509 certificate validation**: the vault client is an in-process cryptographic library and opens no TLS/network connections (`no-egress.ts` confirms zero egress).
- **Digital signatures / asymmetric KEX**: `crypto_spec.json` found no asymmetric signing or ECDH features in `src/`; authentication uses symmetric HMAC-SHA-256.
- **Key rotation / memory zeroization**: `docs/design.md` defines no key-rotation or explicit buffer-zeroization entry point in this minimal fixture.
