# Installing Certora AutoProver plugins

## Prerequisites

- For a Solidity contract: a Foundry or Hardhat project that builds, with `forge` or `node`, and
  Java 19 or newer.
- For a Solana program: an Anchor, Pinocchio, jiminy or `solana-program` crate, [rustup](https://rustup.rs)
  and a C compiler. The skill checks for the rest of the Rust and Solana toolchain and installs
  it with your go-ahead.
- [`uv`](https://docs.astral.sh/uv/getting-started/installation/). The skill installs its tools
  with it. It does not install uv itself.
- Create an organization API key at `app.certora.com`. For direct Prover jobs, set
  `CERTORAKEY` and grant "Use Certora Prover". Hosted-only work also accepts
  `CERTORA_API_KEY`. Grant "Create runs" and "Read runs and results" to launch and
  follow runs. Grant "Download artifacts" to retrieve files and "Cancel runs" to cancel.

Export the key in your shell startup file, and put `~/.local/bin`, where uv places its tools,
on your PATH. Then restart your agent so it inherits both:

```sh
export PATH="$HOME/.local/bin:$PATH"
export CERTORAKEY=...
```

## Install

### Claude Code

```sh
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-autoprover@certora-skills
```

Use `/certora-autoprover:certora-autoprover` for Solidity and Solana targets. The skill selects the
Solidity or Solana workflow from the target.

### Codex

```sh
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-autoprover@certora-skills
```

Use `$certora-autoprover` for Solidity and Solana targets.

### Guided verification

After adding the marketplace, install `certora-autoprover-guided` for the interactive
Solidity and Solana workflow.

```sh
# Claude Code
claude plugin install certora-autoprover-guided@certora-skills
# Codex
codex plugin add certora-autoprover-guided@certora-skills
```

Invoke it with `/certora-autoprover-guided:certora-autoprover-guided` in Claude Code
or `$certora-autoprover-guided` in Codex.

### Any agent with skill support

Use your agent's skill installer and point it at the repository `Certora/autoprover-skill`.

### Any agent without skill support

For an agent with no skill support, give it [`AGENTS.md`](AGENTS.md) or the
[E2E skill entrypoint](plugins/certora-autoprover/skills/certora-autoprover/SKILL.md). Keep this
repository accessible so the agent can read the workflow and references for the target.

### The tools

The skill installs its own tools the first time it runs. It says what it will install and asks
you before it runs anything:

- `certora-autosetup` and `certoraRun`, built with uv from the AutoProver repository at the
  commit in `plugins/certora-autoprover/skills/certora-autoprover/AUTOPROVER_REF.txt`.
- `solc-select` 1.2.0, from PyPI, and the compiler versions your Solidity build configuration names.
- `certora-cvlr`, run with `uvx` from the Solana pin in
  `plugins/certora-autoprover/skills/certora-autoprover/solana/AUTOPROVER_REF.txt`.

Use `uv tool uninstall` to remove tools installed with `uv tool`.

## Updating

| How you installed | How to update |
|---|---|
| Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-autoprover` |
| Guided Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-autoprover-guided` |
| A skill installer | Run the installer again for the same repository. |

These update the skill. An update can change
`plugins/certora-autoprover/skills/certora-autoprover/AUTOPROVER_REF.txt`. Then at its next run the skill
sees that its tools come from another commit. It asks you before it reinstalls them.

### Migrating from the standalone Solana plugin

Refresh the Claude Code marketplace and install the combined plugin if it is missing.

```sh
claude plugin marketplace update certora-skills
claude plugin install certora-autoprover@certora-skills
```

In Codex, refresh the marketplace, remove `certora-autoprover-solana@certora-skills` and install
`certora-autoprover@certora-skills`. If you installed the former `certora-autoprover-solana` skill
with a standalone skill installer, remove it and install `certora-autoprover`. Pass your Solana
program as the target when you invoke the combined skill.

### Updating the AutoProver dependency

The skill relies on autosetup, a utility for preparing contracts for optimal formal verification.
The autosetup utility is part of [AutoProver](https://github.com/Certora/AutoProver).
The skill builds its tools from the AutoProver commit named in
`plugins/certora-autoprover/skills/certora-autoprover/AUTOPROVER_REF.txt`. To take a newer one, write its
SHA into that file:

```sh
git ls-remote https://github.com/Certora/AutoProver master   # the current master SHA
```

## Removing it

```sh
solc-select uninstall <version>             # each compiler, first
uv tool uninstall ai-composer solc-select   # the tools
claude plugin uninstall certora-autoprover  # or remove the skill from your agent's skill directory
```
