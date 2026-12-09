# Post-Quantum Cryptography (PQC) Reference & Application Readiness Guide

This reference answers three questions for application owners and security verifiers:

1. **Which cryptographic algorithms and protocols are post-quantum (PQ) safe**, which are weakened, and which are broken?
2. **What an application owner must do right now to prepare** — specifically protecting against **Harvest Now, Decrypt Later (HNDL)** so secrets and PII encrypted today will not leak in 5+ years, designing **JWT / authentication / key generation** for PQ transition, and avoiding hidden classical dependencies in key-wrapping chains.
3. **How `certora-autoprover-web2` evaluates a codebase and software system for PQ readiness**, producing a Cryptographic Bill of Materials (CBOM) and PQ-readiness report (`scripts/pq-audit.mjs` + `assets/crypto-spy.ts`).

---

## 1. The Quantum Threat Model: Shor vs. Grover

A Cryptographically Relevant Quantum Computer (CRQC) does **not** break all cryptography equally. Every primitive falls into one of two mathematical regimes:

### Shor's Algorithm — Exponential Break (Classical Public-Key Crypto is BROKEN)

Shor's algorithm solves integer factorization and the discrete logarithm problem (in both finite fields and elliptic-curve groups) in polynomial time. **Increasing key size does not save classical asymmetric algorithms.**

| Family | Examples | Quantum status |
|---|---|---|
| Integer factorization | RSA-2048, RSA-3072, RSA-4096 (RSA-OAEP, RSA-PSS, PKCS#1 v1.5, JWT `RS256`/`RS384`/`RS512`/`PS256`) | **BROKEN** |
| Finite-field discrete log | DH, DHE, DSA, ElGamal | **BROKEN** |
| Elliptic-curve discrete log | ECDH, X25519, X448, ECDSA (P-256/P-384/P-521/secp256k1), Ed25519, Ed448, JWT `ES256`/`ES384`/`ES512`/`EdDSA`, libsodium `crypto_box` / `crypto_kx` / `crypto_sign` | **BROKEN** |
| Pairings | BLS12-381, BN254 signatures and IBE | **BROKEN** |

### Grover's Algorithm — Quadratic Speedup (Symmetric & Hash Crypto SURVIVES with Adequate Sizes)

Grover's algorithm searches an unstructured space of size $2^n$ in $O(2^{n/2})$ sequential quantum queries. Because Grover's algorithm does not parallelize efficiently (running $P$ quantum computers only yields a $\sqrt{P}$ speedup), symmetric primitives with 256-bit keys and hashes with ≥ 256–384-bit outputs remain practically secure — doubling key size restores full classical security margins.

| Family | Classical size | Approx. quantum security | PQ verdict |
|---|---|---|---|
| **AES-256-GCM** / **AES-256-CCM** | 256-bit key | ~128-bit (NIST Cat 5 / CNSA 2.0) | **PQ-SAFE** |
| **ChaCha20-Poly1305** / **XChaCha20-Poly1305** / **XSalsa20-Poly1305** (`crypto_secretbox`) | 256-bit key | ~128-bit | **PQ-SAFE** |
| **AES-128-GCM** | 128-bit key | ~64-bit Grover bound (practical depth high, but below CNSA 2.0 / long-term margin) | **UPGRADE TO AES-256** for 5+ yr secrets & PII |
| **SHA-384 / SHA-512 / SHA3-384 / SHA3-512 / BLAKE2b-512 / SHAKE256** | 384–512-bit | ≥ 192-bit preimage, ≥ 128-bit collision (CNSA 2.0) | **PQ-SAFE** |
| **SHA-256 / SHA3-256 / BLAKE2s-256** | 256-bit | 128-bit preimage, ~85-bit BHT collision | **PQ-SAFE** for HMAC/HKDF/short-term; prefer **SHA-384/512** for long-term collision resistance |
| **HMAC-SHA-256/384/512**, **HKDF**, **BLAKE2b keyed** (`crypto_auth`, `crypto_kdf`) | ≥ 256-bit key | ≥ 128-bit | **PQ-SAFE** |
| **Argon2id**, **scrypt**, **PBKDF2-SHA-256/512** | ≥ 128-bit salt, strong cost | Memory/work bound remains strong; Grover gives at most quadratic speedup on offline guesses | **PQ-SAFE** (use high-entropy passphrases + strong KDF params) |
| **CSPRNG** (`crypto.randomBytes`, `RAND_bytes`, `randombytes_buf`) | ≥ 256-bit internal state | Information-theoretic / symmetric DRBG | **PQ-SAFE** |
| **ECB, RC4, DES, 3DES, MD5, SHA-1** | Broken | Broken | **CLASSICALLY BROKEN** (fix immediately regardless of PQ) |

---

## 2. Which Protocols & Algorithms Are PQ-Safe?

### A. NIST Standardized Post-Quantum Algorithms (2024–2026)

| Standard | Algorithm | Type | Recommended Parameters | Exact Sizes (Public Key / Ciphertext or Sig) | Notes & Use Cases |
|---|---|---|---|---|---|
| **FIPS 203** | **ML-KEM** *(formerly CRYSTALS-Kyber)* | Key Encapsulation Mechanism (KEM) | **ML-KEM-768** (default, Cat 3); **ML-KEM-1024** (CNSA 2.0, Cat 5); ML-KEM-512 (Cat 1) | **768**: pk 1,184 B / ct 1,088 B / ss 32 B<br>**1024**: pk 1,568 B / ct 1,568 B / ss 32 B | **Primary PQ key exchange.** Replaces ECDH/RSA key transport. Not a direct encryption scheme — encapsulates a 32B shared secret used to derive an AEAD key via HKDF. |
| **FIPS 204** | **ML-DSA** *(formerly CRYSTALS-Dilithium)* | Digital Signature | **ML-DSA-65** (default, Cat 3); **ML-DSA-87** (CNSA 2.0, Cat 5); ML-DSA-44 (Cat 2) | **65**: pk 1,952 B / sig 3,309 B<br>**87**: pk 2,592 B / sig 4,627 B | **Primary PQ signature.** Replaces ECDSA/Ed25519/RSA for TLS certs, JWTs, API signing, code signing. Note signature size (~3.3–4.6 KB vs 64 B for Ed25519). |
| **FIPS 205** | **SLH-DSA** *(formerly SPHINCS+)* | Stateless Hash-Based Signature | **SLH-DSA-SHA2-128s/f**, **-192s/f**, **-256s/f** (or `SHAKE`) | **128s**: pk 32 B / sig 7,856 B<br>**128f**: pk 32 B / sig 17,088 B<br>**256s**: pk 64 B / sig 29,792 B | **Conservative backup signature.** Security relies *only* on hash functions (zero lattice assumptions). Ideal for offline root CAs, software/firmware signing; too large/slow for per-request JWTs. |
| **SP 800-208** | **LMS / HSS**, **XMSS / XMSS^MT** | Stateful Hash-Based Signature | CNSA 2.0 approved for firmware/software signing | Small keys, ~2.5–9 KB sigs | **Dangerous for general apps.** Requires strictly monotonic non-volatile state; reusing a one-time index breaks key security catastrophically. Restrict to HSM-managed code signing. |
| **FIPS 206** *(draft)* | **FN-DSA** *(formerly FALCON)* | Compact Lattice Signature | FN-DSA-512 / FN-DSA-1024 | **512**: pk 897 B / sig ~666 B | Compact alternative to ML-DSA when bandwidth is tight, but requires delicate constant-time floating-point signing. |
| **Selected (2025)** | **HQC** | Code-Based KEM | Standardized as non-lattice backup KEM | Larger than ML-KEM (~2.2–7.2 KB pk) | Provides algorithmic diversity in case a breakthrough weakens module lattices. |

### B. Hybrid Constructions (Recommended Transition Standard)

During migration, **prefer hybrids** that combine a proven classical primitive with a standardized PQ primitive (e.g., `KDF(ss_classical || ss_pq)`). A hybrid stays confidential as long as **either** the classical **or** the PQ algorithm remains unbroken — protecting against both CRQCs and newly discovered implementation or cryptanalytic bugs in fresh PQ primitives.

### C. Protocol-by-Protocol PQ Safety Matrix

| Protocol / Layer | Classical Configuration | PQ Status | PQ-Safe Target Configuration |
|---|---|---|---|
| **TLS 1.3 (Key Exchange)** | `X25519` / `P-256` ECDHE only | **HNDL-VULNERABLE** | **Hybrid `X25519MLKEM768`** (IETF standard; deployed in Chrome, Cloudflare, OpenSSL 3.5+, BoringSSL, Go 1.24+, Node 24+) or `SecP256r1MLKEM768` / `SecP384r1MLKEM1024`. |
| **TLS 1.2 & earlier** | ECDHE / RSA KEX | **NOT PQ-READY (HNDL-VULNERABLE)** | **Migrate to TLS 1.3 first.** TLS 1.2 has no standard PQ hybrid key exchange. |
| **TLS Certificates (Auth)** | RSA / ECDSA / Ed25519 leaf & CA certs | **Future quantum forgery risk** *(not HNDL confidentiality risk)* | Short-lived certs (≤ 47–90 days) + automated ACME rotation now; migrate to **ML-DSA-65/87** (or composite certs) + **SLH-DSA** roots as PKI adopts them. |
| **SSH** | `curve25519-sha256` / `ecdh-*` / `diffie-hellman-*` | **HNDL-VULNERABLE** | **`mlkem768x25519-sha256`** (default in OpenSSH 10.0+) or `sntrup761x25519-sha512` (OpenSSH 9.0+). |
| **Data at Rest (DB / S3 / Vault)** | AES-256-GCM / XChaCha20-Poly1305 with **symmetric KMS KEK** | **PQ-SAFE** | Keep AES-256-GCM / XChaCha20-Poly1305 + HKDF-SHA-256/384; **verify the DEK wrapping chain uses NO RSA/ECDH!** |
| **Data at Rest (Asymmetric Envelope)** | AES-256-GCM with DEK wrapped by **RSA-OAEP / ECIES / `crypto_box`** | **HNDL-VULNERABLE** | Replace classical asymmetric DEK wrapping with symmetric AES-256 KMS wrapping or **hybrid `X25519 + ML-KEM-768`** HPKE. |
| **JWT Signing (`JWS`)** | `RS256` / `ES256` / `EdDSA` | **Future forgery risk** *(not HNDL confidentiality risk if short-lived & no PII in payload)* | Keep access tokens short-lived (5–15 min); use **`HS256`/`HS384` (≥256-bit key)** or opaque CSPRNG tokens for first-party sessions (already **PQ-SAFE**); design algorithm-agile JWKS ready for **`ML-DSA-65`** (with ≥ 8 KB header/cookie budgets). |
| **JWT Encryption (`JWE`)** | `RSA-OAEP-256` / `ECDH-ES` | **HNDL-VULNERABLE** | Use symmetric **`dir` / `A256KW` / `A256GCMKW`** with 256-bit KMS keys (PQ-safe now), or hybrid `ML-KEM-768` JWE when standardized. |
| **End-to-End Messaging / Envelopes** | Classical X3DH, PGP RSA/ECC, `age` X25519, `sodium.crypto_box` | **HNDL-VULNERABLE** | Signal **PQXDH + SPQR**, Apple **PQ3**, Hybrid HPKE (`X25519 + ML-KEM-768`), `age` ML-KEM hybrid. |
| **VPN / IPsec / WireGuard** | Classical IKEv2 DH / WireGuard Noise IKpsk2 without PSK | **HNDL-VULNERABLE** | IKEv2 RFC 9370 with ML-KEM; WireGuard with PQ-rotated pre-shared keys (Rosenpass / PQ-PSK). |
| **Password Storage** | Argon2id / scrypt / PBKDF2-SHA-256+ | **PQ-SAFE** | Keep Argon2id or scrypt (`N >= 32768`) with ≥ 16-byte CSPRNG salt. |

### D. Cryptographic Library PQ Readiness (OpenSSL, BoringSSL, libsodium, Node.js)

| Library / Runtime | PQ Support Status | What Application Owners Must Check |
|---|---|---|
| **OpenSSL 3.5+ LTS** *(released April 2025)* | **Native FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), FIPS 205 (SLH-DSA)**, and TLS 1.3 hybrid **`X25519MLKEM768`** built into the default provider. | Upgrade off OpenSSL 3.0/3.2/3.4 (which lack native PQC without `oqsprovider`). Verify `tls.DEFAULT_GROUPS` / `SSL_CTX_set1_groups_list` includes `X25519MLKEM768`. |
| **BoringSSL** | **Native ML-KEM-768/1024, ML-DSA, SLH-DSA**, and TLS 1.3 **`X25519MLKEM768`** (production-tested across Chrome, Envoy, gRPC, Android). | Keep BoringSSL current (rolling release); ensure TLS policies do not pin legacy curves-only (`X25519:P-256`) that strip `X25519MLKEM768`. |
| **libsodium** (`libsodium-wrappers`, `sodium-native`) | Symmetric APIs (**XChaCha20-Poly1305, SecretBox, Argon2id, BLAKE2b, HMAC-SHA-512-256**) are **already 256-bit PQ-safe**. Asymmetric APIs (**`crypto_box`, `crypto_kx`, `crypto_sign`, `crypto_scalarmult`**) are **classical Curve25519/Ed25519 — NOT PQ-safe** (no native ML-KEM/ML-DSA yet). | Keep libsodium for symmetric AEAD and password hashing, but **do not rely on `crypto_box` or `crypto_kx` alone for HNDL-sensitive data** — combine with ML-KEM-768 (e.g., via OpenSSL 3.5 / `@noble/post-quantum`) in a hybrid KEM, and plan ML-DSA for long-lived signatures. |
| **Node.js** | **Node 24+** bundles **OpenSSL 3.5+**, unlocking native ML-KEM/ML-DSA/SLH-DSA and TLS 1.3 `X25519MLKEM768`. Node 20/22 bundle OpenSSL 3.0/3.2 (no native PQC). | Upgrade runtime to **Node 24 LTS+** (or terminate TLS on a PQ-hybrid edge/ingress such as Envoy/BoringSSL, Cloudflare, or NGINX/OpenSSL 3.5+). |

---

## 3. Harvest Now, Decrypt Later (HNDL) & Mosca's Inequality

**Harvest Now, Decrypt Later** (also called *store now, decrypt later*) is the threat that an adversary passively records encrypted network traffic, backups, or leaked ciphertexts **today** and decrypts them years later once a CRQC becomes available.

Use **Mosca's inequality** to decide urgency for every data class in your application:

$$X + Y > Z$$

- **$X$ (Secret shelf-life):** How many years the data must stay confidential.
  - Ephemeral CSRF token / 15-minute access token: $X \approx 0$ (no HNDL risk).
  - Business credentials, API secrets, M&A/financial data: **$X = 5\text{--}10$ years**.
  - **PII** (SSNs, government IDs, addresses, biometrics, medical/HIPAA records, tax/legal records): **$X = 10\text{--}50+$ years**.
- **$Y$ (Migration time):** How long it takes your organization to inventory crypto, upgrade libraries/TLS/KMS, migrate clients, and re-encrypt stored blobs — typically **$Y = 2\text{--}5$ years** for real production systems.
- **$Z$ (Time to CRQC):** Uncertain; standards bodies plan around **2030–2035** (NIST IR 8547 deprecates RSA/ECC by **2030** and disallows them by **2035**; NSA CNSA 2.0 phases in PQ requirements from **2025–2030**).

**Concrete takeaway for "secrets that must not leak in 5 years" and PII:**
If $X \ge 5$ years and migration takes $Y = 2\text{--}3$ years, then $X + Y \ge 7\text{--}8$ years — squarely inside the 2030–2035 window. **HNDL protection for 5-year secrets and PII is an immediate Priority 1 engineering requirement, not a future project.**

### Crucial Distinction: Confidentiality vs. Authentication

- **Confidentiality is retroactively breakable (HNDL — ACT NOW):** Any ciphertext encrypted under classical RSA/ECDH key exchange (TLS 1.3 without PQ hybrid, TLS 1.2, JWE `RSA-OAEP`/`ECDH-ES`, `crypto_box`, asymmetric KMS wrapping) recorded today can be decrypted in the future.
- **Authentication is NOT retroactively forgeable for past sessions (ACT ON MIGRATION TIMELINE):** Breaking a 2026 TLS leaf cert or 15-minute `RS256` JWT in 2033 does not let an attacker retroactively alter a 2026 transaction. **Exceptions that DO need early PQ signature planning:** root CAs, long-lived code/firmware signing keys, long-term signed audit logs/contracts/attestations, and static identity keys that are hard to rotate across deployed clients.

---

## 4. What an Application Owner Must Do to Prepare for PQ

### Priority 0 — Build a Live Cryptographic Inventory (CBOM) & Classify Shelf-Life

You cannot migrate what you cannot list. Inventory every cryptographic touchpoint across **code, dependencies, TLS termination, databases, KMS/HSMs, queues, and CI/CD**:

1. Run `scripts/pq-audit.mjs` against your codebase and runtime `crypto-spy` logs to enumerate every library, primitive, key size, TLS option, JWT `alg`, and key-wrapping site.
2. Tag every secret and data store with its confidentiality shelf-life ($X$: ephemeral / 1 yr / 5 yrs / 10+ yrs PII).
3. Identify **transitive classical dependencies** — especially an AES-256-GCM store whose DEK is wrapped by an RSA-2048 or X25519 key!

### Priority 1 — Eliminate Harvest Now, Decrypt Later (5-Year Secrets & PII)

1. **Upgrade all external and internal transit carrying secrets or PII to TLS 1.3 + hybrid `X25519MLKEM768`:**
   - Edge/CDN/ALB/Ingress (Cloudflare, AWS ALB/CloudFront, Envoy/BoringSSL, NGINX/OpenSSL 3.5+).
   - **Internal east-west traffic** (service mesh / mTLS / DB connections / Redis / Kafka): an adversary with network tap or compromised VPC/cloud telemetry can harvest internal traffic too.
   - Disable TLS 1.0/1.1/1.2 and remove hardcoded `ecdhCurve: "P-256"` / `groups: "X25519"` overrides that accidentally disable `X25519MLKEM768`!
2. **Audit data-at-rest encryption for PII & 5+ year secrets:**
   - Use **AES-256-GCM** or **XChaCha20-Poly1305** (upgrade any **AES-128-GCM** protecting 5+ year PII/secrets to **AES-256-GCM**).
   - Verify the **entire key-wrapping hierarchy** (DEK → KEK → KMS/HSM): wrap DEKs with **symmetric AES-256 KMS keys** (already PQ-safe!) or **hybrid ML-KEM-768 + X25519** — NEVER classical `RSA-OAEP`, `ECDH-ES`, or `sodium.crypto_box` alone.
   - Store a **`keyVersion` and `alg` envelope header** alongside every encrypted record (bound in AAD!) so you can perform zero-downtime background re-encryption when algorithms or keys rotate.
3. **Minimize & protect PII specifically:**
   - **Retention & tokenization:** Delete PII when no longer legally needed; tokenize/pseudonymize high-sensitivity identifiers so logs, analytics pipelines, and caches never hold raw PII.
   - **Application-layer field encryption for high-risk PII:** Even if TLS or disk encryption is later breached, field-level AES-256-GCM / XChaCha20-Poly1305 with per-tenant HKDF-derived 256-bit keys and `(tenant, subject, field, keyVersion)` AAD keeps PII PQ-safe.
   - **Backups, archives, and logs:** Audit where encrypted backups and log archives live — a backup encrypted with classical PGP/RSA/ECDH sitting in S3 Glacier for 7 years is a textbook HNDL target.

### Priority 2 — JWT, Session Management & Key Generation

1. **JWT & session design for PQ readiness:**
   - **Never put raw PII in JWT claims** (JWS is signed, *not* encrypted; JWTs frequently leak into proxy logs, browser histories, and telemetry).
   - **Never use classical JWE (`RSA-OAEP`, `ECDH-ES`) for long-lived PII tokens** — use symmetric `A256GCMKW`/`dir` with a KMS-managed 256-bit key, or keep sensitive state server-side behind an **opaque 256-bit CSPRNG session token** (already 100% PQ-safe!).
   - **First-party services (single trust domain):** Prefer **opaque CSPRNG session tokens** or **`HS256`/`HS384` (≥256-bit KMS/HKDF key)** over `RS256`/`ES256` where third-party public verification is unnecessary — they are already PQ-safe and tiny.
   - **Federated OAuth/OIDC (`RS256`/`ES256`/`EdDSA`):** Keep access token TTL short (5–15 minutes); bind `kid` + pinned `alg` strictly on verification (never trust the token's unverified `alg` header); support **multi-algorithm JWKS** so `ML-DSA-65` keys can be published beside `ES256`/`EdDSA` during rollout.
2. **Prepare infrastructure for PQ key & signature sizes (CRITICAL operational trap!):**
   - An Ed25519 JWT signature is **64 bytes**; an **ML-DSA-65** signature is **3,309 bytes** (~4,412 base64url chars!).
   - **Consequences to check right now:**
     - **HTTP cookies** have a **4,096-byte browser limit** — an ML-DSA JWT will **NOT fit in a standard cookie**! Switch cookie-based sessions to opaque 32-byte CSPRNG session IDs (or server-side sessions) before migrating JWTs to ML-DSA.
     - **HTTP `Authorization` headers** (default proxy/NGINX/ALB limits of 4–8 KB) can break under ML-DSA-65/87 JWTs or multi-cert PQ TLS chains — audit header buffers, DB column sizes (`VARCHAR` vs `TEXT`), and JWKS/cache limits.
     - **TLS ClientHello** with `X25519MLKEM768` exceeds a single 1,500-byte TCP packet (~1,700+ bytes) — test firewalls, DPI middleboxes, and load balancers for multi-packet ClientHello compatibility!
3. **Key generation hygiene (both classical & PQ):**
   - Every seed, symmetric key, ML-KEM seed (`d, z`), ML-DSA seed (`ξ`), and session token MUST come from a **CSPRNG** (`crypto.randomBytes`, `RAND_bytes`, `randombytes_buf`) — never `Math.random()`, clock values, or weak passphrases.
   - **Store PQ private keys by seed when supported** (ML-KEM and ML-DSA private keys can be compactly stored as 64B / 32B CSPRNG seeds per FIPS 203/204 and expanded deterministically, reducing HSM/KMS storage bloat while preserving full security).
   - **Separate keys by purpose** via HKDF-SHA-256/384 with explicit domain-separation `info` strings; never reuse a master key across encryption, MAC, and signing.

### Priority 3 — Crypto Agility & Medium-Term Signature / PKI Migration

1. **Abstract crypto behind versioned envelopes & policy modules:** Never hardcode algorithm strings (`"RS256"`, `"aes-128-gcm"`, `"x25519"`) across business logic. Centralize crypto operations in one module with algorithm registries, key versioning (`kid`), and automated rotation.
2. **Plan PKI, code signing, and audit-log signing transitions:**
   - Move to short-lived automated TLS certificates (ACME) so switching to ML-DSA certificates requires zero manual surgery.
   - For long-lived signed artifacts (software releases, compliance audit logs, legal records), plan **ML-DSA-65/87** or **SLH-DSA** (or hybrid dual-signatures: classical + ML-DSA) well ahead of 2030.

### Regulatory & Standards Migration Timelines

| Milestone | Standard / Authority | Requirement |
|---|---|---|
| **2024–2025** | NIST FIPS 203/204/205; OpenSSL 3.5 LTS; OpenSSH 10.0 | ML-KEM, ML-DSA, SLH-DSA standardized; `X25519MLKEM768` live in browsers, CDNs, BoringSSL, OpenSSL 3.5, Node 24+. |
| **2025–2027** | CNSA 2.0 (Software/Firmware & Networking) | Prefer PQ software/firmware signing (LMS/XMSS/ML-DSA) and PQ hybrid TLS/IPsec/SSH; complete CBOM & HNDL remediation for 5+ yr secrets and PII. |
| **2030** | NIST IR 8547 / CNSA 2.0 | Classical 112-bit security (RSA-2048, ECDSA P-256) **deprecated**; exclusive PQ required for new NSS web/cloud/networking systems. |
| **2035** | NIST IR 8547 | Classical RSA, DH, ECDH, ECDSA, EdDSA **disallowed** across US federal / aligned compliance ecosystems. |

---

## 5. Evaluating PQ Readiness in `certora-autoprover-web2`

`certora-autoprover-web2` evaluates cryptographic usage from **both** perspectives:

1. **Correct library usage** (Phase 2 `crypto_spec.json` + `assets/crypto-spy.ts` + `bounded.ts` + `fast-check` + Stryker): CSPRNG seed provenance, uncoverable keys, unique AEAD IVs, verified tags & AAD binding, constant-time equality, API typestate.
2. **Post-quantum readiness & HNDL exposure** — a **three-layer audit** so nothing is missed:
   - **Layer 1 — Mechanical static + runtime scan (`scripts/pq-audit.mjs` + `crypto-spy.ts:pqFindings()`):** Scans source/config trees and merges `crypto_spec.json` + runtime `crypto-spy` logs into a baseline CBOM.
   - **Layer 2 — Structured Agent Completeness Pass (`autoprover/analysis/pq_agent_review.json`):** Static regex scanning cannot follow indirection across files, inspect transitive KMS/dependency behavior, map business assets to confidentiality shelf-life, or spot operational PQ traps. After generating the baseline, run a dedicated agent pass (reading whole source files, `package.json`/lockfiles, infra configs, and `application.json`) against these **7 blind-spot checks**:
     1. **Third-party crypto/auth/TLS dependencies & runtime version:** Inspect `package.json` (`jsonwebtoken`, `jose`, `aws-sdk`/`@aws-sdk/client-kms`, `@google-cloud/kms`, `pg`, `ioredis`, `grpc`, `node-forge`, `elliptic`, `tweetnacl`, `crypto-js`, `bcrypt`, `argon2`) and `engines.node` / Dockerfiles (Node < 24 bundles OpenSSL 3.0/3.2 without native `X25519MLKEM768` or ML-KEM/ML-DSA).
     2. **Transitive key-wrapping & KMS hierarchies:** Trace every `PQ_READY` AES-256-GCM / XChaCha20 DEK backward to its root — flag any classical RSA-OAEP, ECDH, or `crypto_box` wrapping step in KMS, HSM, or envelope code.
     3. **Indirect / dynamic algorithm construction & unexecuted branches:** Check helper wrappers, config-driven algorithm strings (`"aes-" + bits + "-gcm"`), and error/catch fallback paths that static regexes and unit tests may miss.
     4. **PII & secret shelf-life mapping:** Map every asset in `application.json` (and DB schemas/models) to its actual confidentiality shelf-life ($X$: 5+ yr secrets, 10–50 yr PII) and verify whether any long-lived PII touches HNDL-vulnerable transit, backups, logs, or envelopes.
     5. **JWT, session & PQ buffer-size traps:** Check whether JWTs carry raw PII, whether JWTs are stored in **4 KB HTTP cookies** (which break under ~3.3 KB `ML-DSA-65` signatures), whether `kid`/multi-algorithm JWKS agility exists, and whether access-token TTLs are short.
     6. **Infrastructure, ingress & east-west TLS:** Inspect `Dockerfile`, `docker-compose*`, Terraform/CDK, Helm/K8s Ingress, NGINX, Envoy, and DB/cache client configs for TLS 1.2, disabled verification, or classical-only curve lists stripping `X25519MLKEM768`.
     7. **Contextual notes on static matches (never silently drop):** Add clarifying context for ambiguous static hits (e.g., `SHA-256` used only for a non-security cache key) in `static_notes` without deleting the underlying static record.
   - **Layer 3 — Unified CBOM & PQ-Readiness Report:** Re-run `scripts/pq-audit.mjs` with `--agent-review autoprover/analysis/pq_agent_review.json` to emit **`autoprover/report/pq_readiness.md`** and **`autoprover/report/pq_readiness.json`**, clearly separating `static_scan`, `runtime_spy`, `crypto_spec`, and `agent_review` evidence (and promoting any runtime-testable agent finding into an executable check under Phase 6).

### Schema for `autoprover/analysis/pq_agent_review.json`

```json
{
  "additional_findings": [
    {
      "id": "jwt_cookie_pq_size_trap",
      "location": "src/auth/cookies.ts:42",
      "category": "jwt",
      "library": "jsonwebtoken/http-cookie",
      "primitive": "JWT stored in HTTP cookie (4 KB limit vs 3.3 KB ML-DSA-65 sig)",
      "verdict": "PQ_UPGRADE_RECOMMENDED",
      "threat": "shor_auth",
      "hndl_exposed": false,
      "evidence": "res.cookie('session', jwtToken, { httpOnly: true })",
      "reason": "Migrating this JWT to ML-DSA-65 (~4.4 KB base64url signature alone) will exceed browser 4,096-byte cookie limits.",
      "remediation": "Switch browser cookies to opaque 32-byte CSPRNG session IDs (already PQ-safe) backed by server-side session storage.",
      "missed_by_static_reason": "Cookie storage of a JWT variable across functions is not visible to line-level crypto regexes."
    }
  ],
  "checklist_coverage": [
    { "area": "Third-party crypto dependencies & Node/OpenSSL runtime", "status": "checked", "notes": "Node 24+ required for native OpenSSL 3.5 PQC." },
    { "area": "Transitive DEK -> KEK -> KMS key-wrapping chains", "status": "checked", "notes": "No classical asymmetric KMS wrapping found." },
    { "area": "Indirect/dynamic algorithm construction & fallback branches", "status": "checked", "notes": "Inspected all helper modules; none missed." },
    { "area": "PII & secret shelf-life mapping", "status": "checked", "notes": "Vault secrets classified as 5-year shelf-life." },
    { "area": "JWT, session & PQ buffer-size traps", "status": "checked", "notes": "No JWT cookies; share tokens use 256-bit HMAC." },
    { "area": "Infrastructure, ingress & east-west TLS", "status": "checked", "notes": "Library-only module; host service must enforce TLS 1.3 + X25519MLKEM768." },
    { "area": "Contextual review of static matches", "status": "checked", "notes": "All static hits verified against source." }
  ],
  "static_notes": []
}
```
