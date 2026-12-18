# Handing a timed-out rule to the hosted Timeout Resolver

The Timeout Resolver is a hosted AutoProver agent. Given one prover run and one rule of that run, it searches for a pen-and-paper proof of the property and distills the lemmas the proof rests on. It instruments the source with inert hooks that encode those lemmas, discharges the lemmas in Lean, and runs the prover again. It returns patches for the source and the spec, the Lean file, and the evidence that the rule now verifies.

It is a hosted Certora run, so this flow does not call it: the `certora-api-interface` skill does (`SKILL.md`, *Hosted runs go through `certora-api-interface`*). That skill owns the access check, the estimate, the user's approval of the price, the launch, the monitoring, the result and the artifacts, and it describes the result document and the files a run returns. This page says when the flow asks for a run, what it hands over, and what it does with a resolution.

## When to ask for one

If the user disabled the resolver for this run, skip both goals and follow the manual limits in `flow.md` (*Timeout Resolver*). Resume monitoring any run already accepted.

- A rule ends `TIMEOUT` and the manual playbook in `prover-loop.md` did not fix it. Goal `resolve_timeout`.
- The user requests a split of a slow `VERIFIED` rule into lemma-backed pieces. Goal `modularize`.

Do not ask for one for `VIOLATED`, `SANITY_FAILED`, or `ERROR`. Those have their own rows in the playbook.

The orchestrator ranks and grants requests under `flow.md` (*Timeout Resolver*). The limit is 3 runs per skill run and one per rule, even if a rule times out again after integration.

## The request a generator hands back

A generator never asks `certora-api-interface` itself. It hands the orchestrator a resolver request, with:

- the rule name, and for a parametric rule the contract and method of the instance that timed out;
- the link `certoraRun` printed for the finished source job, with any anonymous key removed;
- the property the rule formalizes: its `id`, `description` and `sort` from `certora/properties/<slug>.property-suite.json`, unchanged. `certora/properties/<slug>.property_rules.json` maps the property to its rules;
- the goal.

Keep the original verdict while the request is open. The generator continues with its other rules.

## Asking for the run (the orchestrator, at the barrier)

Hand `certora-api-interface` each granted request, the protocol description from `certora/analysis/application.json` and the user's Phase 0 choices. Skip a zero allowance. Have that skill price each run and check it against the remaining overall and resolver USD limits. Stay within both when both apply. Without preapproval covering this service, ask for separate price approval or skip it when working unattended. Always honor required dashboard approvals.

Have that skill follow the accepted runs together in the foreground. Record each run ID in the unit's commentary and in `certora/logs/budget.md`. A run can take 30 minutes to several hours. In parallel mode start independent judges during this wait (`flow.md`, *The ping-pong loop*). Stage files under `certora/resolver/<ruleName>/` only. Leave the source and specs untouched until all runs and early judges finish.

If a request is skipped, explain why in the commentary and follow `flow.md` (*Timeout Resolver*) for the remaining manual attempts.

On resume, have that skill reconcile existing launch records before requesting anything new. Follow the saved run for the same source job and rule. Count each accepted run once and never request a second run for a rule, even if its source job changed.

## Reading the outcome

Read the result the skill retrieves. Only `resolved` indicates success at the service. The local verification still has to pass.

- **`resolved`** — keep the resolution staged until the barrier.
- **The resolver gave up, ran out of budget or left the rule unresolved.** Keep the original verdict. Read `proof.md` if available. It often names the lemma to try in a manual summary or split within the remaining budget. Follow `flow.md` (*Timeout Resolver*) and never weaken the property.
- **Invalid input or unusable workspace.** Report the reason and retain the original verdict. Correct a refused request once only if the service never accepted a run. Recheck the setting, limits and approval before resubmitting.

## Applying a resolution

Only the orchestrator applies staged resolutions, after generation, pending resolvers and early judging have finished. A patch can affect shared helpers or contracts used by previously accepted units.

1. Apply the patches the result names, in the directory it names as their base, as `certora-api-interface` describes for a resolution. The source patch touches helper contracts under `certora/` and sometimes the contracts in the scene. The spec patch adds a CVL summary for each hook and adjusts the rule. Read both before you apply them. A patch the result does not name is not on disk.
2. Copy the Lean file to `certora/lean/<ruleName>_lemmas.lean` and keep it with the spec. It is the certificate for the lemmas the hooks assume.
3. Once all changes are in place, follow *The ping-pong loop* in `flow.md`. Typecheck, re-run every part of each affected unit and re-judge it, including previously accepted units. The resolver's own run cannot establish that the integrated changes verify.
4. In the commentary file, record the resolver run id and the link of the resolver's final prover run. Record each hook with its inertness argument from the result, and the Lean file. In the report, these hooks are trust assumptions discharged in Lean, and the reviewer needs to see them.
