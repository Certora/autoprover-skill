import {
  decryptValue,
  deriveDataKey,
  deriveMacKey,
  encryptValue,
  generateRecoverySeed,
  hashPassphrase,
  signShareToken,
  verifyPassphrase,
  verifyShareToken,
  type EncryptedBlob,
  type VaultOptions,
  type VaultRecord,
} from "./crypto-client.js";

export class VaultStore {
  records = new Map<string, VaultRecord>();
}

export interface Vault {
  store: VaultStore;
  putSecret(owner: string, name: string, value: string): VaultRecord;
  getSecret(owner: string, name: string): string | undefined;
  updateSecret(owner: string, name: string, newValue: string): VaultRecord;
  deleteSecret(owner: string, name: string): boolean;
  exportRecord(owner: string, name: string): VaultRecord | undefined;
  importRecord(owner: string, name: string, blob: EncryptedBlob): void;
  listMetadata(owner: string): Array<{ owner: string; name: string; version: number }>;
  createShareToken(owner: string, name: string): string;
  verifyShareToken(token: string, owner: string, name: string): boolean;
  generateRecoverySeed(): string;
  hashPassphrase(password: string): string;
  verifyPassphrase(password: string, stored: string): boolean;
}

const keyOf = (owner: string, name: string) => `${owner}\0${name}`;

export function createVault(opts: VaultOptions, store: VaultStore = new VaultStore()): Vault {
  const dek = deriveDataKey(opts);
  const macKey = deriveMacKey(opts);

  return {
    store,

    putSecret(owner: string, name: string, value: string): VaultRecord {
      const k = keyOf(owner, name);
      const existing = store.records.get(k);
      const blob = encryptValue(dek, value, { owner, name });
      const record: VaultRecord = { owner, name, blob, version: (existing?.version ?? 0) + 1 };
      store.records.set(k, record);
      return structuredClone(record);
    },

    getSecret(owner: string, name: string): string | undefined {
      const rec = store.records.get(keyOf(owner, name));
      if (!rec) return undefined;
      return decryptValue(dek, rec.blob, { owner, name });
    },

    updateSecret(owner: string, name: string, newValue: string): VaultRecord {
      const k = keyOf(owner, name);
      const existing = store.records.get(k);
      if (!existing) throw new Error("Secret not found");
      const blob = encryptValue(dek, newValue, { owner, name }, existing.blob.iv);
      const record: VaultRecord = { owner, name, blob, version: existing.version + 1 };
      store.records.set(k, record);
      return structuredClone(record);
    },

    deleteSecret(owner: string, name: string): boolean {
      return store.records.delete(keyOf(owner, name));
    },

    exportRecord(owner: string, name: string): VaultRecord | undefined {
      const rec = store.records.get(keyOf(owner, name));
      return rec ? structuredClone(rec) : undefined;
    },

    importRecord(owner: string, name: string, blob: EncryptedBlob): void {
      store.records.set(keyOf(owner, name), {
        owner,
        name,
        blob: structuredClone(blob),
        version: 1,
      });
    },

    listMetadata(owner: string): Array<{ owner: string; name: string; version: number }> {
      const out: Array<{ owner: string; name: string; version: number }> = [];
      for (const rec of store.records.values()) {
        if (rec.owner === owner) out.push({ owner: rec.owner, name: rec.name, version: rec.version });
      }
      return out;
    },

    createShareToken(owner: string, name: string): string {
      if (!store.records.has(keyOf(owner, name))) throw new Error("Secret not found");
      return signShareToken(macKey, owner, name);
    },

    verifyShareToken(token: string, owner: string, name: string): boolean {
      if (!store.records.has(keyOf(owner, name))) return false;
      return verifyShareToken(macKey, token, owner, name);
    },

    generateRecoverySeed(): string {
      return generateRecoverySeed();
    },

    hashPassphrase(password: string): string {
      return hashPassphrase(password);
    },

    verifyPassphrase(password: string, stored: string): boolean {
      return verifyPassphrase(password, stored);
    },
  };
}
