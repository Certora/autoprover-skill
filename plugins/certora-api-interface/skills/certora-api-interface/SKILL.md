---
name: certora-api-interface
description: Use the Certora Runs API for hosted PropGen, Solidity spec evaluation, Timeout Resolver, AI Auditor, cost estimates, account access, job tracking, reports and artifacts. Use for hosted launches, cancellations and GitHub delivery. Explain deprecations for AutoFuzzer and full hosted Certora AutoProver requests. Skip general code review, rule drafting and proof diagnostics.
license: GPL-3.0-only
metadata:
  version: "0.1.3"
  author: certora
---

# Certora API Interface

## Choose the action before any API call

Use the [Runs API guide](references/runs-api.md#choose-the-action) for the requested operation. If “generate properties” or “run AutoProver” leaves the goal unclear, ask whether the user wants local drafting, full verification or a specific hosted service.

- **Existing runs.** Follow accepted runs of any kind by ID, including retired modes. For uncertain launches, [check the saved operation](references/runs-api.md#launch-recovery) before any retry.
- **AutoFuzzer or AutoFoundry.** Tell the user AutoFuzzer is deprecated and new runs are unavailable. Stop without pricing or launching it.
- **Full hosted Certora AutoProver.** For “Run hosted AutoProver”, `prioritized` or `comprehensive` on any chain, explain that these modes are being deprecated and recommend the local `certora-autoprover` workflow. Its Prover jobs still use the cloud. Do not estimate, launch or silently start a replacement.
- **PropGen.** [Infer the target from the code](references/runs-api.md#property-generation) before requesting credentials or pricing. Look for a concrete Solidity contract or a single Solana program at the requested revision. If several targets match, ask which to use. For incompatible code, including Soroban, a plain Rust library or a Solidity interface alone, explain why and stop before any API call.
- **Hosted spec evaluation.** Use `evaluate` for an explicit request to evaluate existing Solidity specs.
- **Proofs.** Use `certora-autoprover` for end-to-end verification. For Solidity or Solana, use `certora-prover-skill` to suggest properties locally, write, fix or prove specific rules, run a configuration or resume a direct Prover job. It can delegate monitoring here.
- **Diagnostics.** Answer questions about timeouts, counterexamples, vacuity or harnesses directly. Use [Timeout Resolver](references/timeout-resolver.md) only for a requested resolution or modularization, or a qualifying referral from `certora-autoprover`.

For new work, [select a supported operation](references/runs-api.md#choose-the-engine) and show the estimate for the exact request. An estimate-only request ends at the estimate. Check [price approval](references/runs-api.md#price-approval) before each launch. A user's [preapproved budget](references/runs-api.md#preapproved-budgets) can cover multiple PropGen and Timeout Resolver requests for the same task. Always honor required dashboard approvals.

**Automatically monitor all pending work in the task.** Start or resume monitoring for accepted and existing jobs, results still being published, and eligible quotes awaiting approval. Keep following each item through its outcome or a concrete monitoring blocker, unless the user requested a one-time check or paused monitoring, or a [calling workflow deferred it](references/runs-api.md#follow-each-hosted-run). When the server supports it, follow hosted runs and direct Prover jobs together with the [jobs list](references/runs-api.md#follow-the-jobs-of-the-launching-key). Otherwise use the [per-run readers](references/runs-api.md#follow-each-hosted-run). Follow direct Prover jobs in the foreground only. For hosted runs, a [background poller](references/runs-api.md#background-monitoring) can take over when the client confirms it will resume this session; otherwise poll in bounded foreground calls. Keep monitoring outstanding items after each update.
