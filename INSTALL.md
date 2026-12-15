# Installing the Certora skills

One marketplace, `certora-skills`, with three plugins:

- `certora-api-interface`: hosted Certora runs. **Always install it, and install it first.** The
  other two skills hand every hosted run to it by name and do not describe the Certora Runs API
  themselves.
- `certora-autoprover`: end-to-end verification of a Solidity contract or a Solana program. It
  picks the flow from your request and your project.
- `certora-prover-skill`: a guided proof of one property, for Solidity or Solana.

## Prerequisites

- For a Solidity contract: a Foundry or Hardhat project that builds, with `forge` or `node`, and
  Java 19 or newer.
- For a Solana program: an Anchor, Pinocchio, jiminy or `solana-program` crate, [rustup](https://rustup.rs)
  and a C compiler. The skill checks for the rest of the Rust and Solana toolchain and installs
  it with your go-ahead.
- [`uv`](https://docs.astral.sh/uv/getting-started/installation/). The skills install their tools
  with it. They do not install uv itself.
- `CERTORAKEY`, required. See [Keys](#keys).

### Keys

`CERTORAKEY` is one organization API key, created on the API Access page at `app.certora.com`.

- Tick "Use Certora Prover" so it runs the prover. `certora-autoprover` and
  `certora-prover-skill` need nothing else.
- For hosted runs, tick "Create runs", "Read runs and results", "Cancel runs" and "Download
  artifacts". `certora-api-interface` uses the same `CERTORAKEY`, or a separate
  `CERTORA_API_KEY` when you set one, and tells you which permission an operation lacks.
  [Certora API access](https://app.certora.com/docs/api-reference)

Export the key in your shell startup file, and put `~/.local/bin`, where uv places its tools,
on your PATH. Then restart your agent so it inherits both:

```sh
export PATH="$HOME/.local/bin:$PATH"
export CERTORAKEY=...
```

## Install

Install `certora-api-interface` first, every time, then the plugins you need.

### Claude Code

```sh
claude plugin marketplace add Certora/autoprover-skill
claude plugin install certora-api-interface@certora-skills   # always, and first
claude plugin install certora-autoprover@certora-skills
claude plugin install certora-prover-skill@certora-skills
```

### Codex

```sh
codex plugin marketplace add Certora/autoprover-skill
codex plugin add certora-api-interface@certora-skills   # always, and first
codex plugin add certora-autoprover@certora-skills
codex plugin add certora-prover-skill@certora-skills
```

### Any agent with skill support

Use your agent's skill installer and point it at the repository `Certora/autoprover-skill`.
Install the `certora-api-interface` skill with whichever other skill you take: an agent finds it
by that name when another skill hands it a hosted run.

### Any agent without skill support

For an agent with no skill support, hand it [`AGENTS.md`](AGENTS.md) from the repository root,
or paste `plugins/certora-autoprover/skills/certora-autoprover/SKILL.md` into its context.
Keep this repository accessible to the agent so it can read the files `SKILL.md` refers to,
and the `certora-api-interface` skill beside it.

### Invoking a skill

| Skill | Claude Code | Codex |
|---|---|---|
| End-to-end verification, Solidity or Solana | `/certora-autoprover:certora-autoprover` | `$certora-autoprover` |
| Guided proof of one property | `/certora-prover-skill:certora-prover-skill` | `$certora-prover-skill` |
| Hosted runs | `/certora-api-interface:certora-api-interface` | `$certora-api-interface` |

### The tools

`certora-autoprover` installs its own tools the first time it runs. It says what it will install
and asks you before it runs anything. Which tools depends on the target:

- **Solidity.** `certora-autosetup` and `certoraRun`, built with uv from the AutoProver
  repository at the commit in
  `plugins/certora-autoprover/skills/certora-autoprover/AUTOPROVER_REF.txt`, and `solc-select`
  1.2.0, from PyPI, with the compiler versions your project's build configuration names. The
  tools belong to uv afterwards, so `uv tool uninstall` removes them.
- **Solana.** `certora-cvlr`, run through `uvx` from the AutoProver repository at the commit in
  `plugins/certora-autoprover/skills/certora-autoprover/SOLANA_AUTOPROVER_REF.txt`, and the
  pinned Rust toolchain, `cargo certora-sbf`, the Solana platform tools and `rustfilt`.

## Updating

| How you installed | How to update |
|---|---|
| Claude Code plugin | `claude plugin marketplace update certora-skills`, then `claude plugin update <plugin>` for each installed plugin, `certora-api-interface` included |
| A skill installer | Run the installer again for the same repository. |

`certora-autoprover-solana` is now part of `certora-autoprover`. If you installed it, install
`certora-autoprover` and uninstall the old plugin.

These update the skills. An update can change one of the two pin files. Then at its next run the
skill sees that its tools come from another commit. It asks you before it reinstalls them.

### Updating the AutoProver dependency

The Solidity flow relies on autosetup, a utility for preparing contracts for optimal formal
verification, and the Solana flow on `certora-cvlr`. Both are part of
[AutoProver](https://github.com/Certora/AutoProver). Each flow builds its tools from the
AutoProver commit named in its pin file, `AUTOPROVER_REF.txt` for Solidity and
`SOLANA_AUTOPROVER_REF.txt` for Solana, both in
`plugins/certora-autoprover/skills/certora-autoprover/`. To take a newer one, write its SHA into
that file:

```sh
git ls-remote https://github.com/Certora/AutoProver master   # the current master SHA
```

## Removing it

```sh
solc-select uninstall <version>             # each compiler, first
uv tool uninstall ai-composer solc-select   # the Solidity tools
claude plugin uninstall certora-autoprover  # or remove the skill from your agent's skill directory
```
