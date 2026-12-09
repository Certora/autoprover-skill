// Sample multi-protocol service fixture exercising all four PQ-readiness
// categories (CLASSICALLY_BROKEN, HNDL_VULNERABLE, PQ_UPGRADE_RECOMMENDED, PQ_READY).
import crypto from "node:crypto";
import tls from "node:tls";

export function wrapPiiDekLegacy(rsaPublicKeyPem: string, dek: Buffer): Buffer {
  // Classical RSA-OAEP DEK wrapping for 10-year PII -> HNDL_VULNERABLE
  return crypto.publicEncrypt(
    { key: rsaPublicKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    dek,
  );
}

export function establishLegacyEcdhSecret(peerPub: Buffer): Buffer {
  // Classical ECDH key exchange -> HNDL_VULNERABLE
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh.computeSecret(peerPub);
}

export function legacyTlsConfig(): tls.ConnectionOptions {
  // TLS 1.2 + pinned classical curve -> HNDL_VULNERABLE
  return { minVersion: "TLSv1.2", ecdhCurve: "P-256", rejectUnauthorized: true };
}

export function pqHybridTlsConfig(): tls.ConnectionOptions {
  // TLS 1.3 + hybrid X25519MLKEM768 -> PQ_READY
  return { minVersion: "TLSv1.3", ecdhCurve: "X25519MLKEM768", rejectUnauthorized: true };
}

export function encryptShortLivedAes128(key16: Buffer, plaintext: string) {
  // AES-128-GCM -> PQ_UPGRADE_RECOMMENDED (Grover margin)
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-128-gcm", key16, iv);
  return { iv, ct: Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]), tag: cipher.getAuthTag() };
}

export function encryptPiiAtRestPqSafe(key32: Buffer, plaintext: string, aad: string) {
  // AES-256-GCM + CSPRNG IV + AAD -> PQ_READY
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key32, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  return { iv, ct: Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]), tag: cipher.getAuthTag() };
}

export const JWT_POLICY = {
  federatedAlg: "RS256", // Classical JWT signature -> PQ_UPGRADE_RECOMMENDED
  internalAlg: "HS256", // Symmetric HMAC JWT -> PQ_READY (with >=256-bit key)
  nextGenAlg: "ML-DSA-65", // NIST FIPS 204 -> PQ_READY
};

export function createLegacyEd25519Keypair() {
  // Classical asymmetric signing keygen -> PQ_UPGRADE_RECOMMENDED
  return crypto.generateKeyPairSync("ed25519");
}
