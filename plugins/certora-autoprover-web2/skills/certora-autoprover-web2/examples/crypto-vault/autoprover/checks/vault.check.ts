import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { boot, plantSecretLeakInExport, snapshot, type VaultHarness } from "../harness/vault.js";
import { explore, type Step } from "../harness/bounded.js";
import { finding, replayPath, runParams } from "../harness/runs.js";
import type { EncryptedBlob } from "../../src/index.js";

// --- Reference model for bounded + stateful sequence checks ---
interface Model {
  secrets: Record<string, { owner: string; name: string; value: string }>;
}

const recKey = (owner: string, name: string) => `${owner}\0${name}`;

class Put implements fc.AsyncCommand<Model, VaultHarness> {
  constructor(readonly owner: string, readonly name: string, readonly value: string) {}
  check = () => true;
  async run(m: Model, h: VaultHarness) {
    h.vault.putSecret(this.owner, this.name, this.value);
    m.secrets[recKey(this.owner, this.name)] = { owner: this.owner, name: this.name, value: this.value };
  }
  toString = () => `Put(${this.owner}, ${JSON.stringify(this.name)}, ${JSON.stringify(this.value)})`;
}

class Update implements fc.AsyncCommand<Model, VaultHarness> {
  constructor(readonly owner: string, readonly name: string, readonly value: string) {}
  check = (m: Readonly<Model>) => recKey(this.owner, this.name) in m.secrets;
  async run(m: Model, h: VaultHarness) {
    h.vault.updateSecret(this.owner, this.name, this.value);
    m.secrets[recKey(this.owner, this.name)].value = this.value;
  }
  toString = () => `Update(${this.owner}, ${JSON.stringify(this.name)}, ${JSON.stringify(this.value)})`;
}

class Read implements fc.AsyncCommand<Model, VaultHarness> {
  constructor(readonly owner: string, readonly name: string) {}
  check = (m: Readonly<Model>) => recKey(this.owner, this.name) in m.secrets;
  async run(m: Model, h: VaultHarness) {
    const got = h.vault.getSecret(this.owner, this.name);
    expect(got).toBe(m.secrets[recKey(this.owner, this.name)].value);
  }
  toString = () => `Read(${this.owner}, ${JSON.stringify(this.name)})`;
}

class Delete implements fc.AsyncCommand<Model, VaultHarness> {
  constructor(readonly owner: string, readonly name: string) {}
  check = (m: Readonly<Model>) => recKey(this.owner, this.name) in m.secrets;
  async run(m: Model, h: VaultHarness) {
    expect(h.vault.deleteSecret(this.owner, this.name)).toBe(true);
    delete m.secrets[recKey(this.owner, this.name)];
  }
  toString = () => `Delete(${this.owner}, ${JSON.stringify(this.name)})`;
}

async function checkNonceAndCipherInvariants(m: Readonly<Model>, h: VaultHarness) {
  const encEvents = h.spy.eventsOf("encrypt");
  // Every AES-GCM encryption must use a fresh CSPRNG IV and never reuse (key, IV).
  expect(h.spy.nonceReuses()).toEqual([]);
  expect(h.spy.nonRandomSeeds()).toEqual([]);
  expect(h.spy.weakAlgorithms()).toEqual([]);
  // Read back every live record and verify plaintext matches model.
  for (const rec of Object.values(m.secrets)) {
    expect(h.vault.getSecret(rec.owner, rec.name)).toBe(rec.value);
  }
  if (Object.keys(m.secrets).length > 0) {
    expect(encEvents.length).toBeGreaterThan(0);
  }
}

const DEPTH = 4;
function alphabet(m: Readonly<Model>): Step<Model, VaultHarness>[] {
  const cmds: fc.AsyncCommand<Model, VaultHarness>[] = [];
  for (const owner of ["alice", "bob"]) {
    for (const name of ["k0"]) {
      const exists = recKey(owner, name) in m.secrets;
      if (!exists) {
        cmds.push(new Put(owner, name, `v-${owner}`));
      } else {
        cmds.push(new Update(owner, name, `v2-${owner}`), new Read(owner, name), new Delete(owner, name));
      }
    }
  }
  return cmds.map((c) => ({ label: c.toString(), run: (model, real) => c.run(model, real) }));
}

function flipBitHex(hex: string, byteIdx: number, bitMask: number): string {
  const buf = Buffer.from(hex, "hex");
  buf[byteIdx % buf.length] ^= bitMask;
  return buf.toString("hex");
}

describe("vault crypto client", () => {
  // 1. Non-random / predictable recovery seed (planted bug)
  finding("recovery_seed_selected_from_csprng: seeds must come from CSPRNG with zero Math.random() calls", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), (count) => {
        const { vault, spy } = boot();
        const mathBefore = spy.mathRandomCount();
        const seeds = new Set<string>();
        for (let i = 0; i < count; i++) {
          const seed = vault.generateRecoverySeed();
          expect(seed).toMatch(/^[0-9a-f]{64}$/);
          spy.checkSeed(seed, "recovery_seed", "hex");
          seeds.add(seed);
        }
        expect(seeds.size).toBe(count);
        expect(spy.mathRandomCount()).toBe(mathBefore);
        expect(spy.eventsOf("seed_check").length).toBe(count);
        expect(spy.nonRandomSeeds()).toEqual([]);
      }),
      runParams(50),
    );
  });

  // 2. Weak / uncoverable encryption key (planted bug: hardcoded fallback + unsalted SHA-256)
  finding("vault_encryption_key_not_uncoverable: rejects empty passphrase and derives key via salted KDF", () => {
    // Part A: empty or missing key material must fail closed, never fall back to a hardcoded default key.
    expect(() => boot({ passphrase: "" })).toThrow();
    expect(() => boot({})).toThrow();

    // Part B: passphrase-derived encryption key must come from a strong salted KDF, never plain SHA-256 or hardcoded bytes.
    fc.assert(
      fc.property(fc.string({ minLength: 4, maxLength: 32 }), fc.string({ minLength: 1, maxLength: 40 }), (pw, secret) => {
        const { vault, spy } = boot({ passphrase: pw });
        vault.putSecret("alice", "s1", secret);
        expect(spy.eventsOf("encrypt").length).toBeGreaterThan(0);
        expect(spy.weakKeys()).toEqual([]);
        expect(spy.weakAlgorithms()).toEqual([]);
      }),
      runParams(50),
    );
  });

  // 3. AEAD IV reuse under the same key (planted bug in updateSecret) — bounded + stateful
  finding(`aead_iv_never_reused_under_same_key: bounded, every sequence of up to ${DEPTH} vault operations`, async () => {
    await explore<Model, VaultHarness>({
      name: "aead_iv_never_reused_under_same_key",
      depth: DEPTH,
      init: async () => ({ model: { secrets: {} }, real: boot() }),
      steps: alphabet,
      invariant: checkNonceAndCipherInvariants,
      snapshot,
    });
  });

  finding("aead_iv_never_reused_under_same_key: sampled stateful command sequences", async () => {
    const ownerArb = fc.constantFrom("alice", "bob");
    const nameArb = fc.constantFrom("k0", "k1");
    const valArb = fc.string({ minLength: 1, maxLength: 32 });
    const cmdsArb = fc.commands(
      [
        fc.tuple(ownerArb, nameArb, valArb).map(([o, n, v]) => new Put(o, n, v)),
        fc.tuple(ownerArb, nameArb, valArb).map(([o, n, v]) => new Update(o, n, v)),
        fc.tuple(ownerArb, nameArb).map(([o, n]) => new Read(o, n)),
        fc.tuple(ownerArb, nameArb).map(([o, n]) => new Delete(o, n)),
      ],
      { maxCommands: 15, size: "max", replayPath },
    );
    await fc.assert(
      fc.asyncProperty(cmdsArb, async (cmds) => {
        const h = boot();
        const m: Model = { secrets: {} };
        await fc.asyncModelRun(() => ({ model: m, real: h }), cmds);
        await checkNonceAndCipherInvariants(m, h);
      }),
      runParams(100),
    );
  });

  // 4. Cross-owner / cross-name ciphertext transplant (planted bug: missing AAD)
  finding("ciphertext_bound_to_owner_and_name: exhaustive over cross-owner and cross-name transplants", () => {
    const transplants: Array<{ label: string; toOwner: string; toName: string }> = [
      { label: "different owner, same name", toOwner: "bob", toName: "db-password" },
      { label: "same owner, different name", toOwner: "alice", toName: "other-secret" },
      { label: "different owner, different name", toOwner: "bob", toName: "other-secret" },
    ];
    let cases = 0;
    for (const t of transplants) {
      const { vault, spy } = boot();
      const rec = vault.putSecret("alice", "db-password", "top-secret-value");
      vault.importRecord(t.toOwner, t.toName, rec.blob);
      expect(() => vault.getSecret(t.toOwner, t.toName), `transplant (${t.label}) must fail`).toThrow();
      expect(spy.eventsOf("encrypt").every((e) => e.aadUsed)).toBe(true);
      cases++;
    }
    expect(cases).toBe(transplants.length);
  });

  // 5. Authenticated encryption: valid round-trip + exhaustive tamper rejection (HELD)
  it("tampered_ciphertext_tag_or_iv_rejected: exhaustive over tamper classes and sampled over plaintexts", () => {
    const tamperCases: Array<{ name: string; mutate: (b: EncryptedBlob) => EncryptedBlob }> = [
      { name: "flip ciphertext bit", mutate: (b) => ({ ...b, ciphertext: flipBitHex(b.ciphertext, 0, 0x01) }) },
      { name: "flip auth tag bit", mutate: (b) => ({ ...b, tag: flipBitHex(b.tag, 0, 0x80) }) },
      { name: "flip iv bit", mutate: (b) => ({ ...b, iv: flipBitHex(b.iv, 0, 0x04) }) },
      { name: "truncate auth tag to 12 bytes", mutate: (b) => ({ ...b, tag: b.tag.slice(0, 24) }) },
      { name: "truncate auth tag to empty", mutate: (b) => ({ ...b, tag: "" }) },
      { name: "truncate iv to 8 bytes", mutate: (b) => ({ ...b, iv: b.iv.slice(0, 16) }) },
      { name: "extend iv to 16 bytes", mutate: (b) => ({ ...b, iv: b.iv + "00000000" }) },
      { name: "append extra byte to ciphertext", mutate: (b) => ({ ...b, ciphertext: b.ciphertext + "ff" }) },
    ];

    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 64 }), (plaintext) => {
        const { vault, spy } = boot();
        const rec1 = vault.putSecret("alice", "s1", plaintext);
        const rec2 = vault.putSecret("alice", "s2", plaintext);
        // IND-CPA non-determinism on fresh puts: distinct IVs & ciphertexts.
        expect(rec1.blob.iv).not.toBe(rec2.blob.iv);
        expect(rec1.blob.ciphertext).not.toBe(rec2.blob.ciphertext);
        // Liveness: authentic ciphertext decrypts cleanly.
        expect(vault.getSecret("alice", "s1")).toBe(plaintext);

        // Exhaustive over all 8 tamper classes.
        for (const tc of tamperCases) {
          const bad = tc.mutate(rec1.blob);
          vault.importRecord("alice", "tampered", bad);
          expect(() => vault.getSecret("alice", "tampered"), tc.name).toThrow();
        }

        // Wrong key cannot decrypt.
        const other = boot();
        other.vault.importRecord("alice", "stolen", rec1.blob);
        expect(() => other.vault.getSecret("alice", "stolen")).toThrow();

        // Crypto-spy contract checks on this path.
        expect(spy.eventsOf("decrypt").length).toBeGreaterThan(0);
        expect(spy.unverifiedDecrypts()).toEqual([]);
        expect(spy.weakAlgorithms()).toEqual([]);
      }),
      runParams(50),
    );
  });

  // 6. Share tokens: key separation + strict verification + constant-time equality (HELD)
  it("share_token_verified_in_constant_time: exhaustive over forgery classes and sampled over owners/names", () => {
    const safeIdent = fc.stringMatching(/^[a-z0-9_-]{1,16}$/);
    fc.assert(
      fc.property(safeIdent, safeIdent, fc.string({ minLength: 1, maxLength: 32 }), (owner, name, val) => {
        const { vault, spy } = boot();
        vault.putSecret(owner, name, val);
        const token = vault.createShareToken(owner, name);

        const ctBefore = spy.constantTimeCompareCount();
        expect(vault.verifyShareToken(token, owner, name)).toBe(true);
        expect(spy.constantTimeCompareCount()).toBeGreaterThan(ctBefore);

        const [payload, macHex] = token.split(".");
        const forgeries = [
          `${payload}.${flipBitHex(macHex, 0, 0x01)}`, // 1-bit flipped MAC
          `${payload}.${macHex.slice(0, 32)}`, // truncated MAC
          `${payload}.`, // empty MAC
          `not-a-token`, // missing dot
          `${owner}:${name}.` + macHex, // wrong payload part count
          `.${macHex}`, // empty payload
          `${payload}.${macHex}00`, // extended MAC
          `${payload}.${"g".repeat(64)}`, // non-hex MAC
        ];
        for (const bad of forgeries) {
          expect(vault.verifyShareToken(bad, owner, name), bad).toBe(false);
        }

        // Cross-owner and cross-name binding: register another secret and verify token fails for it.
        const otherOwner = owner + "_other";
        const otherName = name + "_other";
        vault.putSecret(otherOwner, name, val);
        vault.putSecret(owner, otherName, val);
        expect(vault.verifyShareToken(token, otherOwner, name)).toBe(false);
        expect(vault.verifyShareToken(token, owner, otherName)).toBe(false);

        // Wrong vault / MAC key must reject.
        const otherVault = boot().vault;
        otherVault.putSecret(owner, name, val);
        expect(otherVault.verifyShareToken(token, owner, name)).toBe(false);

        // Key separation: encryption key and MAC key must never collide.
        expect(spy.eventsOf("mac").length).toBeGreaterThan(0);
        expect(spy.keyPurposeCollisions()).toEqual([]);
        expect(spy.weakAlgorithms()).toEqual([]);
      }),
      runParams(50),
    );
  });

  // 7. Passphrase hashing: salted scrypt + constant-time verify (HELD)
  it("password_hash_uses_salted_scrypt: unique CSPRNG salts, scrypt cost >= 16384, constant-time verify", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 32 }),
        fc.string({ minLength: 1, maxLength: 32 }),
        (pw, otherPw) => {
          fc.pre(pw !== otherPw);
          const { vault, spy } = boot();
          expect(() => vault.hashPassphrase("")).toThrow();

          const h1 = vault.hashPassphrase(pw);
          const h2 = vault.hashPassphrase(pw);
          // Unique CSPRNG salt per call => distinct stored hashes for identical password.
          expect(h1).not.toBe(h2);
          const salt1 = h1.split("$")[4];
          const salt2 = h2.split("$")[4];
          expect(salt1).not.toBe(salt2);
          expect(salt1.length).toBeGreaterThanOrEqual(32);

          const ctBefore = spy.constantTimeCompareCount();
          expect(vault.verifyPassphrase(pw, h1)).toBe(true);
          expect(vault.verifyPassphrase(pw, h2)).toBe(true);
          expect(vault.verifyPassphrase(otherPw, h1)).toBe(false);
          expect(spy.constantTimeCompareCount()).toBeGreaterThanOrEqual(ctBefore + 3);

          // Malformed / downgraded stored hashes must be rejected.
          const parts = h1.split("$");
          expect(vault.verifyPassphrase(pw, "md5$16384$8$1$" + parts[4] + "$" + parts[5])).toBe(false);
          expect(vault.verifyPassphrase(pw, "scrypt$1024$8$1$" + parts[4] + "$" + parts[5])).toBe(false);
          expect(vault.verifyPassphrase(pw, "scrypt$16384$8$1$aabb$" + parts[5])).toBe(false);
          expect(vault.verifyPassphrase(pw, "scrypt$16384$8$1$" + parts[4] + "$aabb")).toBe(false);
          expect(vault.verifyPassphrase(pw, "scrypt$16384$8")).toBe(false);

          expect(spy.eventsOf("kdf").length).toBeGreaterThanOrEqual(2);
          expect(spy.nonRandomSeeds()).toEqual([]);
          expect(spy.weakAlgorithms()).toEqual([]);
        },
      ),
      runParams(25),
    );
  });

  // 8. Secret non-leakage in exports and metadata + planted-fault control (HELD, PLANTED)
  function assertNoSecretsInExports(h: VaultHarness, secretVal: string) {
    h.vault.putSecret("alice", "prod-token", secretVal);
    const exported = JSON.stringify(h.vault.exportRecord("alice", "prod-token"));
    const meta = JSON.stringify(h.vault.listMetadata("alice"));
    const combined = exported + "\n" + meta;
    expect(combined).not.toContain(secretVal);
    if (h.masterSecret) {
      expect(combined).not.toContain(h.masterSecret.toString("hex"));
      expect(combined).not.toContain(h.masterSecret.toString("base64"));
    }
  }

  it("master_key_and_plaintext_never_leak_in_exports: exported records and metadata contain no key or plaintext", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9_-]{12,32}$/), (secretVal) => {
        const h = boot();
        assertNoSecretsInExports(h, secretVal);
      }),
      runParams(50),
    );
  });

  it("master_key_and_plaintext_never_leak_in_exports [control]: planted master-key leak is caught", () => {
    const h = boot();
    plantSecretLeakInExport(h.vault, "debugKey", () => h.masterSecret!.toString("hex"));
    expect(() => assertNoSecretsInExports(h, "secret_value_control_1234")).toThrow();
  });
});
