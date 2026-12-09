import { vi } from "vitest";
import { globalCryptoSpy, installMathRandomSpy, wrapNodeCrypto } from "./crypto-spy.js";

// Transparently wrap OpenSSL (node:crypto) and Math.random() before any target
// module is loaded. Every call executes the real OpenSSL primitive unchanged
// while recording provenance, key strength, IV uniqueness, and constant-time checks.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return wrapNodeCrypto(actual, globalCryptoSpy);
});

installMathRandomSpy(globalCryptoSpy);
