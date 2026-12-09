---
name: certora-autoprover-web3
description: >-
  End-to-end formal verification of Solidity contracts and Solana programs with Certora. Analyze a
  project, derive security properties, write CVL or CVLR rules, and run the prover to produce a
  verification report. Use for system-wide proofs, formal verification of a Solidity contract or
  Solana program, and requests to write and prove CVL or CVLR rules.
license: GPL-3.0-only
metadata:
  version: "0.13.0"
  author: certora
---

# Certora AutoProver Web3

## Choose the target workflow

1. Identify the requested target and revision. Use the named contract or program first. When the request names only a project, inspect its build configuration and source to identify the target.
2. For a Solidity contract in a Foundry or Hardhat project, read [Solidity E2E verification](solidity.md). It covers CVL and `certoraRun`. For a Solana program in a Rust crate or Anchor workspace, read [Solana E2E verification](solana/workflow.md). It covers CVLR and `certora-cvlr`. Follow the selected workflow from preflight.
3. In a repository with both chains, use the workflow for the named target. Ask which target to verify when the request and repository leave the scope ambiguous. If the user requests both, follow each workflow for its own targets. Use separate working copies if the workflows would write to the same `certora/` directory.

Preserve the requested scope, revision, design documents and properties. Use the selected workflow to derive the rules and submit direct Prover jobs for whole-system proofs. Report any cross-target claims the proof setup could not cover.

## Act on each proof verdict

Follow the [Solidity verdict checks](solidity.md#act-on-each-proof-verdict) or the [Solana report procedure](solana/workflow.md#phase-7--report) for the selected target. Report the rule outcomes and the supporting Prover jobs and explain any coverage gaps.
