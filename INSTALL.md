# Installing Certora AutoProver plugins

## Prerequisites for E2E and Guided

- For a Solidity contract: a Foundry or Hardhat project that builds, with `forge` or `node`, and
  Java 19 or newer.
- For a Solana program: an Anchor, Pinocchio, jiminy or `solana-program` crate, [rustup](https://rustup.rs)
  and a C compiler. The skill checks for the rest of the Rust and Solana toolchain and installs
  it with your go-ahead.
- [`uv`](https://docs.astral.sh/uv/getting-started/installation/). The skill installs its tools
  with it. It does not install uv itself.
- Create an organization key at `app.certora.com`, grant "Use Certora Prover" and set
  `CERTORAKEY` for direct Prover jobs.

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
claude plugin install certora-autoprover-web3@certora-skills
```

Use `/certora-autoprover-web3:certora-autoprover-web3` for Solidity and Solana targets. The skill selects the
Solidity or Solana workflow from the target.

### Codex

```sh
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-autoprover-web3@certora-skills
```

Use `$certora-autoprover-web3` for Solidity and Solana targets.

### Guided verification

After adding the marketplace, install `certora-prover-skill` for the interactive
Solidity and Solana workflow.

```sh
# Claude Code
claude plugin install certora-prover-skill@certora-skills
# Codex
codex plugin add certora-prover-skill@certora-skills
```

Invoke it with `/certora-prover-skill:certora-prover-skill` in Claude Code
or `$certora-prover-skill` in Codex.

### Hosted runs

After adding the marketplace, install `certora-api-interface` to manage hosted operations.

```sh
# Claude Code
claude plugin install certora-api-interface@certora-skills
# Codex
codex plugin add certora-api-interface@certora-skills
```

Set `CERTORA_API_KEY` for a dedicated REST key or use an organization `CERTORAKEY` with the needed Runs API scopes. Grant scopes according to the operations you intend to use. Invoke `/certora-api-interface:certora-api-interface` in Claude Code or `$certora-api-interface` in Codex. [Runs API access](https://app.certora.com/docs/api-reference)

### Web2 security checks

Install `certora-autoprover-web2` from the same marketplace.

```sh
# Claude Code
claude plugin install certora-autoprover-web2@certora-skills
# Codex
codex plugin add certora-autoprover-web2@certora-skills
```

Invoke `/certora-autoprover-web2:certora-autoprover-web2` in Claude Code
or `$certora-autoprover-web2` in Codex.
The checks run locally using the target project’s test tools. Install Node.js 20+ for shared
helpers and use the project’s toolchain (Node.js for TS/JS, Cargo for Rust, or Go 1.22+ for Go).
[Web2 skill and toolchain references](plugins/certora-autoprover-web2/skills/certora-autoprover-web2/SKILL.md)

### Any agent with skill support

Use your agent's skill installer and point it at the repository `Certora/autoprover-skill`.

### Any agent without skill support

For an agent with no skill support, give it [`AGENTS.md`](AGENTS.md) or the
[E2E skill entrypoint](plugins/certora-autoprover-web3/skills/certora-autoprover-web3/SKILL.md). Keep this
repository accessible so the agent can read the workflow and references for the target.

### The tools

The skill installs its own tools the first time it runs. It says what it will install and asks
you before it runs anything:

- `certora-autosetup` and `certoraRun`, built with uv from the AutoProver repository at the
  commit in `plugins/certora-autoprover-web3/skills/certora-autoprover-web3/AUTOPROVER_REF.txt`.
- `solc-select` 1.2.0, from PyPI, and the compiler versions your Solidity build configuration names.
- `certora-cvlr`, run with `uvx` from the Solana pin in
  `plugins/certora-autoprover-web3/skills/certora-autoprover-web3/solana/AUTOPROVER_REF.txt`.

Use `uv tool uninstall` to remove tools installed with `uv tool`.

## Updating

| How you installed | How to update |
|---|---|
| Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-autoprover-web3` |
| Guided Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-prover-skill` |
| API Interface Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-api-interface` |
| Web2 Claude Code plugin | `claude plugin marketplace update certora-skills && claude plugin update certora-autoprover-web2` |
| A skill installer | Run the installer again for the same repository. |

These update the skill. An update can change
`plugins/certora-autoprover-web3/skills/certora-autoprover-web3/AUTOPROVER_REF.txt`. Then at its next run the skill
sees that its tools come from another commit. It asks you before it reinstalls them.

### Migrating earlier E2E installs

Refresh the Claude Code marketplace to pick up the rename. Install the Web3 plugin if it is missing.

```sh
claude plugin marketplace update certora-skills
claude plugin install certora-autoprover-web3@certora-skills
```

In Codex, refresh the marketplace, remove `certora-autoprover@certora-skills` or
`certora-autoprover-solana@certora-skills`, whichever was installed, and install
`certora-autoprover-web3@certora-skills`. For a standalone skill installer, select `certora-autoprover-web3` and remove the older skill.
Pass your Solidity contract or Solana program as the target when invoking the Web3 skill.

### Migrating earlier Guided installs

In Claude Code, refresh the marketplace to pick up the rename. Use `/certora-prover-skill:certora-prover-skill` for the guided workflow.
In Codex, refresh the marketplace, remove `certora-autoprover-guided@certora-skills`, then install `certora-prover-skill@certora-skills`.
For a standalone skill installer, select `certora-prover-skill` and remove the older skill.

### Migrating earlier Runs installs

In Claude Code, refresh the marketplace to pick up the rename. Use
`/certora-api-interface:certora-api-interface` for hosted operations.
In Codex, refresh the marketplace, remove `certora-runs@certora-skills`, then install
`certora-api-interface@certora-skills`. Standalone skill installers can select
`certora-api-interface` and remove the older skill.

### Migrating earlier Web2 installs

Refresh `certora-skills` and install `certora-autoprover-web2@certora-skills`. If your agent still
lists the old install, remove `web2-autoprover@certora-skills` or
`web2-autoprover@certora-web2-skills`. For a standalone skill installer, select
`certora-autoprover-web2` and remove the older skill.

### Updating the AutoProver dependency

The skill relies on autosetup, a utility for preparing contracts for optimal formal verification.
The autosetup utility is part of [AutoProver](https://github.com/Certora/AutoProver).
The skill builds its tools from the AutoProver commit named in
`plugins/certora-autoprover-web3/skills/certora-autoprover-web3/AUTOPROVER_REF.txt`. To take a newer one, write its
SHA into that file:

```sh
git ls-remote https://github.com/Certora/AutoProver master   # the current master SHA
```

## Removing it

```sh
solc-select uninstall <version>             # each compiler, first
uv tool uninstall ai-composer solc-select   # the tools
claude plugin uninstall certora-autoprover-web3  # or remove the skill from your agent's skill directory
```
