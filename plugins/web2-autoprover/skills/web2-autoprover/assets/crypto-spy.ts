// Transparent runtime instrumentation for OpenSSL (node:crypto), libsodium
// (libsodium-wrappers / sodium-native), and Math.random().
//
// Copy this file unchanged into autoprover/harness/crypto-spy.ts.
// It never mocks or alters cryptographic behavior: every call forwards straight
// to the real library implementation while recording provenance, key entropy,
// (key, IV/nonce) uniqueness, algorithm/KDF parameters, AEAD tag/AAD usage,
// constant-time comparisons, and Math.random() interference.
//
// Wire it in a Vitest setup file (before target modules load):
//   vi.mock("node:crypto", async (importOriginal) =>
//     wrapNodeCrypto(await importOriginal<typeof import("node:crypto")>(), globalCryptoSpy));
//   installMathRandomSpy(globalCryptoSpy);
//
// Always assert spy.eventsOf(...).length > 0 alongside any "zero violations"
// check so an unwired spy can never pass vacuously.

import type * as NodeCrypto from "node:crypto";

export type CryptoLibrary = "openssl" | "boringssl" | "libsodium" | "js";

export type KeyOrigin =
  | "csprng"
  | "kdf"
  | "weak_kdf"
  | "trusted_config"
  | "plain_hash"
  | "unknown_or_static";

export type CryptoEventKind =
  | "csprng"
  | "deterministic_prng"
  | "encrypt"
  | "decrypt"
  | "asym_encrypt"
  | "asym_decrypt"
  | "kex"
  | "keygen"
  | "kdf"
  | "mac"
  | "hash"
  | "sign"
  | "verify"
  | "ct_compare"
  | "memzero"
  | "seed_check";

export type PqVerdict =
  | "PQ_READY"
  | "PQ_UPGRADE_RECOMMENDED"
  | "HNDL_VULNERABLE"
  | "CLASSICALLY_BROKEN";

export type PqThreat = "none" | "grover" | "shor_auth" | "shor_hndl" | "classical";

export interface PqRuntimeFinding {
  event: CryptoEvent;
  verdict: PqVerdict;
  threat: PqThreat;
  reason: string;
  remediation: string;
}

export interface CryptoEvent {
  kind: CryptoEventKind;
  library: CryptoLibrary;
  api: string;
  algorithm?: string;
  keyFingerprint?: string;
  keyLength?: number;
  keyEntropy?: number;
  keyOrigin?: KeyOrigin;
  keyAsciiPrintable?: boolean;
  ivHex?: string;
  ivLength?: number;
  ivFromCsprng?: boolean;
  aadUsed?: boolean;
  authTagLength?: number;
  authTagSet?: boolean;
  finalCalled?: boolean;
  saltHex?: string;
  saltLength?: number;
  saltFromCsprng?: boolean;
  seedHex?: string;
  seedLength?: number;
  seedFromCsprng?: boolean;
  kdfParams?: Record<string, number | string | undefined>;
  kdfWeakReason?: string;
  verifyResult?: boolean;
  mathRandomAtTime: number;
  label?: string;
}

export interface NonceReuseViolation {
  keyFingerprint: string;
  ivHex: string;
  count: number;
  algorithms: string[];
}

export interface WeakKeyViolation {
  event: CryptoEvent;
  reasons: string[];
}

export interface SeedViolation {
  event: CryptoEvent;
  reason: string;
}

export interface AlgorithmViolation {
  event: CryptoEvent;
  reason: string;
}

export interface KeyPurposeCollision {
  keyFingerprint: string;
  purposes: string[];
}

const WEAK_CIPHER_RE = /(^|-)(ecb|rc4|des|des3|3des|bf|blowfish|cast5|rc2|idea)(-|$)/i;
const UNAUTH_CIPHER_RE = /(^|-)(cbc|ctr|cfb|ofb)(-|$)/i;
const AEAD_CIPHER_RE = /(gcm|ccm|ocb|chacha20-poly1305|xchacha20poly1305|secretbox)/i;
const WEAK_HASH_RE = /^(md4|md5|sha1|sha-1|ripemd160)$/i;

function toBytes(input: unknown): Uint8Array | undefined {
  if (input == null) return undefined;
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input === "string") return Buffer.from(input, "utf8");
  if (typeof input === "object" && "export" in input && typeof (input as any).export === "function") {
    try {
      const exported = (input as any).export();
      if (exported instanceof Uint8Array) return exported;
      if (typeof exported === "string") return Buffer.from(exported, "utf8");
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex");
}

// Shannon entropy in bits per byte (0..8). Uniform random 32-byte keys typically
// score ~4.5-5.0 bits/byte (bounded by log2(32)=5.0); repeated/low-entropy keys
// score much lower. All-identical bytes score 0.
export function shannonEntropy(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  let h = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] === 0) continue;
    const p = counts[i] / bytes.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function isPrintableAscii(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0x20 || bytes[i] > 0x7e) return false;
  }
  return true;
}

function fallbackFingerprint(bytes: Uint8Array): string {
  // Simple FNV-1a 64-bit fallback used only if real createHash has not been
  // supplied yet; wrapNodeCrypto immediately supplies real SHA-256.
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i]);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `fnv:${h.toString(16).padStart(16, "0")}`;
}

export class CryptoSpy {
  private _events: CryptoEvent[] = [];
  private _csprngHex = new Set<string>();
  private _kdfHex = new Set<string>();
  private _weakKdfHex = new Set<string>();
  private _plainHashHex = new Set<string>();
  private _trustedKeyFp = new Set<string>();
  private _mathRandomCalls = 0;
  private _hashFn: (bytes: Uint8Array) => string = fallbackFingerprint;

  setFingerprintFn(fn: (bytes: Uint8Array) => string): void {
    this._hashFn = fn;
  }

  fingerprint(input: unknown): string | undefined {
    const bytes = toBytes(input);
    return bytes ? this._hashFn(bytes) : undefined;
  }

  // Register a high-entropy key supplied from test/boot configuration so
  // provenance checks distinguish an injected secret key from a hardcoded one.
  registerTrustedKey(key: Uint8Array | Buffer | string): string {
    const bytes = toBytes(key)!;
    const fp = this._hashFn(bytes);
    this._trustedKeyFp.add(fp);
    return fp;
  }

  recordMathRandom(): void {
    this._mathRandomCalls++;
  }

  mathRandomCount(): number {
    return this._mathRandomCalls;
  }

  recordCsprngBytes(bytes: Uint8Array, library: CryptoLibrary, api: string): void {
    const hex = toHex(bytes);
    if (hex.length > 0) this._csprngHex.add(hex);
    this._events.push({
      kind: "csprng",
      library,
      api,
      seedHex: hex,
      seedLength: bytes.length,
      seedFromCsprng: true,
      mathRandomAtTime: this._mathRandomCalls,
    });
  }

  recordPlainHashOutput(bytes: Uint8Array, library: CryptoLibrary, api: string, algorithm: string): void {
    const hex = toHex(bytes);
    if (hex.length > 0) this._plainHashHex.add(hex);
    this._events.push({
      kind: "hash",
      library,
      api,
      algorithm,
      mathRandomAtTime: this._mathRandomCalls,
    });
  }

  recordKdfOutput(
    bytes: Uint8Array,
    library: CryptoLibrary,
    api: string,
    algorithm: string,
    salt: Uint8Array | undefined,
    params: Record<string, number | string | undefined>,
    weakReason?: string,
  ): void {
    const hex = toHex(bytes);
    if (hex.length > 0) {
      if (weakReason) this._weakKdfHex.add(hex);
      else this._kdfHex.add(hex);
    }
    const saltHex = salt ? toHex(salt) : undefined;
    this._events.push({
      kind: "kdf",
      library,
      api,
      algorithm,
      keyFingerprint: this._hashFn(bytes),
      keyLength: bytes.length,
      keyOrigin: weakReason ? "weak_kdf" : "kdf",
      saltHex,
      saltLength: salt?.length,
      saltFromCsprng: saltHex ? this.isFromCsprng(saltHex) : false,
      kdfParams: params,
      kdfWeakReason: weakReason,
      mathRandomAtTime: this._mathRandomCalls,
    });
  }

  push(event: Omit<CryptoEvent, "mathRandomAtTime">): CryptoEvent {
    const full: CryptoEvent = { ...event, mathRandomAtTime: this._mathRandomCalls };
    this._events.push(full);
    return full;
  }

  // Explicitly check a seed/token buffer produced by a client API (for example,
  // a recovery seed or session token) against recorded CSPRNG provenance.
  checkSeed(seed: Uint8Array | Buffer | string, label: string, encoding: BufferEncoding = "hex"): CryptoEvent {
    let bytes: Uint8Array;
    if (typeof seed === "string") {
      bytes =
        encoding === "hex" && /^[0-9a-fA-F]+$/.test(seed) && seed.length % 2 === 0
          ? Buffer.from(seed, "hex")
          : Buffer.from(seed, encoding);
    } else {
      bytes = toBytes(seed)!;
    }
    const hex = toHex(bytes);
    const fromCsprng = this.isFromCsprng(hex);
    return this.push({
      kind: "seed_check",
      library: "js",
      api: "checkSeed",
      label,
      seedHex: hex,
      seedLength: bytes.length,
      seedFromCsprng: fromCsprng,
    });
  }

  isFromCsprng(hex: string): boolean {
    if (!hex) return false;
    if (this._csprngHex.has(hex)) return true;
    // Also recognize slices of a larger CSPRNG draw (at least 8 bytes = 16 hex chars).
    if (hex.length >= 16) {
      for (const drawn of this._csprngHex) {
        if (drawn.includes(hex)) return true;
      }
    }
    return false;
  }

  classifyKey(bytes: Uint8Array | undefined): {
    keyFingerprint?: string;
    keyLength?: number;
    keyEntropy?: number;
    keyOrigin?: KeyOrigin;
    keyAsciiPrintable?: boolean;
  } {
    if (!bytes) return {};
    const hex = toHex(bytes);
    const fp = this._hashFn(bytes);
    let origin: KeyOrigin = "unknown_or_static";
    if (this._plainHashHex.has(hex)) origin = "plain_hash";
    else if (this._weakKdfHex.has(hex)) origin = "weak_kdf";
    else if (this._kdfHex.has(hex)) origin = "kdf";
    else if (this.isFromCsprng(hex)) origin = "csprng";
    else if (this._trustedKeyFp.has(fp)) origin = "trusted_config";
    return {
      keyFingerprint: fp,
      keyLength: bytes.length,
      keyEntropy: shannonEntropy(bytes),
      keyOrigin: origin,
      keyAsciiPrintable: isPrintableAscii(bytes),
    };
  }

  events(): readonly CryptoEvent[] {
    return this._events;
  }

  eventsOf(...kinds: CryptoEventKind[]): CryptoEvent[] {
    const set = new Set(kinds);
    return this._events.filter((e) => set.has(e.kind));
  }

  // --- Specification violation queries ---

  nonceReuses(): NonceReuseViolation[] {
    const seen = new Map<string, { keyFingerprint: string; ivHex: string; count: number; algorithms: Set<string> }>();
    for (const e of this._events) {
      if (e.kind !== "encrypt" || !e.keyFingerprint || !e.ivHex) continue;
      const pair = `${e.keyFingerprint}:${e.ivHex}`;
      let entry = seen.get(pair);
      if (!entry) {
        entry = { keyFingerprint: e.keyFingerprint, ivHex: e.ivHex, count: 0, algorithms: new Set() };
        seen.set(pair, entry);
      }
      entry.count++;
      if (e.algorithm) entry.algorithms.add(e.algorithm);
    }
    const out: NonceReuseViolation[] = [];
    for (const entry of seen.values()) {
      if (entry.count > 1) {
        out.push({
          keyFingerprint: entry.keyFingerprint,
          ivHex: entry.ivHex,
          count: entry.count,
          algorithms: [...entry.algorithms],
        });
      }
    }
    return out;
  }

  weakKeys(): WeakKeyViolation[] {
    const out: WeakKeyViolation[] = [];
    for (const e of this._events) {
      if (e.kind !== "encrypt" && e.kind !== "decrypt" && e.kind !== "mac") continue;
      if (e.keyLength === undefined) continue;
      const reasons: string[] = [];
      if (e.keyLength < 16) reasons.push(`key too short (${e.keyLength} bytes; need >= 16)`);
      if (e.keyOrigin === "plain_hash") reasons.push("key derived from uniterated plain hash instead of KDF");
      else if (e.keyOrigin === "weak_kdf") reasons.push("key derived from weakly parameterized KDF");
      else if (e.keyOrigin === "unknown_or_static") {
        reasons.push(
          e.keyAsciiPrintable
            ? "hardcoded or printable-ASCII key not derived from CSPRNG or KDF"
            : "key not traced to CSPRNG, KDF, or registered trusted config",
        );
      }
      if (e.keyEntropy !== undefined && e.keyLength >= 16 && e.keyEntropy < 2.5) {
        reasons.push(`low byte entropy (${e.keyEntropy.toFixed(2)} bits/byte)`);
      }
      if (reasons.length > 0) out.push({ event: e, reasons });
    }
    return out;
  }

  keyPurposeCollisions(): KeyPurposeCollision[] {
    const byKey = new Map<string, Set<string>>();
    for (const e of this._events) {
      if (!e.keyFingerprint) continue;
      const purpose =
        e.kind === "encrypt" || e.kind === "decrypt"
          ? "symmetric_cipher"
          : e.kind === "mac"
            ? "mac"
            : e.kind === "sign" || e.kind === "verify"
              ? "signature"
              : undefined;
      if (!purpose) continue;
      let set = byKey.get(e.keyFingerprint);
      if (!set) {
        set = new Set();
        byKey.set(e.keyFingerprint, set);
      }
      set.add(purpose);
    }
    const out: KeyPurposeCollision[] = [];
    for (const [keyFingerprint, purposes] of byKey) {
      if (purposes.size > 1) out.push({ keyFingerprint, purposes: [...purposes].sort() });
    }
    return out;
  }

  nonRandomSeeds(): SeedViolation[] {
    const out: SeedViolation[] = [];
    for (const e of this._events) {
      if (e.kind === "encrypt" && e.ivHex !== undefined && e.ivFromCsprng === false) {
        out.push({ event: e, reason: `IV/nonce (${e.ivLength}B) for ${e.algorithm ?? e.api} did not originate from CSPRNG` });
      }
      if (
        e.kind === "kdf" &&
        e.saltHex !== undefined &&
        e.saltFromCsprng === false &&
        !/^hkdf/i.test(e.algorithm ?? "") &&
        !/blake2b-kdf/i.test(e.algorithm ?? "")
      ) {
        out.push({ event: e, reason: `KDF salt (${e.saltLength}B) for ${e.api} did not originate from CSPRNG` });
      }
      if ((e.kind === "deterministic_prng" || e.kind === "seed_check" || e.kind === "sign") && e.seedHex !== undefined && e.seedFromCsprng === false) {
        out.push({ event: e, reason: `seed (${e.seedLength}B) for ${e.label ?? e.api} did not originate from CSPRNG` });
      }
    }
    return out;
  }

  weakAlgorithms(): AlgorithmViolation[] {
    const out: AlgorithmViolation[] = [];
    for (const e of this._events) {
      const alg = e.algorithm ?? "";
      if (e.kind === "encrypt" || e.kind === "decrypt") {
        if (WEAK_CIPHER_RE.test(alg)) {
          out.push({ event: e, reason: `broken cipher mode/algorithm: ${alg}` });
        } else if (UNAUTH_CIPHER_RE.test(alg)) {
          out.push({ event: e, reason: `unauthenticated cipher mode: ${alg} (use AEAD or verified Encrypt-then-MAC)` });
        }
        if (AEAD_CIPHER_RE.test(alg) && e.authTagLength !== undefined && e.authTagLength < 12) {
          out.push({ event: e, reason: `truncated AEAD auth tag (${e.authTagLength} bytes; need >= 12, prefer 16)` });
        }
      }
      if (e.kind === "mac" || e.kind === "sign" || e.kind === "verify") {
        if (WEAK_HASH_RE.test(alg)) {
          out.push({ event: e, reason: `deprecated hash ${alg} used in ${e.kind}` });
        }
      }
      if (e.kind === "kdf" && e.kdfWeakReason) {
        out.push({ event: e, reason: e.kdfWeakReason });
      }
    }
    return out;
  }

  unverifiedDecrypts(): CryptoEvent[] {
    return this._events.filter(
      (e) =>
        e.kind === "decrypt" &&
        AEAD_CIPHER_RE.test(e.algorithm ?? "") &&
        (e.authTagSet === false || e.finalCalled === false),
    );
  }

  constantTimeCompareCount(): number {
    return this._events.filter((e) => e.kind === "ct_compare").length;
  }

  // Post-quantum readiness & HNDL assessment over all observed runtime crypto calls.
  pqFindings(): PqRuntimeFinding[] {
    const out: PqRuntimeFinding[] = [];
    const PQ_ALG_RE = /(ml-?kem|ml-?dsa|slh-?dsa|fn-?dsa|sphincs|kyber|dilithium|x25519mlkem|sntrup|hqc)/i;
    for (const e of this._events) {
      const alg = (e.algorithm ?? "").toLowerCase();
      if (PQ_ALG_RE.test(alg)) {
        out.push({
          event: e,
          verdict: "PQ_READY",
          threat: "none",
          reason: `post-quantum or PQ-hybrid primitive (${e.algorithm})`,
          remediation: "None; keep algorithm parameters aligned with FIPS 203/204/205.",
        });
        continue;
      }
      if (e.kind === "asym_encrypt" || e.kind === "asym_decrypt" || e.kind === "kex") {
        out.push({
          event: e,
          verdict: "HNDL_VULNERABLE",
          threat: "shor_hndl",
          reason: `classical asymmetric encryption or key exchange (${e.algorithm ?? e.api}) is broken by Shor's algorithm and vulnerable to Harvest Now, Decrypt Later`,
          remediation:
            "Replace classical RSA/ECDH/X25519 encryption or key wrapping with symmetric AES-256-GCM/KMS wrapping or hybrid X25519 + ML-KEM-768.",
        });
        continue;
      }
      if (e.kind === "encrypt" || e.kind === "decrypt") {
        if (WEAK_CIPHER_RE.test(alg) || UNAUTH_CIPHER_RE.test(alg)) {
          out.push({
            event: e,
            verdict: "CLASSICALLY_BROKEN",
            threat: "classical",
            reason: `weak or unauthenticated cipher (${e.algorithm})`,
            remediation: "Migrate to AES-256-GCM or XChaCha20-Poly1305.",
          });
        } else if ((e.keyLength !== undefined && e.keyLength < 32) || /aes-128|aes-192/i.test(alg)) {
          out.push({
            event: e,
            verdict: "PQ_UPGRADE_RECOMMENDED",
            threat: "grover",
            reason: `symmetric cipher ${e.algorithm} (${e.keyLength ?? "?"}B key) has reduced Grover margin for 5+ yr secrets/PII`,
            remediation: "Upgrade to 256-bit AEAD (aes-256-gcm, chacha20-poly1305, or xchacha20poly1305-ietf).",
          });
        } else {
          out.push({
            event: e,
            verdict: "PQ_READY",
            threat: "none",
            reason: `256-bit AEAD (${e.algorithm}) provides ~128-bit post-quantum Grover security`,
            remediation: "Verify the wrapping key hierarchy (DEK -> KEK -> KMS) uses no classical RSA/ECDH.",
          });
        }
        continue;
      }
      if (e.kind === "sign" || e.kind === "verify" || e.kind === "keygen") {
        if (/(rsa|ec|ecdsa|ed25519|ed448|dsa|dh|x25519|x448)/i.test(alg)) {
          out.push({
            event: e,
            verdict: "PQ_UPGRADE_RECOMMENDED",
            threat: "shor_auth",
            reason: `classical asymmetric signature/keygen (${e.algorithm ?? e.api}) is vulnerable to future quantum forgery (Shor's algorithm)`,
            remediation:
              "Ensure crypto-agility (kid + alg pinning, short token/cert TTLs, >=8KB header budgets) and plan migration to ML-DSA-65/87 (FIPS 204) or SLH-DSA (FIPS 205).",
          });
        }
        continue;
      }
      if (e.kind === "mac" || e.kind === "kdf") {
        if (WEAK_HASH_RE.test(alg) || e.kdfWeakReason) {
          out.push({
            event: e,
            verdict: "CLASSICALLY_BROKEN",
            threat: "classical",
            reason: e.kdfWeakReason ?? `deprecated hash ${e.algorithm} in ${e.kind}`,
            remediation: "Use HMAC-SHA-256/384/512, HKDF-SHA-256/384, scrypt (N>=16384), or Argon2id.",
          });
        } else {
          out.push({
            event: e,
            verdict: "PQ_READY",
            threat: "none",
            reason: `symmetric ${e.kind} (${e.algorithm ?? e.api}) is post-quantum safe with >=256-bit keys/outputs`,
            remediation: "Prefer SHA-384/512 for CNSA 2.0 alignment where long-term collision resistance matters.",
          });
        }
        continue;
      }
      if (e.kind === "csprng") {
        out.push({
          event: e,
          verdict: "PQ_READY",
          threat: "none",
          reason: `CSPRNG (${e.api}) is post-quantum safe`,
          remediation: "None.",
        });
      }
    }
    return out;
  }

  exportJson(): string {
    return JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        math_random_calls: this._mathRandomCalls,
        events: this._events,
        violations: {
          nonce_reuses: this.nonceReuses(),
          weak_keys: this.weakKeys(),
          key_purpose_collisions: this.keyPurposeCollisions(),
          non_random_seeds: this.nonRandomSeeds(),
          weak_algorithms: this.weakAlgorithms(),
          unverified_decrypts: this.unverifiedDecrypts(),
        },
        pq_findings: this.pqFindings(),
      },
      null,
      2,
    );
  }

  reset(opts: { keepTrustedKeys?: boolean } = {}): void {
    this._events = [];
    this._csprngHex.clear();
    this._kdfHex.clear();
    this._weakKdfHex.clear();
    this._plainHashHex.clear();
    if (!opts.keepTrustedKeys) this._trustedKeyFp.clear();
    this._mathRandomCalls = 0;
  }

  // Capture/restore for bounded exploration (assets/bounded.ts).
  snapshot(): () => void {
    const savedEvents = structuredClone(this._events);
    const savedCsprng = new Set(this._csprngHex);
    const savedKdf = new Set(this._kdfHex);
    const savedWeakKdf = new Set(this._weakKdfHex);
    const savedPlainHash = new Set(this._plainHashHex);
    const savedTrusted = new Set(this._trustedKeyFp);
    const savedMathRandom = this._mathRandomCalls;
    return () => {
      this._events = structuredClone(savedEvents);
      this._csprngHex = new Set(savedCsprng);
      this._kdfHex = new Set(savedKdf);
      this._weakKdfHex = new Set(savedWeakKdf);
      this._plainHashHex = new Set(savedPlainHash);
      this._trustedKeyFp = new Set(savedTrusted);
      this._mathRandomCalls = savedMathRandom;
    };
  }
}

export function createCryptoSpy(): CryptoSpy {
  return new CryptoSpy();
}

export const globalCryptoSpy = createCryptoSpy();

export function installMathRandomSpy(spy: CryptoSpy = globalCryptoSpy): () => void {
  const realRandom = Math.random;
  Math.random = function spiedRandom(): number {
    spy.recordMathRandom();
    return realRandom.call(Math);
  };
  return () => {
    Math.random = realRandom;
  };
}

function checkPbkdf2Strength(iterations: number, digest: string): string | undefined {
  if (WEAK_HASH_RE.test(digest)) return `pbkdf2 uses deprecated digest ${digest}`;
  const min = /512/.test(digest) ? 210_000 : 600_000;
  if (iterations < min) return `pbkdf2 iterations (${iterations}) below minimum (${min} for ${digest})`;
  return undefined;
}

function checkScryptStrength(options?: NodeCrypto.ScryptOptions): string | undefined {
  const N = options?.N ?? options?.cost ?? 16384;
  if (N < 16384) return `scrypt cost N=${N} below minimum 16384`;
  return undefined;
}

// Transparent ESM-safe wrapper around Node's `node:crypto` (OpenSSL).
export function wrapNodeCrypto(actual: typeof NodeCrypto, spy: CryptoSpy = globalCryptoSpy): typeof NodeCrypto & { default: typeof NodeCrypto } {
  // Use the real un-spied createHash for internal key fingerprinting.
  const realCreateHash = actual.createHash.bind(actual);
  spy.setFingerprintFn((bytes) => realCreateHash("sha256").update(bytes).digest("hex").slice(0, 16));

  const wrapped: Record<string, any> = { ...actual };

  wrapped.randomBytes = function spiedRandomBytes(size: number, cb?: (err: Error | null, buf: Buffer) => void) {
    if (typeof cb === "function") {
      return actual.randomBytes(size, (err, buf) => {
        if (!err && buf) spy.recordCsprngBytes(buf, "openssl", "crypto.randomBytes");
        cb(err, buf);
      });
    }
    const buf = actual.randomBytes(size);
    spy.recordCsprngBytes(buf, "openssl", "crypto.randomBytes");
    return buf;
  };

  wrapped.randomFillSync = function spiedRandomFillSync(buffer: any, offset?: number, size?: number) {
    const out = actual.randomFillSync(buffer, offset as any, size as any);
    const bytes = toBytes(out);
    if (bytes) {
      const start = offset ?? 0;
      const len = size ?? bytes.length - start;
      spy.recordCsprngBytes(bytes.subarray(start, start + len), "openssl", "crypto.randomFillSync");
    }
    return out;
  };

  wrapped.randomInt = function spiedRandomInt(...args: any[]) {
    const out = (actual.randomInt as any)(...args);
    spy.push({ kind: "csprng", library: "openssl", api: "crypto.randomInt", seedFromCsprng: true });
    return out;
  };

  wrapped.randomUUID = function spiedRandomUUID(options?: any) {
    const out = actual.randomUUID(options);
    spy.recordCsprngBytes(Buffer.from(out, "utf8"), "openssl", "crypto.randomUUID");
    return out;
  };

  wrapped.generateKeySync = function spiedGenerateKeySync(type: any, options: any) {
    const key = actual.generateKeySync(type, options);
    const bytes = toBytes(key);
    if (bytes) spy.recordCsprngBytes(bytes, "openssl", "crypto.generateKeySync");
    return key;
  };

  wrapped.createHash = function spiedCreateHash(algorithm: string, options?: any) {
    const hash = actual.createHash(algorithm, options);
    const origDigest = hash.digest.bind(hash);
    hash.digest = function spiedDigest(encoding?: any): any {
      const out = encoding === undefined ? origDigest() : origDigest(encoding);
      const bytes =
        typeof out === "string"
          ? encoding === "hex"
            ? Buffer.from(out, "hex")
            : encoding === "base64" || encoding === "base64url"
              ? Buffer.from(out, encoding)
              : Buffer.from(out, "utf8")
          : toBytes(out);
      if (bytes) spy.recordPlainHashOutput(bytes, "openssl", "crypto.createHash", algorithm);
      return out;
    } as any;
    return hash;
  };

  wrapped.scryptSync = function spiedScryptSync(
    password: NodeCrypto.BinaryLike,
    salt: NodeCrypto.BinaryLike,
    keylen: number,
    options?: NodeCrypto.ScryptOptions,
  ) {
    const out = actual.scryptSync(password, salt, keylen, options);
    const saltBytes = toBytes(salt);
    const weak =
      checkScryptStrength(options) ??
      (saltBytes && saltBytes.length < 16 ? `scrypt salt too short (${saltBytes.length}B; need >= 16B)` : undefined);
    spy.recordKdfOutput(
      out,
      "openssl",
      "crypto.scryptSync",
      "scrypt",
      saltBytes,
      { N: options?.N ?? options?.cost ?? 16384, r: options?.r ?? 8, p: options?.p ?? 1, keylen },
      weak,
    );
    return out;
  };

  wrapped.scrypt = function spiedScrypt(
    password: NodeCrypto.BinaryLike,
    salt: NodeCrypto.BinaryLike,
    keylen: number,
    optionsOrCb: any,
    maybeCb?: any,
  ) {
    const options = typeof optionsOrCb === "function" ? undefined : optionsOrCb;
    const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
    const wrappedCb = (err: Error | null, derivedKey: Buffer) => {
      if (!err && derivedKey) {
        const saltBytes = toBytes(salt);
        const weak =
          checkScryptStrength(options) ??
          (saltBytes && saltBytes.length < 16 ? `scrypt salt too short (${saltBytes.length}B; need >= 16B)` : undefined);
        spy.recordKdfOutput(
          derivedKey,
          "openssl",
          "crypto.scrypt",
          "scrypt",
          saltBytes,
          { N: options?.N ?? options?.cost ?? 16384, r: options?.r ?? 8, p: options?.p ?? 1, keylen },
          weak,
        );
      }
      cb(err, derivedKey);
    };
    return options ? actual.scrypt(password, salt, keylen, options, wrappedCb) : actual.scrypt(password, salt, keylen, wrappedCb);
  };

  wrapped.pbkdf2Sync = function spiedPbkdf2Sync(
    password: NodeCrypto.BinaryLike,
    salt: NodeCrypto.BinaryLike,
    iterations: number,
    keylen: number,
    digest: string,
  ) {
    const out = actual.pbkdf2Sync(password, salt, iterations, keylen, digest);
    const saltBytes = toBytes(salt);
    const weak =
      checkPbkdf2Strength(iterations, digest) ??
      (saltBytes && saltBytes.length < 16 ? `pbkdf2 salt too short (${saltBytes.length}B; need >= 16B)` : undefined);
    spy.recordKdfOutput(out, "openssl", "crypto.pbkdf2Sync", `pbkdf2-${digest}`, saltBytes, { iterations, keylen, digest }, weak);
    return out;
  };

  wrapped.hkdfSync = function spiedHkdfSync(
    digest: string,
    ikm: NodeCrypto.BinaryLike | NodeCrypto.KeyObject,
    salt: NodeCrypto.BinaryLike,
    info: NodeCrypto.BinaryLike,
    keylen: number,
  ) {
    const out = actual.hkdfSync(digest, ikm, salt, info, keylen);
    const saltBytes = toBytes(salt);
    const weak = WEAK_HASH_RE.test(digest) ? `hkdf uses deprecated digest ${digest}` : undefined;
    spy.recordKdfOutput(new Uint8Array(out), "openssl", "crypto.hkdfSync", `hkdf-${digest}`, saltBytes, { digest, keylen }, weak);
    return out;
  };

  wrapped.createCipheriv = function spiedCreateCipheriv(
    algorithm: string,
    key: NodeCrypto.CipherKey,
    iv: NodeCrypto.BinaryLike | null,
    options?: any,
  ) {
    const cipher = actual.createCipheriv(algorithm, key, iv, options);
    const keyInfo = spy.classifyKey(toBytes(key));
    const ivBytes = toBytes(iv);
    const ivHex = ivBytes ? toHex(ivBytes) : undefined;
    const isAead = AEAD_CIPHER_RE.test(algorithm);
    const ev = spy.push({
      kind: "encrypt",
      library: "openssl",
      api: "crypto.createCipheriv",
      algorithm,
      ...keyInfo,
      ivHex,
      ivLength: ivBytes?.length,
      ivFromCsprng: ivHex ? spy.isFromCsprng(ivHex) : false,
      aadUsed: false,
      authTagLength: isAead ? (options?.authTagLength ?? 16) : undefined,
      finalCalled: false,
    });
    if (typeof (cipher as any).setAAD === "function") {
      const origSetAAD = (cipher as any).setAAD.bind(cipher);
      (cipher as any).setAAD = function spiedSetAAD(...args: any[]) {
        ev.aadUsed = true;
        return origSetAAD(...args);
      };
    }
    if (typeof (cipher as any).getAuthTag === "function") {
      const origGetAuthTag = (cipher as any).getAuthTag.bind(cipher);
      (cipher as any).getAuthTag = function spiedGetAuthTag() {
        const tag: Buffer = origGetAuthTag();
        ev.authTagLength = tag.length;
        return tag;
      };
    }
    const origFinal = cipher.final.bind(cipher);
    cipher.final = function spiedFinal(...args: any[]) {
      ev.finalCalled = true;
      return (origFinal as any)(...args);
    };
    return cipher;
  };

  wrapped.createDecipheriv = function spiedCreateDecipheriv(
    algorithm: string,
    key: NodeCrypto.CipherKey,
    iv: NodeCrypto.BinaryLike | null,
    options?: any,
  ) {
    const decipher = actual.createDecipheriv(algorithm, key, iv, options);
    const keyInfo = spy.classifyKey(toBytes(key));
    const ivBytes = toBytes(iv);
    const ivHex = ivBytes ? toHex(ivBytes) : undefined;
    const isAead = AEAD_CIPHER_RE.test(algorithm);
    const ev = spy.push({
      kind: "decrypt",
      library: "openssl",
      api: "crypto.createDecipheriv",
      algorithm,
      ...keyInfo,
      ivHex,
      ivLength: ivBytes?.length,
      aadUsed: false,
      authTagLength: isAead ? (options?.authTagLength ?? 16) : undefined,
      authTagSet: !isAead,
      finalCalled: false,
    });
    if (typeof (decipher as any).setAAD === "function") {
      const origSetAAD = (decipher as any).setAAD.bind(decipher);
      (decipher as any).setAAD = function spiedSetAAD(...args: any[]) {
        ev.aadUsed = true;
        return origSetAAD(...args);
      };
    }
    if (typeof (decipher as any).setAuthTag === "function") {
      const origSetAuthTag = (decipher as any).setAuthTag.bind(decipher);
      (decipher as any).setAuthTag = function spiedSetAuthTag(tag: any, ...rest: any[]) {
        const tagBytes = toBytes(tag);
        ev.authTagSet = true;
        if (tagBytes) ev.authTagLength = tagBytes.length;
        return origSetAuthTag(tag, ...rest);
      };
    }
    const origFinal = decipher.final.bind(decipher);
    decipher.final = function spiedFinal(...args: any[]) {
      ev.finalCalled = true;
      return (origFinal as any)(...args);
    };
    return decipher;
  };

  wrapped.createHmac = function spiedCreateHmac(algorithm: string, key: NodeCrypto.BinaryLike | NodeCrypto.KeyObject, options?: any) {
    const hmac = actual.createHmac(algorithm, key, options);
    const keyInfo = spy.classifyKey(toBytes(key));
    spy.push({
      kind: "mac",
      library: "openssl",
      api: "crypto.createHmac",
      algorithm,
      ...keyInfo,
    });
    return hmac;
  };

  wrapped.timingSafeEqual = function spiedTimingSafeEqual(a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) {
    const out = actual.timingSafeEqual(a, b);
    spy.push({ kind: "ct_compare", library: "openssl", api: "crypto.timingSafeEqual", verifyResult: out });
    return out;
  };

  wrapped.sign = function spiedSign(algorithm: string | null | undefined, data: NodeJS.ArrayBufferView, key: any, cb?: any) {
    spy.push({ kind: "sign", library: "openssl", api: "crypto.sign", algorithm: algorithm ?? "ed25519/ed448" });
    return cb ? actual.sign(algorithm, data, key, cb) : actual.sign(algorithm, data, key);
  };

  wrapped.verify = function spiedVerify(
    algorithm: string | null | undefined,
    data: NodeJS.ArrayBufferView,
    key: any,
    signature: NodeJS.ArrayBufferView,
    cb?: any,
  ) {
    if (cb) {
      return actual.verify(algorithm, data, key, signature, (err, res) => {
        spy.push({ kind: "verify", library: "openssl", api: "crypto.verify", algorithm: algorithm ?? "ed25519/ed448", verifyResult: !!res });
        cb(err, res);
      });
    }
    const res = actual.verify(algorithm, data, key, signature);
    spy.push({ kind: "verify", library: "openssl", api: "crypto.verify", algorithm: algorithm ?? "ed25519/ed448", verifyResult: res });
    return res;
  };

  wrapped.generateKeyPairSync = function spiedGenerateKeyPairSync(type: any, options?: any) {
    spy.push({ kind: "keygen", library: "openssl", api: "crypto.generateKeyPairSync", algorithm: String(type) });
    return (actual.generateKeyPairSync as any)(type, options);
  };

  wrapped.publicEncrypt = function spiedPublicEncrypt(key: any, buffer: NodeJS.ArrayBufferView) {
    spy.push({ kind: "asym_encrypt", library: "openssl", api: "crypto.publicEncrypt", algorithm: "rsa" });
    return actual.publicEncrypt(key, buffer);
  };

  wrapped.privateDecrypt = function spiedPrivateDecrypt(key: any, buffer: NodeJS.ArrayBufferView) {
    spy.push({ kind: "asym_decrypt", library: "openssl", api: "crypto.privateDecrypt", algorithm: "rsa" });
    return actual.privateDecrypt(key, buffer);
  };

  wrapped.diffieHellman = function spiedDiffieHellman(options: any) {
    const alg = options?.privateKey?.asymmetricKeyType ?? "ecdh/x25519";
    spy.push({ kind: "kex", library: "openssl", api: "crypto.diffieHellman", algorithm: String(alg) });
    return actual.diffieHellman(options);
  };

  wrapped.createECDH = function spiedCreateECDH(curveName: string) {
    spy.push({ kind: "kex", library: "openssl", api: "crypto.createECDH", algorithm: `ecdh-${curveName}` });
    return actual.createECDH(curveName);
  };

  wrapped.default = wrapped;
  return wrapped as typeof NodeCrypto & { default: typeof NodeCrypto };
}

// Transparent wrapper for libsodium-wrappers / sodium-native objects.
export function wrapSodium<T extends Record<string, any>>(actual: T, spy: CryptoSpy = globalCryptoSpy): T {
  const wrapped: Record<string, any> = { ...actual };

  if (typeof actual.randombytes_buf === "function") {
    wrapped.randombytes_buf = function spiedRandombytesBuf(length: number, ...rest: any[]) {
      const out = actual.randombytes_buf(length, ...rest);
      const bytes = toBytes(out);
      if (bytes) spy.recordCsprngBytes(bytes, "libsodium", "sodium.randombytes_buf");
      return out;
    };
  }

  if (typeof actual.randombytes_uniform === "function") {
    wrapped.randombytes_uniform = function spiedRandombytesUniform(upperBound: number) {
      const out = actual.randombytes_uniform(upperBound);
      spy.push({ kind: "csprng", library: "libsodium", api: "sodium.randombytes_uniform", seedFromCsprng: true });
      return out;
    };
  }

  if (typeof actual.randombytes_buf_deterministic === "function") {
    wrapped.randombytes_buf_deterministic = function spiedDeterministic(length: number, seed: Uint8Array, ...rest: any[]) {
      const seedBytes = toBytes(seed);
      const seedHex = seedBytes ? toHex(seedBytes) : undefined;
      spy.push({
        kind: "deterministic_prng",
        library: "libsodium",
        api: "sodium.randombytes_buf_deterministic",
        seedHex,
        seedLength: seedBytes?.length,
        seedFromCsprng: seedHex ? spy.isFromCsprng(seedHex) : false,
      });
      return actual.randombytes_buf_deterministic(length, seed, ...rest);
    };
  }

  for (const keygenName of [
    "crypto_secretbox_keygen",
    "crypto_aead_xchacha20poly1305_ietf_keygen",
    "crypto_aead_chacha20poly1305_ietf_keygen",
    "crypto_aead_aes256gcm_keygen",
    "crypto_kdf_keygen",
    "crypto_auth_keygen",
  ]) {
    if (typeof actual[keygenName] === "function") {
      wrapped[keygenName] = function spiedKeygen(...args: any[]) {
        const out = actual[keygenName](...args);
        const bytes = toBytes(out);
        if (bytes) spy.recordCsprngBytes(bytes, "libsodium", `sodium.${keygenName}`);
        return out;
      };
    }
  }

  for (const [encName, decName, algName] of [
    ["crypto_aead_xchacha20poly1305_ietf_encrypt", "crypto_aead_xchacha20poly1305_ietf_decrypt", "xchacha20poly1305-ietf"],
    ["crypto_aead_chacha20poly1305_ietf_encrypt", "crypto_aead_chacha20poly1305_ietf_decrypt", "chacha20poly1305-ietf"],
    ["crypto_aead_aes256gcm_encrypt", "crypto_aead_aes256gcm_decrypt", "aes256gcm"],
  ] as const) {
    if (typeof actual[encName] === "function") {
      wrapped[encName] = function spiedAeadEncrypt(
        message: any,
        additionalData: any,
        secretNonce: any,
        publicNonce: Uint8Array,
        key: Uint8Array,
        ...rest: any[]
      ) {
        const ivBytes = toBytes(publicNonce);
        const ivHex = ivBytes ? toHex(ivBytes) : undefined;
        spy.push({
          kind: "encrypt",
          library: "libsodium",
          api: `sodium.${encName}`,
          algorithm: algName,
          ...spy.classifyKey(toBytes(key)),
          ivHex,
          ivLength: ivBytes?.length,
          ivFromCsprng: ivHex ? spy.isFromCsprng(ivHex) : false,
          aadUsed: additionalData != null && (toBytes(additionalData)?.length ?? 0) > 0,
          authTagLength: 16,
          finalCalled: true,
        });
        return actual[encName](message, additionalData, secretNonce, publicNonce, key, ...rest);
      };
    }
    if (typeof actual[decName] === "function") {
      wrapped[decName] = function spiedAeadDecrypt(
        secretNonce: any,
        ciphertext: any,
        additionalData: any,
        publicNonce: Uint8Array,
        key: Uint8Array,
        ...rest: any[]
      ) {
        const ivBytes = toBytes(publicNonce);
        spy.push({
          kind: "decrypt",
          library: "libsodium",
          api: `sodium.${decName}`,
          algorithm: algName,
          ...spy.classifyKey(toBytes(key)),
          ivHex: ivBytes ? toHex(ivBytes) : undefined,
          ivLength: ivBytes?.length,
          aadUsed: additionalData != null && (toBytes(additionalData)?.length ?? 0) > 0,
          authTagLength: 16,
          authTagSet: true,
          finalCalled: true,
        });
        return actual[decName](secretNonce, ciphertext, additionalData, publicNonce, key, ...rest);
      };
    }
  }

  if (typeof actual.crypto_secretbox_easy === "function") {
    wrapped.crypto_secretbox_easy = function spiedSecretbox(message: any, nonce: Uint8Array, key: Uint8Array, ...rest: any[]) {
      const ivBytes = toBytes(nonce);
      const ivHex = ivBytes ? toHex(ivBytes) : undefined;
      spy.push({
        kind: "encrypt",
        library: "libsodium",
        api: "sodium.crypto_secretbox_easy",
        algorithm: "xsalsa20-poly1305-secretbox",
        ...spy.classifyKey(toBytes(key)),
        ivHex,
        ivLength: ivBytes?.length,
        ivFromCsprng: ivHex ? spy.isFromCsprng(ivHex) : false,
        aadUsed: false,
        authTagLength: 16,
        finalCalled: true,
      });
      return actual.crypto_secretbox_easy(message, nonce, key, ...rest);
    };
  }

  if (typeof actual.crypto_secretbox_open_easy === "function") {
    wrapped.crypto_secretbox_open_easy = function spiedSecretboxOpen(ciphertext: any, nonce: Uint8Array, key: Uint8Array, ...rest: any[]) {
      const ivBytes = toBytes(nonce);
      spy.push({
        kind: "decrypt",
        library: "libsodium",
        api: "sodium.crypto_secretbox_open_easy",
        algorithm: "xsalsa20-poly1305-secretbox",
        ...spy.classifyKey(toBytes(key)),
        ivHex: ivBytes ? toHex(ivBytes) : undefined,
        ivLength: ivBytes?.length,
        authTagLength: 16,
        authTagSet: true,
        finalCalled: true,
      });
      return actual.crypto_secretbox_open_easy(ciphertext, nonce, key, ...rest);
    };
  }

  if (typeof actual.crypto_pwhash === "function") {
    wrapped.crypto_pwhash = function spiedPwhash(
      keyLength: number,
      password: any,
      salt: Uint8Array,
      opsLimit: number,
      memLimit: number,
      alg: number,
      ...rest: any[]
    ) {
      const out = actual.crypto_pwhash(keyLength, password, salt, opsLimit, memLimit, alg, ...rest);
      const saltBytes = toBytes(salt);
      const minOps = actual.crypto_pwhash_OPSLIMIT_INTERACTIVE ?? 2;
      const minMem = actual.crypto_pwhash_MEMLIMIT_INTERACTIVE ?? 67_108_864;
      const weak =
        opsLimit < minOps
          ? `crypto_pwhash opsLimit (${opsLimit}) below INTERACTIVE (${minOps})`
          : memLimit < minMem
            ? `crypto_pwhash memLimit (${memLimit}) below INTERACTIVE (${minMem})`
            : saltBytes && saltBytes.length < 16
              ? `crypto_pwhash salt too short (${saltBytes.length}B)`
              : undefined;
      const outBytes = toBytes(out);
      if (outBytes) {
        spy.recordKdfOutput(outBytes, "libsodium", "sodium.crypto_pwhash", "argon2id", saltBytes, { opsLimit, memLimit, keyLength }, weak);
      }
      return out;
    };
  }

  if (typeof actual.crypto_kdf_derive_from_key === "function") {
    wrapped.crypto_kdf_derive_from_key = function spiedKdfDerive(
      subkeyLen: number,
      subkeyId: number,
      ctx: string,
      key: Uint8Array,
      ...rest: any[]
    ) {
      const out = actual.crypto_kdf_derive_from_key(subkeyLen, subkeyId, ctx, key, ...rest);
      const outBytes = toBytes(out);
      if (outBytes) {
        spy.recordKdfOutput(outBytes, "libsodium", "sodium.crypto_kdf_derive_from_key", "blake2b-kdf", undefined, { subkeyLen, subkeyId, ctx });
      }
      return out;
    };
  }

  if (typeof actual.crypto_sign_seed_keypair === "function") {
    wrapped.crypto_sign_seed_keypair = function spiedSignSeedKeypair(seed: Uint8Array, ...rest: any[]) {
      const seedBytes = toBytes(seed);
      const seedHex = seedBytes ? toHex(seedBytes) : undefined;
      spy.push({
        kind: "sign",
        library: "libsodium",
        api: "sodium.crypto_sign_seed_keypair",
        algorithm: "ed25519",
        seedHex,
        seedLength: seedBytes?.length,
        seedFromCsprng: seedHex ? spy.isFromCsprng(seedHex) : false,
      });
      return actual.crypto_sign_seed_keypair(seed, ...rest);
    };
  }

  if (typeof actual.memcmp === "function") {
    wrapped.memcmp = function spiedMemcmp(a: Uint8Array, b: Uint8Array) {
      const out = actual.memcmp(a, b);
      spy.push({ kind: "ct_compare", library: "libsodium", api: "sodium.memcmp", verifyResult: !!out });
      return out;
    };
  }

  if (typeof actual.memzero === "function") {
    wrapped.memzero = function spiedMemzero(buf: Uint8Array) {
      spy.push({ kind: "memzero", library: "libsodium", api: "sodium.memzero" });
      return actual.memzero(buf);
    };
  }

  for (const boxName of ["crypto_box_easy", "crypto_box_seal"]) {
    if (typeof actual[boxName] === "function") {
      wrapped[boxName] = function spiedBox(...args: any[]) {
        spy.push({ kind: "asym_encrypt", library: "libsodium", api: `sodium.${boxName}`, algorithm: "x25519-xsalsa20-poly1305" });
        return actual[boxName](...args);
      };
    }
  }

  for (const kxName of ["crypto_kx_client_session_keys", "crypto_kx_server_session_keys", "crypto_scalarmult"]) {
    if (typeof actual[kxName] === "function") {
      wrapped[kxName] = function spiedKx(...args: any[]) {
        spy.push({ kind: "kex", library: "libsodium", api: `sodium.${kxName}`, algorithm: "x25519" });
        return actual[kxName](...args);
      };
    }
  }

  return wrapped as T;
}
