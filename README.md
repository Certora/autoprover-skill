<div align="center">

# Certora AutoProver skills

**Formal verification of your Solidity contracts and Solana programs, without weeks of specialist work.**

Agent skills that derive your code's security properties, write them as rules for the
[Certora Prover](https://docs.certora.com/en/latest/), and prove them for every input and every
reachable state, not just the cases a test or fuzzer tries. Each property comes back verified,
flagged as a suspected bug with a concrete counterexample, or reported as unresolved or skipped,
with a reason. No formal-verification expertise needed.

The `certora-autoprover-web3` E2E skill selects the workflow for the target you give it.

| Target | Rules written in |
|---|---|
| Solidity contract | [CVL](https://docs.certora.com/en/latest/) |
| Solana program in an Anchor, Pinocchio, jiminy or `solana-program` crate | [CVLR](https://docs.certora.com/en/latest/docs/solana/index.html), Rust inside your crate |

<p align="center">
  <a href="https://agentskills.io"><img src="https://img.shields.io/badge/SKILL.md-open_standard-blue?style=flat" alt="Agent Skills standard"></a>
  <a href="plugins/certora-autoprover-web3/skills/certora-autoprover-web3/SKILL.md"><img src="https://img.shields.io/badge/version-0.14.0-blue?style=flat" alt="E2E plugin version 0.14.0"></a>
  <a href="plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md"><img src="https://img.shields.io/badge/version-0.2.0-blue?style=flat" alt="Guided plugin version 0.2.0"></a>
  <a href="plugins/certora-api-interface/skills/certora-api-interface/SKILL.md"><img src="https://img.shields.io/badge/version-0.1.1-blue?style=flat" alt="API Interface plugin version 0.1.1"></a>
  <a href="plugins/web2-autoprover/skills/web2-autoprover/SKILL.md"><img src="https://img.shields.io/badge/version-0.5.0-blue?style=flat" alt="Web2 plugin version 0.5.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-lightgrey?style=flat" alt="GPL-3.0-only"></a>
  <a href="https://github.com/crytic/solc-select"><img src="https://img.shields.io/badge/compilers-solc--select-blue?style=flat" alt="compilers managed by solc-select"></a>
  <a href="https://github.com/Certora/autoprover-skill/stargazers"><img src="https://img.shields.io/github/stars/Certora/autoprover-skill?style=flat&logo=github&color=yellow" alt="GitHub stars"></a>
  <a href="https://x.com/certora"><img src="https://img.shields.io/twitter/follow/certora?style=social" alt="Follow @certora"></a>
</p>

</div>

## Quick start

- [uv](https://docs.astral.sh/uv/getting-started/installation/). The skill checks for the rest
  of what it needs when it starts; [INSTALL.md](INSTALL.md) lists it.
- A `CERTORAKEY`: if you don't have one yet, create it at
  [app.certora.com](https://app.certora.com) and enable "Use Certora Prover".

```sh
export PATH="$HOME/.local/bin:$PATH"   # uv places its tools here
export CERTORAKEY=...
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-autoprover-web3@certora-skills
```

Add the two exports to your shell startup file, then restart your agent. Point
`certora-autoprover-web3` at your Solidity contract or Solana program and optionally at a design
document. [INSTALL.md](INSTALL.md) covers other agents and migration from the earlier E2E plugins.

> Use certora-autoprover-web3 to verify `src/Vault.sol:Vault`. The design document is `docs/design.md`.

Or ask for a specific property directly — the skill sharpens it into a precise formalism, asks you to confirm it, and proves it:

> Use certora-autoprover-web3 on `src/Vault.sol:Vault` to prove that only the owner can withdraw funds.

For a whole-system proof, use the E2E plugin to generate and check rules with the
chain’s Prover workflow.

## Guided verification

Choose `certora-prover-skill` to work through a specific property in Solidity or
Solana. Invoke it explicitly to refine the property, author the rule and check it with the Prover.

[Install the guided plugin](INSTALL.md#guided-verification)

## Hosted runs

Use `certora-api-interface` to estimate and launch hosted operations, follow runs, or retrieve reports and artifacts. Launches require approval of the price. [Install the API Interface plugin](INSTALL.md#hosted-runs)

## Web2 security checks

Use `web2-autoprover` to derive security properties and turn them into executable checks for TypeScript, JavaScript, Rust or Go services and cryptographic clients. It runs locally with the project’s test tools. [Install the Web2 plugin](INSTALL.md#web2-security-checks)

> Use web2-autoprover to check tenant isolation in `apps/api`.

## Why formal verification

With formal verification you state what must always hold, not how it could break. Take
solvency: *the vault always holds enough assets to pay out every depositor.* You don't list
attack paths. The Prover searches every input, every caller and every reachable state for a
sequence of calls that breaks the property, and either finds one or proves that none exists.

Autoprover relieves you of writing the properties formally yourself.
You write the properties in natural language, and Autoprover handles the technicalities,
the edge cases, the configuration, and the iterative process, until your properties are either 
proven or a bug is found.

**Are you a developer?** Autoprover helps you:
- **Think in properties.** It spells out what your protocol must and must not do, not how it is
  implemented.
- **Catch subtle design bugs** that testing rarely reaches, before you reach an auditor.
- **Keep them caught.** Add the generated specs to your CI and automatically check each code
  change with [certora-run-action](https://github.com/Certora/certora-run-action) against the
  same high-level properties.

**Are you a security researcher?** Autoprover helps you:
- **Get oriented fast.** On a new codebase you get its components and the properties each component
  should satisfy.
- **Start from concrete leads.** Every property the Prover breaks comes with the exact call
  sequence that breaks it.
- **Check your own attack vectors.** Use Autoprover to write a rule for a
  suspected issue and let the Prover search for an execution that confirms it.

## How it works

1. **Analyze** the project: its components, entry points and the contracts it calls.
2. **Set up** the prover: compilers, contract links, and summaries, which are equivalent models
   of library code the prover cannot handle as written.
3. **Derive** security properties from the code and design.
4. **Formalize** them as Prover rules and invariants: CVL for Solidity, CVLR for Solana.
5. **Prove** them. Each counterexample is checked: a mistake in the spec or setup is fixed, and
   a real violation is reported as a suspected bug.

The agent writes, the prover checks: every verdict comes from the Certora Prover, never from the
agent.

**You get** a report in `certora/report/`:
- suspected bugs, each with its counterexample and impact;
- verified properties, each linked to its prover run;
- coverage gaps, with the reason;
- every assumption the setup relies on.

The report sits next to the specs and configurations, ready to rerun.

## Solana programs

For Solana programs, `certora-autoprover-web3` writes
[CVLR](https://docs.certora.com/en/latest/docs/solana/index.html) rules inside your crate behind a
`certora` Cargo feature and proves them with the Certora Solana Prover. It needs
[uv](https://docs.astral.sh/uv/getting-started/installation/) and a `CERTORAKEY`. It checks for
the rest of what it needs and installs it with your go-ahead.

> Use certora-autoprover-web3 to verify the Solana program in `programs/vault`.

## FAQ

**How long does a run take?** Often 40 minutes to 2 hours; a day or more for contracts heavy in
nonlinear arithmetic and/or external dependencies. An interrupted run resumes where it stopped.

**What does it cost?** No LLM key beyond your agent's own. The prover runs in the Certora cloud:
2,000 free minutes per month, then paid. [Certora dashboard](https://app.certora.com)

**Where does my code go?** The prover runs in the Certora cloud, so each prover job uploads the
code it verifies. The dashboard shows Prover jobs and their results. [Certora dashboard](https://app.certora.com)

**What can it verify?** Solidity, in a project that builds: one main contract per run,
together with the contracts it calls. And Solana programs: an Anchor, Pinocchio, jiminy or `solana-program` crate.

**What if a property is hard for formal verification?** The skill summarizes code the property
does not depend on or splits the property. The report lists any remaining coverage gaps.

**Does a clean report mean my contract is secure?** No. A proof is only as good as the property
it proves: it shows the code satisfies the properties in the report, under the assumptions
listed there, and says nothing about properties nobody wrote. Read the properties, and treat the
report as strong evidence, not a guarantee.

## License

GNU General Public License v3.0 only (SPDX: `GPL-3.0-only`). The full text is in
[LICENSE](LICENSE).

Copyright (C) 2026 Certora Ltd.

This skill is a derivative work of [AutoProver](https://github.com/Certora/AutoProver), which
is licensed GPL-3.0-only by Certora Ltd. The verification methodology it documents was
condensed from AutoProver's prompt templates and knowledge base, covering the component model,
the property sorts, the CVL guidelines and the reviewer criteria, and the sanity rule snippet
in `references/autosetup.md` is reproduced from AutoProver verbatim. `certora-autosetup`,
which the skill drives, is a console script of the same project.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See
the GNU General Public License for more details.
