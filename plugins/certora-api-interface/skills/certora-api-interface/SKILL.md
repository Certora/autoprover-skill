---
name: certora-api-interface
description: Use the Certora SaaS Runs API to estimate, launch, monitor and cancel hosted runs, retrieve reports and artifacts, or deliver generated files to a pull request.
license: GPL-3.0-only
metadata:
  version: "0.1.1"
  author: certora
---

# Certora API Interface

Use the [Runs API guide](references/runs-api.md#choose-the-action) for operations on Certora's hosted engines. For an existing run, use its ID, link or saved launch record. To discover work for the current key or follow several jobs together, use the [monitoring snapshot](references/runs-api.md#monitor-work-for-the-launching-key) when available. Follow the [monitoring procedure](references/runs-api.md#follow-each-hosted-run) through result retrieval unless the user requested a one-time check or paused monitoring.

For new work, [select a supported operation](references/runs-api.md#choose-the-engine) and show the estimate for the exact request. An estimate-only request ends at the estimate. Wait for explicit approval of the price before launching any engine, including PropGen and Timeout Resolver. [Estimate, approval and launch](references/runs-api.md#estimate-and-launch)

For a timed-out rule, read the [Timeout Resolver workflow](references/timeout-resolver.md) to identify the inputs and interpret the outputs. For a request to prove a whole system, select the [end-to-end workflow for the target](references/runs-api.md#choose-the-action). For a request to write a rule from a specific claim, use `certora-prover-skill`.
