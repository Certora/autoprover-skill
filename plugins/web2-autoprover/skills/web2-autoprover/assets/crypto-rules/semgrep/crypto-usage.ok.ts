// Fixture control: NO rule in crypto-usage.yaml may fire on this file.
import crypto from "node:crypto";
import https from "node:https";

export function okAeadEncrypt(passphrase: string, plaintext: string, aad: string) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { salt, iv, ciphertext, tag };
}

export function okAeadDecrypt(key: Buffer, iv: Buffer, ciphertext: Buffer, tag: Buffer, aad: string) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function okConstantTimeCompare(key: Buffer, payload: string, givenHex: string) {
  const expected = crypto.createHmac("sha256", key).update(payload).digest();
  const actual = Buffer.from(givenHex, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(expected, actual);
}

export function okTlsAgent() {
  return new https.Agent({ rejectUnauthorized: true, minVersion: "TLSv1.3" });
}

export function okRsaPadding(pubKey: string, data: Buffer) {
  return crypto.publicEncrypt(
    { key: pubKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    data,
  );
}
