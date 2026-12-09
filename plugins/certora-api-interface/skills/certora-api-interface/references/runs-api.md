# Hosted verification

Use `https://app.certora.com/v2` for hosted runs. Authenticate API requests with `Authorization: Bearer <organization key>`. Use `CERTORAKEY` for a shared prover/REST key or `CERTORA_API_KEY` for a dedicated REST key. Keep credentials out of logs and saved requests. Every plan includes the API. Check `GET /access` for `key.scopes` and `billing.balance_usd`. Launch and read require `runs:create` and `runs:read`. Downloading artifacts requires `artifacts:read`. Only cancellation requires `runs:cancel`.

Read `capabilities.features` from the same `GET /access` response once per session. A step marked *(feature `name`)* below applies only when `name` is listed. When it is missing, follow the older flow beside it. Deployments only ever add names.

## Choose the action

Start with the requested deliverable. A run ID, dashboard link or saved launch record identifies existing work. If several runs match and the choice matters, ask which one the user means.

| When the user asks… | Next call or action |
| --- | --- |
| “Can this key run it? What balance is available?” | `GET /access`. Read the scopes and balance. |
| “What would this hosted operation cost?” | For a supported operation below, return its estimate. Stop before launch. |
| “What jobs are running?” / “Follow these jobs together” | Use the [monitoring snapshot](#monitor-work-for-the-launching-key) when available. Scope the answer to the requested work. |
| “Where is my run?” / “Is it finished?” | With an ID, `GET /runs/{run_id}`. Otherwise list `GET /runs` with known filters such as commit or client reference and identify the intended run. Report its status and [follow it automatically](#follow-each-hosted-run) if it is still active. Honor an explicit request for a one-time check. |
| “Show me the report” / “Download the generated spec” | Check the run status. For a ready report, `GET /runs/{run_id}/result`. For files after success, `GET /runs/{run_id}/artifacts`. If the run or its result is still pending, [resume monitoring that run](#follow-each-hosted-run). |
| “Stop this run” / “Commit its files to the PR” | For cancellation, `POST /runs/{run_id}/cancel`. For explicitly requested delivery to the PR bound at launch, `POST /runs/{run_id}/generated-files/commit`. Retry interrupted delivery on that same ID. |
| “Run Timeout Resolver for this rule” | [Identify and price the timed-out rule](#timeout-resolver). After separate approval, launch and monitor it. Reuse its run ID on resume. Interpret the result using the [resolver workflow](timeout-resolver.md#reading-the-result). |
| “Prove this system end to end” | Use `certora-autoprover` for Solidity or `certora-autoprover-solana` for Solana. For either chain, route a new system proof to that workflow even when the request names a legacy run mode. If the skill is missing, give its plugin ID with the `@certora-skills` suffix. |
| “Run a supported hosted operation on this revision” | Pick the engine below by the requested evidence. A lost launch response goes through [launch recovery](#estimate-and-launch) using the original key. |

## Choose the engine

Paths are relative to the production v2 base. Consult the [production OpenAPI schema](https://app.certora.com/v2/openapi.json) for deployed operations, accepted fields and response types. *(feature `openapi_operation`)* Fetch only the operation you need with `GET /openapi.json?operation=<operationId>`, for example `createAutoProverRun` or `launchQuote`. Responses may gain fields at any time. Ignore the ones you do not know. AutoProver reads an immutable GitHub commit. Check that the requested source, specs, configs and design documents match that commit, including local changes. Use the local prover for inputs the service cannot see or express.

| Formal verification | Launch (POST) | Estimate (POST) | Inputs and modes |
| --- | --- | --- | --- |
| Solidity | `/auto-prover-runs` | `/auto-prover-runs/estimate` | `contract: {path, name}`. Set `run_mode` explicitly to `evaluate` for committed specs and confs or [`property_generation`](#property-generation) for candidate properties. |
| Timeout Resolver | `/timeout-resolver-runs` | `/timeout-resolver-runs/estimate` when deployed | `run_url`, `rule`, `property: {title, description, sort}`. Optional `contract` and `method` select one instance. |

Treat `prioritized` and `comprehensive` as legacy modes. Use the existing run endpoints for status, results, artifacts or cancellation. For an ambiguous legacy launch or a saved AutoProver request with no explicit mode, check for an accepted run by ID or `client_reference`. Skip estimates and launch retries for these requests.

### Property generation

Hosted PropGen accepts one named Solidity contract at a GitHub commit accessible to Certora. Resolve the target from the checkout or ask if it is unclear. If the target or revision is outside the hosted scope, explain which input is unsupported. For a request to draft properties from local code, use the Guided workflow.

For a hosted PropGen run, use the [Solidity request body](#estimate-and-launch) with `run_mode: "property_generation"`. Send that body to `POST /auto-prover-runs/estimate` and follow [price approval](#price-approval) before launching. The choice of API is separate from confirmation of the displayed price.

[Follow the run](#follow-each-hosted-run) and read `result.data.property_set` from `GET /runs/{run_id}/result`. The hosted mode returns candidate properties by component and ends after inference. Present the returned candidates by component. Use the requested proof workflow for later rule authoring and verification. If the hosted run cannot start, ends in failure or cancellation, or has no result, tell the user why. Draft local candidates only when the user requests or accepts that fallback.

### Timeout Resolver

Use a finished Prover job from the same environment, owned by a member of the key’s organization. For an AutoProver timeout, find the `TIMEOUT` entry in `result.data.report.rules[]`. Use its `name` as `rule`. For `run_url`, use its `report_url` *(feature `rule_report_url`)*, which is the job's dashboard page, or else its `prover_link`. Match `(spec_file, name)` in `report.properties[].rule_refs` for the property. If the link is missing, ask for the original Prover job URL. If zero or multiple properties match, confirm the intended property with the user.

Estimate the exact launch body. Show `estimate.estimated_cost_usd` as the plan-adjusted resolver budget and `estimate.minimum_balance_required_usd` as the hold at current pricing. The estimate is free and unpinned. The run settles on usage and releases the unused hold. If the production OpenAPI omits the estimate route, use current organization-specific pricing from the dashboard or billing terms before asking for approval. Leave the run pending if pricing is unknown. A `404 run_not_found` on the estimate means the source job is missing or inaccessible to the key.

### Code review

For a hosted code review, identify whether the user wants a full audit or a diff audit. Resolve the GitHub repository and immutable revisions from the checkout or PR:

- **Full:** send `source.commit_sha` and a nonempty `scope` of repo-relative paths or globs for automatic context.
- **Diff:** send distinct `source.base_commit_sha` and `source.head_commit_sha`. For a PR, use its base and head. If relevant changes exist only in the working tree, tell the user which revision the service can review.

Use the matching estimate and launch routes below. Show the estimate for the selected scope and [obtain manual price approval](#price-approval). An explicit yes to that priced review triggers the launch immediately. [Follow the run](#follow-each-hosted-run), save the returned audit report in the checkout and present its findings.

| Other requests | Launch (POST) | Estimate (POST) |
| --- | --- | --- |
| Full AI audit | `/ai-auditor-full-runs` | `/ai-auditor-full-runs/estimate` |
| Audit a diff | `/ai-auditor-diff-runs` | `/ai-auditor-diff-runs/estimate` |
| Validate an audit finding | `/ai-auditor-finding-validations-runs` | `/ai-auditor-finding-validations-runs/estimate` |
| Fuzz a Solidity contract | `/auto-fuzzer-runs` | `/auto-fuzzer-runs/estimate` |

For a proof from an English claim, use `certora-prover-skill` to author and review the rule. For Solidity, hosted `evaluate` can run it once the reviewed spec and conf are present at the requested commit. Require evidence identifying that rule and its verdict.

## Estimate and launch

For a supported operation above, choose how to [follow the run](#follow-each-hosted-run). A runtime that can make authenticated status requests can use the foreground fallback. Surface any blocker to those requests before starting paid work.

Example Solidity body, using repository-relative paths:

```json
{
  "source": {
    "repository_url": "https://github.com/acme/vault",
    "commit_sha": "<full lowercase 40-character SHA>",
    "authentication": {"type": "public"}
  },
  "contract": {"path": "src/Vault.sol", "name": "Vault"},
  "run_mode": "property_generation",
  "client_reference": "<unique logical launch ID>"
}
```

For private repos use authorized repository access, e.g. `organization_github_app`. Include committed design or threat-model files through `documents.design` and `documents.threat_model`. Before submission, save the target, request fields with credentials removed, and the durable `Idempotency-Key` or quote ID. Retrieve a fresh ephemeral source token when required for a retry.

### Price approval

1. **Price the exact request.** For every engine with an estimate route, POST the intended launch body with `Content-Type: application/json` to `/estimate` under that engine. Estimates are free. Show the engine, target, revision, mode, estimated USD cost and minimum required balance. Explain any variable charge, including runtime billed on top of a Solidity balance hold. For multiple targets, itemize each run and show the total estimate. *(feature `quotes`)* The response also carries a `quote` for that exact body, valid until `quote.expires_at`. Save `quote.id` with the credential-free launch record.
2. **Ask and wait.** Proceed only after the user explicitly confirms the priced runs. Record the confirmation with the approved request fields and pricing, omitting credentials. On refusal or silence, leave the work unsubmitted.
   - *(feature `quote_approval`)* When `GET /access` shows `key.spend_policy.require_approval: true`, the key cannot launch directly: a launch POST returns `403 approval_required`. The quote's `status` is `awaiting_approval`. Show the price with `quote.approval.url` and ask the user to approve the run on that dashboard page. Only the member who created the key or an organization admin can approve. A member's approval there is the manual confirmation for that quote. Then call `GET /quotes/{quote_id}?wait=60` until `status` changes. On `denied` or `expired`, leave the work unsubmitted and tell the user.
   - A quote that is `ready` because the key's automatic limit approved it (`approval.auto_approved: true`) still needs the user's confirmation in the conversation.
3. **Launch the approved request.** If `can_launch` is false, report the shortfall. *(feature `quotes`)* Launch the confirmed quote with `POST /quotes/{quote_id}/launch`, using the key that asked for the estimate. Send `{}` as the body, or `{"source_token": "<fresh token>"}` when `quote.requires_source_token` is true: quotes never store an `ephemeral_token`. The quote is the idempotency key, so send no `Idempotency-Key` header. A retry returns the run the first launch accepted. The server prices the run again. On `409 quote_price_changed` or `quote_expired`, estimate again and get fresh confirmation. On `409 quote_approval_pending`, wait on the quote as above. Without `quotes`, POST the approved JSON with a durable `Idempotency-Key`. Solidity AutoProver and AutoFuzzer also take `Estimate-Quote-Id` within 15 minutes. If the quote expires, re-estimate the same body. If the price, hold, billing terms or scope changes, get fresh confirmation. AI Auditor and Resolver launches omit the quote header.

Save the accepted `run.id`, `run.dashboard_url` and actual `run.billing.reserved_usd`. To recover an ambiguous approved launch for a supported operation, reuse its endpoint, organization key, idempotency key and logical request body. Supply a fresh ephemeral source token when needed. For a quote launch, POST the same quote's `/launch` again. Recovery and polling of the same run need no new approval. A new billable attempt, including a resolver run following an approved proof, needs its own price approval. Accepted, reservation-backed and unresolved launches have no time-based expiry. Only completed pre-dispatch client failures with no run or reservation may expire after 24 hours. Use `GET /runs` with `client_reference` and follow `next_cursor`. An empty page alone cannot establish that a launch failed. For HTTP failures retry only when `retryable` is true, honor `Retry-After`, and report `code` and `request_id`.

## Follow each hosted run

Save and start monitoring each accepted `run.id` as soon as you have it. Do the same for existing active runs identified in the task. Assign each run to one monitor and resume from its saved ID and state. A shared snapshot monitor can cover several jobs for the same key. Keep every unfinished run covered when another run ends or while the user is deciding whether to cancel. Honor an explicit request to pause or stop monitoring. Access checks and estimates return their results inline.

### Monitor work for the launching key

*(feature `monitoring`)* Use `GET /monitoring` (`GET /v2/monitoring` on the API origin) to discover and track hosted runs, Timeout Resolver runs, and direct Prover jobs in one read-only snapshot. Use the same bearer key that launched the work. If a `prover:access` key cannot read `GET /access` because engine API access is disabled, try one read-only snapshot call with that key. If hosted and direct jobs were launched with different keys, use a separate snapshot for each relevant key.

1. Fetch the first page. The default listing includes active work and jobs with pending results. To recover recent terminal jobs, set `since` to a saved task checkpoint or the time before launching the work. Use an ISO 8601 timestamp with a time zone, such as `2026-12-03T11:00:00Z`. Keep `since` fixed during the follow. Drain `next_cursor` until it is null, keeping `since` and `limit` the same. `limit` applies per source (1–100, default 50). Match jobs by `kind` and `id`, and keep one saved record per job in scope.
2. After a single-page snapshot, call `GET /monitoring?wait=60&after_version=<version>` with the same filters and the previous snapshot's `version`. Set the HTTP and tool timeouts above the wait. If the results span pages, a source is unavailable, or the client cannot hold the request, repeat the full listing about every 60 seconds. Keep following active jobs and jobs with `result_status: pending`. Honor `Retry-After` on retryable failures.
3. Check `sources.runs` and `sources.prover` separately. An empty listing covers only an `ok` source after pagination. For `unavailable` or `not_allowed` sources, a missing deployment, or a known job that disappears, keep following saved IDs through the per-run status endpoint or an authorized Prover client. If you need to discover hosted runs without the snapshot, use `GET /runs` with task-specific filters and confirm the matching IDs.
4. For a hosted run with `result_status: ready`, fetch and save its `result_url` and follow the usual artifact steps if requested. Use its `status_url` if stored hosted progress is stale. Resolve relative `/v2/...` URLs against the API origin. For a `prover_job` with `result_status: ready`, use an existing Prover client and the saved job ID to read the report and verdicts, including partial verdicts from halted jobs. Record terminal failures and unavailable results with the job ID.

### Background monitoring

Use a background task or watcher when the client confirms that changes, exits and expiry will resume this session. Name the poller `certora-run-<run_id>` and save its session task handle beside the launch record. A detached shell command can keep checking while the session stays idle. If you have only a PID, a log, or an unconfirmed notification path, use the foreground fallback. If each scheduler tick invokes the agent, schedule it every 5 minutes and stay quiet on unchanged ticks.

Handle each wake-up in the same turn. Read the changed statuses, retrieve any ready results, and re-arm monitoring for all outstanding IDs before returning control. Do this after a poller exit or expiry too. If re-arming fails or session resumption becomes uncertain, continue in the foreground. Tell the user monitoring will continue without their input only while one of these paths is active.

*(feature `run_batch_wait`)* One monitor can wait on up to 20 active runs with `GET /runs?ids=<id>,<id>&wait=60&after_version=<saved set version>`. Match entries by run ID and keep one saved record and lock per run. Omit `after_version` on the first request for a changed set of IDs and save the newly returned version. Poll terminal runs with pending results separately on the plain polling interval.

### Foreground fallback

Keep the session active and issue one bounded status request per tool call. If replacing a detached poller you started, stop that polling process and take over the same run IDs. Continue until each result, terminal failure, or monitoring blocker has been saved. Resume an interrupted wait using the saved run IDs and last observed states.

### Polling and results

For a hosted run that the snapshot cannot cover, fetch `GET /runs/{run_id}` immediately if there is no saved status. With plain polling, space subsequent status checks about 60 seconds apart. For several runs in the foreground, use batch wait if available. Otherwise, check each ID in turn with short status requests and apply that interval per run.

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
2. When the user asks for files from a run, list `GET /runs/{run_id}/artifacts` through every `next_cursor`, including empty pages. Download the signed URLs directly without the API bearer token into a private staging directory. Match the returned files to the run and revision. Reject paths escaping the staging directory. Report the staged paths. If the user requests integration, inspect each diff and merge files into their normal project locations. Preserve unrelated user edits and recognize already-integrated changes on resume.
3. For an explicitly requested checkout integration, format, build and typecheck the changed files with the project tools. For resolver output, follow [applying a resolution](timeout-resolver.md#applying-a-resolution).
4. Report each explicit rule verdict and identify incomplete coverage or missing evidence. Report integrated paths, local checks, job links and the settled `run.billing.charged_usd` when available. A local typecheck establishes compilation only. Identify any missing artifacts or checks. For a failed run report `run.failure`. On explicit cancellation use `POST /runs/{run_id}/cancel` and poll through shutdown.

For requested GitHub delivery of Solidity AutoProver or AutoFuzzer files, bind the open same-repository PR at estimate and launch with `delivery: {"type":"github_pull_request","pull_request_number":184}` (replace 184). After success, use `POST /runs/{run_id}/generated-files/commit` with `generated_files:write` and an empty body. Report the returned commit SHA or `no_changes`. Recover interrupted delivery by retrying that operation on the same run.
