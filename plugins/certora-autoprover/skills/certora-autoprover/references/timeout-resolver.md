# Resolving a timeout with the hosted Timeout Resolver

The Timeout Resolver is a hosted AutoProver agent that works on one rule from an existing Prover job. It searches for a pen-and-paper proof of the property and distills the lemmas the proof rests on. It instruments the source with inert hooks that encode those lemmas, discharges the lemmas in Lean, and runs the prover again. It returns patches for the source and the spec, the Lean file, and the evidence that the rule now verifies.

Follow the [shared Timeout Resolver procedure](runs-api.md#timeout-resolver) for the service and its pricing.

Use it in two cases:

- A rule ends `TIMEOUT` and the [manual playbook](prover-loop.md#keep-each-run-under-about-30-minutes) did not fix it. Use goal `resolve_timeout` when the deployed operation exposes it.
- A rule is `VERIFIED` but takes long enough that a split into lemma-backed pieces is useful. Use goal `modularize` when the user requests it and the deployed operation exposes it.

Follow the [prover loop](prover-loop.md#reading-results) for other verdicts.

## What it needs

- An [organization API key](runs-api.md) that can launch and read runs and fetch artifacts. A missing artifact scope blocks the integration, so check it before pricing the request.
- The source job link from `certoraRun`. Use the app report link in the same API environment, or the legacy Prover link with its anonymous key removed. The job must belong to a member of the key's organization and be accessible to the key.
- The mapping from rule name to property in `certora/properties/<slug>.property_rules.json`, plus the exact property title, description and sort from `certora/properties/<slug>.property-suite.json`.

## Launch and resume

Build the request from the job, rule and property. Use the deployed schema to choose supported optional fields such as the contract and method for a single rule instance, a time budget, and the application description from `certora/analysis/application.json`.

Launch and recover the same attempt through [estimate and launch](runs-api.md#estimate-and-launch). Obtain [separate price approval](runs-api.md#price-approval) for the resolver even if the Prover job was already approved. If price or authorization is unavailable, or the user declines, return to the manual playbook.

In `certora/resolver/keys.json`, save the exact request, approval record and quote ID or durable idempotency key under the component, rule and source job. Record the accepted resolver run ID in the component commentary and resume it from the saved ID. [Monitor the run](runs-api.md#follow-each-hosted-run) and collect its result. A successful Runs API status means the service finished. Check the result for the rule verdict.

## Reading the result

The result document has schema version `1`. Its `result.data` holds `operation`, `status`, `message`, `run`, `products`, `outcome`, `compiler_output` and `error`. Read their values. An unreached value can be null, with an empty list for patches.

Take these from `result.data`:

- `status` is one of `resolved`, `gave_up`, `unresolved`, `invalid_input`, `dependency_error`, `budget_exhausted`, `cancelled`, `failed`. Only `resolved` means the rule verifies. The last two do not reach this route. The run's own status reports them.
- `message` says why the run ended the way it did.
- `products` names the files the run wrote, as `proof`, `patches` (a list of names) and `lean_file`.
- `run.patch_base.run_dir` names the directory the patches apply in.
- `outcome` is present for `resolved` and `gave_up`. A `resolved` outcome carries `executive_summary` and `why_sound`. Its `prover` record holds the status of every path of the rule, and the final run link in `outcome.prover.link`. Its `lean` record holds the Lean verdict.

[Stage the available artifacts](runs-api.md#integrate-and-validate-in-the-checkout) under `certora/resolver/<ruleName>/` and match them against `products`. If a finished run's result is unavailable, check for a proof artifact as diagnostic evidence and report the resolution as unverified.

The directory then holds the files `products` names:

- `proof.md`. The informal proof the lemmas came from. Present whenever the proof search completed, whatever the status.
- `source.patch` and `spec.patch`. Unified diffs against the sources the run was submitted with. A side that did not change gets no patch, so `products.patches` names one of the two, both, or neither.
- `<ruleName>_lemmas.lean`. The Lean development that discharges the lemmas. `products.lean_file` is null on a run that reached no Lean proof.

For `gave_up`, `unresolved`, or `budget_exhausted`, the rule still times out. Read `proof.md`. The proof often names the lemma that the prover cannot see, and that is a good starting point for a manual summary or a split. Then continue with the manual playbook. Do not weaken the property.

For `invalid_input`, read `message` to identify the mismatched job link, rule or instance. For `dependency_error`, inspect `compiler_output` if present. Report the reason and continue with the manual playbook.

## Applying a resolution

The orchestrator reviews and applies a resolution at the [round barrier](../solidity.md#the-ping-pong-loop). Generators hand back the staged files so sibling proofs keep a stable checkout.

1. Apply the patches that `products.patches` names, inside the directory `run.patch_base.run_dir` names, relative to the project root. `.` means the project root itself. A patch the list does not name is not on disk, so do not run `git apply` on it.

   ```bash
   git apply -p1 --directory=<run_dir> certora/resolver/<ruleName>/source.patch
   git apply -p1 --directory=<run_dir> certora/resolver/<ruleName>/spec.patch
   ```

   The source patch touches helper contracts under `certora/` and sometimes the contracts in the scene. The spec patch adds a CVL summary for each hook and adjusts the rule. Read both before you apply them.
2. Copy the Lean file to `certora/lean/<ruleName>_lemmas.lean` and keep it with the spec. It is the certificate for the lemmas the hooks assume.
3. Typecheck, then run the full prover run (every part) as usual. The completion gate does not change: the resolver's own final run is evidence, not a substitute for your run.
4. In the commentary file, record the resolver run id and the final run link from `outcome.prover.link`. Record each hook with its inertness argument from `why_sound`, and the Lean file. In the report, these hooks are trust assumptions discharged in Lean, and the reviewer needs to see them.

Keep one resolver attempt per rule in the workflow. If a rule still times out after applying a resolution, report it as unresolved and return to the manual playbook.
