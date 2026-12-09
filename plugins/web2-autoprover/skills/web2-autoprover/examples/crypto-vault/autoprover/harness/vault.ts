import crypto from "node:crypto";
import { createVault, VaultStore, type Vault, type VaultOptions } from "../../src/index.js";
import { globalCryptoSpy, type CryptoSpy } from "./crypto-spy.js";

export interface VaultHarness {
  vault: Vault;
  store: VaultStore;
  spy: CryptoSpy;
  masterSecret?: Buffer;
  owners: string[];
}

export function boot(opts?: VaultOptions, owners: string[] = ["alice", "bob"]): VaultHarness {
  globalCryptoSpy.reset();
  const store = new VaultStore();
  let effectiveOpts: VaultOptions;
  let masterSecret: Buffer | undefined;
  if (opts === undefined) {
    masterSecret = crypto.randomBytes(32);
    effectiveOpts = { masterSecret };
  } else {
    effectiveOpts = opts;
    masterSecret = opts.masterSecret;
  }
  const vault = createVault(effectiveOpts, store);
  return { vault, store, spy: globalCryptoSpy, masterSecret, owners };
}

// Rewind BOTH the in-memory VaultStore AND the CryptoSpy state so sibling
// branches in bounded exploration never share recorded IVs or events.
export async function snapshot(h: VaultHarness): Promise<() => Promise<void>> {
  const savedRecords = structuredClone(h.store.records);
  const restoreSpy = h.spy.snapshot();
  return async () => {
    h.store.records = structuredClone(savedRecords);
    restoreSpy();
  };
}

// Live exported method inventory of the Vault object returned by createVault().
export function entryPoints(vault: Vault): string[] {
  return Object.entries(vault)
    .filter(([, v]) => typeof v === "function")
    .map(([k]) => k)
    .sort();
}

// Planted-fault helper for vacuity controls on absence properties (secret non-leakage).
export function plantSecretLeakInExport(vault: Vault, leakedField: string, value: () => string): void {
  const orig = vault.exportRecord.bind(vault);
  vault.exportRecord = (owner: string, name: string) => {
    const rec = orig(owner, name);
    if (!rec) return rec;
    return { ...rec, [leakedField]: value() } as any;
  };
}
