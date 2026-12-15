# Handing a timed-out rule to the hosted Timeout Resolver

The Timeout Resolver is a hosted AutoProver agent. Given one prover run and one rule of that run, it searches for a pen-and-paper proof of the property and distills the lemmas the proof rests on. It instruments the source with inert hooks that encode those lemmas, discharges the lemmas in Lean, and runs the prover again. It returns patches for the source and the spec, the Lean file, and the evidence that the rule now verifies.

It is a hosted Certora run, so this flow does not call it: the `certora-api-interface` skill does (`SKILL.md`, *Hosted runs go through `certora-api-interface`*). That skill owns the access check, the estimate, the user's approval of the price, the launch, the monitoring, the result and the artifacts, and it describes the result document and the files a run returns. This page says when the flow asks for a run, what it hands over, and what it does with a resolution.

## When to ask for one

- A rule ends `TIMEOUT` and the manual playbook in `prover-loop.md` did not fix it. Goal `resolve_timeout`.
- A rule is `VERIFIED` but its run takes long, and a split into lemma-backed pieces is worth the cost. Goal `modularize`.

Do not ask for one for `VIOLATED`, `SANITY_FAILED`, or `ERROR`. Those have their own rows in the playbook.

The orchestrator decides which requests are granted (`flow.md`, Phase 6 *Timeout Resolver*): at most 3 resolver runs per skill run, one per rule, for the rules that formalize the best-ranked properties or a property behind a suspected finding. If a rule times out again after a resolution, it gets no second run: what is left for it is in `flow.md` (*Timeout Resolver*, when the resolver does not help).

## The request a generator hands back

A generator never asks `certora-api-interface` itself. It hands the orchestrator a resolver request, with:

- the rule name, and for a parametric rule the contract and method of the instance that timed out;
- the link `certoraRun` printed for the run in which the rule timed out. In this flow you submitted that run yourself, so the key that follows it can read it;
- the property the rule formalizes: its `id`, `description` and `sort` from `certora/properties/<slug>.property-suite.json`, unchanged. `certora/properties/<slug>.property_rules.json` maps the property to its rules;
- the goal.

The rule stays a `TIMEOUT` while the request is open. The generator continues with its other rules.

## Asking for the run (the orchestrator, at the barrier)

Hand `certora-api-interface` each granted request, with the two or three sentences on the protocol from `certora/analysis/application.json` as the application description. That skill estimates each run and shows the user the price. **The price is the user's to approve**, separately from anything approved earlier in the run. When the request said to work without asking, a run is launched only if the request itself approved a price or a limit that covers the estimate.

Have that skill follow each launched run to its end, in the foreground, and stage the run's files under `certora/resolver/<ruleName>/`. A run takes between 30 minutes and a few hours. The barrier waits for it: a patch changes the source under every unit it reaches. Record the resolver run id in the commentary file of the rule's unit and in `certora/logs/budget.md`.

A request that is not granted, a missing `certora-api-interface`, a refused estimate or a price the user does not approve leaves the rule where `flow.md` says (*Timeout Resolver*, when the resolver does not help). Say which it was in the commentary.

On a resume, before you ask for a run, have that skill look in its own launch records for a resolver run of the same prover run and rule, and follow the run it finds.

## Reading the outcome

Only a result whose status is `resolved` means the rule verifies. A finished run is not that: read the status in the result that skill retrieves.

- **`resolved`**: apply the resolution, below.
- **The resolver gave up, ran out of its budget or left the rule unresolved**: the rule still times out. Read `proof.md` in the rule's directory. The proof often names the lemma that the prover cannot see, and that is a good starting point for a manual summary or a split. Then do what `flow.md` says (*Timeout Resolver*, when the resolver does not help). Do not weaken the property.
- **The input did not match the run, or the service got no usable workspace out of it**: report the reason that skill gives. A run the service refused for its input did not try the rule, so it is not the rule's one run: correct the run link, the rule, the contract or the method, and ask once more with the corrected input.

## Applying a resolution

A resolution is applied by the orchestrator, at the barrier, never by a generator: the source patch reaches scene contracts and shared helpers, so applying it inside the generation window changes the source underneath a parallel sibling and underneath a unit a judge has already accepted.

1. Apply the patches the result names, in the directory it names as their base, as `certora-api-interface` describes for a resolution. The source patch touches helper contracts under `certora/` and sometimes the contracts in the scene. The spec patch adds a CVL summary for each hook and adjusts the rule. Read both before you apply them. A patch the result does not name is not on disk.
2. Copy the Lean file to `certora/lean/<ruleName>_lemmas.lean` and keep it with the spec. It is the certificate for the lemmas the hooks assume.
3. Typecheck, then run the full prover run (every part) of every unit the patched files reach, invariant units and units a judge already accepted included (`flow.md`, *The ping-pong loop*). The completion gate does not change: the resolver's own final run is evidence, not a substitute for your run.
4. In the commentary file, record the resolver run id and the link of the resolver's final prover run. Record each hook with its inertness argument from the result, and the Lean file. In the report, these hooks are trust assumptions discharged in Lean, and the reviewer needs to see them.
