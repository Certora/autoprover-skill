# Generating the properties with the hosted property generator

The optional hosted property generator infers and ranks Solidity properties for a named contract at a GitHub commit. The E2E skill uses its output as input to local rule authoring and proof. Follow the [shared PropGen procedure](runs-api.md#property-generation) for choosing the API, pricing the run and obtaining approval.

## When the project qualifies

- Use the GitHub repository and exact revision the user supplied when they match the project being verified. Otherwise derive them from the project's `origin` remote and `git rev-parse HEAD`. If those are missing or ambiguous, clarify the source before sending it.
- Check that the source, compiler settings and chosen design documents that affect the property set match the proposed revision. Draft locally when relevant inputs exist only in the working tree.
- Use the repository root for the contract and committed document paths. Include the design document from Phase 1 when it is committed at that revision.
- Confirm [API access](runs-api.md) and authorized repository access. The estimate can establish whether Certora can read the specified commit.

## When something blocks it

If the user chose hosted generation, give the reason it is blocked and the action that would fix it, such as pushing the target revision or installing the organization's Certora GitHub App. Offer local drafting for this run. Use the [shared price approval and recovery procedure](runs-api.md#price-approval) when the blocker concerns a quote, launch or balance.

## Launch and resume

Use the [shared estimate and launch procedure](runs-api.md#estimate-and-launch) for the chosen request. Persist the exact submitted body, the quote ID or durable idempotency key, and the approval record in `certora/propgen/keys.json`. Save the accepted run ID to `certora/propgen/run.json`. On resume, use the saved run ID or recover the original launch with the same record. If the record predates this version and has an ambiguous launch, use the saved endpoint, body and key or quote to recover it before considering any new run.

[Monitor an accepted run](runs-api.md#follow-each-hosted-run) as soon as it starts. Continue with Phases 2 and 3 while a confirmed background monitor covers the run. With foreground monitoring, finish the wait before moving on. If the run failed, was cancelled or ended without a usable result, record the reason and draft locally in Phase 4.

## Reading the property set

Check that the result is for AutoProver's `property_generation` mode and that its target matches Phase 1. Save `result.data.property_set` to `certora/propgen/property_set.json`.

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

If the run ends without a property set, draft locally in Phase 4.

## Using it in Phase 4

The generator's components are its own. Phases 4-6 work on the Phase 2 components, so assign each generated property to the Phase 2 component of the main contract whose entry points and state it is about. A property that spans two components goes to the one it constrains, the same choice you make for a property you draft. Copy `title`, `sort` and `description` verbatim. Never reword a generated property to make it easier to prove; if one is out of scope by Phase 4's hard rules (event emission, off-chain events, what the type system already guarantees), drop it and record why.

Then run one round of your own per component, working `property-classes.md` against the generated list as the record of what was considered, and add what it missed. The structural invariants batch (slug `invariants`) is still yours: those invariants exist to rule out infeasible starting states, which is not what the generator formulates.

Record the provenance in `certora/propgen/assignment.json`, one entry per generated property. Assign a dropped property to a component too, and set `dropped` to the reason:

```json
[{"title": "<title>", "rank": 1, "generator_component": "<its component>", "component": "<Phase 2 component>", "dropped": null}]
```

Write every generated property, dropped ones included, into its component's `<slug>.property-suite.json` with `"source": "property_generator"` (solidity.md, Phase 4); the rank and the drop reasons stay in `assignment.json`. When the prover budget is short in Phase 6, spend it on the properties with the smallest rank numbers first. Phase 7 states which properties came from the generator and which from the local round.

### In targeted-property mode

When the user supplied specific properties (solidity.md, Phase 4 *User-specified properties*), still read `certora/propgen/property_set.json`, but use it to **sharpen** the user's claims rather than to replace their scope:

- Find every generated property that touches the same entry points, state variables or actors as a user claim. Use its details — edge cases, rounding direction, multi-step sequences, missing revert or reachability checks, other writers of the same state — to draft the refined formalism you present to the user for confirmation.
- If the generated set surfaces closely related companion properties that go beyond what the user asked, list them separately as optional suggestions during the confirmation step. Never add them silently.
- Write **only** the user-confirmed properties (with `"source": "user"`) and any companion properties the user explicitly opted into (copied verbatim with `"source": "property_generator"`) into `<slug>.property-suite.json`. Do not populate the suite with unrelated generated properties.
- Record all generated properties in `certora/propgen/assignment.json` as above: accepted companion properties carry `"dropped": null`, while the rest record `"dropped": "used to refine user property <id>"` or `"dropped": "outside user-specified scope"`.

## Cost

Phase 7 reports the accepted run ID and the settled `run.billing.charged_usd` when available.
