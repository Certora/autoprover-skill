<h1 align="center">Certora AutoProver</h1>

<p align="center">
  Agent skills for formal verification with the Certora Prover and specialized formal verification engines.
</p>

<p>
  <a href="plugins/certora-api-interface/skills/certora-api-interface/SKILL.md"><img src="https://img.shields.io/badge/version-0.2.0-blue?style=flat&amp;label=API%20Interface" alt="API Interface version 0.2.0"></a>
  <a href="plugins/certora-autoprover/skills/certora-autoprover/SKILL.md"><img src="https://img.shields.io/badge/version-0.17.0-blue?style=flat&amp;label=Certora%20AutoProver" alt="Certora AutoProver version 0.17.0"></a>
  <a href="plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md"><img src="https://img.shields.io/badge/version-0.3.0-blue?style=flat&amp;label=Certora%20Prover" alt="Certora Prover version 0.3.0"></a>
</p>


## Quick start

Open your project in your coding agent and paste this:

```text
Follow INSTALL.md at https://github.com/Certora/autoprover-skill to install Certora AutoProver.
Install certora-api-interface first, then certora-autoprover and certora-prover-skill.
Tell me if you need a restart to load them. Then formally verify this project end to end.
```

Certora AutoProver detects whether the project uses Solidity, Solana or Soroban and asks before
installing any tools. There is no API key to copy: when it first needs Certora, the agent shows
you a link and a code to approve on [app.certora.com](https://app.certora.com) (a new account needs
no credit card), and signs in again when the key expires.

## Skills

| Skill | Use it for | What you get |
| --- | --- | --- |
| [`certora-api-interface`][api] | Estimating, launching, and following hosted Certora runs. Install it first, with every setup: the other skills hand their hosted runs to it. | Cost estimates, run status, reports, artifacts, and generated files. A launch needs your approval of the price. |
| [`certora-autoprover`][autoprover-skill] | End-to-end verification of a Solidity contract, a Solana program, or a Soroban contract. It picks the flow from your request and your project. | Security properties, CVL or CVLR rules, and a report with Prover verdicts, counterexamples, and coverage gaps. |
| [`certora-prover-skill`][guided] | Working through one property, in Solidity or Solana, with the agent. | A reviewed CVL or CVLR rule and its Prover verdict. |

## Example requests

- “Formally verify this codebase.”
- “Verify `src/Vault.sol:Vault` end to end using `docs/design.md`.”
- “Verify Vault. Preapprove $100 in hosted reservations, with at most $25 for PropGen.”
- “Verify Vault without Timeout Resolver.”
- “Verify the program in `programs/vault` end to end.”
- “Verify `programs/vault`. Use Lusterna for what times out, up to $25.”
- “Estimate hosted PropGen for `programs/vault/src/lib.rs` at this commit.”
- “Verify the Soroban contract in `contracts/token` end to end.”
- “Help me write and prove a rule that only the owner can withdraw from `src/Vault.sol:Vault`.”
- “Check the status of this hosted run and fetch its report when it finishes.”

Solidity and Solana proofs start from hosted PropGen when the project is a GitHub commit the
service can read, and draft properties locally otherwise. Hosted Solana PropGen takes one program
per run. You can preapprove a total or separate amounts for PropGen and, for Solidity, Timeout
Resolver.
A reservation limits the amount held at launch. Usage charges can exceed that amount.

For Solana programs, Certora AutoProver can also use [Lusterna](https://github.com/Certora/lusterna),
if you have installed it, to prove claims in Lean about core functions behind properties that time
out. It runs on your machine and uses your Claude account, so the agent asks first and stays within
the amount you agree to. The report keeps these results apart from the Prover verdicts.

Certora AutoProver sends the code needed for each Prover job to the Certora cloud. Its report in
`certora/report/` records the checked properties, their assumptions and bounds, and any coverage gaps.
Reuse the generated specs and configurations with [Certora's GitHub Action][prover-action].

[Installation guide](INSTALL.md): manual installation, prerequisites, the key, and updates.

## License and security

[GPL-3.0-only](LICENSE) · [Report a security issue](SECURITY.md)

Copyright (C) 2026 Certora Ltd.

The end-to-end verification skill is a derivative work of [Certora AutoProver][autoprover], licensed
GPL-3.0-only by Certora Ltd. The skill's methodology derives from the project's prompt templates
and knowledge base. The project also provides the `certora-autosetup` command and the sanity rule
reproduced in the [Solidity setup reference][autosetup]. See the [license](LICENSE) for warranty terms.

[autoprover-skill]: plugins/certora-autoprover/skills/certora-autoprover/SKILL.md
[guided]: plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md
[api]: plugins/certora-api-interface/skills/certora-api-interface/SKILL.md
[prover-action]: https://github.com/Certora/certora-run-action
[autoprover]: https://github.com/Certora/AutoProver
[autosetup]: plugins/certora-autoprover/skills/certora-autoprover/references/solidity/autosetup.md
