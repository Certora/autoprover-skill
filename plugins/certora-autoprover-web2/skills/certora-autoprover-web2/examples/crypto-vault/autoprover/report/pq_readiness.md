# Post-Quantum Cryptography Readiness & CBOM Report

Generated: 2026-12-03T18:25:20.333Z
Sources analyzed: src | spec: `../../../examples/crypto-vault/autoprover/analysis/crypto_spec.json` | agent completeness pass: `../../../examples/crypto-vault/autoprover/analysis/pq_agent_review.json`

## Executive Summary

**Overall PQ Readiness Verdict:** **NOT_READY_CLASSICALLY_BROKEN**

| Verdict | Count | Meaning |
|---|---:|---|
| `CLASSICALLY_BROKEN` | 6 | Broken today without a quantum computer — fix immediately |
| `HNDL_VULNERABLE` | 0 | Vulnerable to **Harvest Now, Decrypt Later** today (Shor's algorithm on confidentiality/KEX) |
| `PQ_UPGRADE_RECOMMENDED` | 2 | Reduced Grover margin (AES-128) or classical signatures needing crypto-agility & ML-DSA migration |
| `PQ_READY` | 19 | 256-bit symmetric AEAD/MAC/KDF/CSPRNG or standardized PQ/hybrid primitive |

## Harvest Now, Decrypt Later (Mosca's Inequality)

- **Assumed secret / PII shelf-life ($X$):** 5 years
- **Assumed migration window ($Y$):** 3 years
- **Combined exposure horizon ($X + Y$):** 8 years (target year **2034**, vs. NIST IR 8547 classical deprecation in **2030** and disallowance in **2035**)
- **HNDL urgency:** LOW IN CODE — zero classical asymmetric encryption/KEX usages found in analyzed code (still verify external TLS/KMS infrastructure).

## Cryptographic Bill of Materials (CBOM) & PQ Evaluation

| Verdict | Source | Location | Library | Primitive | Threat | Remediation |
|---|---|---|---|---|---|---|
| `CLASSICALLY_BROKEN` | agent_review | `src/crypto-client.ts:21,38` | openssl | Hardcoded fallback encryption key (DEFAULT_DEV_KEY) | classical | Fail closed (throw) when neither a 32-byte masterSecret nor a non-empty passphrase is provided; also confirmed dynamically by vault_encryption_key_not_uncoverable. |
| `CLASSICALLY_BROKEN` | crypto_spec | `src/crypto-client.ts:23` | openssl | csprng-seed-32b | classical | Review derived obligations in crypto_spec.json and references/post-quantum.md. |
| `CLASSICALLY_BROKEN` | static_scan | `src/crypto-client.ts:25` | js-runtime | Math.random() in crypto-bearing file | classical | Replace with crypto.randomBytes(), crypto.randomInt(), or sodium.randombytes_buf(). |
| `CLASSICALLY_BROKEN` | static_scan | `src/crypto-client.ts:28` | js-runtime | Math.random() in crypto-bearing file | classical | Replace with crypto.randomBytes(), crypto.randomInt(), or sodium.randombytes_buf(). |
| `CLASSICALLY_BROKEN` | crypto_spec | `src/crypto-client.ts:33, src/crypto-client.ts:43` | openssl | hkdf-sha256 / passphrase-kdf | classical | Review derived obligations in crypto_spec.json and references/post-quantum.md. |
| `CLASSICALLY_BROKEN` | static_scan | `src/crypto-client.ts:40` | openssl | Unsalted plain SHA-256 as key derivation | classical | Use scrypt (N>=16384), Argon2id (crypto_pwhash), or PBKDF2-SHA-256 (>=600k iterations) with a unique >=16B CSPRNG salt. |
| `PQ_UPGRADE_RECOMMENDED` | agent_review | `package.json:12` | openssl/node | Node 22 runtime target (@types/node ^22.0.0 -> OpenSSL 3.0/3.2) | shor_hndl | Target Node 24 LTS+ (OpenSSL 3.5+) for native ML-KEM/ML-DSA/X25519MLKEM768, or ensure external edge/service-mesh TLS terminates on BoringSSL/OpenSSL 3.5+. |
| `PQ_UPGRADE_RECOMMENDED` | agent_review | `src/crypto-client.ts:3-7` | openssl | EncryptedBlob envelope lacks alg and keyVersion metadata | grover | Add version/alg/kid fields to EncryptedBlob and bind them (with owner and name) in GCM AAD. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:100` | openssl/libsodium | Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+) | none | Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:101` | openssl/libsodium | HMAC-SHA-256/384/512 / crypto_auth / HS256+ / constant-time equality | none | Ensure MAC keys are >=256-bit CSPRNG/HKDF-derived and separated from encryption keys. |
| `PQ_READY` | crypto_spec | `src/crypto-client.ts:102, src/crypto-client.ts:109` | openssl | hmac-sha256 | none | Review derived obligations in crypto_spec.json and references/post-quantum.md. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:105` | openssl/libsodium | CSPRNG (randomBytes / randombytes_buf / getRandomValues) | none | Ensure >=256-bit seeds/keys and >=128-bit salts/tokens. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:107` | openssl/libsodium | HMAC-SHA-256/384/512 / crypto_auth / HS256+ / constant-time equality | none | Ensure MAC keys are >=256-bit CSPRNG/HKDF-derived and separated from encryption keys. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:121` | openssl/libsodium | HMAC-SHA-256/384/512 / crypto_auth / HS256+ / constant-time equality | none | Ensure MAC keys are >=256-bit CSPRNG/HKDF-derived and separated from encryption keys. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:123` | openssl/libsodium | HMAC-SHA-256/384/512 / crypto_auth / HS256+ / constant-time equality | none | Ensure MAC keys are >=256-bit CSPRNG/HKDF-derived and separated from encryption keys. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:35` | openssl/libsodium | Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+) | none | Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:47` | openssl/libsodium | Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+) | none | Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:47` | openssl/libsodium | CSPRNG (randomBytes / randombytes_buf / getRandomValues) | none | Ensure >=256-bit seeds/keys and >=128-bit salts/tokens. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:48` | openssl/libsodium | Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+) | none | Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+. |
| `PQ_READY` | crypto_spec | `src/crypto-client.ts:51, src/crypto-client.ts:69, src/vault.ts:44, src/vault.ts:59` | openssl | aes-256-gcm | none | Review derived obligations in crypto_spec.json and references/post-quantum.md. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:57` | openssl/libsodium | CSPRNG (randomBytes / randombytes_buf / getRandomValues) | none | Ensure >=256-bit seeds/keys and >=128-bit salts/tokens. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:58` | openssl/libsodium | 256-bit AEAD (AES-256-GCM / ChaCha20-Poly1305 / XChaCha20 / SecretBox) | none | Verify the full DEK -> KEK -> KMS key-wrapping hierarchy uses no classical RSA/ECDH, and enforce unique CSPRNG nonces + AAD. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:78` | openssl/libsodium | 256-bit AEAD (AES-256-GCM / ChaCha20-Poly1305 / XChaCha20 / SecretBox) | none | Verify the full DEK -> KEK -> KMS key-wrapping hierarchy uses no classical RSA/ECDH, and enforce unique CSPRNG nonces + AAD. |
| `PQ_READY` | crypto_spec | `src/crypto-client.ts:83, src/crypto-client.ts:90` | openssl | scrypt | none | Review derived obligations in crypto_spec.json and references/post-quantum.md. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:86` | openssl/libsodium | CSPRNG (randomBytes / randombytes_buf / getRandomValues) | none | Ensure >=256-bit seeds/keys and >=128-bit salts/tokens. |
| `PQ_READY` | static_scan | `src/crypto-client.ts:87` | openssl/libsodium | Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+) | none | Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+. |
| `PQ_READY` | crypto_spec | `src/vault.ts:72, src/vault.ts:85` | openssl | secret-handling | none | Review derived obligations in crypto_spec.json and references/post-quantum.md. |

## Agent Completeness Pass (Beyond Static Scanning)

Additional findings caught by the agent pass: **3** (labeled `agent_review` in the CBOM above; code-inspection/architectural evidence — promote runtime-testable items into executable checks).

| Blind-Spot Area Checked | Status | Notes |
|---|---|---|
| 1. Third-party crypto dependencies & Node/OpenSSL runtime | `finding` | No third-party crypto/JWT/KMS npm packages installed (uses built-in node:crypto only); flagged @types/node ^22.0.0 -> upgrade host runtime to Node 24+ (OpenSSL 3.5+) for native PQC. |
| 2. Transitive DEK -> KEK -> KMS key-wrapping chains | `checked` | DEK is derived directly via HKDF-SHA-256 (from masterSecret) or passphrase path; no classical RSA/ECDH KMS wrapping present in this library (callers supplying masterSecret must still protect it without classical asymmetric wrapping). |
| 3. Indirect/dynamic algorithm construction & fallback branches | `finding` | Caught hardcoded DEFAULT_DEV_KEY fallback in deriveDataKey() and unversioned EncryptedBlob envelope missed by line-level regex scanning. |
| 4. PII & secret shelf-life mapping | `checked` | Vault secret values are modeled as 5-year secrets (or longer if callers store PII); symmetric AES-256-GCM at rest is PQ-safe once the classical DEK/IV/AAD bugs are fixed. |
| 5. JWT, session & PQ buffer-size traps | `checked` | No JWTs or HTTP cookies; share tokens use compact 256-bit HMAC-SHA-256 (already PQ-safe). |
| 6. Infrastructure, ingress & east-west TLS | `checked` | In-process library with no network sockets (verified by no-egress.ts); any host API exposing this vault over HTTP must enforce TLS 1.3 + X25519MLKEM768. |
| 7. Contextual review of static matches | `checked` | Confirmed all static matches in src/crypto-client.ts; noted that updateSecret() IV reuse in src/vault.ts:63 is a cross-call semantic bug caught dynamically by bounded exploration + crypto-spy. |

### Contextual Notes on Static Matches
- `src/vault.ts:63`: updateSecret() passes existing.blob.iv into encryptValue() — not matched by static regexes, caught dynamically by bounded exploration (2-step Put | Update) and crypto-spy.nonceReuses().

## Prioritized Action Plan for the Application Owner

### P0 — Fix Classically Broken Cryptography Immediately
- `src/crypto-client.ts:21,38` (**Hardcoded fallback encryption key (DEFAULT_DEV_KEY)**): Fail closed (throw) when neither a 32-byte masterSecret nor a non-empty passphrase is provided; also confirmed dynamically by vault_encryption_key_not_uncoverable.
- `src/crypto-client.ts:23` (**csprng-seed-32b**): Review derived obligations in crypto_spec.json and references/post-quantum.md.
- `src/crypto-client.ts:25` (**Math.random() in crypto-bearing file**): Replace with crypto.randomBytes(), crypto.randomInt(), or sodium.randombytes_buf().
- `src/crypto-client.ts:28` (**Math.random() in crypto-bearing file**): Replace with crypto.randomBytes(), crypto.randomInt(), or sodium.randombytes_buf().
- `src/crypto-client.ts:33, src/crypto-client.ts:43` (**hkdf-sha256 / passphrase-kdf**): Review derived obligations in crypto_spec.json and references/post-quantum.md.
- `src/crypto-client.ts:40` (**Unsalted plain SHA-256 as key derivation**): Use scrypt (N>=16384), Argon2id (crypto_pwhash), or PBKDF2-SHA-256 (>=600k iterations) with a unique >=16B CSPRNG salt.

### P2 — Crypto Agility, JWT/Session Hardening & PQ Migration Roadmap
- `package.json:12` (**Node 22 runtime target (@types/node ^22.0.0 -> OpenSSL 3.0/3.2)**): Target Node 24 LTS+ (OpenSSL 3.5+) for native ML-KEM/ML-DSA/X25519MLKEM768, or ensure external edge/service-mesh TLS terminates on BoringSSL/OpenSSL 3.5+.
- `src/crypto-client.ts:3-7` (**EncryptedBlob envelope lacks alg and keyVersion metadata**): Add version/alg/kid fields to EncryptedBlob and bind them (with owner and name) in GCM AAD.

### Standing Operational Checks (Outside Static Code)
- Verify edge/CDN/ALB/ingress AND internal east-west TLS terminate on **TLS 1.3 with `X25519MLKEM768`** (OpenSSL 3.5+ / Node 24+ / BoringSSL).
- Audit KMS/HSM key-wrapping chains so 256-bit AEAD DEKs are **never** wrapped with classical RSA-OAEP or ECDH.
- Keep raw PII out of JWT claims and classical JWEs; use opaque CSPRNG session tokens for 4 KB browser cookies before migrating federated JWTs to ML-DSA-65 (~3.3 KB signatures).

_Method note: static pattern scanning identifies declared primitives and configs; combine with `crypto-spy.ts` runtime logs (`--spy-log`) and live TLS/KMS inspection for complete system coverage._
