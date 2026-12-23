---
name: certora-api-interface
description: Use the Certora SaaS Runs API to estimate, launch, monitor and cancel hosted runs (AI Auditor, Certora AutoProver, AutoFuzzer, hosted PropGen, Timeout Resolver), retrieve reports and artifacts, or commit generated files to a pull request. Use this whenever the user asks to estimate, launch, check, resume, or cancel a hosted AI Auditor full/diff/finding-validation review, AutoFuzzer run, hosted Certora AutoProver run (including Solidity evaluation, Solana property generation or Soroban verification), or Timeout Resolver run, follow Certora jobs via GET /v2/jobs or /v2/runs, download run artifacts, or commit generated files to a PR. Also use it to sign the agent in to Certora (a browser approval that stores an organization API key, so the user never pastes one) whenever a Certora skill has no working key.
license: GPL-3.0-only
metadata:
  version: "0.2.0"
  author: certora
---

# Certora API Interface

To get a key, [sign the agent in](references/sign-in.md): the user opens a link, checks a code and approves in the browser, and the key is stored for this machine. Do it when no key applies, when the stored key has expired, or when a key is refused with `401 invalid_api_key`. Never ask for a key in the conversation. When another Certora skill asks for a sign-in, do it, then hand back.

Use the [Runs API guide](references/runs-api.md#choose-the-action) for operations on Certora's hosted engines. For an existing run, use its ID, link or saved launch record.

**Automatically monitor all pending work in the task.** Start or resume monitoring for accepted and existing jobs, results still being published, and quotes awaiting approval. Keep following each item through its outcome or a concrete monitoring blocker, unless the user requested a one-time check or paused monitoring, or a [calling workflow deferred it](references/runs-api.md#follow-each-hosted-run). When the server supports it, follow hosted runs and direct Prover jobs together with the [jobs list](references/runs-api.md#follow-the-jobs-of-the-launching-key). Otherwise use the [per-run readers](references/runs-api.md#follow-each-hosted-run). Follow direct Prover jobs in the foreground only. For hosted runs, a [background poller](references/runs-api.md#background-monitoring) can take over when the client confirms it will resume this session; otherwise poll in bounded foreground calls. Keep monitoring outstanding items after each update.

For new work, [select a supported operation](references/runs-api.md#choose-the-engine) and show the estimate for the exact request. An estimate-only request ends at the estimate. Check [price approval](references/runs-api.md#price-approval) before each launch. A user's [preapproved budget](references/runs-api.md#preapproved-budgets) can cover multiple PropGen and Timeout Resolver requests for the same task. Always honor required dashboard approvals.

For a timed-out rule, read the [Timeout Resolver workflow](references/timeout-resolver.md) to identify the inputs and interpret the outputs. For a request to prove a whole system, use the [end-to-end workflow](references/runs-api.md#choose-the-action), `certora-autoprover`. For a request to write a rule from a specific claim, use `certora-prover-skill`.
