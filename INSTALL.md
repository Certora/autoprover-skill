# Installing Certora AutoProver

One repository, `Certora/autoprover-skill`, with three skills. Install all three, in this order:

1. `certora-api-interface`: hosted Certora runs. Always first: the other two hand their hosted
   runs to it by name.
2. `certora-autoprover`: end-to-end verification of a Solidity contract, a Solana program, or a Soroban contract.
3. `certora-prover-skill`: a guided proof of one property.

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

A plugin or a skill installed during a session is usually loaded at the next start of the agent.

## The key

You need none to start. The first time a skill needs Certora, the agent signs in through the
browser: it shows you a link and a code, you check the code and the machine name on
[app.certora.com](https://app.certora.com), pick the organization and approve. A new account needs
no credit card. The agent then holds an organization API key that acts as you, stored in
`~/.config/certora/api-key`, or `$XDG_CONFIG_HOME/certora/api-key` when you set `XDG_CONFIG_HOME`
(readable by you only, outside every project). Every agent session of your account on this machine
uses that key. It lasts 30 days, or 7 or 90 if you pick so on the approval page. When it expires or
you revoke it, the agent asks you to sign in again. Approve only a sign-in your agent just showed
you: a link someone sends you gives them a key.

The key is listed on your organization's API page as "Agent sign-in: `<machine>`". Revoke it there to
cut the agent off. Certora emails you about every key a sign-in hands out. You keep at most five
live sign-in keys per organization: a sixth sign-in revokes the one used least recently. To sign
the agent out, delete `api-key` and `api-key.json` in that directory, then revoke the key.

Signing in needs `certora-api-interface`, which is why it installs first. Put `~/.local/bin`, where
uv places its tools, on your PATH:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

**A key you create yourself** still works and takes precedence over the sign-in. Create it on the
API page of your organization: tick "Use Certora Prover" to run the prover, and for hosted runs
also "Create runs", "Read runs and results", "Cancel runs" and "Download artifacts". Then set it in
the environment your agent runs in with `export CERTORAKEY=...`. A key of the earlier Certora
Prover account still runs the prover. The skills say so when they see one, and recommend the
sign-in instead.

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
  pinned Rust toolchain, `cargo certora-sbf`, the Solana platform tools and `rustfilt`. Optional, and never installed for
  you: [Lusterna](https://github.com/Certora/lusterna) with the `claude` CLI, for proofs in Lean about
  core functions when the Prover times out.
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
