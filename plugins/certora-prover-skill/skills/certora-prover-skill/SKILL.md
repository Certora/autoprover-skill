---
name: certora-prover-skill
description: Turn English properties into CVL or CVLR rules for Solidity or Solana, fix rules, prove specific claims, run existing Certora configurations or resume direct Prover jobs. Use for one or more supplied properties or local property suggestions. Skip reviews of CVLR harnesses, specs or code and questions that only ask about counterexamples, timeouts or vacuity. Skip whole-system verification and hosted services.
license: GPL-3.0-only
metadata:
  version: "0.2.2"
  author: certora
---

# Certora Prover

## Choose the scope

Use this skill for specific Solidity or Solana properties, including several supplied claims or a claim spanning contracts. Keep the requested scope. If it is unclear whether the user wants a review, a rule or full verification, ask before starting.

- **Explanation or review only.** Answer directly using the supplied evidence. Explaining a counterexample, timeout or vacuity, reviewing a CVLR harness or spec, and ordinary code or PR reviews need no Certora skill. Stop here. A timeout alone never requests Timeout Resolver.
- **Hosted operations.** Delegate explicit hosted requests and combined tracking of hosted and direct jobs to `certora-api-interface`. If asked to write a rule and then evaluate it through a hosted service, draft and review it here first. Delegate only the hosted step. Never substitute a direct proof or local workflow for a hosted request without the user's agreement.
- **Whole system or discover and prove properties.** For end-to-end verification without a hosted requirement, load `certora-autoprover` in the same session, even if the user also names a particular rule. Pass along the revision, production targets, design documents and requested properties, including cross-target claims. Report coverage gaps. For an isolated Soroban rule, explain the guided skill's scope and ask before expanding to whole-contract verification.

If a required skill is missing, give its installation name with the `@certora-skills` suffix and show how to invoke it for the original target and scope.

## Guided requests

**Submit only when the user asks for a proof or execution.** A request to suggest, write or fix a rule alone ends with the local work. Skip cloud setup, credentials and submissions. State what was checked and what remains unproved.

| Request | Route |
|---|---|
| “Suggest properties locally” | Draft candidates from the design, production entry points, state transitions and authority boundaries. Stop at the list. |
| “Write this English property as CVL” or “Fix my CVLR rule” | Write or edit the requested rule, preserve the claim and review the result. Stop before submission. |
| “Prove that only the owner can withdraw” | Author and review the specific rule and run the direct proof below. |
| “Run my existing Certora configuration” | Reuse the requested configuration and rules. Report each verdict. |
| “Resume my direct Prover job” | Recover its job ID or report link. Follow the existing job without submitting a new one. |

**Automatically monitor pending Prover jobs in scope.** Follow accepted jobs in the foreground through their verdict or a concrete monitoring blocker. Respect requests for a one-time check or a pause. When `certora-api-interface` is installed, give it the saved job IDs or the task's group ID for combined tracking through the launching key. If that skill is missing or cannot follow a job, use the [Solidity](references/solidity.md#follow-the-prover-jobs) or [Solana](references/solana.md#follow-the-prover-jobs) wait. Keep monitoring outstanding jobs after each update. Report phase changes and results, including the job link and checks you ran.

**If a requested proof needs a missing `CERTORAKEY`,** continue with the local work and explain once how to get one. Sign in at https://app.certora.com (a new account needs no credit card), create a key on its API Access page with "Use Certora Prover" ticked, and set it as `CERTORAKEY` in the agent's environment. Never ask for the key in the conversation. An earlier Certora Prover key of 32 or 40 hexadecimal characters still works for the Prover. Use it and recommend once that the user switch to a key from https://app.certora.com.

## From an English claim to a proof

1. **Define the claim.** Keep the user's words beside the rule. Identify who can call what, from which states, and what must hold on success or revert. Distinguish “every successful withdrawal pays the owner” from “the owner can withdraw.” The first can pass if every withdrawal reverts.
2. **Identify the production target.** Trace the real call path from deployment manifests, build settings, initialization and source at the selected revision. Separate enforced facts from assumptions about callers, roles, upgrades, tokens, oracles and external programs. When manifests disagree, ask which network and proxy or program ID the user means. Pin the observed block or slot for a live configuration. Clarify trust assumptions that change the claim, such as whether it covers today’s implementation or future upgrades. A repository revision alone establishes a source target. A deployment claim also needs evidence tying that build and configuration to the deployment.
3. **Write the smallest faithful rule.** Follow [Solidity and CVL](references/solidity.md) or [Solana and CVLR](references/solana.md). Use symbolic actors, amounts and admissible states. Check the observable production effect through the real entry point or a justified model of it. For “only the owner may withdraw,” let caller and owner differ. Assuming equality removes the case the user asked to check. Retain the runnable spec, harness and configuration with the project.
4. **Triple-check every user-supplied plain-English rule.** Spawn **three independent reviewer agents** for each request, covering every requested rule. Give each the original wording, revision, deployment evidence, draft rule, config, imports, summaries and harness. Have them inspect these directly before seeing each other's conclusions.
   - **Claim reviewer:** map each clause to a quantifier, precondition, call and assertion. Look for an execution the English forbids that the draft permits. Check units, rounding, actors and revert semantics.
   - **Production reviewer:** trace real deployment wiring, initial state and permissions to the modeled target. Check proxy storage, implementations and external calls on EVM, or instruction validation, signer/owner/PDA constraints and cross-program invocations on Solana. Cite discrepancies by file or deployment record.
   - **Proof reviewer:** inspect filters, assumed invariants, summaries, bounds and omitted state changes. Check that the relevant success and rejection paths are reachable and the assertion can distinguish correct from incorrect behavior. Identify any assumption that implies the conclusion.

   Each reviewer returns a verdict with evidence and outstanding questions. Resolve material objections against source or with the user. Have the reviewers recheck the affected evidence and final draft after a material change, including a fix prompted by the prover. A majority vote cannot establish a deployment fact. If independent agents are unavailable, disclose that and ask whether the user accepts a reduced review before treating it as complete.
5. **Run a requested direct proof.** Only for a direct proof or execution request, typecheck and launch the Prover with the reviewed inputs. Wait for the per-rule results.

## Act on each proof verdict

For each proof, inspect each requested rule and method instance as its evidence becomes available. A missing verdict or job error leaves the property unproved. Diagnose the job error separately. Apply fixes and rerun only within the requested proof scope. For a request just to execute a supplied configuration or recover results, report the evidence and propose any follow-up without modifying or resubmitting the job.

- **Pass.** Require an explicit passing verdict for the rule and its requested instances. Confirm the intended cases ran and the assertion was reachable. Investigate sanity or vacuity warnings, then report the scope, assumptions and Prover report link.
- **Timeout.** Inspect the timed-out instance and retry a justified rule split or a more tractable model that preserves the claim. Report any remaining timeout as unresolved with its Prover job link.
- **Failed assertion.** Investigate immediately. Compare the counterexample with the original claim and locate the first discrepancy in the CVL/CVLR rule, harness or production code at the verified revision. Check that the deployment allows the actors, starting state and calls in the trace. If the spec or model caused the discrepancy, correct it while preserving the claim, recheck the changed assumptions and rerun affected rules. If the evidence is inconclusive, identify the missing fact and ask the question that would settle it.
- **Confirmed production bug.** Notify the user as soon as the evidence supports it. Give the **description** (expected and observed behavior, affected code), **impact** (who or what is affected and under which conditions), **severity** (rating justified by impact and reachability), and **recommendation** (a concrete fix and the rule that should verify it). Link the failing Prover report and preserve the rule as regression evidence.

Deliver the spec or report the user asked for, the target revision and configuration, rule names, job links, actual verdicts and material assumptions. Distinguish a checked-out build from a confirmed deployment. If the user accepts a conditional proof, state its condition beside its verdict. On resume, reuse evidence only for matching source, spec, harness, summaries and configuration.

**Prover report links.** Prefer the authenticated report URL from the job or dashboard. If you have the owning organization slug and a legacy Prover link, format its final path segment as a UUID and use `https://app.certora.com/orgs/<org-slug>/jobs/<prover-job-uuid>/report`. Omit anonymous access tokens from reported links.
