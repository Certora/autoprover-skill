# Certora Skills Marketplace

Agent skills for formal verification and hosted Certora runs.
Install the plugins in Claude Code or Codex from the `certora-skills` marketplace.

<p>
  <a href="plugins/certora-api-interface/skills/certora-api-interface/SKILL.md"><img src="https://img.shields.io/badge/version-0.1.2-blue?style=flat&amp;label=API%20Interface" alt="API Interface version 0.1.2"></a>
  <a href="plugins/certora-autoprover/skills/certora-autoprover/SKILL.md"><img src="https://img.shields.io/badge/version-0.13.0-blue?style=flat&amp;label=AutoProver" alt="AutoProver version 0.13.0"></a>
  <a href="plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md"><img src="https://img.shields.io/badge/version-0.2.1-blue?style=flat&amp;label=Certora%20Prover" alt="Certora Prover version 0.2.1"></a>
</p>

> [!IMPORTANT]
> **Always install `certora-api-interface`, and install it first.** It is the one skill that talks to
> the Certora Runs API. The other skills do not describe that API themselves: they hand every hosted run
> (hosted property generation, the Timeout Resolver, following jobs) to `certora-api-interface` by
> name. Install it with every setup, whichever other plugin you came for.

## Plugins

| Plugin | Use it for | What you get |
| --- | --- | --- |
| [`certora-api-interface`][api] | **Install it with every setup, and first.** Estimating, launching, and following Certora SaaS runs, for you and for the other skills. | Cost estimates, run status, and access to reports, artifacts, and generated files. Launches require approval of the quoted price. |
| [`certora-autoprover`][autoprover-skill] | End-to-end verification of a Solidity contract (Foundry or Hardhat) or a Solana program (Anchor, Pinocchio, jiminy, or `solana-program`). It picks the Solidity or the Solana flow from your request and your project, so you do not say which. | Security properties, CVL or CVLR rules, and a report with Prover verdicts, counterexamples, and coverage gaps. |
| [`certora-prover-skill`][guided] | Working through a specific property in Solidity or Solana with the agent. | A reviewed CVL or CVLR rule and its Prover verdict. |

## Installation

Add the marketplace once. Install `certora-api-interface` first, then the plugins you need.

### Claude Code

```sh
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-api-interface@certora-skills   # always, and first
claude plugin install certora-autoprover@certora-skills
claude plugin install certora-prover-skill@certora-skills
```

Open `/plugin` in Claude Code to browse the catalog.

### Codex

```sh
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-api-interface@certora-skills   # always, and first
codex plugin add certora-autoprover@certora-skills
codex plugin add certora-prover-skill@certora-skills
```

Run `codex plugin list --marketplace certora-skills` to browse the catalog.

To test a branch before it reaches the default branch, check it out locally and pass the absolute path
to that checkout as the source in the `marketplace add` command.

### Before your first run

| Workflow | Setup |
| --- | --- |
| Certora API Interface | Set `CERTORA_API_KEY` or use an organization `CERTORAKEY` with the Runs API scopes for the operation. [Runs API setup][api-setup] |
| AutoProver and guided proofs | Install `uv`, set `CERTORAKEY` with Prover access, and check the prerequisites for your chain. [Solidity and Solana setup][prover-setup] |

[Installation guide](INSTALL.md) covers other agents, toolchain setup, and updates.

## Example requests

Open the project in your agent and invoke the skill. Use `/<plugin>:<plugin>` in Claude Code
or `$<plugin>` in Codex, with the plugin ID from the catalog.

- **AutoProver, Solidity.** “Verify `src/Vault.sol:Vault` end to end using `docs/design.md`.”
- **AutoProver, Solana.** “Verify the program in `programs/vault` end to end.”
- **AutoProver, either.** “Formally verify this codebase.” The skill says which target it picked, and asks when the project holds both.
- **Certora Prover.** “Use `certora-prover-skill` to help me write and prove a rule that only the owner can withdraw from `src/Vault.sol:Vault`.”
- **Certora API Interface.** “Check the status of this hosted run and fetch its report when it finishes.”

The AutoProver plugin sends the code needed for each Prover job to the Certora cloud. The report in
`certora/report/` records the checked properties, their assumptions and bounds, and any coverage gaps.
Reuse the generated specs and configurations with [Certora's GitHub Action][prover-action].

## License and security

[GPL-3.0-only](LICENSE) · [Report a security issue](SECURITY.md)

Copyright (C) 2026 Certora Ltd.

The end-to-end verification skill is a derivative work of [AutoProver][autoprover], licensed GPL-3.0-only
by Certora Ltd. Its methodology derives from AutoProver's prompt templates and knowledge base.
The sanity rule in the [Solidity setup reference][autosetup] is reproduced from AutoProver, which
also provides the `certora-autosetup` command. See the [license](LICENSE) for warranty terms.

[autoprover-skill]: plugins/certora-autoprover/skills/certora-autoprover/SKILL.md
[guided]: plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md
[api]: plugins/certora-api-interface/skills/certora-api-interface/SKILL.md
[prover-setup]: INSTALL.md#prerequisites
[api-setup]: INSTALL.md#keys
[prover-action]: https://github.com/Certora/certora-run-action
[autoprover]: https://github.com/Certora/AutoProver
[autosetup]: plugins/certora-autoprover/skills/certora-autoprover/references/solidity/autosetup.md
