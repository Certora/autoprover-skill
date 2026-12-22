<h1 align="center">Certora AutoProver</h1>

<p align="center">
  Agent skills for formal verification with the Certora Prover and specialized formal verification engines.
</p>

<p>
  <a href="plugins/certora-api-interface/skills/certora-api-interface/SKILL.md"><img src="https://img.shields.io/badge/version-0.1.4-blue?style=flat&amp;label=API%20Interface" alt="API Interface version 0.1.4"></a>
  <a href="plugins/certora-autoprover/skills/certora-autoprover/SKILL.md"><img src="https://img.shields.io/badge/version-0.16.0-blue?style=flat&amp;label=Certora%20AutoProver" alt="Certora AutoProver version 0.16.0"></a>
  <a href="plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md"><img src="https://img.shields.io/badge/version-0.2.2-blue?style=flat&amp;label=Certora%20Prover" alt="Certora Prover version 0.2.2"></a>
</p>


## Quick start

Open your project in your coding agent and paste this:

```text
Follow INSTALL.md at https://github.com/Certora/autoprover-skill to install Certora AutoProver.
Install certora-api-interface first, then certora-autoprover and certora-prover-skill.
Tell me if you need a restart to load them. Then formally verify this project end to end.
```

Certora AutoProver detects whether the project uses Solidity, Solana or Soroban and asks before
installing any tools. If you have no `CERTORAKEY` yet, it tells you how to create one at
[app.certora.com](https://app.certora.com), with no credit card, and carries on in the meantime.

## Skills

| Request | First skill | What happens |
| --- | --- | --- |
| Write or fix a CVL or CVLR rule, prove specific claims, run an existing configuration or resume a direct Prover job | [`certora-prover-skill`][guided] | Works on the requested Solidity or Solana properties. Writing and editing alone stop at a draft. |
| Discover properties and prove them across a contract, program or system | [`certora-autoprover`][autoprover-skill] | Runs the end-to-end workflow in your checkout for Solidity, Solana or Soroban. Includes specific claims when you also request full coverage. |
| Estimate PropGen, evaluate Solidity specs through the hosted service, request AI Auditor or Timeout Resolver, or follow hosted runs | [`certora-api-interface`][api] | Checks eligibility and pricing before new work. An estimate stops at the price. |
| Explain a counterexample, timeout or vacuous proof, or review a CVLR harness | No skill needed | The agent can answer from your code and reports without starting a proof. |

For a new hosted Certora AutoProver verification, the agent recommends the local
`certora-autoprover` skill and waits for your choice. The hosted `prioritized` and
`comprehensive` modes are being phased out. AutoFuzzer is deprecated and unavailable for
new runs. You can still follow existing runs and retrieve their results.

## Example requests

- “Formally verify this codebase.”
- “Verify `src/Vault.sol:Vault` end to end using `docs/design.md`.”
- “Verify Vault. Preapprove $100 in hosted reservations, with at most $25 for PropGen.”
- “Verify Vault without Timeout Resolver.”
- “Verify the program in `programs/vault` end to end.”
- “Estimate PropGen for this project.”
- “Write a CVL rule for this property. Only the owner can withdraw.”
- “Verify the Soroban contract in `contracts/token` end to end.”
- “Help me write and prove a rule that only the owner can withdraw from `src/Vault.sol:Vault`.”
- “Check the status of this hosted run and fetch its report when it finishes.”

PropGen detects the target from your code. It supports concrete Solidity contracts or one
Solana program per run. It asks which target to use if several match and explains incompatible
code before any pricing or launch request.

Solidity and Solana proofs start from hosted PropGen when the project is a GitHub commit the
service can read, and draft properties locally otherwise. Soroban proofs draft them locally.
You can preapprove a total or separate amounts for PropGen and, for Solidity, Timeout Resolver.
A reservation limits the amount held at launch. Usage charges can exceed that amount.

The local workflow sends the code needed for each Prover job to the Certora cloud. Its report in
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
