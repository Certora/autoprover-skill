# Installing Certora AutoProver

One repository, `Certora/autoprover-skill`, with three skills. Install all three, in this order:

1. `certora-api-interface`: hosted Certora operations. Install it first so the other two skills
   can delegate hosted steps when needed.
2. `certora-autoprover`: end-to-end verification of a Solidity contract, a Solana program, or a Soroban contract.
3. `certora-prover-skill`: drafting rules, proving specific claims and managing direct Prover jobs.

## Install

Use the first way that your agent supports.

**A plugin marketplace.** Add the repository as a marketplace, named `certora-skills`, and install
the three plugins from it:

```sh
# Claude Code
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-api-interface@certora-skills
claude plugin install certora-autoprover@certora-skills
claude plugin install certora-prover-skill@certora-skills
```

```sh
# Codex
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-api-interface@certora-skills
codex plugin add certora-autoprover@certora-skills
codex plugin add certora-prover-skill@certora-skills
```

To test a branch, check it out and pass the absolute path of the checkout to `marketplace add`.

**A skill installer.** Point it at the repository `Certora/autoprover-skill` and take the three
skills. Each is a directory `plugins/<name>/skills/<name>/` with a `SKILL.md`.

**Neither.** Clone the repository where the agent can read it and hand the agent
[`AGENTS.md`](AGENTS.md) from its root.

## Selecting a skill

Start a fresh session after installing. The [examples](README.md#example-requests)
show how to describe your task without naming a skill. To choose one explicitly, use the skill picker in your client.
In Codex CLI, type `$` and select the skill. In Claude Code, type `/` and select it.

Codex CLI versions that omit skill descriptions can miss a request such as “Run AutoFuzzer”.
To include the scope of each skill in the initial prompt, start Codex with
`codex --disable omit_skill_descriptions` if your version supports the flag.

## The key

You can start without one: the skills tell you when they need it.

`CERTORAKEY` is one organization API key, created on the API Access page at
[app.certora.com](https://app.certora.com). A new account needs no credit card.

- Tick "Use Certora Prover" to run the prover. `certora-autoprover` and `certora-prover-skill`
  need nothing else.
- For hosted runs, also tick "Create runs", "Read runs and results", "Cancel runs" and "Download
  artifacts".

Set it in the environment your agent runs in, and put `~/.local/bin`, where uv places its tools,
on your PATH:

```sh
export PATH="$HOME/.local/bin:$PATH"
export CERTORAKEY=...
```

A key of the earlier Certora Prover account still runs the prover. The skills say so when they see
one, and recommend a key from app.certora.com.

## Prerequisites

- [`uv`](https://docs.astral.sh/uv/getting-started/installation/). The skills install their tools
  with it. They do not install uv itself.
- For a Solidity contract: a Foundry or Hardhat project that builds, with `forge` or `node`, and
  Java 19 or newer.
- For a Solana program: an Anchor, Pinocchio, jiminy or `solana-program` crate, [rustup](https://rustup.rs)
  and a C compiler.
- For a Soroban contract: a Rust contract crate on `soroban-sdk` 22 or 25, [rustup](https://rustup.rs)
  and a C compiler.

`certora-autoprover` installs the rest the first time it runs. It says what it will install and
asks you before it runs anything:

- **Solidity.** `certora-autosetup` and `certoraRun`, built with uv from the `Certora/AutoProver`
  repository at the commit in
  `plugins/certora-autoprover/skills/certora-autoprover/AUTOPROVER_REF.txt`, and `solc-select`
  1.2.0, from PyPI, with the compiler versions your project's build configuration names.
- **Solana.** `certora-cvlr`, run through `uvx` from `Certora/AutoProver` at the commit in
  `plugins/certora-autoprover/skills/certora-autoprover/SOLANA_AUTOPROVER_REF.txt`, and the
  pinned Rust toolchain, `cargo certora-sbf`, the Solana platform tools and `rustfilt`.
- **Soroban.** `certora-cvlr`, run through `uvx` from `Certora/AutoProver` at the commit in
  `plugins/certora-autoprover/skills/certora-autoprover/SOROBAN_AUTOPROVER_REF.txt`, and the
  pinned Rust toolchains and the `wasm32v1-none` target.

## Updating

Update the way you installed: refresh the marketplace and update each plugin,
`certora-api-interface` included, or run the skill installer again for the same repository.

`certora-autoprover-solana` and `certora-autoprover-soroban` are now part of `certora-autoprover`. If you installed either, install
`certora-autoprover` and uninstall the old plugin.

An update can change one of the three pin files. At its next run the skill sees that its tools come
from another commit, and asks you before it reinstalls them. To use a newer version of
Certora AutoProver, write its commit SHA into the pin file for your flow.

```sh
git ls-remote https://github.com/Certora/AutoProver master   # the current master SHA
```

## Removing it

```sh
solc-select uninstall <version>             # each compiler, first
uv tool uninstall ai-composer solc-select   # the Solidity tools
```

Then uninstall the plugins, or remove the skills from your agent's skill directory.
