# The generate and judge loop (Phase 6)

Your flow's Phase 6 gives the steps of a round, the generator's procedure and the judge's inputs for its target. This page holds the rules those steps obey across targets.

Three terms. A **unit** is what one generator writes and one judge reviews. In the Solidity flow it is a component, an invariant unit or the `summary-soundness` unit, each with a spec and a conf. In the Solana and Soroban flows it is a component's rule module, and in Phase 5 the shared invariants' module, `invariant_rules`, which goes through the same procedure first. A **full run** checks every rule of a unit: every part of its spec in the Solidity flow, a `prove` with no `--rule` in the Solana and Soroban flows. A **job** is one cloud prover job.

## Roles and modes

You are the **orchestrator**: generation and judging are separate passes, and a unit is never judged inside the pass that wrote it. How you execute those roles depends on what your agent can do:

- **Parallel mode**: your agent can spawn sub-agents that run with their own context and hand a result back. Spawn one generator per open unit and a separate judge for each finished unit. Follow the scheduling rules in the target flow. Assume a sub-agent cannot spawn sub-agents, so a generator must never try to spawn its own judge. This keeps authoring parallel *and* review adversarial, and it is the mode the flow is designed around. Use it whenever you have the primitive.
- **Sequential mode**: your agent has no sub-agent primitive. Run the identical loop one unit at a time, under the discipline in *Sequential mode* below, which reconstructs the generator/judge separation inside a single context. It is slower and its review is weaker, but no step is dropped: the judging pass and the prover gate both still run.

The loop, the artifacts, the round cap and the completion gate are identical in both modes; only how each pass is run differs.

**Cloud jobs in parallel mode.** A sub-agent that has submitted a job never ends its turn while that job runs. It waits in the foreground (`SKILL.md`, *Waiting for a job*) until the job has ended on the server, and then reads the result. You, the orchestrator, never report a sub-agent as idle or still waiting on the strength of its silence. Check the state of its job on the server first, as your flow says. If the job has ended, resume the sub-agent and tell it which job ended.

## Rules of a round

- **The brief carries the property, unchanged.** Give each generator its unit's property list verbatim, exactly as it is in the property file. Never restate or narrow a property in the brief; any modelling advice of your own is labelled as advice, and the property's own text decides what must be formalized.
- **Shared edits wait for the barrier.** Generators request them and the orchestrator applies them after generation, with no judges reading the files. A file with a single designated generator, such as a Solidity invariant file, follows its flow's ownership rules. The Solidity flow permits provisional judging of independent units while other generators or resolvers run. Wait for those judges before applying changes.
- **A clean run against source that has since changed is not evidence.** After a barrier change, re-run the full run of every unit the change reaches, units a judge already accepted included. A re-run that is not clean **reopens** the unit, with the change that broke it as its feedback.
- **A verdict is on disk before anyone acts on it.** Each judge writes accept or reject, with concrete feedback, to the unit's `judge-round<N>.md` file before any fix is applied.
- **A unit leaves the open set only through the completion gate** (below), in the round that met it. Everything else stays open and carries its judge feedback into the next generation. Regenerate and re-judge only the units still open.

## Sequential mode (no sub-agents)

Without a sub-agent primitive you play both roles yourself, one unit at a time. What has to be manufactured is the separation between authoring and reviewing.

1. Work the open units in a fixed order. For each, run the generator procedure to completion and write all of it to disk before starting the next unit.
2. Judge only once every open unit has been regenerated. That preserves the round boundary, so the barrier still falls between generation and judging.
3. Judge from the files, not from memory. Re-read the rules, the source, the property list and the recorded prover status as if someone else had written them. Take your flow's judge inputs as your entire brief. Write the verdict to the unit's `judge-round<N>.md` file, with a concrete finding or an explicit "no issue" for each point of the judge's checklist, **before** you apply a single fix. A verdict that is not on disk before the fix does not count, and an accept whose file does not address every point does not close the unit.
4. If your agent can start a second session against the same working tree (a fresh conversation, a separate process, a colleague's run), do the judging there. The review is only as adversarial as the context is fresh.

Say plainly to the user that you are in sequential mode, because self-review is its weak point: the context that chose a summary is the context least likely to reject it, so expect fewer rejections than a separate judge would produce, and treat a unit that closes on round 1 with suspicion. Two things keep the mode honest: the written verdict, and the prover half of the completion gate, which is unaffected by execution mode. Neither may be relaxed to make sequential mode faster.

## The generator

- Give each property its own rule or rules, formalized in the **"VERIFIED = good"** direction (`SKILL.md`, *Properties*).
- Write the strict property. A rule that permits a loss, a rounding error or any other tolerance must name the source of its bound: the design document, a comment in the code, or the property itself. With no such source, write the strict rule, and if you want to record the tolerance, put it in a separate rule. The judge rejects an unsourced tolerance.
- **Cover what a precondition leaves out.** A precondition narrows a rule when it excludes inputs or states the property covers: `assets > 0`, a bound on a fee or a loss, a flag that is not set. For each one, do one of these:
  - Write a **twin rule** for the excluded case: the zero input, the boundary, the extreme value, the paused state. Its expected outcome often differs, such as no revert, no change, or a specific revert. Tag it with the same property.
  - Give a reason tied to that case: it is unreachable, and an invariant or rule you cite proves that, or the property's text excludes it.

  "Realistic", "simplifies the proof" and "avoids a timeout" are not reasons. A rule split to avoid a timeout still needs a rule for every part it leaves out. A precondition that a trusted party has already applied a documented mitigation (an admin has set a cap to zero, a keeper has already settled) narrows the rule too: its twin is the case where they have not. Record each narrowing with its twin or reason where your flow records narrower proofs.
- Iterate until the full run is clean (every rule VERIFIED or marked expected-to-fail) or the principled fixes are exhausted. **A generator submits at most 8 prover runs per round.** A full run counts as 1, and so does a run of a few rules. A typecheck submits no job and does not count. Make the 8th run the final full run. Rounds 2 and 3 get 8 runs each.
- After 2 principled fixes, stop iterating. Leave any pending Solidity resolver request for the orchestrator. For a remaining failure, mark the rule expected-to-fail as a genuine issue when the counterexample demonstrates one, or as a prover limitation when principled fixes are exhausted. Justify any skip. Never weaken a rule until it passes.
- Hand over what your flow lists, then stop. Generation never reviews its own work in the same pass.

## The judge

A fresh adversarial reviewer: a separate sub-agent in parallel mode, a fresh-context review pass in sequential mode. It gets the property list from the property file, never the generator's brief, and the other inputs your flow lists. Its verdict is ACCEPT or REJECT, nothing else, with concrete feedback. A generator may rebut feedback on its next round, but only with hard evidence: a typecheck or compile error, a persistent counterexample, a job link, a docs citation. A rebuttal is not a get-out-of-jail-free card.

For every precondition in a rule that the property's text does not imply, the judge finds the twin rule or the case-specific reason (*The generator*, above), and reads the cited invariant or the property's text to check that reason. A precondition with neither leaves the property unformalized in the part it excludes: reject the rule, or accept it only with the property recorded as proved in a narrower form, never as proved in full. This holds for a precondition an earlier round's judge asked for.

## Round cap

If the judge keeps demanding a change that then makes the prover fail, or the reverse, a unit can ping-pong forever. Cap each unit at about 3 generate↔judge rounds without converging. At the cap, close it: keep the most defensible version, and either record the offending property as skipped with the conflict documented, or mark the rule expected-to-fail with the reason. Cloud runs are expensive: an unbounded cycle is a failure mode, not diligence. A unit the barrier reopened starts a fresh count, because its earlier rounds did converge. If it reaches the cap again, close it the same way, and say in the report what reopened it.

## Prover budget

A skill run has a fixed prover budget: by default **500 prover jobs and 5000 prover minutes**, set in Phase 0 and stored in `certora/logs/budget.json` for flows whose prover command accepts `--group-id` (Solidity and Solana). The Soroban flow does not take `--group-id` at its current pin, so it skips `budget.json` and `prover-cli` and enforces the per-unit limits directly (8 `prove` runs per round, 2 principled fixes, 2 timeouts, and the 3-round cap). Minutes are what the run costs: each job's runtime on the server, rounded up to whole minutes. Nothing stops a submission past the budget except you: never submit a job that does not fit what is left, and spread the budget so that every unit gets a fair share and no single hard property drains it.

Only cloud prover jobs count, and every one passes the group id in `budget.json`. A typecheck submits no job. The server lists the group's jobs with their runtimes, and `prover-cli --budget --budget-file certora/logs/budget.json` prints what is used, what is left, and the use per unit, taken from the first word of each job's message. Your flow gives the exact command and says which commands submit jobs.

A job that has not finished counts as 30 minutes, or its time so far if that is longer. With `--more-jobs <K>` the count also says whether `K` more jobs fit, at one job and 30 minutes each, and exits with code 3 when they do not. A job submitted moments ago may not be listed yet; the next count includes it.

Run it at these points and write the numbers, with what you decided from them, into `certora/logs/budget.md`:

1. **Before Phase 6**, at the points your flow names. If the earlier phases took more than a quarter of the budget, say so to the user before Phase 6.
2. **Before each round's generation.** Split what is left among the open units, keeping back a tenth for the barrier:
   - **Round 1:** spend at most half of what is left, so rounds 2 and 3 still have room.
   - **Later rounds:** spend what is left, less the barrier's tenth.
   - **Weighting:** weight each unit by its open properties, and by their rank when the property lists carry one. Give no unit less than one full run.
   - **The brief:** put each unit's allowance, in jobs and minutes, into its generator's brief.
3. **At the barrier, before finalizing verdicts.** Compare each unit's use with its allowance and say which overran and why. Then estimate the next round from this round's spend per unit.
   - **If it does not fit,** regenerate only the units where it buys the most: rejected for a fixable reason, or with high-ranked properties still unresolved.
   - **Close the others** on their latest full run under the round cap once all barrier changes are accounted for.
4. **Before Phase 7.** Write the final use per unit and in total. The report states it.

The generator works inside its allowance:

- **Check every submission.** Before each one, run the count with `--more-jobs <K>`, `<K>` the number of jobs the submission makes. Submit only if it fits, and if your unit's allowance covers those jobs at 30 minutes each. Keep enough of the allowance for the final full run.
- **Spend cheaply.** Iterate with one rule-filtered job that holds only the rules that failed or changed, and submit at most two full runs per round.
- **No single property drains the budget.** A property may use at most a quarter of its unit's allowance. A rule that has timed out twice is not tried by hand a third time: it is closed as expected-to-fail with the reason prover limitation, and what was tried, unless your flow gives it one more recourse first. A hard property is recorded and left; it is not chased.
- **When the allowance or the budget runs out,** stop submitting. Hand over the latest results, with every rule that has no verdict listed as not proven because of the budget, never as verified.

When what is left of the run no longer covers one more job, nobody submits again. Read the jobs still in flight, close each open unit using only evidence valid for its final inputs, and write the report. Record missing evidence as unproven.

## Completion (per unit)

Done means, for the version that round produced: (a) the judge accepted it, (b) a full run of that same version shows every rule VERIFIED or explicitly expected-to-fail, and (c) the mapping from properties to rules is total: every property mapped, or explicitly skipped with a justification the judge accepted. Your flow adds what its target needs on top. Skips and expected failures are first-class outcomes, recorded with reasons — attempt every property before skipping any.
