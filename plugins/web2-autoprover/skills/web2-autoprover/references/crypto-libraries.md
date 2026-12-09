# Cryptographic library feature-to-specification catalog

When a target uses a cryptographic library — **OpenSSL** (via `node:crypto`, WebCrypto `crypto.subtle`, or native OpenSSL bindings), **BoringSSL** (via Electron/Chromium/Node-BoringSSL builds, gRPC/QUIC, or native N-API addons), or **libsodium** (`libsodium-wrappers`, `libsodium-wrappers-sumo`, `sodium-native`, or NaCl-compatible wrappers) — its security properties cannot be derived only from HTTP routes and roles. They depend on **which library features the client calls** and **what security contract each feature requires of its caller**.

Phase 2 builds `autoprover/analysis/crypto_spec.json` by:

1. **Discovering** every cryptographic library and feature/primitive used in the target (including anti-features such as `Math.random()` or `===` on digests in security-sensitive paths).
2. **Deriving** the mandatory usage specification for each discovered feature from this catalog.
3. **Feeding** those obligations into Phase 4 (`references/crypto-property-classes.md`), so every obligation produces either a client-code property or a recorded reason it does not apply.

---

## Schema for `autoprover/analysis/crypto_spec.json`

```json
{
  "libraries": [
    {
      "name": "openssl",
      "binding": "node:crypto",
      "version_or_runtime": "Node 22.x (OpenSSL 3.x)"
    }
  ],
  "used_features": [
    {
      "id": "vault_aead_encrypt",
      "component": "vault",
      "family": "aead",
      "library": "openssl",
      "primitive": "aes-256-gcm",
      "apis": ["crypto.createCipheriv", "crypto.createDecipheriv", "cipher.getAuthTag", "decipher.setAuthTag"],
      "call_sites": ["src/crypto-client.ts:44", "src/crypto-client.ts:67"],
      "purpose": "Encrypt and authenticate per-owner vault secret values at rest.",
      "data_shelf_life_years": 5,
      "pq_status": "PQ_READY",
      "hndl_risk": "none (256-bit AEAD with symmetric HKDF key derivation; verify wrapping chain has no RSA/ECDH)",
      "obligations": [
        {
          "id": "aead_key_strength",
          "requirement": "Encryption key MUST be 32 high-entropy bytes from a CSPRNG or properly parameterized salted KDF, never hardcoded, defaulted, or derived from low-entropy/public inputs.",
          "threat": "Offline key recovery or trivial plaintext decryption."
        },
        {
          "id": "aead_nonce_unique",
          "requirement": "Each encryption under a given key MUST use a unique 12-byte CSPRNG IV; IVs MUST NEVER be reused across updates, retries, or records under the same key.",
          "threat": "AES-GCM keystream recovery and GHASH authentication key forgery."
        },
        {
          "id": "aead_tag_and_aad",
          "requirement": "Full 16-byte authentication tag MUST be verified before releasing plaintext, and AAD MUST bind owner and record identity so ciphertexts cannot be transplanted.",
          "threat": "Ciphertext forgery and cross-owner/cross-record ciphertext swap."
        }
      ]
    }
  ]
}
```

Every `used_features[].id` and every `obligations[].id` must be unique. In Phase 4, each crypto-derived property records which obligation(s) it covers in its commentary, and Phase 7 reports obligation-level coverage. For the full post-quantum algorithm/protocol matrix, Harvest Now Decrypt Later (HNDL) analysis, and application-owner readiness checklist, consult **`references/post-quantum.md`**.

---

## Feature families and derived specifications

### 1. Randomness and seeding (`csprng`)

**APIs to detect:**
- **OpenSSL (`node:crypto` / WebCrypto):** `crypto.randomBytes`, `crypto.randomFillSync`, `crypto.randomFill`, `crypto.randomInt`, `crypto.randomUUID`, `crypto.generatePrime*`, `crypto.webcrypto.getRandomValues` / `globalThis.crypto.getRandomValues`. Native C/OpenSSL: `RAND_bytes`, `RAND_priv_bytes`.
- **BoringSSL:** `RAND_bytes` (note: BoringSSL's `RAND_bytes` always returns 1 and aborts on OS CSPRNG failure, whereas OpenSSL can return 0 or -1 — client code written for both must still check `== 1`).
- **libsodium:** `sodium.randombytes_buf`, `sodium.randombytes_uniform`, `sodium.randombytes_random`, `sodium.randombytes_buf_deterministic` (deterministic expansion from a seed — **only** safe when the seed itself is a secret 32-byte CSPRNG value or in deterministic tests, never as a replacement for fresh randomness).
- **Anti-features to flag immediately:** `Math.random()`, `Date.now()`, `performance.now()`, `process.hrtime*()`, incrementing counters, UUIDv1/v4-from-PRNG, or hardcoded literals flowing into seeds, keys, nonces, IVs, salts, or tokens.

**Derived specification:**
- **CSPRNG provenance:** Every seed (for keypair generation, DRBG, recovery codes, or deterministic sub-derivation), symmetric key, nonce/IV, KDF salt, session token, and CSRF/reset token MUST originate from a CSPRNG (`randomBytes`, `getRandomValues`, `randombytes_buf`, `RAND_bytes`).
- **Sufficient entropy:** Keys and seeds ≥ 128 bits (256 bits preferred for symmetric keys and Ed25519/X25519 seeds); session/reset tokens ≥ 128 bits; KDF salts ≥ 128 bits; GCM IVs = 96 bits (12 bytes); XChaCha20 / SecretBox nonces = 192 bits (24 bytes).
- **Non-determinism across calls:** Invoking a random-seed, token, salt, or encryption operation twice on identical inputs MUST produce distinct random outputs (no fixed seed, no clock-granularity collision, no cached IV/salt).
- **Unbiased range reduction:** When selecting random integers in `[0, n)`, use rejection sampling (`crypto.randomInt`, `sodium.randombytes_uniform`), never `randomUint % n` when `n` is not a power of two and bias matters.
- **Error checking:** In native OpenSSL (`RAND_bytes` / `RAND_priv_bytes`), always check `rv == 1`; in Node/libsodium, handle thrown exceptions without falling back to `Math.random()` or zeros.

---

### 2. Symmetric encryption and AEAD (`aead` / `symmetric`)

**APIs to detect:**
- **OpenSSL (`node:crypto` / WebCrypto):** `crypto.createCipheriv`, `crypto.createDecipheriv` (`aes-256-gcm`, `aes-128-gcm`, `chacha20-poly1305`, `aes-256-ccm`, `aes-256-ocb`; flag unauthenticated `aes-*-cbc`, `aes-*-ctr`, `aes-*-cfb`, `aes-*-ofb`, and broken `aes-*-ecb`, `des*`, `rc4`, `bf*`), `crypto.subtle.encrypt`/`decrypt` (`AES-GCM`). Native: `EVP_EncryptInit_ex`, `EVP_DecryptInit_ex`, `EVP_CIPHER_CTX_ctrl`.
- **BoringSSL:** `EVP_AEAD_CTX_init`, `EVP_AEAD_CTX_seal`, `EVP_AEAD_CTX_open` (`EVP_aead_aes_256_gcm`, `EVP_aead_chacha20_poly1305`, `EVP_aead_xchacha20_poly1305`). BoringSSL exposes a dedicated one-shot AEAD API that eliminates partial-update misuse; clients using legacy `EVP_Cipher*` instead of `EVP_AEAD_CTX_*` require extra scrutiny.
- **libsodium:** `sodium.crypto_aead_xchacha20poly1305_ietf_encrypt`/`decrypt`, `sodium.crypto_aead_chacha20poly1305_ietf_*`, `sodium.crypto_aead_aes256gcm_*`, `sodium.crypto_secretbox_easy`/`open_easy`, `sodium.crypto_secretstream_xchacha20poly1305_*`.

**Derived specification:**
- **Authenticated encryption required:** Confidentiality MUST be paired with integrity — prefer AEAD (`aes-256-gcm`, `chacha20-poly1305`, `xchacha20poly1305_ietf`, `crypto_secretbox`). Never use ECB. If CBC or CTR is forced by a legacy protocol, it MUST be Encrypt-then-MAC with an independent MAC key, constant-time MAC verification *before* decryption, and indistinguishable error responses (no padding oracle).
- **Nonce / IV uniqueness:** Never reuse a `(key, nonce)` pair across *any* sequence of operations — including updates, retries, process restarts, or multi-tenant calls.
  - `aes-*-gcm` / `chacha20-poly1305` (96-bit nonce): random 12-byte CSPRNG IV per message (with key rotation well before $2^{32}$ messages) or strictly monotonic non-repeating counter with persistent state.
  - `xchacha20poly1305_ietf` / `crypto_secretbox` (192-bit nonce): random 24-byte CSPRNG nonce per message is safe at arbitrary volume, still NEVER reused.
- **Tag length and verification before use:** Full 16-byte (128-bit) tag (`authTagLength: 16`). On decryption, call `setAuthTag(tag)` *before* `decipher.final()` and NEVER expose or act on any bytes returned by `decipher.update()` until `decipher.final()` succeeds without throwing.
- **Context binding (AAD):** Bind immutable metadata (owner/tenant ID, record ID, version, purpose) via `setAAD(...)` / `additional_data` so a valid ciphertext from one owner, field, or record cannot be transplanted into another.
- **libsodium AES-GCM hardware guard:** `crypto_aead_aes256gcm_*` requires AES-NI/CLMUL hardware; client code MUST check `crypto_aead_aes256gcm_is_available()` or prefer `crypto_aead_xchacha20poly1305_ietf_*`.

---

### 3. Key generation, key derivation, and password hashing (`kdf` / `keygen`)

**APIs to detect:**
- **OpenSSL (`node:crypto` / WebCrypto):** `crypto.generateKey*`, `crypto.scrypt`, `crypto.scryptSync`, `crypto.pbkdf2`, `crypto.pbkdf2Sync`, `crypto.hkdf`, `crypto.hkdfSync`, `crypto.subtle.deriveKey`/`deriveBits`. Native: `EVP_PKEY_derive`, `PKCS5_PBKDF2_HMAC`, `EVP_PBE_scrypt`, `EVP_KDF_derive`.
- **BoringSSL:** `HKDF`, `HKDF_extract`, `HKDF_expand`, `EVP_PBE_scrypt`, `PKCS5_PBKDF2_HMAC`.
- **libsodium:** `sodium.crypto_pwhash`, `sodium.crypto_pwhash_str`, `sodium.crypto_pwhash_str_verify`, `sodium.crypto_kdf_keygen`, `sodium.crypto_kdf_derive_from_key`, `sodium.crypto_secretbox_keygen`, `sodium.crypto_aead_*_keygen`.
- **Anti-features to flag immediately:** Hardcoded key strings/buffers or fallback default keys (`process.env.KEY ?? "default..."`), single-pass `SHA-256(password)` / `MD5(password)` as a key or password hash, keys derived from low-entropy metadata (`userId`, `email`, timestamp), static/shared salt across users or records, `HKDF` used on low-entropy passwords (HKDF is NOT a password KDF!).

**Derived specification:**
- **Uncoverable keys:** Symmetric keys MUST have ≥ 128 bits of real entropy (256 bits recommended). Never hardcode keys in source or fall back to a default key when config/env is missing — fail closed instead.
- **Password-based KDFs:** Deriving keys from passwords or storing password hashes MUST use a memory-hard or iterated KDF with a **unique ≥ 16-byte CSPRNG salt per password/record**:
  - `scrypt`: `N >= 16384` (prefer `N >= 32768`, `r = 8`, `p = 1`, `maxmem` set accordingly).
  - `crypto_pwhash` (Argon2id): at least `OPSLIMIT_INTERACTIVE` and `MEMLIMIT_INTERACTIVE` (prefer `MODERATE` for keys at rest).
  - `pbkdf2`: SHA-256 or SHA-512 with ≥ 600,000 iterations (OWASP minimum for SHA-256; ≥ 210,000 for SHA-512). Never MD5 or SHA-1.
- **Subkey derivation (`hkdf` / `crypto_kdf_derive_from_key`):** Only feed **high-entropy** input keying material (IKM) into HKDF / BLAKE2b-KDF — never raw user passwords. Always supply distinct `info` / `context` strings (domain separation) for distinct purposes (e.g., `"vault-enc-v1"` vs `"vault-mac-v1"`).
- **Key separation:** Never use the same raw key for two different cryptographic purposes (e.g., AES encryption and HMAC signing, or two different cipher modes).

---

### 4. Message authentication, hashing, and constant-time comparison (`mac` / `hash`)

**APIs to detect:**
- **OpenSSL (`node:crypto`):** `crypto.createHmac`, `crypto.createHash`, `crypto.timingSafeEqual`. Native: `HMAC`, `EVP_MAC_*`, `CRYPTO_memcmp`.
- **BoringSSL:** `HMAC`, `CRYPTO_memcmp` (returns 0 on equal).
- **libsodium:** `sodium.crypto_auth`, `sodium.crypto_auth_verify`, `sodium.crypto_generichash` (BLAKE2b keyed/unkeyed), `sodium.memcmp`.
- **Anti-features to flag immediately:** `===`, `!==`, `Buffer.compare`, or `Buffer.prototype.equals` used to compare MACs, HMACs, auth tags, API keys, webhook signatures, or password digests; `SHA-256(secret + message)` (length-extension attack); MD5 or SHA-1 for MAC/integrity/signatures.

**Derived specification:**
- **Strong hash/MAC algorithm:** Use HMAC-SHA-256/384/512, BLAKE2b keyed (`crypto_generichash` with key), or `crypto_auth` (HMAC-SHA-512-256). Never construct a MAC as `H(key || msg)` with SHA-256/SHA-512/SHA-1/MD5.
- **Constant-time verification:** Compare MACs, tags, and bearer/webhook secrets with `crypto.timingSafeEqual`, `CRYPTO_memcmp`, or `sodium.memcmp`. Handle length mismatches explicitly before `timingSafeEqual` (which throws `RangeError` on unequal lengths) without leaking prefix timing; for variable-length secrets, compare fixed-length HMAC/hash digests of both sides.
- **MAC key strength & separation:** MAC key MUST be high-entropy (≥ 128 bits, prefer 256 bits) and distinct from any encryption key.

---

### 5. Digital signatures and asymmetric cryptography (`sign` / `asymmetric`)

**APIs to detect:**
- **OpenSSL (`node:crypto`):** `crypto.sign`, `crypto.verify`, `crypto.createSign`, `crypto.createVerify`, `crypto.generateKeyPair*`, `crypto.diffieHellman`, `crypto.createECDH`, `crypto.publicEncrypt`, `crypto.privateDecrypt`. Native: `EVP_DigestSign*`, `EVP_DigestVerify*`, `ECDSA_do_verify`, `RSA_verify`.
- **BoringSSL:** `EVP_DigestSign*`, `EVP_DigestVerify*`, `ED25519_sign`, `ED25519_verify`, `X25519`.
- **libsodium:** `sodium.crypto_sign_keypair`, `sodium.crypto_sign_seed_keypair`, `sodium.crypto_sign_detached`, `sodium.crypto_sign_verify_detached`, `sodium.crypto_box_*`, `sodium.crypto_kx_*`, `sodium.crypto_scalarmult*`.

**Derived specification:**
- **Keypair & seed generation:** Ed25519/X25519 seeds MUST come from CSPRNG (`randomBytes(32)` / `randombytes_buf(32)` / `crypto_sign_keypair()`), never deterministic/predictable inputs. RSA keys ≥ 2048 bits (prefer 3072+ or Ed25519/P-256). Prefer Ed25519 or ECDSA P-256/P-384 over RSA PKCS#1 v1.5.
- **Strict verification check:** Verify return values strictly (`=== true` in Node/libsodium; `== 1` in native OpenSSL/BoringSSL, NEVER `!= 0` because OpenSSL returns `-1` on malformed input/error!).
- **Algorithm pinning & key confusion:** Never accept caller-controlled signature algorithms (e.g., JWT `alg: none` or verifying an HMAC with an RSA/EC public key). Pin the expected algorithm and key type on the verifier side.
- **RSA padding safety:** If `publicEncrypt`/`privateDecrypt` is used, MUST use `RSA_PKCS1_OAEP_PADDING` with SHA-256 — never `RSA_NO_PADDING` or `RSA_PKCS1_PADDING` (Bleichenbacher oracle).
- **Key exchange (ECDH / X25519):** Never use raw shared secret directly as a symmetric key — always pass it through HKDF (or `crypto_kx_*` in libsodium) with context/public-key binding. Check for all-zero shared secret in X25519 (`crypto_scalarmult` returns non-zero error / check output).

---

### 6. TLS and X.509 certificate validation (`tls`)

**APIs to detect:**
- **OpenSSL / BoringSSL (`node:tls`, `node:https`):** `tls.connect`, `tls.createServer`, `https.Agent`, `https.request`, `X509Certificate`, `NODE_TLS_REJECT_UNAUTHORIZED`. Native: `SSL_CTX_set_verify`, `SSL_get_verify_result`, `X509_VERIFY_PARAM_set1_host`.

**Derived specification:**
- **Certificate & hostname verification enabled:** `rejectUnauthorized` MUST remain `true` (default); `NODE_TLS_REJECT_UNAUTHORIZED="0"` MUST never be set; `checkServerIdentity` MUST not be stubbed to `() => undefined`.
- **Modern protocol version:** `minVersion` MUST be at least `TLSv1.2` (prefer `TLSv1.3`). Never enable SSLv3, TLSv1, or TLSv1.1.
- **Native OpenSSL/BoringSSL TLS:** Verify BOTH peer certificate presence (`SSL_get_peer_certificate != NULL`) AND `SSL_get_verify_result == X509_V_OK` AND hostname verification (`X509_VERIFY_PARAM_set1_host`).

---

### 7. Secret lifecycle, initialization, and memory hygiene (`lifecycle`)

**APIs to detect:**
- **libsodium:** `await sodium.ready` (JS/WASM) or `sodium_init() >= 0` (C); `sodium.memzero(buf)`.
- **OpenSSL / Node:** `Buffer.prototype.fill(0)`, `KeyObject`, error handlers, serializers, loggers.

**Derived specification:**
- **Initialization before use:** Every libsodium call in JS/WASM MUST await `sodium.ready`; native C MUST check `sodium_init() >= 0` before calling any `crypto_*` function.
- **No secret leakage:** Keys, seeds, passwords, salts/nonces-when-secret, and decrypted plaintexts MUST NEVER appear in HTTP responses (unless authorized for that plaintext), error messages, stack traces, logs, URLs, or telemetry.
- **Key rotation & revocation:** When a key is rotated or revoked, new encryptions/tokens MUST use the new key, and revoked keys MUST be rejected per the design's grace-window policy.
- **Zeroization (best-effort in JS, strict in native):** Sensitive `Buffer`/`Uint8Array` key material should be zeroed (`buf.fill(0)` / `sodium.memzero(buf)`) when a session closes or key is evicted. Note that JS strings are immutable and garbage-collected — secrets should stay in `Buffer`/`Uint8Array` rather than being converted to strings when avoidable.

---

## Library-specific quick comparison (OpenSSL vs BoringSSL vs libsodium)

| Concern | OpenSSL (`node:crypto` / C) | BoringSSL (C / Electron / N-API) | libsodium (`libsodium-wrappers` / `sodium-native`) |
|---|---|---|---|
| **CSPRNG** | `crypto.randomBytes`, `RAND_bytes` (must check `== 1` in C) | `RAND_bytes` (aborts on failure; still check `== 1` for portability) | `randombytes_buf`, `randombytes_uniform`; never misuse `randombytes_buf_deterministic` |
| **Preferred AEAD** | `aes-256-gcm` / `chacha20-poly1305` (12-byte IV, 16-byte tag, `setAuthTag` before `final`) | `EVP_AEAD_CTX_seal`/`open` (`EVP_aead_xchacha20_poly1305` / `aes_256_gcm`) | `crypto_aead_xchacha20poly1305_ietf_*` (24-byte nonce) or `crypto_secretbox_easy` |
| **Password KDF** | `crypto.scrypt` (`N >= 16384`, unique 16B+ salt) or `pbkdf2` (≥ 600k SHA-256) | `EVP_PBE_scrypt` / `PKCS5_PBKDF2_HMAC` | `crypto_pwhash` (Argon2id, ≥ `INTERACTIVE` ops/mem, unique 16B salt) |
| **Subkey KDF** | `crypto.hkdf` (high-entropy IKM only, distinct `info`) | `HKDF` / `HKDF_expand` | `crypto_kdf_derive_from_key` (32B master key, 8B context, subkey ID) |
| **Constant-time eq** | `crypto.timingSafeEqual` (equal-length buffers required) / `CRYPTO_memcmp` | `CRYPTO_memcmp` (returns `0` on match) | `sodium.memcmp` (boolean in JS; `0` on match in C) |
| **Verify return value** | `boolean` in Node; `1` = valid, `0` = invalid, `-1` = error in C | `1` = valid, `0` = invalid (check `== 1`) | `boolean` in JS (`crypto_sign_verify_detached`); `0` = valid, `-1` = invalid in C |
| **Init guard** | Automatic in Node | Automatic | MUST `await sodium.ready` (JS) or `sodium_init() >= 0` (C) |
