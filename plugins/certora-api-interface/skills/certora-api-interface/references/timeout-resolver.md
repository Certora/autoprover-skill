# Resolving a timeout with the hosted Timeout Resolver

The Timeout Resolver is a hosted AutoProver agent that works on one rule from an existing Prover job. It searches for a pen-and-paper proof of the property and distills the lemmas the proof rests on. It instruments the source with inert hooks that encode those lemmas, discharges the lemmas in Lean, and runs the prover again. It returns patches for the source and the spec, the Lean file, and the evidence that the rule now verifies.

Follow the [shared Timeout Resolver procedure](runs-api.md#timeout-resolver) for the service and its pricing.

Use it in two cases:

- The user requests a resolution for a rule ending `TIMEOUT`. Use goal `resolve_timeout` when the deployed operation exposes it.
- A rule is `VERIFIED` but takes long enough that a split into lemma-backed pieces is useful. Use goal `modularize` when the user requests it and the deployed operation exposes it.

## What it needs

- An [organization API key](runs-api.md) that can launch and read runs and fetch artifacts. A missing artifact scope blocks the integration, so check it before pricing the request.
- The source job link from `certoraRun`. Use the app report link in the same API environment, or the legacy Prover link with its anonymous key removed. The job must belong to a member of the key's organization and be accessible to the key.
- The exact property title, description and sort. Use the user’s supplied property, the source report, or the rule mapping and property suite when available.

## Launch and resume

Build the request from the job, rule and property. Use the deployed schema to choose supported optional fields such as the contract and method for a single rule instance, a time budget, and the application description from `certora/analysis/application.json` when present.

Launch and recover the same attempt through [estimate and launch](runs-api.md#estimate-and-launch). Check [price approval](runs-api.md#price-approval) for the resolver. A budget explicitly covering it can authorize the run. Approval for a proof alone cannot. Honor a disabled Resolver before pricing or launching any new work. If price or authorization is unavailable, or the user declines, leave the request unsubmitted.

Save the request without credentials, approval record and quote ID or durable idempotency key under the rule and source job. Save the accepted resolver run ID in that record and resume from it. [Monitor the run](runs-api.md#follow-each-hosted-run) and collect its result. A successful Runs API status means the service finished. Check the result for the rule verdict.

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

For `gave_up`, `unresolved`, or `budget_exhausted`, the rule still times out. Read `proof.md`. The proof often names the lemma that the prover cannot see, and that is a good starting point for a manual summary or a split. Present that suggestion with the unresolved verdict.

For `invalid_input`, read `message` to identify the mismatched job link, rule or instance. For `dependency_error`, inspect `compiler_output` if present. Report the reason and retain the original verdict.

## Applying a resolution

Apply changes only when the user requests integration. A workflow that asked for the run as one of its own steps, such as `certora-autoprover`, has that request: it applies the resolution at the point its procedure names. Review the patch base, models and assumptions first. Coordinate changes to the checkout with any verification work still using that revision.

1. Apply the patches that `products.patches` names, inside the directory `run.patch_base.run_dir` names, relative to the project root. `.` means the project root itself. A patch the list does not name is not on disk, so do not run `git apply` on it.

   ```bash
   git apply -p1 --directory=<run_dir> certora/resolver/<ruleName>/source.patch
   git apply -p1 --directory=<run_dir> certora/resolver/<ruleName>/spec.patch
   ```

   The source patch touches helper contracts under `certora/` and sometimes the contracts in the scene. The spec patch adds a CVL summary for each hook and adjusts the rule. Read both before you apply them.
2. Copy the Lean file to `certora/lean/<ruleName>_lemmas.lean` and keep it with the spec. It is the certificate for the lemmas the hooks assume.
3. Typecheck, then rerun the affected Prover job locally (or through hosted `evaluate` once committed) to confirm the patched checkout verifies: the resolver's own final run is evidence, not a substitute for verifying the integrated files.
4. Record the resolver run ID, the final run link from `outcome.prover.link`, each hook with its inertness argument from `why_sound`, and the Lean file path in the verification report (and in the project's commentary file if one exists). These hooks are trust assumptions discharged in Lean, and reviewers need to see them.

Keep one resolver attempt per rule in the workflow. If a rule still times out after applying a resolution, report it as unresolved.
