---
name: certora-prover-skill
description: Guide an interactive Certora proof for Solidity or Solana. Refine a property, review its CVL or CVLR rule and check it with the direct Certora Prover.
license: GPL-3.0-only
disable-model-invocation: true
metadata:
  version: "0.3.0"
  author: certora
---

# Certora Prover

## System-wide proofs

For an end-to-end proof of a protocol or system, load `certora-autoprover` and continue in the same session. It covers Solidity contracts, Solana programs and Soroban contracts, and picks its flow from the target. Pass along the target revision, production targets, design documents and requested properties. Include any claims spanning targets and report coverage gaps.

If needed, install `certora-autoprover@certora-skills`, and invoke it the way your agent invokes a skill.

## Guided requests

| Request | Route |
|---|---|
| “Review this code” or “Review this PR” | Review the requested checkout or diff and report findings with source evidence. For a hosted AI Auditor review, use `certora-api-interface`. |
| “Suggest properties” | Draft candidates from the design, production entry points, state transitions and authority boundaries. Work through [property design](references/property-design.md) for the shapes that found bugs in past audits and the catalogue for the protocol type. |
| “Write and prove this rule” | Author the exact CVL or CVLR rule and follow the proof procedure below. |
| “Check my existing specs” | Use the chain’s Prover workflow for the supplied specs and configuration. Report the verdict of each requested rule. |
| “Resume this Prover job” | Recover its job ID or report link and continue monitoring the existing job. |

**Automatically monitor every pending Prover job in the task.** Start or resume monitoring for accepted and existing jobs as soon as you have their link or ID, in the foreground. Keep following each job through its verdict or a concrete monitoring blocker. When the `certora-api-interface` skill is installed, have it follow them together through the jobs of the launching key: give it the saved job IDs or the task's group ID. Otherwise, and for a job that skill reports it cannot follow, use the [Solidity](references/solidity.md#follow-the-prover-jobs) or [Solana](references/solana.md#follow-the-prover-jobs) wait. A missing `certora-api-interface` is not a blocker. Keep monitoring the outstanding jobs after each update. Report phase changes and results, including the job link and the checks you ran.

**A missing `CERTORAKEY` does not stop the work.** Define the claim and write the rule first: only a submission to the prover needs the key. Tell the user once how to get one: sign in at https://app.certora.com (a new account needs no credit card), create a key on its API Access page with "Use Certora Prover" ticked, and set it as `CERTORAKEY` in the environment your agent runs in. Never ask for the key in the conversation. A key of 32 or 40 hexadecimal characters is a key of the earlier Certora Prover account: it runs the prover, so use it, and recommend once that the user switch to a key from https://app.certora.com.

## From an English claim to a proof

1. **Define the claim.** Keep the user's words beside the rule. Identify who can call what, from which states, and what must hold on success or revert. Distinguish “every successful withdrawal pays the owner” from “the owner can withdraw.” The first can pass if every withdrawal reverts. Use [property design](references/property-design.md) to choose the property's shape, the adversary it allows and its companions: a witness that the success path is reachable, and strict and relaxed variants of any bound.
2. **Identify the production target.** Trace the real call path from deployment manifests, build settings, initialization and source at the selected revision. Separate enforced facts from assumptions about callers, roles, upgrades, tokens, oracles and external programs. When manifests disagree, ask which network and proxy or program ID the user means. Pin the observed block or slot for a live configuration. Clarify trust assumptions that change the claim, such as whether it covers today’s implementation or future upgrades. A repository revision alone establishes a source target. A deployment claim also needs evidence tying that build and configuration to the deployment.
3. **Write the smallest faithful rule.** Follow [Solidity and CVL](references/solidity.md) or [Solana and CVLR](references/solana.md), and the technique references they link to. Use symbolic actors, amounts and admissible states. Check the observable production effect through the real entry point or a justified model of it. For “only the owner may withdraw,” let caller and owner differ. Assuming equality removes the case the user asked to check. Retain the runnable spec, harness and configuration with the project.
4. **Triple-check every user-supplied plain-English rule.** Spawn **three independent reviewer agents** for each request, covering every requested rule. Give each the original wording, revision, deployment evidence, draft rule, config, imports, summaries and harness. Have them inspect these directly before seeing each other's conclusions.
   - **Claim reviewer:** map each clause to a quantifier, precondition, call and assertion. Look for an execution the English forbids that the draft permits. Check units, rounding, actors and revert semantics.
   - **Production reviewer:** trace real deployment wiring, initial state and permissions to the modeled target. Check proxy storage, implementations and external calls on EVM, or instruction validation, signer/owner/PDA constraints and cross-program invocations on Solana. Cite discrepancies by file or deployment record.
   - **Proof reviewer:** inspect filters, assumed invariants, summaries, bounds and omitted state changes. Check that the relevant success and rejection paths are reachable and the assertion can distinguish correct from incorrect behavior. Identify any assumption that implies the conclusion. Work through the spec lint and the assumption ledger in [spec validation](references/spec-validation.md).

   Each reviewer returns a verdict with evidence and outstanding questions. Resolve material objections against source or with the user. Have the reviewers recheck the affected evidence and final draft after a material change, including a fix prompted by the prover. A majority vote cannot establish a deployment fact. If independent agents are unavailable, disclose that and ask whether the user accepts a reduced review before treating it as complete.
5. **Run the proof.** Typecheck, then launch the prover with the reviewed inputs unless the user requested a draft only. Wait for the per-rule results.

## Act on each proof verdict

For each proof, inspect each requested rule and method instance as its evidence becomes available. A missing verdict or job error leaves the property unproved. Diagnose the job error separately.

- **Pass.** Require an explicit passing verdict for the rule and its requested instances. Confirm the intended cases ran and the assertion was reachable. Investigate sanity or vacuity warnings as [spec validation](references/spec-validation.md#vacuity) describes, then report the scope, assumptions and Prover report link.
- **Timeout.** Inspect the timed-out instance and retry a justified rule split or a more tractable model that preserves the claim. Follow the [timeout playbook](references/cvl-config-and-timeouts.md#timeout-playbook) for CVL or the [tractability steps](references/solana-techniques.md#tractability) for CVLR. Report any remaining timeout as unresolved with its Prover job link.
- **Failed assertion.** Investigate immediately. Compare the counterexample with the original claim and locate the first discrepancy in the CVL/CVLR rule, harness or production code at the verified revision. Check that the deployment allows the actors, starting state and calls in the trace. If the spec or model caused the discrepancy, correct it while preserving the claim, recheck the changed assumptions and rerun affected rules. If the evidence is inconclusive, identify the missing fact and ask the question that would settle it.
- **Confirmed production bug.** Notify the user as soon as the evidence supports it. Give the **description** (expected and observed behavior, affected code), **impact** (who or what is affected and under which conditions), **severity** (rating justified by impact and reachability), and **recommendation** (a concrete fix and the rule that should verify it). Link the failing Prover report and preserve the rule as regression evidence.

Deliver the spec or report the user asked for, the target revision and configuration, rule names, job links, actual verdicts and material assumptions. Distinguish a checked-out build from a confirmed deployment. If the user accepts a conditional proof, state its condition beside its verdict. On resume, reuse evidence only for matching source, spec, harness, summaries and configuration.

**Prover report links.** Prefer the authenticated report URL from the job or dashboard. If you have the owning organization slug and a legacy Prover link, format its final path segment as a UUID and use `https://app.certora.com/orgs/<org-slug>/jobs/<prover-job-uuid>/report`. Omit anonymous access tokens from reported links.

## References

Read the chain reference before writing a rule. Read the others when the step that needs them comes. They distil the methods of 76 past Certora formal-verification audits.

| Reference | Read it when you |
|---|---|
| [solidity.md](references/solidity.md), [solana.md](references/solana.md) | set up the project, write the rule, submit it and follow the job |
| [property-design.md](references/property-design.md) | turn a claim into a property, suggest properties, or choose its companions |
| [cvl-patterns.md](references/cvl-patterns.md) | write a CVL rule, invariant, ghost or hook |
| [cvl-modeling.md](references/cvl-modeling.md) | build the scene, choose summaries, model tokens, oracles, callbacks or crypto, write a harness or munge code |
| [cvl-config-and-timeouts.md](references/cvl-config-and-timeouts.md) | write or tune a conf, or a CVL rule times out |
| [solana-techniques.md](references/solana-techniques.md) | write a CVLR rule, its harness and models, or a CVLR rule times out |
| [spec-validation.md](references/spec-validation.md) | review a rule, read a verdict, check vacuity, run mutations, or report results |
