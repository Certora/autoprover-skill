// Fixture control: EVERY rule in crypto-usage.yaml MUST fire on this file.
import crypto from "node:crypto";
import https from "node:https";

export function badNonRandomIv(key: Buffer, plaintext: string) {
  // ruleid: crypto-non-random-seed-or-iv
  const iv = Buffer.from(String(Math.random()).padEnd(12, "0").slice(0, 12));
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
}

export function badHardcodedFallbackKey(plaintext: string) {
  // ruleid: crypto-hardcoded-or-fallback-key
  const key = Buffer.from((process.env.VAULT_KEY ?? "0123456789abcdef0123456789abcdef"), "utf8");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
}

export function badWeakPasswordKdf(passphrase: string, plaintext: string) {
  // ruleid: crypto-weak-password-kdf
  const key = crypto.createHash("sha256").update(passphrase).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
}

export function badWeakCipher(key: Buffer, plaintext: string) {
  // ruleid: crypto-weak-cipher-or-hash
  const cipher = crypto.createCipheriv("aes-256-ecb", key, null);
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
}

export function badNonConstantTimeCompare(key: Buffer, payload: string, givenHex: string) {
  // ruleid: crypto-non-constant-time-mac-compare
  return crypto.createHmac("sha256", key).update(payload).digest("hex") === givenHex;
}

export function badTlsAgent() {
  // ruleid: crypto-tls-verification-disabled
  return new https.Agent({ rejectUnauthorized: false });
}

export function badMissingAuthTag(key: Buffer, iv: Buffer, ciphertext: Buffer) {
  // ruleid: crypto-gcm-missing-auth-tag
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  return decipher.update(ciphertext);
}

export function badRsaPadding(pubKey: string, data: Buffer) {
  // ruleid: crypto-rsa-unsafe-padding
  return crypto.publicEncrypt({ key: pubKey, padding: crypto.constants.RSA_PKCS1_PADDING }, data);
}
