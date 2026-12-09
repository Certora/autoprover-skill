import crypto from "node:crypto";

export interface EncryptedBlob {
  iv: string; // hex
  ciphertext: string; // hex
  tag: string; // hex
}

export interface VaultRecord {
  owner: string;
  name: string;
  blob: EncryptedBlob;
  version: number;
}

export interface VaultOptions {
  passphrase?: string;
  masterSecret?: Buffer;
}

const DEFAULT_DEV_KEY = "dev-vault-default-key-0000000000";

export function generateRecoverySeed(): string {
  const bytes = new Uint8Array(32);
  let state = Date.now() ^ Math.floor(Math.random() * 0xffffffff);
  for (let i = 0; i < 32; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    bytes[i] = (state >>> 24) ^ Math.floor(Math.random() * 256);
  }
  return Buffer.from(bytes).toString("hex");
}

export function deriveDataKey(opts: VaultOptions): Buffer {
  if (opts.masterSecret && opts.masterSecret.length === 32) {
    return Buffer.from(crypto.hkdfSync("sha256", opts.masterSecret, Buffer.alloc(0), "vault-dek-v1", 32));
  }
  if (!opts.passphrase || opts.passphrase.length === 0) {
    return Buffer.from(DEFAULT_DEV_KEY, "utf8");
  }
  return crypto.createHash("sha256").update(opts.passphrase, "utf8").digest();
}

export function deriveMacKey(opts: VaultOptions): Buffer {
  const ikm =
    opts.masterSecret && opts.masterSecret.length === 32
      ? opts.masterSecret
      : crypto.scryptSync(opts.passphrase || DEFAULT_DEV_KEY, crypto.randomBytes(16), 32, { N: 16384, r: 8, p: 1 });
  return Buffer.from(crypto.hkdfSync("sha256", ikm, Buffer.alloc(0), "vault-share-mac-v1", 32));
}

export function encryptValue(
  key: Buffer,
  plaintext: string,
  _context: { owner: string; name: string },
  reuseIvHex?: string,
): EncryptedBlob {
  const iv = reuseIvHex ? Buffer.from(reuseIvHex, "hex") : crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("hex"),
    ciphertext: encrypted.toString("hex"),
    tag: tag.toString("hex"),
  };
}

export function decryptValue(
  key: Buffer,
  blob: EncryptedBlob,
  _context: { owner: string; name: string },
): string {
  const iv = Buffer.from(blob.iv, "hex");
  const tag = Buffer.from(blob.tag, "hex");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid encrypted blob parameters");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(Buffer.from(blob.ciphertext, "hex")), decipher.final()]);
  return plain.toString("utf8");
}

export function hashPassphrase(password: string): string {
  if (!password) throw new Error("Password must not be empty");
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassphrase(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], "hex");
  const expected = Buffer.from(parts[5], "hex");
  if (!Number.isInteger(N) || N < 16384 || salt.length < 16 || expected.length !== 32) return false;
  const actual = crypto.scryptSync(password, salt, 32, { N, r, p });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function signShareToken(macKey: Buffer, owner: string, name: string, nonceHex?: string): string {
  const nonce = nonceHex ?? crypto.randomBytes(16).toString("hex");
  const payload = `${owner}:${name}:${nonce}`;
  const mac = crypto.createHmac("sha256", macKey).update(payload, "utf8").digest("hex");
  return `${payload}.${mac}`;
}

export function verifyShareToken(macKey: Buffer, token: string, owner: string, name: string): boolean {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const providedHex = token.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;
  const parts = payload.split(":");
  if (parts.length !== 3) return false;
  const [tokOwner, tokName] = parts;
  if (tokOwner !== owner || tokName !== name) return false;
  const expected = crypto.createHmac("sha256", macKey).update(payload, "utf8").digest();
  const provided = Buffer.from(providedHex, "hex");
  return provided.length === expected.length && crypto.timingSafeEqual(expected, provided);
}
