# Worked example: crypto-vault

The artifacts a run of `certora-autoprover-web2` (v0.5.0) leaves in `autoprover/`, for the cryptographic client fixture in `evals/fixtures/crypto-vault/`. Every file under `autoprover/harness/`, `autoprover/checks/`, `autoprover/properties/`, and the config files was run as it stands here with Vitest 5.1.2, fast-check 4, and Stryker on Node 24.10.0, and every number in `report/report.md` comes from those runs.

To run it: copy `evals/fixtures/crypto-vault/` somewhere, copy this `autoprover/` directory into the copy, then from the copy's root:

```bash
npm install
npm install -D vitest fast-check @stryker-mutator/core @stryker-mutator/vitest-runner
cp <skill>/assets/bounded.ts autoprover/harness/bounded.ts
cp <skill>/assets/crypto-spy.ts autoprover/harness/crypto-spy.ts
npx vitest run --config autoprover/vitest.config.ts
```

To inspect the four planted crypto-usage findings and verify the frozen lock:

```bash
AUTOPROVER_SHOW_FINDINGS=1 npx vitest run --config autoprover/vitest.config.ts autoprover/checks/vault.check.ts --reporter=json --outputFile=autoprover/logs/vault_gate.json
node <skill>/scripts/gatekeeper.mjs verify --properties autoprover/properties/vault.properties.json --checks autoprover/properties/vault.property_checks.json --results autoprover/logs/vault_gate.json --lock autoprover/properties/properties.lock.json
```

`harness/bounded.ts` and `harness/crypto-spy.ts` are not duplicated in this directory: copy them unchanged from `assets/` before running, just as a real run does.
