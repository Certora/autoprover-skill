# Using the hosted property generator (Solana)

The hosted property generator is AutoProver's own property formulation, run as a service. Given a repository, a commit and a Solana program, it analyzes the program, groups its instructions into components, formulates invariants, safety properties and attack vectors, reviews them, and ranks them across the program. It writes no rules and runs no prover jobs.

It is a hosted Certora run, so this flow does not call it: the `certora-api-interface` skill does (`SKILL.md`, *Hosted runs go through `certora-api-interface`*). That skill owns the access check, the estimate, the user's approval of the price, the launch, the monitoring and the result. This page says when the flow asks for a run, what it hands over, and what it does with the property set.

When the project qualifies, the generator is the first round of Phase 4's properties. When it cannot run, Phase 4 drafts every round locally. Neither path blocks the flow.

## When the project qualifies

The service clones the project from GitHub, so it sees a commit, not your working tree. Ask for a run only when all of these hold:

- The `certora-api-interface` skill is installed.
- The project root is inside a git repository whose `origin` remote is on `github.com`.
- `git status --porcelain` lists no change to a `.rs` file, a `Cargo.toml` or a `Cargo.lock` of the workspace. Changes elsewhere do not matter.

Check this before Phase 3: `certora-cvlr setup` edits the program's crate, and those edits are not what the service would see anyway. Whether GitHub has the commit of `git rev-parse HEAD`, and whether the service can read it, is for the estimate to say.

## Asking for the run (Phase 1)

Ask right after Phase 1, so the run overlaps Phases 2 and 3. Hand `certora-api-interface` this request: a Solana property generation run for the program, with

- the repository (`origin`) and the full commit of `git rev-parse HEAD`;
- the program, as the path of its crate's root source file relative to the repository root, which is not always the project root (`programs/vault/src/lib.rs`). Omit the program name so the service reads it from the crate's `Cargo.toml`, or pass the crate's Rust identifier (underscores, not a hyphenated Cargo package name) only when the user explicitly named one;
- the design document Phase 1 found, when it is committed at that commit as a Markdown or PDF file;
- the user's statement of which parties the deployment trusts, when there is one: its repository path when it is committed at that commit, or else its text as the inline threat model.

Give that skill the user's Phase 0 choices. It shows the estimate and checks whether the user's approval covers this launch, including the remaining overall and PropGen budgets. A zero allowance skips hosted generation. Unless the user changes a limit, an estimate outside it stays unsubmitted.

- For a key that can launch directly, proceed without another prompt when covered. Otherwise ask once here in an interactive session. Once approved, launch and continue Phases 2 and 3 while it runs. Do not wait for the run here: tell that skill to defer its monitoring to Phase 4. It keeps the record of the launch.
- If member approval is required on the dashboard, always give the user the price and link, even with preapproval. Defer that wait too. Phases 2 and 3 go on. When Phase 4 starts, have that skill check once: if approved and still within the user's limits, launch and follow it to the end. Otherwise draft locally and retire the unlaunched request so later approval cannot trigger it.
- When working unattended, skip an uncovered launch and say why. Never pause for a price decision.
- When the user declines, Phase 4 drafts locally.
- When the estimate or the launch says the Solana engine or its property generation mode is not available, draft locally. Never retry in another environment or mode.

Write the id of the accepted run to `certora/propgen/run.json`, as `{"run_id": "<id>"}`. The launch and monitoring state is `certora-api-interface`'s own, in the files it keeps. **One hosted generation per skill run**: on a resume, hand that skill the recorded run id to follow, never ask for a second run. On a resume that finds no `run.json`, first have that skill look in its own launch records for a Solana property generation of this repository, commit and program, and follow the run it finds: a launch can have been accepted just before the session ended.

## When something blocks it

A failed check above, and a refusal the estimate or the launch reports, each name a cause the user can usually fix: install `certora-api-interface`, commit and push the changes to the crate, push the commit, use a key with the access that skill asks for, install the organization's Certora GitHub app on the repository, or top up the balance. Tell the user which one it is, and what would fix it. Then ask whether they want to fix it before you continue. When they have, check again and ask for the run again. When they decline, or the request said to work without asking, draft the properties locally and continue. Do not push, commit or stash yourself.

## Getting the property set (Phase 4)

When Phase 4 starts, have `certora-api-interface` follow the run to its end, in the foreground, and retrieve the result. Phases 2 and 3 usually cover most of the wait. Have `certora-api-interface` confirm that the result is a Solana property generation run for the program you asked about; anything else is a run that ended without a property set.

A run that fails, is cancelled, or ends without a property set leaves Phase 4 to draft locally. Quote the failure that skill reports. Do not ask for a second run. If the user said, in any wording, not to draft the properties locally, that also covers a run that fails after launch: write the failure where the user asked, or tell them, and stop. Do not draft. The same holds for every local-drafting fallback on this page: it applies only when the user has not ruled out local drafting.

Save the property set of the result to `certora/propgen/property_set.json`. What this flow reads from it is the list of components, each with a `name` and its `properties`, and for each property its `title`, `sort`, `description` and `rank`. `rank` orders the properties across the whole program by importance, `1` first. It is `null` when the run did not rank them. A property names no handlers: the description names the instructions it is about.

When the run has settled, add what it charged, as that skill reports it, to `certora/propgen/run.json` (`"charged_usd"`). Phase 7 reports the run id and the charge from that file.

## Using it in Phase 4

The generator's components are its own. Phases 4-6 work on the Phase 2 modules, so assign each generated property to the module whose handlers and account types it is about. A property that spans two modules goes to the one it constrains, the same choice you make for a property you draft. Copy `title`, `sort` and `description` verbatim, and set `handlers` to the instruction handlers, by their Rust names, that the description names or that the property is about when it names none, read from the source. Never reword a generated property to make it easier to prove; if one is out of scope by Phase 4's hard rules (log messages and events, "cannot panic", off-chain events, what the type system already guarantees), drop it and record why.

Then run one round of your own per module, working `references/property-classes.md` against the generated list as the record of what was considered, and add what it missed. The shared invariants batch (`invariant_rules`) is still yours: those invariants exist to rule out impossible starting states, which is not what the generator formulates. When a generated `invariant`-sort property is one other rules need to assume, move it to the shared batch as Phase 4 says, verbatim.

When Phase 4 merges program-wide claims into `protocol`, a generated property is never reworded into a merged one. When a generated property and one you drafted state the same claim, keep the generated one and drop yours. When two generated properties state the same claim, keep the one with the smaller rank number, and drop the other as a duplicate of it.

Record the provenance in `certora/propgen/assignment.json`, one entry per generated property, with `module` set to the target module (a Phase 2 module, or `invariant_rules` or `protocol` when moved there). Assign a dropped property to a module too, and set `dropped` to the reason:

```json
[{"title": "<title>", "rank": 1, "generator_component": "<its component>", "module": "<target module>", "dropped": null}]
```

Write every kept generated property into its module's `certora/properties/<module>.properties.json` with `"source": "property_generator"` and its `rank`; a property you drafted carries `"source": "added"` and `"rank": null`. The drop reasons stay in `assignment.json`. Phase 6 weights its budget by rank (`references/generate-judge-loop.md`, *Prover budget*): when the budget is short, spend it on the properties with the smallest rank numbers first. Phase 7 states which properties came from the generator and which from the local round.
