# Certora AutoProver

The Certora AutoProver marketplace contains three skills, one plugin per skill under
`plugins/`. Each plugin directory is self-contained because the installer copies only that
directory.

- `certora-api-interface` is the [hosted runs workflow](plugins/certora-api-interface/skills/certora-api-interface/SKILL.md)
  for estimates, launches, monitoring and results. It is the only skill that describes the
  Certora Runs API. **Always have it available, and load it first**: the other two skills hand
  every hosted run to it by name.
- `certora-autoprover`, an end-to-end formal-verification flow for Solidity contracts,
  Solana programs, and Soroban contracts using the Certora Prover, in
  `plugins/certora-autoprover/skills/certora-autoprover/`. The rest of this file is about it,
  and its paths are relative to that directory.
- `certora-prover-skill` is the [guided proof workflow](plugins/certora-prover-skill/skills/certora-prover-skill/SKILL.md)
  for a specific Solidity or Solana property.

If your agent loads `SKILL.md` files on its own, you do not need this file: read the `SKILL.md`
of the skill the request is for instead.

## When it applies

Use it when the request is to formally verify a Solidity contract, a Solana program, or a
Soroban contract, prove properties about one, or produce and check CVL or CVLR rules with the
prover: "formally verify src/Vault.sol:Vault", "verify the Solana program in programs/vault",
"formally verify the Soroban contract in contracts/token", "come up with properties for this
contract and prove them", "audit X with the prover", "write a Certora spec for X and run it".

The user does not have to say which chain the code is for. `SKILL.md` says how to tell from the
request and the project, and what to do when the project holds more than one.

## What to read

`SKILL.md` first, in full. It picks the target, says how hosted runs are handed to
`certora-api-interface`, and holds the rules the flows share: what a verdict means, the
phases 0-7 and their artifacts, waiting for a job, preflight, properties, and the report. Then
read the flow of record for the target, in full, before acting:

- `references/solidity/flow.md`, the Solidity flow, with CVL rules and `certoraRun`
- `references/solana/flow.md`, the Solana flow, with CVLR rules and the Certora Solana Prover
- `references/soroban/flow.md`, the Soroban flow, with CVLR rules and the Certora Soroban Prover

All three flows use two shared references:

- `references/property-classes.md`, the questions to work through before drafting properties
- `references/generate-judge-loop.md`, the generate and judge loop of Phase 6: roles, modes, round cap, prover budget, completion

The Solidity flow names seven more, each read when its phase needs it:

- `references/solidity/autosetup.md`, `certora-autosetup` invocation, outputs, failure modes
- `references/solidity/property-generation.md`, when the flow asks for a hosted property generation run and how it assigns the properties to components
- `references/solidity/cvl-writing.md`, docs map, the CVL guidelines, the judge checklist
- `references/solidity/cvl-pitfalls.md`, prover traps that are on no single docs page
- `references/solidity/prover-loop.md`, building confs, running `certoraRun`, reading results
- `references/solidity/timeout-resolver.md`, when a timed-out rule is handed to the hosted Timeout Resolver and how a resolution is applied
- `references/solidity/hash-collisions.md`, which hash collisions to assume away and which to report, by bits kept and who picks the inputs

The Solana flow names five more and reads its CVLR reference from the commit it pins in `Certora/AutoProver`.

- `references/solana/dependency-moves.md`, dependency changes that let a refused project verify
- `references/solana/source-edits.md`, the source edits a timeout may call for, and what each costs a verdict
- `references/solana/prover-blockers.md`, prover blockers and what to do about each
- `references/solana/property-generation.md`, when the flow asks for hosted property generation and how it uses the property set
- `references/solana/lusterna.md`, optional proofs in Lean about core functions when the Prover times out: when to offer them, what the user must agree to, and what a result means

The Soroban flow names one more and reads its CVLR reference from the commit it pins in `Certora/AutoProver`.

- `references/soroban/sdk-versions.md`, patch-level `soroban-sdk` updates that let a refused project verify, and when an unsupported SDK generation must stop

`evals/evals.json` is a dev-time eval set for working on the skill, not part of running it.
Most of its evals submit real cloud prover jobs and cost money; its notes say which.

## What the flow needs from you

- A shell and file read/write, plus the ability to leave a command running for up to about 2h
  while you wait on it, in the foreground. Never wait through a background monitor or a wake-up
  notice. See `SKILL.md`, "Waiting for a job", and the waiting commands of your flow.
- Some way to read pages under https://docs.certora.com/en/latest/, a web-fetch tool or `curl`
  from the shell. Those docs are the authority on CVL and CVLR; never answer from memory.
- Sub-agents, if you have them: the rules and prover loop runs generator and judge batches in
  parallel. Without that primitive, run the same two roles one unit at a time and keep
  them separate: the generation pass never accepts its own work, and the judging pass re-reads
  the rules, the source and the recorded prover status from disk rather than from memory. A
  second session is the stronger separation where you can get one.
- The `certora-api-interface` skill, for the hosted services of the Solidity and Solana flows:
  hosted property generation, and the Timeout Resolver for Solidity. This skill calls no hosted
  service itself and never approves a price for the user. Without that skill the flow still
  runs: it says so once and drafts the properties itself.

## Environment

Each flow opens by checking the machine and stops with a specific message if something is
missing. A missing key is the exception: the flow asks `certora-api-interface` to sign the agent
in (the user approves a link and a code in the browser) and goes on until the first prover job
needs the key. When a tool is missing, it says what it will install and asks before it installs it.
All three need `uv` and a Certora key. The Solidity flow also needs `certoraRun`,
`certora-autosetup`, Java 19 or newer, and a compiler manager. The Solana flow also needs
rustup, a C compiler, and the Rust and Solana toolchain `certora-cvlr toolchain` lists. The
Soroban flow also needs rustup, a C compiler, and the Rust toolchains and `wasm32v1-none`
target `certora-cvlr toolchain --chain soroban` lists.

Three things to know before you stop over them:

- The Certora key is one organization API key. The prover reads it from `CERTORAKEY`; when that
  is not set, every Certora command loads the key the sign-in stored in
  `${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key`. The sign-in, and what a hosted run needs
  from a key, are `certora-api-interface`'s to handle and to report.
- No model API key is needed. The Solana and Soroban flows make no model call, except through
  Lusterna, an optional tool the user installs and agrees to, which uses their Claude account. The Solidity flow runs
  `certora-autosetup --skip-llm`, which turns off every LLM call autosetup makes. The
  `ANTHROPIC_API_KEY` variable is still read at import and only its non-emptiness is checked,
  never the value, so export a placeholder and move on. Summaries
  are then static only, which weakens the specs built on them; a user with a real key can drop
  `--skip-llm` and pay for the better summaries.
- Solidity compilers are a per-project question, answered while the project's setup is built rather
  than at install time. Read the project's resolved build plan (`forge compiler resolve
  --json -vv` for Foundry, autosetup's own extractor for Hardhat) rather than its pragmas,
  install what it resolves to with `solc-select install`, and reach each version through a
  directory of aliases named the way autosetup names a compiler in a conf, put in front of
  PATH for the run alone. Nothing is selected globally. Foundry's per-file assignments reach
  the conf. For a build system whose per-file assignments autosetup drops, Hardhat among them,
  the setup stops before autosetup when the plan gives different compilers to different files,
  and says which files disagree.

## House rules for this flow

- A rule that fails because it exposes a real bug in the code is the product, not a defect.
  Report it, never weaken the rule to make it green.
- Skips and expected failures are first-class outcomes, recorded with reasons.
- Everything lands under the target project's `certora/` directory, so an interrupted run
  resumes from the artifacts rather than starting over.

## License

Copyright (C) 2026 Certora Ltd. Licensed under the GNU General Public License v3.0 only
(SPDX: `GPL-3.0-only`); the full text is in [LICENSE](LICENSE). This skill is a derivative
work of [Certora AutoProver](https://github.com/Certora/AutoProver), which Certora Ltd. licenses
GPL-3.0-only, and which provides `certora-autosetup`.
