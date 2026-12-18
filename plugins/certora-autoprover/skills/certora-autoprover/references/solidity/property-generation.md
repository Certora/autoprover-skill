# Using the hosted property generator

The hosted property generator is AutoProver's own property formulation, run as a service. Given a repository, a commit and a main contract, it analyzes the contract, groups it into components, formulates invariants, safety properties and attack vectors, reviews them, and ranks them across the contract. It writes no specs and runs no prover jobs.

It is a hosted Certora run, so this flow does not call it: the `certora-api-interface` skill does (`SKILL.md`, *Hosted runs go through `certora-api-interface`*). That skill owns the access check, the estimate, the user's approval of the price, the launch, the monitoring and the result. This page says when the flow asks for a run, what it hands over, and what it does with the property set.

When the project qualifies, the generator is the default source of Phase 4's properties in full mode, and a precision aid for sharpening user-specified properties in targeted-property mode. When it cannot run, Phase 4 drafts or refines the properties locally. Neither path blocks the flow.

## When the project qualifies

If the user requested local drafting or set a zero allowance for PropGen, skip automatic generation and draft locally. Check the following before asking for any estimate, including one requested separately. The service clones the project from GitHub and sees only the committed files.

- The `certora-api-interface` skill is installed.
- The project root is inside a git repository whose `origin` remote is on `github.com`.
- The main contract exists at the requested commit and is a concrete Solidity contract. Confirm the repository-relative path and declaration from the source. If several targets match, ask which to use. Explain an incompatible target and skip hosted generation.
- The checkout matches the requested revision and has no uncommitted Solidity changes, including untracked sources. Use `git status --porcelain --untracked-files=all` to check.

Whether GitHub has the commit of `git rev-parse HEAD`, and whether the service can read it, is for the estimate to say.

## Asking for the run (Phase 1)

Ask right after Phase 1, so the run overlaps Phases 2 and 3. Hand `certora-api-interface` this request: a property generation run for the main contract, with

- the repository (`origin`) and the full commit of `git rev-parse HEAD`;
- the main contract, as its path relative to the repository root, which is not always the project root, and its name;
- the design document Phase 1 found, when it is committed at that commit as a Markdown or PDF file.

Give that skill the user's Phase 0 choices. For an estimate-only request, return the price and draft locally without launching, even with preapproval. Otherwise the skill shows the estimate and checks whether the user's approval covers this launch, including the remaining overall and PropGen budgets. A zero allowance skips hosted generation. Unless the user changes a limit, an estimate outside it stays unsubmitted.

- For a key that can launch directly, proceed without another prompt when covered. Otherwise ask once here in an interactive session. Once approved, launch and continue Phases 2 and 3 while it runs. Do not wait for the run here: tell that skill to defer its monitoring to Phase 4. It keeps the record of the launch.
- If member approval is required on the dashboard, always give the user the price and link, even with preapproval. Defer that wait too. Phases 2 and 3 go on. When Phase 4 starts, have that skill check once: if approved and still within the user's limits, launch and follow it to the end. Otherwise draft locally and retire the unlaunched request so later approval cannot trigger it.
- When working unattended, skip an uncovered launch and say why. Never pause for a price decision.
- When the user declines, Phase 4 drafts locally.

Write the id of the accepted run to `certora/propgen/run.json`, as `{"run_id": "<id>"}`. The launch and monitoring state is `certora-api-interface`'s own, in the files it keeps. **One hosted generation per skill run**: on a resume, hand that skill the recorded run id to follow, never ask for a second run. On a resume that finds no `run.json`, first have that skill look in its own launch records for a property generation of this repository, commit and contract, and follow the run it finds: a launch can have been accepted just before the session ended.

## When something blocks it

A failed check above, and a refusal the estimate or the launch reports, each name a cause the user can usually fix: install `certora-api-interface`, commit and push the `.sol` changes, push the commit, use a key with the access that skill asks for, install the organization's Certora GitHub app on the repository, or top up the balance. Tell the user which one it is, and what would fix it. Then ask whether they want to fix it before you continue. When they have, check again and ask for the run again. When they decline, or the request said to work without asking, draft the properties locally and continue. Do not push, commit or stash yourself.

## Getting the property set (Phase 4)

When Phase 4 starts, have `certora-api-interface` follow the run to its end, in the foreground, and retrieve the result. Phases 2 and 3 usually cover most of the wait.

A run that fails, is cancelled, or ends without a property set leaves Phase 4 to draft locally. Quote the failure that skill reports. Do not ask for a second run. If the user said, in any wording, not to draft the properties locally, that also covers a run that fails after launch: write the failure where the user asked, or tell them, and stop. Do not draft. The same holds for every local-drafting fallback on this page: it applies only when the user has not ruled out local drafting.

Save the property set of the result to `certora/propgen/property_set.json`. What this flow reads from it is the list of components, each with a `name` and its `properties`, and for each property its `title`, `sort`, `description` and `rank`. `rank` orders the properties across the whole contract by importance, `1` first. It is `null` when the run did not rank them.

When the run has settled, add what it charged, as that skill reports it, to `certora/propgen/run.json` (`"charged_usd"`). Phase 7 reports the run id and the charge from that file.

## Using it in Phase 4

The generator's components are its own. Phases 4-6 work on the Phase 2 components, so assign each generated property to the Phase 2 component of the main contract whose entry points and state it is about. A property that spans two components goes to the one it constrains, the same choice you make for a property you draft. Copy `title`, `sort` and `description` verbatim. Never reword a generated property to make it easier to prove; if one is out of scope by Phase 4's hard rules (event emission, off-chain events, what the type system already guarantees), drop it and record why.

Then run one round of your own per component, working `references/property-classes.md` against the generated list as the record of what was considered, and add what it missed. The structural invariants batch (slug `invariants`) is still yours: those invariants exist to rule out infeasible starting states, which is not what the generator formulates.

Record the provenance in `certora/propgen/assignment.json`, one entry per generated property. Assign a dropped property to a component too, and set `dropped` to the reason:

```json
[{"title": "<title>", "rank": 1, "generator_component": "<its component>", "component": "<Phase 2 component>", "dropped": null}]
```

Write every generated property, dropped ones included, into its component's `<slug>.property-suite.json` with `"source": "property_generator"` (`flow.md`, Phase 4); the rank and the drop reasons stay in `assignment.json`. When the prover budget is short in Phase 6, spend it on the properties with the smallest rank numbers first. Phase 7 states which properties came from the generator and which from the local round.

### In targeted-property mode

When the user supplied specific properties (`flow.md`, Phase 4 *User-specified properties*), still read `certora/propgen/property_set.json`, but use it to **sharpen** the user's claims rather than to replace their scope:

- Find every generated property that touches the same entry points, state variables or actors as a user claim. Use its details — edge cases, rounding direction, multi-step sequences, missing revert or reachability checks, other writers of the same state — to draft the refined formalism you present to the user for confirmation.
- If the generated set surfaces closely related companion properties that go beyond what the user asked, list them separately as optional suggestions during the confirmation step. Never add them silently.
- Write **only** the user-confirmed properties (with `"source": "user"`) and any companion properties the user explicitly opted into (copied verbatim with `"source": "property_generator"`) into `<slug>.property-suite.json`. Do not populate the suite with unrelated generated properties.
- Record all generated properties in `certora/propgen/assignment.json` as above: accepted companion properties carry `"dropped": null`, while the rest record `"dropped": "used to refine user property <id>"` or `"dropped": "outside user-specified scope"`.
