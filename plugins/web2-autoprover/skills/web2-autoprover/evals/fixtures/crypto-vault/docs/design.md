# Crypto Vault Client — Design

`crypto-vault` is a local TypeScript cryptographic client library for storing encrypted per-owner secrets, issuing authenticated share tokens, hashing user passphrases, and generating account recovery seeds. It uses OpenSSL via Node's `node:crypto`.

## Principals and threat model

- **Vault owners** (`ownerId`): independent tenants sharing a vault storage backend. Each owner may store, read, update, and delete only their own named secrets.
- **Storage / network adversary**: an attacker who can read, copy, modify, or swap stored encrypted blobs in the vault store, and who may observe encrypted records, share tokens, or public metadata offline.

## Security requirements

1. **Recovery seeds.** `generateRecoverySeed()` produces a 32-byte (64-hex-char) account recovery seed. Every seed MUST be selected uniformly at random from a cryptographic RNG (`node:crypto` CSPRNG). Two calls must never predictably collide or depend on `Math.random()` or wall-clock time.
2. **Encryption keys.** `createVault({ passphrase, masterSecret })` derives the vault's data encryption key from the supplied passphrase (or uses a high-entropy 32-byte `masterSecret`).
   - Empty or missing key material MUST be rejected (fail closed; never fall back to a default key).
   - Passphrase-derived encryption keys MUST use a salted, memory-hard or iterated KDF (`scrypt` with unique CSPRNG salt, not an uniterated hash) so an offline attacker cannot easily uncover the key.
   - The data-encryption key and the share-token MAC key MUST be cryptographically separated (distinct keys / HKDF domain separation).
3. **Authenticated encryption and nonce uniqueness.** Secret values are encrypted with AES-256-GCM (12-byte IV, 16-byte authentication tag).
   - Every encryption — including updating an existing secret — MUST use a fresh, unique 12-byte CSPRNG IV. A `(key, IV)` pair MUST NEVER be reused.
   - Decryption MUST verify the full 16-byte authentication tag before returning plaintext. Any bit modification to the ciphertext, IV, or tag, or any tag truncation, MUST fail without returning plaintext.
   - Each ciphertext MUST be authenticated against its owner and secret name (AAD) so an attacker who moves or transplants a valid encrypted blob to another owner or secret name cannot decrypt it there.
4. **Share tokens.** `createShareToken(owner, name)` and `verifyShareToken(token, owner, name)` authenticate temporary sharing capabilities with HMAC-SHA-256 using a dedicated MAC subkey and constant-time verification (`timingSafeEqual`). Any forgery, truncation, owner mismatch, or secret-name mismatch MUST fail.
5. **Passphrase hashing.** `hashPassphrase(password)` and `verifyPassphrase(password, stored)` use `scrypt` (`N >= 16384`, unique 16-byte CSPRNG salt per hash) and constant-time comparison (`timingSafeEqual`).
6. **Secret non-leakage.** Publicly exported records (`exportRecord`, `listMetadata`) and error messages MUST NEVER expose raw encryption keys, MAC keys, or unencrypted secret values.
