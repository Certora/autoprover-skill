# Certora Skills Marketplace

Agent skills for formal verification, local security testing, and hosted Certora runs.
Install individual plugins in Claude Code or Codex from the `certora-skills` marketplace.

<p>
  <a href="plugins/certora-autoprover-web3/skills/certora-autoprover-web3/SKILL.md"><img src="https://img.shields.io/badge/version-0.14.0-blue?style=flat&amp;label=AutoProver%20Web3" alt="AutoProver Web3 version 0.14.0"></a>
  <a href="plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md"><img src="https://img.shields.io/badge/version-0.2.0-blue?style=flat&amp;label=Certora%20Prover" alt="Certora Prover version 0.2.0"></a>
  <a href="plugins/certora-api-interface/skills/certora-api-interface/SKILL.md"><img src="https://img.shields.io/badge/version-0.1.1-blue?style=flat&amp;label=API%20Interface" alt="API Interface version 0.1.1"></a>
  <a href="plugins/certora-autoprover-web2/skills/certora-autoprover-web2/SKILL.md"><img src="https://img.shields.io/badge/version-0.5.0-blue?style=flat&amp;label=AutoProver%20Web2" alt="Certora AutoProver Web2 version 0.5.0"></a>
</p>

## Plugins

| Plugin | Use it for | What you get |
| --- | --- | --- |
| [`certora-autoprover-web3`][web3] | End-to-end verification of a Solidity contract or Solana program. | Security properties, CVL or CVLR rules, and a report with Prover verdicts, counterexamples, and coverage gaps. |
| [`certora-prover-skill`][guided] | Working through a specific property in Solidity or Solana with the agent. | A reviewed CVL or CVLR rule and its Prover verdict. |
| [`certora-api-interface`][api] | Estimating, launching, and following Certora SaaS runs. | Cost estimates, run status, and access to reports, artifacts, and generated files. Launches require approval of the quoted price. |
| [`certora-autoprover-web2`][web2] | Checking a TypeScript, JavaScript, Rust, or Go service or crypto client. | Local executable security checks and a report that states the evidence and its limits. |

## Installation

Add the marketplace once. These commands install Web3 AutoProver as an example. To install another plugin,
use its ID from the table with the same `@certora-skills` suffix.

### Claude Code

```sh
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-autoprover-web3@certora-skills
```

Open `/plugin` in Claude Code to browse the catalog.

### Codex

```sh
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-autoprover-web3@certora-skills
```

Run `codex plugin list --marketplace certora-skills` to browse the catalog.

To test a branch before it reaches the default branch, check it out locally and pass the absolute path
to that checkout as the source in the `marketplace add` command.

### Before your first run

| Workflow | Setup |
| --- | --- |
| Web3 AutoProver and Certora Prover | Install `uv`, set `CERTORAKEY` with Prover access, and check the prerequisites for your chain. [Solidity and Solana setup][prover-setup] |
| Certora API Interface | Set `CERTORA_API_KEY` or use an organization `CERTORAKEY` with the Runs API scopes for the operation. [Runs API setup][api-setup] |
| Certora AutoProver Web2 | Install Node.js 20+ for shared helpers and use the project's language toolchain. Checks run locally and require no Certora key. [Web2 setup][web2-setup] |

[Installation guide](INSTALL.md) covers other agents, upgrades, and migration from earlier plugin names.

## Example requests

Open the project in your agent and invoke the skill. Use `/<plugin>:<plugin>` in Claude Code
or `$<plugin>` in Codex, with the plugin ID from the catalog.

- **Web3 AutoProver.** “Verify `src/Vault.sol:Vault` end to end using `docs/design.md`.” For Solana, name a program such as `programs/vault`.
- **Certora Prover.** “Use `certora-prover-skill` to help me write and prove a rule that only the owner can withdraw from `src/Vault.sol:Vault`.”
- **Certora API Interface.** “Check the status of this hosted run and fetch its report when it finishes.”
- **Certora AutoProver Web2.** “Use `certora-autoprover-web2` to check tenant isolation in `apps/api`.”

Web3 AutoProver sends the code needed for each Prover job to the Certora cloud. The report in
`certora/report/` records the checked properties, their assumptions and bounds, and any coverage gaps.
Reuse the generated specs and configurations with [Certora's GitHub Action][prover-action].

## License and security

[GPL-3.0-only](LICENSE) · [Report a security issue](SECURITY.md)

Copyright (C) 2026 Certora Ltd.

The Web3 verification skill is a derivative work of [AutoProver][autoprover], licensed GPL-3.0-only
by Certora Ltd. Its methodology derives from AutoProver's prompt templates and knowledge base.
The sanity rule in the [Solidity setup reference][autosetup] is reproduced from AutoProver, which
also provides the `certora-autosetup` command. See the [license](LICENSE) for warranty terms.

[web3]: plugins/certora-autoprover-web3/skills/certora-autoprover-web3/SKILL.md
[guided]: plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md
[api]: plugins/certora-api-interface/skills/certora-api-interface/SKILL.md
[web2]: plugins/certora-autoprover-web2/skills/certora-autoprover-web2/SKILL.md
[prover-setup]: INSTALL.md#prerequisites-for-e2e-and-guided
[api-setup]: INSTALL.md#hosted-runs
[web2-setup]: INSTALL.md#web2-security-checks
[prover-action]: https://github.com/Certora/certora-run-action
[autoprover]: https://github.com/Certora/AutoProver
[autosetup]: plugins/certora-autoprover-web3/skills/certora-autoprover-web3/references/autosetup.md
