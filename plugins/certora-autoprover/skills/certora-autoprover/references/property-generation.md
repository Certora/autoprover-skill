# Generating the properties with the hosted property generator

The hosted property generator is AutoProver's own property formulation, run as a service. Give it a repository, a commit and a main contract. It analyzes the contract, groups it into components, formulates invariants, safety properties and attack vectors, reviews them, and ranks them across the contract. It writes no specs and runs no prover jobs.

You drive it through the Certora Runs API. `runs-api.md` holds what every Runs API service shares: the key, the optional additions a deployment serves, how the API answers, starting a run exactly once, approval keys, waiting, reading the result, and cost. This page says what is the generator's own.

When the project qualifies, it is the default source of Phase 4's properties in full mode, and a precision aid for sharpening user-specified properties in targeted-property mode. When it cannot run, Phase 4 drafts or refines the properties locally. Neither path blocks the flow.

## When the project qualifies

The service clones the project from GitHub, so it sees a commit, not your working tree. Use it only when all of these hold:

- The project root is inside a git repository whose `origin` remote is on `github.com`. Write `<repo>` for its `https://github.com/<owner>/<name>` form, without `.git`.
- Write `<sha>` for the full `git rev-parse HEAD`. Whether GitHub has that commit is for the estimate to say (*Estimate*), since a shallow clone cannot tell.
- `git status --porcelain` lists no change to a `.sol` file. Changes elsewhere do not matter.
- The key in `CERTORAKEY` holds `runs:create` and `runs:read` (`runs-api.md`, *The key*). `runs:cancel` is useful, not needed.

## When something blocks it

A failed check above, a refused estimate (*Estimate*) and a refused launch (*Launching*) each name a cause the user can usually fix: commit and push the `.sol` changes, push the commit, create a key with the permissions, install the organization's Certora GitHub app on the repository, or top up the balance. Tell the user which one it is, and what would fix it. Then ask whether they want to fix it before you continue. When they have, run the checks and the estimate again. When they decline, or the request said to work without asking, draft the properties locally and continue. Do not push, commit or stash yourself.

## Estimate

The estimate is free and holds nothing. `POST <base>/v2/auto-prover-runs/estimate`, as JSON, with the bearer token:

```json
{
  "source": {
    "repository_url": "<repo>",
    "commit_sha": "<sha>",
    "authentication": { "type": "public" }
  },
  "contract": { "path": "<relative/path/File.sol>", "name": "<ContractName>" },
  "run_mode": "property_generation",
  "client_reference": "<key>"
}
```

`contract.path` is relative to the repository root, which is not always the project root. Add `"documents": { "design": "<path>" }` when Phase 1 found a design document that is committed at `<sha>`; the path is relative to the repository root and must be a Markdown (`.md`, `.markdown`) or PDF file. `<key>` is the idempotency key from *Launching*.

Choose `authentication.type` before the first estimate, and send one estimate. Ask GitHub without credentials, `curl -s -o /dev/null -w '%{http_code}' https://api.github.com/repos/<owner>/<name>`: `200` means the repository is public, so the type is `public`; any other answer means `organization_github_app`, which reads a private repository through the organization's Certora GitHub app. A token the user saved in the web app does not reach the API.

The reply holds `estimate.estimated_cost_usd`, `estimate.balance_usd`, `estimate.can_launch` and `estimate.estimate_quote_id`, and *(with `quotes`; see `runs-api.md`, Optional additions)* a `quote` for this body. The launch holds about twice the estimate on the organization's balance and refunds what the run does not use. If `can_launch` is true, launch without asking the user, and tell them in one line that the generator was launched, with the estimate, and that it runs while Phases 2 and 3 continue. A small contract takes minutes; a large one takes longer.

*(with `quote_approval`)* When the key requires a member's approval (`runs-api.md`, *Approval keys*) and the quote is `awaiting_approval`, do not wait for the decision here. Give the user the price and `quote.approval.url` in one message, say that Phases 2 and 3 continue meanwhile, and launch at the start of Phase 4 (*Launching*). A quote the key's automatic limit approved is `ready`: launch it now, as above.

Two answers block it (*When something blocks it*). `can_launch` false means the balance cannot cover the hold. A `422` with code `source_revision_not_found` means the service cannot read that commit with that type: the commit is not pushed, or the organization's Certora GitHub app is not installed on the repository. Do not retry with the other type.

## Launching

Launch exactly once, as `runs-api.md` (*Starting a run exactly once*) describes. Build the idempotency key from the input: `propgen-<name>-<sha>-<ContractName>`, where `<name>` is the repository name. It is at most 200 characters; shorten `<name>`, never `<sha>`. The same string is `client_reference`. Record the key and the exact body in `certora/propgen/keys.json` before the first send.

*(with `quotes`)* Launch the estimate's quote, as `runs-api.md` (*Launching from a quote*) describes: `POST <base>/v2/quotes/<quote_id>/launch` with `{}` as the body. Record `quote.id` in `certora/propgen/keys.json` with the key and the body before the first send. On a resume, send the same launch call for the recorded quote.

Without `quotes`: `POST <base>/v2/auto-prover-runs`, as JSON, with the bearer token, the header `Idempotency-Key: <key>`, the header `Estimate-Quote-Id: <estimate_quote_id>`, and the body of the estimate.

*(with `quote_approval`)* For a key that requires approval, a quote still `awaiting_approval` at the start of Phase 4 is waited on, as `runs-api.md` (*Approval keys*) describes. Ask the user first whether to wait for the approval or to draft the properties locally. When the request said to work without asking, draft locally. A `denied` or `expired` quote blocks it (*When something blocks it*). Do not estimate again to get past a denial.

The reply is `202` with a `run` object. Write `run.id` to `certora/propgen/run.json`. A `402 insufficient_balance` blocks it (*When something blocks it*). A `409 idempotency_conflict` means an earlier skill run launched the generator on the same commit and contract with another body, a different design document for one: list the runs for that `client_reference`, and use the run that exists. To find a run that exists, read `GET <base>/v2/runs?run_type=auto_prover&client_reference=<key>`.

Launch right after Phase 1, so the run overlaps Phases 2 and 3. Do not wait for it there.

## Waiting

When Phase 4 starts, wait for the run in the foreground, as `runs-api.md` (*Waiting*) describes. Phases 2 and 3 usually cover most of the wait.

A `failed` or `cancelled` run has no property set. Quote `run.failure.code` and `run.failure.detail`. Do not launch a second run. If the user said, in any wording, not to draft the properties locally, that also covers a run that fails after launch: write the failure where the user asked, or tell them, and stop. Do not draft. Otherwise, draft locally. The same holds for every local-drafting fallback on this page (*When something blocks it*, `409 result_unavailable`): it applies only when the user has not ruled out local drafting.

## Reading the property set

Read the result as `runs-api.md` (*Reading the result*) describes. Check that `result.run_type` is `auto_prover` and `result.run_mode` is `property_generation`. Save `result.data.property_set` to `certora/propgen/property_set.json`.

```json
{
  "contract_name": "<ContractName>",
  "components": [
    {
      "name": "<component name>",
      "properties": [
        { "title": "<snake_case>", "sort": "invariant|safety_property|attack_vector", "description": "<text>", "rank": 1 }
      ]
    }
  ]
}
```

`rank` orders the properties across the whole contract by importance, `1` first. It is `null` when the run did not rank them.

A run that ends without a property set (`409 result_unavailable`) leaves Phase 4 to draft locally.

## Using it in Phase 4

The generator's components are its own. Phases 4-6 work on the Phase 2 components, so assign each generated property to the Phase 2 component of the main contract whose entry points and state it is about. A property that spans two components goes to the one it constrains, the same choice you make for a property you draft. Copy `title`, `sort` and `description` verbatim. Never reword a generated property to make it easier to prove; if one is out of scope by Phase 4's hard rules (event emission, off-chain events, what the type system already guarantees), drop it and record why.

Then run one round of your own per component, working `property-classes.md` against the generated list as the record of what was considered, and add what it missed. The structural invariants batch (slug `invariants`) is still yours: those invariants exist to rule out infeasible starting states, which is not what the generator formulates.

Record the provenance in `certora/propgen/assignment.json`, one entry per generated property. Assign a dropped property to a component too, and set `dropped` to the reason:

```json
[{"title": "<title>", "rank": 1, "generator_component": "<its component>", "component": "<Phase 2 component>", "dropped": null}]
```

Write every generated property, dropped ones included, into its component's `<slug>.property-suite.json` with `"source": "property_generator"` (SKILL.md, Phase 4); the rank and the drop reasons stay in `assignment.json`. When the prover budget is short in Phase 6, spend it on the properties with the smallest rank numbers first. Phase 7 states which properties came from the generator and which from the local round.

### In targeted-property mode

When the user supplied specific properties (SKILL.md, Phase 4 *User-specified properties*), still read `certora/propgen/property_set.json`, but use it to **sharpen** the user's claims rather than to replace their scope:

- Find every generated property that touches the same entry points, state variables or actors as a user claim. Use its details — edge cases, rounding direction, multi-step sequences, missing revert or reachability checks, other writers of the same state — to draft the refined formalism you present to the user for confirmation.
- If the generated set surfaces closely related companion properties that go beyond what the user asked, list them separately as optional suggestions during the confirmation step. Never add them silently.
- Write **only** the user-confirmed properties (with `"source": "user"`) and any companion properties the user explicitly opted into (copied verbatim with `"source": "property_generator"`) into `<slug>.property-suite.json`. Do not populate the suite with unrelated generated properties.
- Record all generated properties in `certora/propgen/assignment.json` as above: accepted companion properties carry `"dropped": null`, while the rest record `"dropped": "used to refine user property <id>"` or `"dropped": "outside user-specified scope"`.

## Cost

The run is charged as `runs-api.md` (*Cost*) describes. Phase 7 reports `run.billing.charged_usd`. One run per skill run: a resume reads the stored run, never a new one.
