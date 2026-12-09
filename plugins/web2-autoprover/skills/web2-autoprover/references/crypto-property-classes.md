# Cryptographic usage property classes: the questions to work through

Work this list in Phase 4 alongside `references/property-classes.md` whenever `autoprover/analysis/crypto_spec.json` lists one or more used cryptographic features. For each class, record the property (or properties) it produced — tied to the specific feature obligations in `crypto_spec.json` — or one line on why the component does not expose that cryptographic surface.

## Before any crypto property: name the attacker's advantage

Take each property and assume it is false. Name what the attacker gains: can they predict a seed or token, recover an encryption key offline, forge a ciphertext or swap another user's ciphertext in, decrypt two messages via reused keystream, bypass signature verification, or read a secret from a response or timing channel?

Do not write "uses AES-256-GCM" as a property — that describes an implementation choice. Write what breaking the contract costs: "encrypting two records or updating a record under the same key never reuses an IV", or "flipping any bit in the ciphertext, IV, tag, or owner context causes decryption to fail without returning plaintext."

---

## The classes

**Where every seed, nonce, IV, salt, and token comes from.** Every time the client generates a seed (for keypairs, recovery codes, deterministic derivation, or PRNGs), an IV/nonce, a KDF salt, or a secret token, where do the bytes come from? Could an attacker who knows the clock, request order, public inputs, or prior outputs predict the next value? This applies to `Math.random()`, `Date.now()`, `process.hrtime()`, counters without uniqueness guarantees, hardcoded seeds, and `sodium.randombytes_buf_deterministic` called with a non-secret or reused seed. Check both **provenance** (via `crypto-spy`: bytes came from CSPRNG and zero `Math.random()` calls occurred) and **behavioral non-determinism** (calling the operation twice on identical inputs produces distinct seeds/IVs/salts/ciphertexts).

**Whether an encryption or signing key can be uncovered or guessed.** How is every cryptographic key created, loaded, or derived? Is there a hardcoded key, a fallback default key when an environment variable or passphrase is empty, a short/low-entropy secret, a key derived from predictable public metadata (user ID, email, filename, timestamp), or a password turned into a key via unsalted/uniterated hashing (`SHA-256(pw)`) or `HKDF(pw)` instead of a real password KDF (`scrypt`, `Argon2id`/`crypto_pwhash`, high-iteration `pbkdf2`)? State both key provenance/strength and fail-closed behavior when required key material is missing or empty.

**Whether a nonce or IV is ever reused under the same key.** Across *any* sequence of client calls — create, update, re-encrypt, retry, key rotation, multi-tenant writes, or service restart — can the same `(key, iv/nonce)` pair ever be passed twice to a cipher or AEAD primitive? This is a **sequence property**: test it with **both** bounded exploration (`bounded.ts`) and a stateful `fast-check` model, asserting `spy.nonceReuses().length === 0` after every step.

**Whether ciphertext is authenticated, verified before use, and bound to its context.** If an attacker modifies a single bit of the ciphertext, modifies or truncates the authentication tag, modifies the IV, strips the auth tag, or transplants a valid ciphertext from record A / owner A into record B / owner B, does decryption unconditionally reject it without returning partial plaintext? Does decryption avoid leaking *why* it failed (padding oracle vs MAC failure)? Check this exhaustively over tamper classes AND dynamically over generated plaintexts and principals.

**Whether keys are separated across purposes, algorithms, and tenants.** Is the same raw key ever used for two different cryptographic purposes (for example, both AES encryption and HMAC authentication, or both signing and encryption)? Are per-purpose subkeys derived with distinct domain-separation `info`/`context` strings (`hkdf` / `crypto_kdf_derive_from_key`)? Does a ciphertext or token minted for tenant/owner A fail to verify or decrypt for tenant/owner B?

**Whether signatures, MACs, and secrets are verified strictly and in constant time.** Does verification reject forged signatures, wrong-key signatures, empty/truncated tags, tampered messages, and caller-supplied algorithm confusion (e.g., `alg: none` or public-key-as-HMAC)? Does the code check the exact verification outcome (strict boolean `true`, or `== 1` in native OpenSSL/BoringSSL — never truthy/non-zero where `-1` means error)? Does MAC/digest/token comparison go through `crypto.timingSafeEqual` / `sodium.memcmp` / `CRYPTO_memcmp` rather than `===` or `Buffer.equals`?

**Whether algorithms, modes, curves, and cost parameters meet modern minimums.** Does every active crypto call avoid broken or deprecated primitives: ECB mode, unauthenticated CBC/CTR without Encrypt-then-MAC, RC4, DES/3DES, MD5/SHA-1 for MACs/signatures/passwords, short GCM tags (< 128 bits), small RSA keys (< 2048 bits), RSA PKCS#1 v1.5 encryption padding, weak KDF costs (`scrypt N < 16384`, `pbkdf2 < 600,000` SHA-256, `crypto_pwhash` below `INTERACTIVE`), or disabled TLS verification (`rejectUnauthorized: false`, TLS < 1.2)?

**Whether the client honors library API typestate and error contracts.** Does the client respect the library's call-order and initialization rules? In libsodium: `await sodium.ready` / `sodium_init() >= 0`, `crypto_aead_aes256gcm_is_available()` before AES-GCM. In OpenSSL/Node: `setAuthTag` before `decipher.final()`, `decipher.final()` always called and checked before plaintext leaves the function, `setAAD` before `update`/`final`, and error returns never silently ignored or replaced with zero buffers / unauthenticated fallback paths.

**Where secret key material and plaintexts can leak.** Can master keys, derived keys, raw seeds, private keys, password hashes, or another principal's plaintext ever appear in return values, HTTP responses, thrown errors, stack traces, logs, serialized state, or URLs? Because no Stryker mutant can invent a leak that isn't there, pair these checks with a **planted-fault control** (`control: "planted"`) and, when available, a static taint rule.

**What key rotation, revocation, and zeroization leave behind.** When a key is rotated, revoked, or a session ends, do new operations stop using the old key? Are revoked keys rejected? Does a failed re-encryption/rotation leave records half-migrated or unrecoverable? Where the design specifies zeroization (`Buffer.fill(0)` / `sodium.memzero`), are sensitive key buffers cleared after use?

**Whether secrets, PII, keys, and tokens are ready for post-quantum threats and Harvest Now, Decrypt Later (`references/post-quantum.md`).** For every secret or PII asset whose confidentiality must hold for 5+ years (Mosca's inequality $X + Y > Z$): is it protected in transit by TLS 1.3 hybrid `X25519MLKEM768` (never TLS 1.2 or curve overrides that strip PQ hybrids)? Is it encrypted at rest with 256-bit AEAD (`AES-256-GCM` / `XChaCha20-Poly1305`, not `AES-128`), and is the entire DEK→KEK→KMS wrapping chain free of classical `RSA-OAEP`, `ECDH-ES`, or `sodium.crypto_box`? For JWTs and sessions: is raw PII kept out of unencrypted JWS payloads and classical JWEs; are first-party sessions opaque CSPRNG tokens or ≥256-bit HMAC (`HS256`/`HS384`); and for federated asymmetric JWTs (`RS256`/`ES256`/`EdDSA`), are access tokens short-lived, algorithm-pinned by `kid`, and backed by header/storage budgets (not 4 KB cookies) capable of holding 3.3 KB+ `ML-DSA-65` signatures? Check dynamically via `crypto-spy.pqFindings()` and system-wide via `scripts/pq-audit.mjs`.

---

## Mapping to the three property sorts

- **invariant**: nonce/IV uniqueness across all operations (`nonce_never_reused_under_same_key`), key separation across purposes, all active crypto calls satisfy algorithm/cost minimums.
- **safety_property**: CSPRNG provenance of seeds/salts/tokens, uncoverable/properly derived keys, tamper rejection & round-trip correctness (including positive liveness: valid ciphertexts/signatures created by the owner *do* decrypt/verify!), strict constant-time verification, no secret leakage.
- **attack_vector**: cross-owner/cross-record ciphertext transplant, offline low-entropy key recovery / fallback-key exploitation, predictable-seed token/keypair forgery, padding or error-message oracle, algorithm-confusion signature forgery, replay of revoked-key tokens across rotation.
