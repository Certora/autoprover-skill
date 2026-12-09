import { defineConfig } from "vitest/config";

// Run from the package root: npx vitest run --config autoprover/vitest.config.ts
export default defineConfig({
  test: {
    include: ["autoprover/checks/**/*.check.ts"],
    setupFiles: ["autoprover/harness/no-egress.ts", "autoprover/harness/crypto-setup.ts"],
    testTimeout: 120_000,
  },
});
