#!/usr/bin/env node
// Post-Quantum Readiness & Cryptographic Bill of Materials (CBOM) Auditor.
//
// Scans source/config trees and optionally merges Phase 2 crypto_spec.json and
// runtime crypto-spy.ts logs to produce an inventory of every cryptographic
// usage across a codebase/system and whether each usage is ready for
// post-quantum threats (Shor / Grover / Harvest Now, Decrypt Later).
//
//   node pq-audit.mjs --src <dir-or-file>...
//                     [--spec <autoprover/analysis/crypto_spec.json>]
//                     [--spy-log <autoprover/logs/crypto_spy.json>]
//                     [--agent-review <autoprover/analysis/pq_agent_review.json>]
//                     [--shelf-life-years <5>]
//                     [--migration-years <3>]
//                     [--md-out <autoprover/report/pq_readiness.md>]
//                     [--json-out <autoprover/report/pq_readiness.json>]
//                     [--strict-hndl] [--strict-all]
//
// Verdicts:
//   CLASSICALLY_BROKEN     broken even without a quantum computer (fix immediately)
//   HNDL_VULNERABLE        classical asymmetric KEX/encryption/wrapping vulnerable
//                          to Harvest Now, Decrypt Later today
//   PQ_UPGRADE_RECOMMENDED reduced Grover margin (AES-128) or classical signature
//                          requiring crypto-agility & PQ migration roadmap
//   PQ_READY               256-bit symmetric AEAD/MAC/KDF/CSPRNG or standardized
//                          PQ/hybrid primitive (ML-KEM, ML-DSA, SLH-DSA, X25519MLKEM768)

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";

function fail(msg) {
  console.error(`pq-audit: ${msg}`);
  process.exit(2);
}

function values(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) out.push(process.argv[j]);
  return out;
}
const value = (name) => values(name)[0];
const flag = (name) => process.argv.includes(name);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  "autoprover",
  ".stryker-tmp",
  "target",
  "vendor",
]);

const SCAN_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".tf",
  ".conf",
  ".nginx",
  ".env",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".rs",
  ".go",
  ".py",
]);

const CRYPTO_FILE_HINT_RE =
  /(node:crypto|from\s+["']crypto["']|require\(["']crypto["']\)|libsodium|sodium-native|jsonwebtoken|\bjose\b|node:tls|from\s+["']tls["']|openssl|boringssl|createCipheriv|createHmac|scrypt|pbkdf2|hkdf|randomBytes|generateKeyPair|publicEncrypt|diffieHellman|createECDH|ssl_protocols|minVersion|ML-KEM|ML-DSA|SLH-DSA|crypto\/(?:aes|cipher|ecdh|ecdsa|ed25519|hmac|mlkem|rand|rsa|sha256|sha512|subtle|tls)|golang\.org\/x\/crypto|ring::|aws_lc_rs::|rustls::|aes_gcm::|chacha20poly1305::|ed25519_dalek::|x25519_dalek::|argon2::|subtle::ConstantTimeEq)/i;

// Ordered detection rules evaluated line-by-line on scanned files.
const RULES = [
  // --- PQ-Native & Hybrid (PQ_READY) ---
  {
    id: "pq-tls-hybrid-group",
    category: "tls",
    library: "openssl/boringssl/go/rustls",
    primitive: "X25519MLKEM768 / PQ-hybrid TLS/SSH",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /\b(X25519MLKEM768|CurveX25519MLKEM768|SecP256r1MLKEM768|SecP384r1MLKEM1024|mlkem768x25519-sha256|sntrup761x25519-sha512|crypto\/mlkem)\b/i,
    reason: "Standardized post-quantum hybrid key exchange protects against Harvest Now, Decrypt Later.",
    remediation: "Keep runtime/proxy updated and verify middlebox compatibility for multi-packet TLS ClientHello.",
  },
  {
    id: "pq-nist-primitive",
    category: "pq_native",
    library: "openssl/boringssl/pqc",
    primitive: "NIST PQC (ML-KEM / ML-DSA / SLH-DSA)",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /\b(ML-KEM-(?:512|768|1024)|ML-DSA-(?:44|65|87)|SLH-DSA-(?:SHA2|SHAKE)-(?:128|192|256)[sf]|ml_kem(?:512|768|1024)|ml_dsa(?:44|65|87)|slh_dsa)\b/i,
    reason: "NIST standardized post-quantum primitive (FIPS 203/204/205).",
    remediation: "Ensure CSPRNG seed generation and adequate buffer/header sizes for PQ keys and signatures.",
  },

  // --- Classically Broken (CLASSICALLY_BROKEN) ---
  {
    id: "broken-cipher-mode",
    category: "symmetric",
    library: "openssl",
    primitive: "Broken/unauthenticated cipher (ECB/RC4/DES/CBC/CTR)",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: true,
    re: /create(?:C|Dec)ipheriv\(\s*["'`]([^"'`]*(?:ecb|rc4|des|3des|bf|blowfish|cbc|ctr)[^"'`]*)["'`]/i,
    reason: "Weak or unauthenticated symmetric cipher mode is unsafe even against classical attackers.",
    remediation: "Replace immediately with AES-256-GCM or XChaCha20-Poly1305 with unique CSPRNG nonces and AAD.",
  },
  {
    id: "broken-hash-in-crypto",
    category: "hash",
    library: "openssl",
    primitive: "Deprecated hash (MD5/SHA-1)",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: false,
    re: /(?:createHash|createHmac|createSign|createVerify|pbkdf2(?:Sync)?)\([^)]*["'`](md5|sha1|sha-1)["'`]/i,
    reason: "MD5 and SHA-1 are classically broken for collision and security-sensitive integrity uses.",
    remediation: "Upgrade to SHA-256/SHA-384/SHA-512 or BLAKE2b (prefer SHA-384/512 for CNSA 2.0).",
  },
  {
    id: "broken-tls-disabled",
    category: "tls",
    library: "openssl/tls/go/rust",
    primitive: "TLS certificate/protocol weakened",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: true,
    re: /(rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["'`]?0|InsecureSkipVerify\s*:\s*true|danger_accept_invalid_certs\(\s*true\s*\)|["'`](?:TLSv1(?:\.1)?|SSLv3)["'`]|tls\.VersionTLS1[01]\b)/i,
    reason: "Disabled TLS certificate verification or deprecated TLS 1.0/1.1/SSLv3 allows active MITM and trivial interception.",
    remediation: "Enforce strict certificate verification and TLS 1.3 with hybrid X25519MLKEM768.",
  },
  {
    id: "broken-non-csprng-go-rust",
    category: "csprng",
    library: "go/rust",
    primitive: "Non-CSPRNG (math/rand or SmallRng/StdRng::seed_from_u64) in crypto file",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: false,
    requireCryptoFile: true,
    re: /("math\/rand(?:\/v2)?"|\bSmallRng\b|StdRng::seed_from_u64)/,
    reason: "Non-cryptographic or deterministically seeded PRNG used in a crypto-bearing file.",
    remediation: "Use crypto/rand (Go) or OsRng / getrandom (Rust) for all seeds, keys, nonces, salts, and tokens.",
  },
  {
    id: "broken-jwt-none",
    category: "jwt",
    library: "jwt/jose",
    primitive: "JWT alg: none",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: false,
    re: /\balg(?:orithms?)?\s*:\s*(?:\[\s*)?["'`]none["'`]/i,
    reason: "Unauthenticated JWT 'alg: none' allows arbitrary token forgery.",
    remediation: "Pin an explicit authenticated algorithm (HS256/HS384 with >=256-bit key, or ES256/EdDSA with ML-DSA roadmap).",
  },
  {
    id: "broken-math-random-in-crypto-file",
    category: "csprng",
    library: "js-runtime",
    primitive: "Math.random() in crypto-bearing file",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: false,
    requireCryptoFile: true,
    re: /\bMath\.random\s*\(/,
    reason: "Math.random() is a non-cryptographic PRNG; using it for seeds, keys, IVs, salts, or tokens is trivially predictable.",
    remediation: "Replace with crypto.randomBytes(), crypto.randomInt(), or sodium.randombytes_buf().",
  },
  {
    id: "broken-plain-hash-kdf",
    category: "kdf",
    library: "openssl",
    primitive: "Unsalted plain SHA-256 as key derivation",
    verdict: "CLASSICALLY_BROKEN",
    threat: "classical",
    hndl: true,
    re: /(?:derive|key|secret)[^=\n]*=.*createHash\(\s*["'`]sha(?:256|512)["'`]\s*\)|return\s+crypto\.createHash\(\s*["'`]sha256["'`]\s*\)\.update\([^)]*pass/i,
    reason: "Deriving an encryption key from an unsalted single-pass hash allows billion-guesses/sec offline key recovery.",
    remediation: "Use scrypt (N>=16384), Argon2id (crypto_pwhash), or PBKDF2-SHA-256 (>=600k iterations) with a unique >=16B CSPRNG salt.",
  },

  // --- Immediate HNDL Vulnerable (HNDL_VULNERABLE) ---
  {
    id: "hndl-rsa-oaep-or-public-encrypt",
    category: "asym_encrypt",
    library: "openssl/jose/go/rust",
    primitive: "Classical RSA encryption / key wrapping (RSA-OAEP / publicEncrypt)",
    verdict: "HNDL_VULNERABLE",
    threat: "shor_hndl",
    hndl: true,
    re: /(?:publicEncrypt|privateDecrypt|rsa\.Encrypt(?:OAEP|PKCS1v15)|rsa\.Decrypt(?:OAEP|PKCS1v15)|\bRSA-OAEP(?:-256)?\b|\bRSA1_5\b)/,
    reason: "RSA encryption / DEK wrapping is broken by Shor's algorithm; recorded ciphertexts or wrapped keys can be decrypted later (HNDL).",
    remediation: "Replace RSA key wrapping/encryption with symmetric AES-256 KMS wrapping (PQ-safe today) or hybrid X25519 + ML-KEM-768.",
  },
  {
    id: "hndl-classical-ecdh-kex",
    category: "kex",
    library: "openssl/jose/go/rust",
    primitive: "Classical Diffie-Hellman / ECDH / X25519 key exchange",
    verdict: "HNDL_VULNERABLE",
    threat: "shor_hndl",
    hndl: true,
    re: /(?:createECDH|createDiffieHellman|diffieHellman\s*\(|ecdh\.(?:P256|P384|P521|X25519)\(|x25519_dalek::|nacl\/box|\bECDH-ES(?:\+A\d+KW)?\b)/,
    reason: "Classical ECDH/DH key agreement is broken by Shor's algorithm; passively recorded sessions/envelopes are vulnerable to HNDL.",
    remediation: "Upgrade to hybrid key encapsulation combining X25519 with ML-KEM-768 (FIPS 203) and HKDF-SHA-256/384.",
  },
  {
    id: "hndl-libsodium-box-or-kx",
    category: "asym_encrypt",
    library: "libsodium",
    primitive: "libsodium crypto_box / crypto_kx / crypto_scalarmult (X25519)",
    verdict: "HNDL_VULNERABLE",
    threat: "shor_hndl",
    hndl: true,
    re: /\b(?:crypto_box_(?:easy|open_easy|seal|seal_open|keypair|seed_keypair)|crypto_kx_(?:client|server)_session_keys|crypto_scalarmult)\b/,
    reason: "libsodium's asymmetric box/kx relies on classical X25519 (broken by Shor's algorithm) and is vulnerable to HNDL.",
    remediation: "Keep libsodium's XChaCha20-Poly1305 for symmetric AEAD, but pair X25519 with ML-KEM-768 (hybrid KEM) or use symmetric KMS keys.",
  },
  {
    id: "hndl-tls12-or-classical-curve-pin",
    category: "tls",
    library: "openssl/boringssl/tls/go",
    primitive: "TLS 1.2 or classical-only ECDH curve pinning",
    verdict: "HNDL_VULNERABLE",
    threat: "shor_hndl",
    hndl: true,
    re: /(?:minVersion\s*:\s*["'`]TLSv1\.2["'`]|MinVersion\s*:\s*tls\.VersionTLS12|ssl_protocols[^\n]*TLSv1\.2|ecdhCurve\s*:\s*["'`](?:P-256|P-384|prime256v1|secp256r1|X25519)["'`])/i,
    reason: "TLS 1.2 lacks standard PQ hybrid KEX, and pinning classical curves strips X25519MLKEM768 — leaving recorded traffic HNDL-vulnerable.",
    remediation: "Require TLS 1.3 (OpenSSL 3.5+/BoringSSL/Node 24+/Go 1.24+/rustls) and enable X25519MLKEM768.",
  },

  // --- PQ Upgrade / Agility Recommended (PQ_UPGRADE_RECOMMENDED) ---
  {
    id: "pq-aes128-grover",
    category: "aead",
    library: "openssl/jose",
    primitive: "AES-128 / AES-192 symmetric cipher",
    verdict: "PQ_UPGRADE_RECOMMENDED",
    threat: "grover",
    hndl: false,
    re: /(?:["'`]aes-(?:128|192)-(?:gcm|ccm|ocb)["'`]|\bA128(?:GCM|KW|GCMKW)\b)/i,
    reason: "Grover's algorithm halves 128-bit symmetric security to ~64-bit quantum bound; below CNSA 2.0 margin for 5+ yr secrets and PII.",
    remediation: "Upgrade to AES-256-GCM (or XChaCha20-Poly1305) for 128-bit post-quantum symmetric security.",
  },
  {
    id: "pq-classical-jwt-sign",
    category: "jwt",
    library: "jwt/jose",
    primitive: "Classical asymmetric JWT signing (RS*/PS*/ES*/EdDSA)",
    verdict: "PQ_UPGRADE_RECOMMENDED",
    threat: "shor_auth",
    hndl: false,
    re: /\b(?:RS256|RS384|RS512|PS256|PS384|PS512|ES256|ES384|ES512|EdDSA)\b/,
    reason: "Classical asymmetric JWT signatures are broken by Shor's algorithm once a CRQC exists (future forgery risk; not HNDL confidentiality if short-lived & PII-free).",
    remediation:
      "Keep access tokens short-lived (5-15m), keep PII out of JWT claims, use HS256/HS384 or opaque CSPRNG sessions for first-party apps, and prepare JWKS + >=8KB header budgets (not 4KB cookies) for ML-DSA-65.",
  },
  {
    id: "pq-classical-asym-sign-or-keygen",
    category: "sign",
    library: "openssl/libsodium",
    primitive: "Classical asymmetric keygen or signature (RSA/ECDSA/Ed25519)",
    verdict: "PQ_UPGRADE_RECOMMENDED",
    threat: "shor_auth",
    hndl: false,
    re: /(?:generateKeyPair(?:Sync)?\(\s*["'`](?:rsa|rsa-pss|ec|ed25519|ed448|dsa)["'`]|createSign\(|createVerify\(|\bcrypto_sign_(?:keypair|seed_keypair|detached|verify_detached)\b)/,
    reason: "RSA/ECDSA/Ed25519 signatures are vulnerable to quantum forgery under Shor's algorithm.",
    remediation: "Maintain crypto-agility (versioned keys/kid, algorithm pinning) and plan migration to ML-DSA-65/87 (FIPS 204) or SLH-DSA (FIPS 205) for long-lived trust anchors.",
  },
  {
    id: "pq-tls13-verify-hybrid",
    category: "tls",
    library: "openssl/tls",
    primitive: "TLS 1.3 (verify PQ hybrid group enabled)",
    verdict: "PQ_UPGRADE_RECOMMENDED",
    threat: "shor_hndl",
    hndl: true,
    re: /minVersion\s*:\s*["'`]TLSv1\.3["'`]/,
    excludeRe: /\b(X25519MLKEM768|SecP256r1MLKEM768|SecP384r1MLKEM1024)\b/i,
    reason: "TLS 1.3 is required for PQ, but is only HNDL-safe when the runtime/edge negotiates hybrid X25519MLKEM768 (OpenSSL 3.5+ / Node 24+ / BoringSSL).",
    remediation: "Confirm TLS runtime is OpenSSL 3.5+ / Node 24+ / BoringSSL and verify X25519MLKEM768 appears in negotiated groups.",
  },

  // --- PQ-Ready Symmetric & CSPRNG (PQ_READY) ---
  {
    id: "pq-ready-aead-256",
    category: "aead",
    library: "openssl/libsodium/go/rust",
    primitive: "256-bit AEAD (AES-256-GCM / ChaCha20-Poly1305 / XChaCha20 / SecretBox)",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /(?:["'`](?:aes-256-gcm|aes-256-ccm|chacha20-poly1305)["'`]|\bcrypto_aead_(?:xchacha20poly1305|chacha20poly1305|aes256gcm)_|\bcrypto_secretbox_(?:easy|open_easy|keygen)\b|\bA256(?:GCM|KW|GCMKW)\b|\b(?:Aes256Gcm|ChaCha20Poly1305|XChaCha20Poly1305|AES_256_GCM|CHACHA20_POLY1305)\b|chacha20poly1305\.NewX?\()/i,
    reason: "256-bit AEAD provides ~128-bit post-quantum security against Grover's algorithm.",
    remediation: "Verify the full DEK -> KEK -> KMS key-wrapping hierarchy uses no classical RSA/ECDH, and enforce unique CSPRNG nonces + AAD.",
  },
  {
    id: "pq-ready-kdf",
    category: "kdf",
    library: "openssl/libsodium/go/rust",
    primitive: "Symmetric KDF / Password Hash (scrypt / Argon2id / HKDF / PBKDF2-SHA256+)",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /\b(?:scryptSync|scrypt|hkdfSync|hkdf|crypto_pwhash|crypto_kdf_derive_from_key|argon2\.IDKey|scrypt\.Key|Argon2::default)\s*\(/,
    reason: "Symmetric KDFs and memory-hard password hashes remain PQ-safe with >=256-bit keys/outputs and unique >=16B CSPRNG salts.",
    remediation: "Prefer SHA-384/512 for HKDF when CNSA 2.0 alignment is required; ensure scrypt N>=16384 or Argon2id INTERACTIVE+.",
  },
  {
    id: "pq-ready-hmac-ct",
    category: "mac",
    library: "openssl/libsodium/go/rust",
    primitive: "HMAC-SHA-256/384/512 / crypto_auth / HS256+ / constant-time equality",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /(?:createHmac\(\s*["'`]sha(?:256|384|512)["'`]|\bcrypto_auth(?:_verify)?\s*\(|\btimingSafeEqual\s*\(|\bsodium\.memcmp\s*\(|subtle\.ConstantTimeCompare\s*\(|\bct_eq\s*\(|\bHS(?:256|384|512)\b)/i,
    reason: "Symmetric MACs with >=256-bit keys and constant-time comparison are post-quantum safe.",
    remediation: "Ensure MAC keys are >=256-bit CSPRNG/HKDF-derived and separated from encryption keys.",
  },
  {
    id: "pq-ready-csprng",
    category: "csprng",
    library: "openssl/libsodium/go/rust",
    primitive: "CSPRNG (randomBytes / randombytes_buf / crypto/rand / OsRng)",
    verdict: "PQ_READY",
    threat: "none",
    hndl: false,
    re: /(?:\b(?:randomBytes|randomFillSync|randomInt|randomUUID|randombytes_buf|randombytes_uniform|getRandomValues)\s*\(|"crypto\/rand"|\bOsRng\b|getrandom::getrandom\s*\()/,
    reason: "OS-backed CSPRNGs are post-quantum safe.",
    remediation: "Ensure >=256-bit seeds/keys and >=128-bit salts/tokens.",
  },
];

function walkFiles(paths) {
  const out = [];
  function visit(p) {
    if (!existsSync(p)) fail(`path not found: ${p}`);
    const st = statSync(p);
    if (st.isFile()) {
      out.push(p);
      return;
    }
    if (st.isDirectory()) {
      for (const entry of readdirSync(p, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const full = join(p, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (entry.isFile() && SCAN_EXTS.has(extname(entry.name).toLowerCase())) out.push(full);
      }
    }
  }
  for (const p of paths) visit(p);
  return out.sort();
}

function scanSourceFiles(paths) {
  const files = walkFiles(paths);
  const items = [];
  const cwd = process.cwd();
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const isCryptoFile = CRYPTO_FILE_HINT_RE.test(text);
    const lines = text.split(/\r?\n/);
    const rel = relative(cwd, file).replace(/\\/g, "/");
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
      for (const rule of RULES) {
        if (rule.requireCryptoFile && !isCryptoFile) continue;
        if (rule.excludeRe && rule.excludeRe.test(line)) continue;
        if (rule.re.test(line)) {
          items.push({
            source: "static_scan",
            location: `${rel}:${idx + 1}`,
            rule_id: rule.id,
            category: rule.category,
            library: rule.library,
            primitive: rule.primitive,
            verdict: rule.verdict,
            threat: rule.threat,
            hndl_exposed: rule.hndl,
            snippet: trimmed.slice(0, 120),
            reason: rule.reason,
            remediation: rule.remediation,
          });
        }
      }
    }
  }
  return { scanned_files: files.length, items };
}

function loadSpecItems(specPath) {
  const spec = JSON.parse(readFileSync(specPath, "utf8"));
  const items = [];
  for (const feat of spec.used_features ?? []) {
    const verdict = feat.pq_status ?? "PQ_UPGRADE_RECOMMENDED";
    items.push({
      source: "crypto_spec",
      location: (feat.call_sites ?? [feat.id]).join(", "),
      rule_id: `spec:${feat.id}`,
      category: feat.family ?? "unknown",
      library: feat.library ?? "unknown",
      primitive: feat.primitive ?? feat.id,
      verdict,
      threat: verdict === "HNDL_VULNERABLE" ? "shor_hndl" : verdict === "CLASSICALLY_BROKEN" ? "classical" : verdict === "PQ_READY" ? "none" : "shor_auth",
      hndl_exposed: verdict === "HNDL_VULNERABLE" || verdict === "CLASSICALLY_BROKEN",
      snippet: feat.purpose ?? "",
      reason: feat.hndl_risk ?? `Declared feature in crypto_spec.json (${feat.id}).`,
      remediation: "Review derived obligations in crypto_spec.json and references/post-quantum.md.",
    });
  }
  return items;
}

function loadSpyItems(spyPath) {
  const dump = JSON.parse(readFileSync(spyPath, "utf8"));
  const items = [];
  const seen = new Set();
  for (const f of dump.pq_findings ?? []) {
    const key = `${f.event?.api}|${f.event?.algorithm ?? ""}|${f.verdict}|${f.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      source: "runtime_spy",
      location: `runtime:${f.event?.api ?? "unknown"}`,
      rule_id: `spy:${f.event?.kind ?? "crypto"}`,
      category: f.event?.kind ?? "unknown",
      library: f.event?.library ?? "unknown",
      primitive: f.event?.algorithm ?? f.event?.api ?? "unknown",
      verdict: f.verdict,
      threat: f.threat,
      hndl_exposed: f.threat === "shor_hndl" || f.verdict === "HNDL_VULNERABLE",
      snippet: `${f.event?.api}(${f.event?.algorithm ?? ""})`,
      reason: f.reason,
      remediation: f.remediation,
    });
  }
  return items;
}

const VALID_VERDICTS = new Set(["CLASSICALLY_BROKEN", "HNDL_VULNERABLE", "PQ_UPGRADE_RECOMMENDED", "PQ_READY"]);

function loadAgentReview(reviewPath) {
  const review = JSON.parse(readFileSync(reviewPath, "utf8"));
  const items = [];
  for (const f of review.additional_findings ?? []) {
    const verdict = VALID_VERDICTS.has(f.verdict) ? f.verdict : "PQ_UPGRADE_RECOMMENDED";
    items.push({
      source: "agent_review",
      location: f.location ?? "architecture",
      rule_id: `agent:${f.id ?? f.category ?? "finding"}`,
      category: f.category ?? "architecture",
      library: f.library ?? "system/dependency",
      primitive: f.primitive ?? f.title ?? "agent-identified crypto usage",
      verdict,
      threat: f.threat ?? (verdict === "HNDL_VULNERABLE" ? "shor_hndl" : verdict === "CLASSICALLY_BROKEN" ? "classical" : "shor_auth"),
      hndl_exposed: f.hndl_exposed ?? (verdict === "HNDL_VULNERABLE" || verdict === "CLASSICALLY_BROKEN"),
      snippet: f.evidence ?? "",
      reason: f.reason ?? "",
      remediation: f.remediation ?? "",
      missed_by_static_reason: f.missed_by_static_reason ?? undefined,
    });
  }
  return {
    items,
    checklist: Array.isArray(review.checklist_coverage) ? review.checklist_coverage : [],
    staticNotes: Array.isArray(review.static_notes) ? review.static_notes : [],
    runtimeTarget: review.runtime_and_infra_summary ?? null,
  };
}

const VERDICT_ORDER = {
  CLASSICALLY_BROKEN: 0,
  HNDL_VULNERABLE: 1,
  PQ_UPGRADE_RECOMMENDED: 2,
  PQ_READY: 3,
};

function renderMarkdown(report) {
  const { summary, mosca, items, sources, agent_review: agentReview } = report;
  const lines = [];
  lines.push("# Post-Quantum Cryptography Readiness & CBOM Report");
  lines.push("");
  lines.push(`Generated: ${report.generated_at}`);
  lines.push(
    `Sources analyzed: ${sources.src.join(", ") || "(none)"}` +
      (sources.spec ? ` | spec: \`${sources.spec}\`` : "") +
      (sources.spy_log ? ` | runtime spy: \`${sources.spy_log}\`` : "") +
      (sources.agent_review ? ` | agent completeness pass: \`${sources.agent_review}\`` : " | agent completeness pass: _not run_"),
  );
  lines.push("");
  lines.push("## Executive Summary");
  lines.push("");
  lines.push(`**Overall PQ Readiness Verdict:** **${summary.overall_verdict}**`);
  lines.push("");
  lines.push("| Verdict | Count | Meaning |");
  lines.push("|---|---:|---|");
  lines.push(`| \`CLASSICALLY_BROKEN\` | ${summary.counts.CLASSICALLY_BROKEN} | Broken today without a quantum computer — fix immediately |`);
  lines.push(`| \`HNDL_VULNERABLE\` | ${summary.counts.HNDL_VULNERABLE} | Vulnerable to **Harvest Now, Decrypt Later** today (Shor's algorithm on confidentiality/KEX) |`);
  lines.push(`| \`PQ_UPGRADE_RECOMMENDED\` | ${summary.counts.PQ_UPGRADE_RECOMMENDED} | Reduced Grover margin (AES-128) or classical signatures needing crypto-agility & ML-DSA migration |`);
  lines.push(`| \`PQ_READY\` | ${summary.counts.PQ_READY} | 256-bit symmetric AEAD/MAC/KDF/CSPRNG or standardized PQ/hybrid primitive |`);
  lines.push("");
  lines.push("## Harvest Now, Decrypt Later (Mosca's Inequality)");
  lines.push("");
  lines.push(`- **Assumed secret / PII shelf-life ($X$):** ${mosca.shelf_life_years} years`);
  lines.push(`- **Assumed migration window ($Y$):** ${mosca.migration_years} years`);
  lines.push(`- **Combined exposure horizon ($X + Y$):** ${mosca.combined_years} years (target year **${mosca.target_year}**, vs. NIST IR 8547 classical deprecation in **2030** and disallowance in **2035**)`);
  lines.push(`- **HNDL urgency:** ${mosca.assessment}`);
  lines.push("");
  lines.push("## Cryptographic Bill of Materials (CBOM) & PQ Evaluation");
  lines.push("");
  if (items.length === 0) {
    lines.push("_No cryptographic usages detected in the analyzed sources._");
  } else {
    lines.push("| Verdict | Source | Location | Library | Primitive | Threat | Remediation |");
    lines.push("|---|---|---|---|---|---|---|");
    for (const it of items) {
      const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      lines.push(
        `| \`${it.verdict}\` | ${it.source} | \`${esc(it.location)}\` | ${esc(it.library)} | ${esc(it.primitive)} | ${it.threat} | ${esc(it.remediation)} |`,
      );
    }
  }
  lines.push("");
  if (agentReview) {
    lines.push("## Agent Completeness Pass (Beyond Static Scanning)");
    lines.push("");
    lines.push(
      `Additional findings caught by the agent pass: **${agentReview.additional_count}** (labeled \`agent_review\` in the CBOM above; code-inspection/architectural evidence — promote runtime-testable items into executable checks).`,
    );
    lines.push("");
    if (agentReview.checklist.length > 0) {
      lines.push("| Blind-Spot Area Checked | Status | Notes |");
      lines.push("|---|---|---|");
      for (const c of agentReview.checklist) {
        const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        lines.push(`| ${esc(c.area)} | \`${esc(c.status)}\` | ${esc(c.notes)} |`);
      }
      lines.push("");
    }
    if (agentReview.static_notes.length > 0) {
      lines.push("### Contextual Notes on Static Matches");
      for (const n of agentReview.static_notes) {
        lines.push(`- \`${n.location}\`: ${n.note}`);
      }
      lines.push("");
    }
  }
  lines.push("## Prioritized Action Plan for the Application Owner");
  lines.push("");
  const broken = items.filter((i) => i.verdict === "CLASSICALLY_BROKEN");
  const hndl = items.filter((i) => i.verdict === "HNDL_VULNERABLE");
  const upgrade = items.filter((i) => i.verdict === "PQ_UPGRADE_RECOMMENDED");
  if (broken.length > 0) {
    lines.push("### P0 — Fix Classically Broken Cryptography Immediately");
    for (const b of broken) lines.push(`- \`${b.location}\` (**${b.primitive}**): ${b.remediation}`);
    lines.push("");
  }
  if (hndl.length > 0) {
    lines.push(`### P1 — Eliminate Harvest Now, Decrypt Later (${mosca.shelf_life_years}+ Year Secrets & PII)`);
    for (const h of hndl) lines.push(`- \`${h.location}\` (**${h.primitive}**): ${h.remediation}`);
    lines.push("");
  }
  if (upgrade.length > 0) {
    lines.push("### P2 — Crypto Agility, JWT/Session Hardening & PQ Migration Roadmap");
    for (const u of upgrade) lines.push(`- \`${u.location}\` (**${u.primitive}**): ${u.remediation}`);
    lines.push("");
  }
  lines.push("### Standing Operational Checks (Outside Static Code)");
  lines.push("- Verify edge/CDN/ALB/ingress AND internal east-west TLS terminate on **TLS 1.3 with `X25519MLKEM768`** (OpenSSL 3.5+ / Node 24+ / BoringSSL).");
  lines.push("- Audit KMS/HSM key-wrapping chains so 256-bit AEAD DEKs are **never** wrapped with classical RSA-OAEP or ECDH.");
  lines.push("- Keep raw PII out of JWT claims and classical JWEs; use opaque CSPRNG session tokens for 4 KB browser cookies before migrating federated JWTs to ML-DSA-65 (~3.3 KB signatures).");
  lines.push("");
  lines.push("_Method note: static pattern scanning identifies declared primitives and configs; combine with `crypto-spy.ts` runtime logs (`--spy-log`) and live TLS/KMS inspection for complete system coverage._");
  return lines.join("\n") + "\n";
}

function main() {
  const srcPaths = values("--src");
  const specPath = value("--spec");
  const spyPath = value("--spy-log");
  const agentReviewPath = value("--agent-review");
  if (srcPaths.length === 0 && !specPath && !spyPath && !agentReviewPath) {
    fail("provide at least one of --src <path>..., --spec <crypto_spec.json>, --spy-log <crypto_spy.json>, or --agent-review <pq_agent_review.json>");
  }
  const shelfLife = Number(value("--shelf-life-years") ?? 5);
  const migrationYears = Number(value("--migration-years") ?? 3);
  if (!Number.isFinite(shelfLife) || shelfLife < 0) fail("bad --shelf-life-years");
  if (!Number.isFinite(migrationYears) || migrationYears < 0) fail("bad --migration-years");

  const items = [];
  let scannedFiles = 0;
  if (srcPaths.length > 0) {
    const res = scanSourceFiles(srcPaths);
    scannedFiles = res.scanned_files;
    items.push(...res.items);
  }
  if (specPath) items.push(...loadSpecItems(specPath));
  if (spyPath) items.push(...loadSpyItems(spyPath));
  let agentReviewData = null;
  if (agentReviewPath) {
    const loaded = loadAgentReview(agentReviewPath);
    items.push(...loaded.items);
    agentReviewData = {
      additional_count: loaded.items.length,
      checklist: loaded.checklist,
      static_notes: loaded.staticNotes,
      runtime_and_infra_summary: loaded.runtimeTarget,
    };
  }

  items.sort((a, b) => (VERDICT_ORDER[a.verdict] ?? 9) - (VERDICT_ORDER[b.verdict] ?? 9) || a.location.localeCompare(b.location));

  const counts = {
    CLASSICALLY_BROKEN: 0,
    HNDL_VULNERABLE: 0,
    PQ_UPGRADE_RECOMMENDED: 0,
    PQ_READY: 0,
  };
  for (const it of items) {
    if (it.verdict in counts) counts[it.verdict]++;
  }

  const overall =
    counts.CLASSICALLY_BROKEN > 0
      ? "NOT_READY_CLASSICALLY_BROKEN"
      : counts.HNDL_VULNERABLE > 0
        ? "NOT_READY_HNDL_VULNERABLE"
        : counts.PQ_UPGRADE_RECOMMENDED > 0
          ? "PARTIALLY_READY_UPGRADE_NEEDED"
          : items.length > 0
            ? "PQ_READY"
            : "NO_CRYPTO_DETECTED";

  const nowYear = new Date().getUTCFullYear();
  const combinedYears = shelfLife + migrationYears;
  const targetYear = nowYear + combinedYears;
  const assessment =
    counts.HNDL_VULNERABLE > 0 && targetYear >= 2030
      ? `HIGH — X + Y reaches ${targetYear} (past NIST 2030 deprecation) and ${counts.HNDL_VULNERABLE} HNDL-vulnerable usage(s) exist. Remediate P1 items immediately.`
      : counts.HNDL_VULNERABLE > 0
        ? `ELEVATED — ${counts.HNDL_VULNERABLE} HNDL-vulnerable usage(s) detected; migrate before data shelf-life crosses the 2030–2035 window.`
        : `LOW IN CODE — zero classical asymmetric encryption/KEX usages found in analyzed code (still verify external TLS/KMS infrastructure).`;

  const report = {
    version: 1,
    generated_at: new Date().toISOString(),
    sources: {
      src: srcPaths,
      scanned_files: scannedFiles,
      spec: specPath ?? null,
      spy_log: spyPath ?? null,
      agent_review: agentReviewPath ?? null,
    },
    mosca: {
      shelf_life_years: shelfLife,
      migration_years: migrationYears,
      combined_years: combinedYears,
      target_year: targetYear,
      assessment,
    },
    summary: {
      overall_verdict: overall,
      total_items: items.length,
      counts,
    },
    agent_review: agentReviewData,
    items,
  };

  const md = renderMarkdown(report);
  const mdOut = value("--md-out");
  const jsonOut = value("--json-out");
  if (mdOut) {
    mkdirSync(dirname(mdOut), { recursive: true });
    writeFileSync(mdOut, md);
  }
  if (jsonOut) {
    mkdirSync(dirname(jsonOut), { recursive: true });
    writeFileSync(jsonOut, JSON.stringify(report, null, 2) + "\n");
  }

  console.log(`pq-audit: ${overall}  files=${scannedFiles} items=${items.length} broken=${counts.CLASSICALLY_BROKEN} hndl=${counts.HNDL_VULNERABLE} upgrade=${counts.PQ_UPGRADE_RECOMMENDED} pq_ready=${counts.PQ_READY}`);
  if (!mdOut && !jsonOut) console.log("\n" + md);

  if (flag("--strict-hndl") && (counts.CLASSICALLY_BROKEN > 0 || counts.HNDL_VULNERABLE > 0)) process.exit(1);
  if (flag("--strict-all") && (counts.CLASSICALLY_BROKEN > 0 || counts.HNDL_VULNERABLE > 0 || counts.PQ_UPGRADE_RECOMMENDED > 0)) {
    process.exit(1);
  }
}

main();
