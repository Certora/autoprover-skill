# Hosted verification

Use `https://app.certora.com/v2` for hosted runs. Authenticate API requests with `Authorization: Bearer <organization key>`. Use `CERTORAKEY` for a shared prover/REST key or `CERTORA_API_KEY` for a dedicated REST key. Keep credentials out of logs and saved requests. Every plan includes the API. Check `GET /access` for `key.scopes` and `billing.balance_usd`. Launch and read require `runs:create` and `runs:read`. Downloading artifacts requires `artifacts:read`. Only cancellation requires `runs:cancel`.

Read `capabilities.features` from the same `GET /access` response once per session. A step marked *(feature `name`)* below applies only when `name` is listed. When it is missing, follow the older flow beside it. Deployments only ever add names.

## Choose the action

Start with the requested deliverable. A run ID, dashboard link or saved launch record identifies existing work. If several runs match and the choice matters, ask which one the user means.

| When the user asks… | Next call or action |
| --- | --- |
| “Can this key run it? What balance is available?” | `GET /access`. Read the scopes and balance. |
| “What would it cost?” | Return the selected engine’s estimate. Stop before launch. |
| “Where is my run?” / “Is it finished?” | Use the [monitoring snapshot](#monitor-work-for-the-current-key) when available. Otherwise, use `GET /runs/{run_id}` for a known hosted run, list `GET /runs` with the task's filters, or check a direct Prover job with its chain's CLI. Automatically follow relevant pending work. Honor an explicit request for a one-time check. |
| “Show me the report” / “Download the generated spec” | Check the run status. For a ready report, `GET /runs/{run_id}/result`. For files after success, `GET /runs/{run_id}/artifacts`. If the run or its result is still pending, [resume monitoring that run](#follow-each-hosted-run). |
| “Stop this run” / “Commit its files to the PR” | For cancellation, `POST /runs/{run_id}/cancel`. For explicitly requested delivery to the PR bound at launch, `POST /runs/{run_id}/generated-files/commit`. Retry interrupted delivery on that same ID. |
| A rule times out | [Identify and price the timed-out rule](#timeout-resolver). After separate approval, launch and monitor it. Reuse its run ID on resume. Record an unresolved verdict if the patch fails verification. |
| “Formally prove this system” | Identify the in-scope Solidity contracts or Solana programs at the requested revision and price each target before launching the approved AutoProver runs with explicit `run_mode: "comprehensive"` for each target. Track each run ID and report cross-contract or cross-program claims separately where individual target proofs leave gaps. |
| “Start new work on this revision” | Pick the engine below by the requested evidence. A lost launch response goes through [launch recovery](#estimate-and-launch) using the original key. |

## Choose the engine

Paths are relative to the production v2 base. Consult the [production OpenAPI schema](https://app.certora.com/v2/openapi.json) for deployed operations, accepted fields and response types. *(feature `openapi_operation`)* Fetch only the operation you need with `GET /openapi.json?operation=<operationId>`, for example `createAutoProverRun` or `launchQuote`. Responses may gain fields at any time. Ignore the ones you do not know. AutoProver reads an immutable GitHub commit. Check that the requested source, specs, configs and design documents match that commit, including local changes. Use the local prover for inputs the service cannot see or express.

| Formal verification | Launch (POST) | Estimate (POST) | Inputs and modes |
| --- | --- | --- | --- |
| Solidity | `/auto-prover-runs` | `/auto-prover-runs/estimate` | `contract: {path, name}`. `prioritized` attempts the top-ranked cluster, `comprehensive` attempts all candidates, `evaluate` runs committed specs and confs. [`property_generation`](#property-generation) returns the inferred property set. |
| Solana | `/auto-prover-solana-runs` | `/auto-prover-solana-runs/estimate` | `program.path` is the crate's `src/lib.rs`. `program.name` is optional. Modes are `prioritized` and `comprehensive`. |
| Timeout Resolver | `/timeout-resolver-runs` | `/timeout-resolver-runs/estimate` when deployed | `run_url`, `rule`, `property: {title, description, sort}`. Optional `contract` and `method` select one instance. |

### Property generation

Hosted PropGen accepts one named Solidity contract at a GitHub commit accessible to Certora. Resolve the target from the checkout or ask if it is unclear. For other languages or inputs available only locally, explain the hosted scope. Draft locally when the user has left the choice open, or offer local drafting when they specifically requested the API. Derive local properties from the design, production entry points, assets, state transitions and authority boundaries.

When the user chooses the API, use the [Solidity request body](#estimate-and-launch) with `run_mode: "property_generation"`. Send that body to `POST /auto-prover-runs/estimate` and follow [price approval](#price-approval) before launching. The choice of API is separate from confirmation of the displayed price.

[Follow the run](#follow-each-hosted-run) and read `result.data.property_set` from `GET /runs/{run_id}/result`. Return the candidate properties by component. This mode stops after inference, before CVL generation and Prover jobs.

### Timeout Resolver

Use a finished Prover job from the same environment, owned by a member of the key’s organization. For an AutoProver timeout, find the `TIMEOUT` entry in `result.data.report.rules[]`. Use its `name` as `rule`. For `run_url`, use its `report_url` *(feature `rule_report_url`)*, which is the job's dashboard page, or else its `prover_link`. Match `(spec_file, name)` in `report.properties[].rule_refs` for the property. If the link is missing, ask for the original Prover job URL. If zero or multiple properties match, confirm the intended property with the user.

Estimate the exact launch body. Show `estimate.estimated_cost_usd` as the plan-adjusted resolver budget and `estimate.minimum_balance_required_usd` as the hold at current pricing. The estimate is free and unpinned. The run settles on usage and releases the unused hold. If the production OpenAPI omits the estimate route, use current organization-specific pricing from the dashboard or billing terms before asking for approval. Leave the run pending if pricing is unknown. A `404 run_not_found` on the estimate means the source job is missing or inaccessible to the key.

### Code review

For a general code review, offer local review, hosted full review, or hosted diff review. Recommend diff for a PR and full for a scoped snapshot. Use the user's choice. For hosted reviews, resolve the GitHub repository and immutable revisions from the checkout or PR:

- **Full:** send `source.commit_sha` and a nonempty `scope` of repo-relative paths or globs for automatic context.
- **Diff:** send distinct `source.base_commit_sha` and `source.head_commit_sha`. For a PR, use its base and head. If relevant changes exist only in the working tree, offer to review those locally.

Use the matching estimate and launch routes below. Show the estimate for the selected scope and [obtain manual price approval](#price-approval). An explicit yes to that priced review triggers the launch immediately. [Follow the run](#follow-each-hosted-run), save the returned audit report in the checkout and present its findings.

| Other requests | Launch (POST) | Estimate (POST) |
| --- | --- | --- |
| Full AI audit | `/ai-auditor-full-runs` | `/ai-auditor-full-runs/estimate` |
| Audit a diff | `/ai-auditor-diff-runs` | `/ai-auditor-diff-runs/estimate` |
| Validate an audit finding | `/ai-auditor-finding-validations-runs` | `/ai-auditor-finding-validations-runs/estimate` |
| Fuzz a Solidity contract | `/auto-fuzzer-runs` | `/auto-fuzzer-runs/estimate` |
| Verify a Soroban contract | `/auto-prover-soroban-runs` | `/auto-prover-soroban-runs/estimate` |

An English rule has no dedicated input field on the contract/program routes. Author and review the exact rule locally. For Solidity, hosted `evaluate` can run it once the reviewed spec and conf are present at the requested commit. Require evidence identifying that rule and its verdict.

## Estimate and launch

Before launching, choose how to [follow the run](#follow-each-hosted-run). A runtime that can make authenticated status requests can use the foreground fallback. Surface any blocker to those requests before starting paid work.

Example Solidity body, using repository-relative paths:

```json
{
  "source": {
    "repository_url": "https://github.com/acme/vault",
    "commit_sha": "<full lowercase 40-character SHA>",
    "authentication": {"type": "public"}
  },
  "contract": {"path": "src/Vault.sol", "name": "Vault"},
  "run_mode": "comprehensive",
  "client_reference": "<unique logical launch ID>"
}
```

For private repos use authorized repository access, e.g. `organization_github_app`. Include committed design or threat-model files through `documents.design` and `documents.threat_model`. Persist the target, exact body and a durable `Idempotency-Key` (or the quote ID, see below) before submission so resume can recover the same run.

### Price approval

1. **Price the exact request.** For every engine with an estimate route, POST the intended launch body with `Content-Type: application/json` to `/estimate` under that engine. Estimates are free. Show the engine, target, revision, mode, estimated USD cost and minimum required balance. Explain any variable charge, including runtime billed on top of a Solidity balance hold. For multiple targets, itemize each run and show the total estimate. *(feature `quotes`)* The response also carries a `quote` for that exact body, valid until `quote.expires_at`. Save `quote.id` with the body.
2. **Ask and wait.** Proceed only after the user explicitly confirms the priced runs. Record the confirmation with the approved body and pricing. On refusal or silence, leave the work unsubmitted.
   - *(feature `quote_approval`)* When `GET /access` shows `key.spend_policy.require_approval: true`, the key cannot launch directly: a launch POST returns `403 approval_required`. The quote's `status` is `awaiting_approval`. Show the price with `quote.approval.url` and ask the user to approve the run on that dashboard page. Only the member who created the key or an organization admin can approve. A member's approval there is the manual confirmation for that quote. Save the quote ID and immediately start monitoring `GET /quotes/{quote_id}?wait=60` in bounded requests until approval, denial or expiry. Keep this wait separate from job polling and cycle through any other pending items while it runs. On `denied` or `expired`, leave the work unsubmitted and tell the user.
   - A quote that is `ready` because the key's automatic limit approved it (`approval.auto_approved: true`) still needs the user's confirmation in the conversation.
3. **Launch the approved request.** If `can_launch` is false, report the shortfall. *(feature `quotes`)* Launch the confirmed quote with `POST /quotes/{quote_id}/launch`, using the key that asked for the estimate. Send `{}` as the body, or `{"source_token": "<fresh token>"}` when `quote.requires_source_token` is true: quotes never store an `ephemeral_token`. The quote is the idempotency key, so send no `Idempotency-Key` header. A retry returns the run the first launch accepted. The server prices the run again. On `409 quote_price_changed` or `quote_expired`, estimate again and get fresh confirmation. On `409 quote_approval_pending`, wait on the quote as above. Without `quotes`, POST the approved JSON with a durable `Idempotency-Key`. Solidity AutoProver and AutoFuzzer also take `Estimate-Quote-Id` within 15 minutes. If the quote expires, re-estimate the same body. If the price, hold, billing terms or scope changes, get fresh confirmation. Solana, Soroban, AI Auditor and Resolver launches omit the quote header.

Save the accepted `run.id`, `run.dashboard_url` and actual `run.billing.reserved_usd`. To recover an ambiguous approved launch, reuse its endpoint, credential, idempotency key and body. For a quote launch, POST the same quote's `/launch` again. Recovery and polling of the same run need no new approval. A new billable attempt, including a resolver run following an approved proof, needs its own price approval. Accepted, reservation-backed and unresolved launches have no time-based expiry. Only completed pre-dispatch client failures with no run or reservation may expire after 24 hours. Use `GET /runs` with `client_reference` and follow `next_cursor`. An empty page alone cannot establish that a launch failed. For HTTP failures retry only when `retryable` is true, honor `Retry-After`, and report `code` and `request_id`.

## Follow each hosted run

Save each accepted job ID and start monitoring as soon as you have it. Do the same for existing active jobs and completed jobs with pending results that belong to the task. Resume from the saved IDs and state. One monitor can track multiple jobs. Keep every unfinished job covered when another ends or while the user is deciding whether to cancel. Honor an explicit request to pause or stop monitoring. Access checks and estimates return their results inline.

### Monitor work for the current key

*(feature `monitoring`)* Use `GET /monitoring` with the same bearer key to discover and track hosted engine runs, Timeout Resolver runs and direct Prover jobs in one snapshot. If `GET /access` is unavailable to the key, try one read-only `GET /monitoring` to check support. The snapshot is scoped to the exact launching key. When hosted runs use `CERTORA_API_KEY` and direct Prover jobs use a different `CERTORAKEY`, query `/monitoring` with each launching key or follow `CERTORAKEY` jobs through the chain's Prover wait. Match each row by `kind` and `id`, using saved IDs or task-specific `client_reference` or `group_id` to recover relevant work. Match Prover UUIDs with or without hyphens. Track the whole key only when the user requests it.

1. Read the initial snapshot and save its `version`. Set `since` to a saved task checkpoint or the time before launching the work, as an ISO 8601 UTC timestamp with a time zone offset (for example `2026-12-03T11:00:00Z` or `+00:00`), to include jobs that recently ended. Keep that value fixed for this monitoring session. The default listing includes active jobs and jobs with a pending result. Drain `next_cursor` using the same `since` and, if set, the same `limit` (1–100 per source).
2. On a complete first-page snapshot, use one bounded `GET /monitoring?since=<timestamp>&wait=60&after_version=<version>` request at a time. Use the latest version for the same query. Give the HTTP and tool timeouts room for the wait. If the results span pages, a source is unavailable, or the client cannot hold the request, re-list all pages about every 60 seconds. Keep monitoring when a job is active or its `result_status` is `pending`.
3. On `result_status: ready`, fetch and save each hosted run's result from its `result_url`, then retrieve the requested artifacts through the usual run routes. Resolve `/v2/...` status and result paths on the API origin. For a `prover_job` with `result_status: ready` (including halted runs with partial verdicts), use the [Solidity](solidity.md#follow-the-prover-jobs) or [Solana](solana.md#follow-the-prover-jobs) report workflow with the saved job ID or original report link. For a `failed` `prover_job` with `result_status: unavailable`, check its status or logs through the Prover CLI to diagnose the failure. The snapshot’s `dashboard_url` opens the signed-in report. Record terminal failures and unavailable results. Report each status or phase change once.

Check `sources.runs` and `sources.prover` alongside `jobs`. An empty result establishes no matching work only for an `ok` source after pagination. For `unavailable` or `not_allowed`, keep the affected saved IDs and use the per-job readers you have permission to use. Check an unresolved job that disappears from the snapshot with its saved ID. Use a recorded hosted `status_url` when available. If this endpoint is unsupported or unavailable, follow saved hosted IDs or list `GET /runs` with task filters, and use the Solidity or Solana Prover wait for direct jobs. Report a concrete blocker for any relevant job you still cannot check.

The snapshot reports hosted status from stored job state. If hosted progress stays stale, check `GET /runs/{run_id}` or use [batch wait](#background-monitoring) for live progress. Cycle those checks with the snapshot to keep following the other jobs.

### Background monitoring

Use a background task or watcher when the client confirms that changes, exits and expiry will resume this session. Give the poller a task-specific name and save its session task handle beside the launch record. A detached shell command can keep checking while the session stays idle. If you have only a PID, a log, or an unconfirmed notification path, use the foreground fallback. If each scheduler tick invokes the agent, schedule it every 5 minutes and stay quiet on unchanged ticks.

Handle each wake-up in the same turn. Read the changed statuses, retrieve any ready results, and re-arm monitoring for all outstanding IDs before returning control. Do this after a poller exit or expiry too. If re-arming fails or session resumption becomes uncertain, continue in the foreground. Tell the user monitoring will continue without their input only while one of these paths is active.

*(feature `run_batch_wait`)* One monitor can wait on up to 20 active runs with `GET /runs?ids=<id>,<id>&wait=60&after_version=<saved set version>`. Match entries by run ID and keep one saved record and lock per run. Omit `after_version` on the first request for a changed set of IDs and save the newly returned version. Poll terminal runs with pending results separately on the plain polling interval.

### Foreground fallback

Keep the session active and issue one bounded status request per tool call. If replacing a detached poller you started, stop that polling process and take over the same run IDs. Continue until each result, terminal failure, or monitoring blocker has been saved. Resume an interrupted wait using the saved run IDs and last observed states.

### Polling and results

Use the per-run status reads here when the monitoring snapshot cannot follow a hosted run. Fetch `GET /runs/{run_id}` immediately if there is no saved status. With plain polling, space subsequent status checks about 60 seconds apart. For several runs in the foreground, use batch wait if available. Otherwise, check each ID in turn with short status requests and apply that interval per run.

*(feature `run_wait`)* For a single active run with a saved `run.version`, use `GET /runs/{run_id}?wait=60&after_version=<saved run.version>`. The server holds the request until the version changes, the run becomes terminal, or 60 seconds elapse. Set the HTTP and tool timeouts above the wait, or use plain polling if the tool cannot hold the request. When a succeeded run is still publishing its result, space status checks as in plain polling. A terminal long poll returns immediately.

Supply credentials through the environment or the scheduler's credential store. Keep the key out of command lines, task text and output files.

1. Take a per-run lock so only one monitor reads the run. After each status check, atomically save the status and `run.version` when present. Send an ordinary `User-Agent`, such as curl's: the API's edge refuses some library defaults, for example Python `urllib`, with `403` and Cloudflare error 1010. During `queued`, `running`, `finalizing` or `cancelling`, keep polling and report only a new `progress.phase` or `status`.
2. On `succeeded`, fetch `GET /runs/{run_id}/result` when `run.result.available` is true. Save the full result atomically before marking complete. While availability is pending, check again on the next poll. *(feature `result_status`)* `run.result.status` tells these cases apart: `ready` means fetch the result, `pending` means check again, and `unavailable` means no result will come. For `unavailable`, record that and stop. On `failed` or `cancelled`, record the status and any `run.failure`.
3. After a transport failure or retryable HTTP error, keep polling and honor `Retry-After`. On a permanent refusal, save the error and alert the caller that monitoring is blocked. Keep monitoring read-only and use the accepted run ID.
4. Once a run's result, terminal failure, or monitoring blocker is saved, process its outcome and finish monitoring that ID. For background monitoring, notify the calling agent and stop a shared poller only once every ID it tracks is settled or handed back to the session. On resume, finish any pending cleanup from the saved record. A cancellation request keeps the same monitor until shutdown completes.

### What the user sees

- **At launch:** one message with the engine and target, the run ID, `run.dashboard_url` for live progress, the amount held, and a note that you will report each phase change and the result.
- **On each phase change:** one line, for example `AI Auditor 3f2a9c1d: Deep dive (iteration 1/6) · step 2/18 (13.9%) · 41 min elapsed`. Take the elapsed time from `run.started_at`. After the first completed step you may add the time left at the current pace, labeled rough. With several runs, start each line with its target.
- **Nothing else while it runs.** An unchanged poll or a retried request produces no message.
- **At the end:** the terminal status, then the result or `run.failure`, and `run.billing.charged_usd` once it is settled.

## Integrate and validate in the checkout

1. For each successful run, read `result.data` by type and mode. Save the report or property set in the repo's verification layout (fallback `certora/results/<run_id>/`), with the source revision and run link. For report-only outputs, validate the saved Markdown or JSON and confirm its target matches the request.
2. For runs producing files, list `GET /runs/{run_id}/artifacts` through every `next_cursor`, including empty pages. Download the signed URLs directly without the API bearer token into a private staging directory. Match the returned files to the run and revision. Inspect each diff, reject paths escaping the checkout, and merge specs, configs, tests and proof evidence into their normal project locations. Preserve unrelated user edits. On resume, recognize already-integrated changes.
3. Apply resolver patches against their recorded base after checking the model, hooks, summaries and assumptions against production. Run the project's formatters on touched files using the repo’s conventions for CVL, confs, Rust and reports. Build and typecheck using the integrated targets and run relevant tests or proof checks. For Solidity run `certoraRun <conf> --compilation_steps_only`; for Solana use the integrated module with `certora-cvlr check`. Rerun every proof affected by model or rule changes, including the original timed-out rule. A repeat timeout on the resolver's output ends that attempt.
4. [Act on each proof verdict](../SKILL.md#act-on-each-proof-verdict). Report integrated paths, local checks, job links and the settled `run.billing.charged_usd` when available. A local typecheck establishes compilation only. Identify any missing artifacts or checks. For a failed run report `run.failure`. On explicit cancellation use `POST /runs/{run_id}/cancel` and poll through shutdown.

For requested GitHub delivery of Solidity AutoProver or AutoFuzzer files, bind the open same-repository PR at estimate and launch with `delivery: {"type":"github_pull_request","pull_request_number":184}` (replace 184). After success, use `POST /runs/{run_id}/generated-files/commit` with `generated_files:write` and an empty body. Report the returned commit SHA or `no_changes`. Recover interrupted delivery by retrying that operation on the same run.
