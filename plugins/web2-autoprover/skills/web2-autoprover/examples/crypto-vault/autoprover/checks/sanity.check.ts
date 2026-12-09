import net from "node:net";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boot, entryPoints, snapshot } from "../harness/vault.js";
import { createCryptoSpy, wrapSodium } from "../harness/crypto-spy.js";

describe("sanity", () => {
  it("sanity_inventory_matches_application_json", () => {
    const app = JSON.parse(readFileSync("autoprover/analysis/application.json", "utf8"));
    const declared = app.components
      .flatMap((c: any) => c.entry_points.map((e: any) => e.method))
      .sort();
    const { vault } = boot();
    const live = entryPoints(vault);
    expect(live).toEqual(declared);
    expect(live.length).toBe(12);
  });

  it("sanity_every_entry_point_succeeds_and_crypto_spy_observes_calls", () => {
    const { vault, spy } = boot();
    const rec = vault.putSecret("alice", "api-key", "secret-val-1");
    expect(vault.getSecret("alice", "api-key")).toBe("secret-val-1");
    const updated = vault.updateSecret("alice", "api-key", "secret-val-2");
    expect(updated.version).toBe(2);
    expect(vault.getSecret("alice", "api-key")).toBe("secret-val-2");

    const exported = vault.exportRecord("alice", "api-key");
    expect(exported).toBeDefined();
    vault.importRecord("alice", "imported", exported!.blob);
    expect(vault.listMetadata("alice").length).toBe(2);

    const token = vault.createShareToken("alice", "api-key");
    expect(vault.verifyShareToken(token, "alice", "api-key")).toBe(true);

    const seed = vault.generateRecoverySeed();
    expect(seed).toMatch(/^[0-9a-f]{64}$/);

    const hash = vault.hashPassphrase("correct-horse-battery");
    expect(vault.verifyPassphrase("correct-horse-battery", hash)).toBe(true);

    expect(vault.deleteSecret("alice", "api-key")).toBe(true);
    expect(vault.getSecret("alice", "api-key")).toBeUndefined();

    // Prove crypto-spy transparently intercepted real OpenSSL (node:crypto) calls.
    expect(spy.eventsOf("csprng").length).toBeGreaterThan(0);
    expect(spy.eventsOf("encrypt").length).toBeGreaterThan(0);
    expect(spy.eventsOf("decrypt").length).toBeGreaterThan(0);
    expect(spy.eventsOf("kdf").length).toBeGreaterThan(0);
    expect(spy.eventsOf("mac").length).toBeGreaterThan(0);
    expect(spy.constantTimeCompareCount()).toBeGreaterThan(0);
  });

  it("sanity_egress_is_refused", () => {
    expect(() => net.connect({ host: "192.0.2.1", port: 443 })).toThrow(/refused by the harness/);
  });

  it("sanity_snapshot_rewinds_store_and_crypto_spy", async () => {
    const h = boot();
    h.vault.putSecret("alice", "k0", "v0");
    const eventCountBefore = h.spy.events().length;
    const restore = await snapshot(h);

    h.vault.putSecret("bob", "k1", "v1");
    h.vault.updateSecret("alice", "k0", "v0-changed");
    expect(h.vault.getSecret("bob", "k1")).toBe("v1");
    expect(h.vault.getSecret("alice", "k0")).toBe("v0-changed");
    expect(h.spy.events().length).toBeGreaterThan(eventCountBefore);

    await restore();
    expect(h.spy.events().length).toBe(eventCountBefore);
    expect(h.vault.getSecret("bob", "k1")).toBeUndefined();
    expect(h.vault.getSecret("alice", "k0")).toBe("v0");
  });

  it("sanity_libsodium_spy_wrapper_detects_bad_seed_and_nonce_reuse", () => {
    // Exercise wrapSodium() independently so libsodium instrumentation is also tested.
    const spy = createCryptoSpy();
    const fakeSodium = {
      randombytes_buf: (n: number) => new Uint8Array(Array.from({ length: n }, (_, i) => (i * 17 + 3) & 0xff)),
      crypto_aead_xchacha20poly1305_ietf_keygen: () => new Uint8Array(Array.from({ length: 32 }, (_, i) => (i * 29 + 11) & 0xff)),
      crypto_aead_xchacha20poly1305_ietf_encrypt: (
        m: Uint8Array,
        _ad: Uint8Array | null,
        _nsec: Uint8Array | null,
        _npub: Uint8Array,
        _k: Uint8Array,
      ) => m,
      crypto_sign_seed_keypair: (seed: Uint8Array) => ({ publicKey: seed, privateKey: seed }),
      memcmp: (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]),
    };
    const sodium = wrapSodium(fakeSodium, spy);
    const key = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
    const nonce = sodium.randombytes_buf(24);
    sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(new Uint8Array([1, 2]), new Uint8Array([9]), null, nonce, key);
    sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(new Uint8Array([3, 4]), new Uint8Array([9]), null, nonce, key);
    expect(spy.nonceReuses().length).toBe(1);

    const staticSeed = new Uint8Array(32).fill(7);
    sodium.crypto_sign_seed_keypair(staticSeed);
    expect(spy.nonRandomSeeds().length).toBe(1);
    expect(sodium.memcmp(nonce, nonce)).toBe(true);
    expect(spy.constantTimeCompareCount()).toBe(1);
  });

  it("sanity_crypto_spy_pq_findings_classifies_hndl_grover_and_pq_ready", async () => {
    const cryptoMod = await import("node:crypto");
    const { vault, spy } = boot();
    vault.putSecret("alice", "s1", "val");
    const ecdh = cryptoMod.default.createECDH("prime256v1");
    ecdh.generateKeys();
    const key16 = cryptoMod.default.randomBytes(16);
    const iv12 = cryptoMod.default.randomBytes(12);
    const c128 = cryptoMod.default.createCipheriv("aes-128-gcm", key16, iv12);
    c128.update("hi", "utf8");
    c128.final();

    const pq = spy.pqFindings();
    expect(pq.some((f) => f.verdict === "HNDL_VULNERABLE" && f.threat === "shor_hndl")).toBe(true);
    expect(pq.some((f) => f.verdict === "PQ_UPGRADE_RECOMMENDED" && f.threat === "grover")).toBe(true);
    expect(pq.some((f) => f.verdict === "PQ_READY" && f.event.algorithm === "aes-256-gcm")).toBe(true);
    const exported = JSON.parse(spy.exportJson());
    expect(exported.pq_findings.length).toBe(pq.length);
  });
});
