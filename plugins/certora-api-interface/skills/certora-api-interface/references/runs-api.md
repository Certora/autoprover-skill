# Hosted verification

Use `https://app.certora.com/v2` for hosted runs. Authenticate API requests with `Authorization: Bearer <organization key>`. Use `CERTORAKEY` for a shared prover/REST key or `CERTORA_API_KEY` for a dedicated REST key. Keep credentials out of logs and saved requests. With neither variable set, or with a key of the earlier Certora Prover account in `CERTORAKEY` (32 or 40 hexadecimal characters, which this API does not accept), tell the user to sign in at `https://app.certora.com` and create an organization key on its API Access page, and to set it in the environment the agent runs in. Never ask for a key in the conversation. Every plan includes the API. Check `GET /access` for `key.scopes` and `billing.balance_usd`. Launch and read require `runs:create` and `runs:read`. Downloading artifacts requires `artifacts:read`. Only cancellation requires `runs:cancel`.

Read `capabilities.features` from the same `GET /access` response once per session. A step marked *(feature `name`)* below applies only when `name` is listed. When it is missing, follow the older flow beside it. Deployments only ever add names.

## Choose the action

Start with the requested deliverable. A run ID, dashboard link or saved launch record identifies existing work. If several runs match and the choice matters, ask which one the user means.

| When the user asks… | Next call or action |
| --- | --- |
| “Can this key run it? What balance is available?” | `GET /access`. Read the scopes and balance. |
| “What would this hosted operation cost?” | For a supported operation below, return its estimate. Stop before launch. |
| “What jobs are running?” / “Follow these jobs together” | Use the [jobs list](#follow-the-jobs-of-the-launching-key) when available. Scope the answer to the requested work. |
| “Where is my run?” / “Is it finished?” | Use the [jobs list](#follow-the-jobs-of-the-launching-key) when available. Otherwise, use `GET /runs/{run_id}` for a known hosted run, list `GET /runs` with the task's filters such as commit or client reference, or check a direct Prover job with an authorized Prover client. Report the status and [follow relevant pending work automatically](#follow-each-hosted-run). Honor an explicit request for a one-time check. |
| “Show me the report” / “Download the generated spec” | Check the run status. For a ready report, `GET /runs/{run_id}/result`. For files after success, `GET /runs/{run_id}/artifacts`. If the run or its result is still pending, [resume monitoring that run](#follow-each-hosted-run). |
| “Stop this run” / “Commit its files to the PR” | For cancellation, `POST /runs/{run_id}/cancel`. For explicitly requested delivery to the PR bound at launch, `POST /runs/{run_id}/generated-files/commit`. Retry interrupted delivery on that same ID. |
| “Run Timeout Resolver for this rule” | [Identify and price the timed-out rule](#timeout-resolver). After separate approval, launch and monitor it. Reuse its run ID on resume. Interpret the result using the [resolver workflow](timeout-resolver.md#reading-the-result). |
| “Prove this system end to end” | Use `certora-autoprover`, which covers Solidity contracts and Solana programs and picks its flow from the target. Route a new system proof to that workflow even when the request names a legacy run mode. If the skill is missing, give its plugin ID with the `@certora-skills` suffix. |
| “Run a supported hosted operation on this revision” | Pick the engine below by the requested evidence. A lost launch response goes through [launch recovery](#estimate-and-launch) using the original key. |

## Choose the engine

Paths are relative to the production v2 base. Consult the [production OpenAPI schema](https://app.certora.com/v2/openapi.json) for deployed operations, accepted fields and response types. *(feature `openapi_operation`)* Fetch only the operation you need with `GET /openapi.json?operation=<operationId>`: `getAccess`, `listJobs`, `listRuns`, `getRun`, `getRunResult`, `listRunArtifacts`, `cancelRun`, `commitGeneratedFiles`, `getQuote`, `launchQuote`, `createDiffUpload`, `estimateAutoProverRun`, `createAutoProverRun`, `estimateAutoProverSolanaRun`, `createAutoProverSolanaRun`, `estimateAutoProverSorobanRun`, `createAutoProverSorobanRun`, `estimateAutoFuzzerRun`, `createAutoFuzzerRun`, `estimateAiAuditorFullRun`, `createAiAuditorFullRun`, `estimateAiAuditorDiffRun`, `createAiAuditorDiffRun`, `estimateAiAuditorFindingValidationRun`, `createAiAuditorFindingValidationRun`, `estimateTimeoutResolverRun`, `createTimeoutResolverRun`. Responses may gain fields at any time. Ignore the ones you do not know. AutoProver reads an immutable GitHub commit. Check that the requested source, specs, configs and design documents match that commit, including local changes. *(feature `diffs`)* When `diffs` is in `capabilities.features`, an AutoProver run (in any mode) can apply uncommitted `.sol`, `.rs`, `.conf`, `.spec` and `.json` changes on top of `source.commit_sha`: call `POST /diffs` (`createDiffUpload`, scope `runs:create`), PUT the binary diff (`git add -N . && git diff --binary HEAD`, max 10 MiB) to `upload_url` with every header in `upload_headers` and **no** `Authorization` header before `expires_at`, then pass `id` as `diff_id` in the estimate and launch body (`contract.path` and `contract.name` must still exist at `source.commit_sha`, and launch within 24 hours before the upload expires). Without `diffs`, local uncommitted changes cannot be sent to AutoProver; use the local prover for inputs the service cannot see or express.

| Formal verification | Launch (POST) | Estimate (POST) | Inputs and modes |
| --- | --- | --- | --- |
| Solidity | `/auto-prover-runs` | `/auto-prover-runs/estimate` | `contract: {path, name}`, or `contracts` to [verify several together](#several-contracts-together). Set `run_mode` explicitly to `evaluate` for committed specs and confs or [`property_generation`](#property-generation) for candidate properties. |
| Timeout Resolver | `/timeout-resolver-runs` | `/timeout-resolver-runs/estimate` when deployed | `run_url`, `rule`, `property: {title, description, sort}`. Optional `contract` and `method` select one instance. |

Environments that enable hosted Solana or Soroban AutoProver also expose `/auto-prover-solana-runs` and `/auto-prover-soroban-runs` (with `/estimate` routes). Still route new end-to-end Solana system proofs to `certora-autoprover` when available; hosted `property_generation` is Solidity-only (`/auto-prover-runs`).

Treat `prioritized` and `comprehensive` as legacy modes. Use the existing run endpoints for status, results, artifacts or cancellation. For an ambiguous legacy launch or a saved AutoProver request with no explicit mode, check for an accepted run by ID or `client_reference`. Skip estimates and launch retries for these requests.

### Property generation

Hosted PropGen accepts one named Solidity contract, or [several verified together](#several-contracts-together), at a GitHub commit accessible to Certora. Resolve the target from the checkout or ask if it is unclear. If the target or revision is outside the hosted scope, explain which input is unsupported. For a request to draft properties from local code, use `certora-prover-skill`.

For a hosted PropGen run, use the [Solidity request body](#estimate-and-launch) with `run_mode: "property_generation"`. Send that body to `POST /auto-prover-runs/estimate` and follow [price approval](#price-approval) before launching. The choice of API is separate from confirmation of the displayed price.

[Follow the run](#follow-each-hosted-run) and read `result.data.property_set` from `GET /runs/{run_id}/result`. The hosted mode returns candidate properties by component and ends after inference. `property_set.mains` lists the run's main contracts, and each component's `owner` names the main it belongs to, or `cross` for a component about several of them. Read `mains`, not the deprecated `contract_name`. Present the returned candidates by component. Use the requested proof workflow for later rule authoring and verification. If the hosted run cannot start, ends in failure or cancellation, or has no result, tell the user why. Draft local candidates only when the user requests or accepts that fallback.

### Several contracts together

*(feature `verify_together`)* One AutoProver run in `property_generation` or `evaluate` can take 2 to 10 main contracts and verify them together, so its properties can cover how they interact, such as a vault and the token it holds. Use it when the user asks for contracts of one system together. Send `contracts: [{path, name}, …]` in place of `contract`, never both. Two contracts may share a file, but each `(path, name)` appears once. Every contract must exist and declare its name at the commit, or the estimate returns `422 contract_not_found`. Other run modes and AutoFuzzer refuse `contracts` with `422 validation_error`.

It is one run: one estimate over the files of all the contracts, one quote, one hold and one result. Show it as one priced run that names every contract, not as one price per contract. When reading the result, check that it covers every contract you sent.

Without the feature, or when the estimate or launch answers `422 verify_together_unavailable` (nothing is reserved), the service cannot verify them together in that environment. Tell the user. Offer one run per contract instead, and say that those properties will not cover how the contracts interact. Estimate each run, show the itemized total, and launch only after fresh approval.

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

For private repos use authorized repository access, e.g. `organization_github_app`. Include committed design or threat-model files through `documents.design` and `documents.threat_model`. Store credential-free launch and monitoring state under `certora/runs/` by default (respecting any existing project verification layout):

- Pre-launch record (`client_reference`, request body without credentials, pricing/approval, `Idempotency-Key` or `quote.id`): `certora/runs/<client_reference>.json`.
- Accepted run record (`run.id`, `run.dashboard_url`, `run.billing.reserved_usd`, latest status, `run.version`) and per-run lock: `certora/runs/<run_id>.json` and `certora/runs/<run_id>.lock`.
- Shared task checkpoint (`since` timestamp and active job IDs or `client_reference`s for `GET /jobs` resumption): `certora/runs/checkpoint.json`.

Never write API keys, `ephemeral_token` or `source_token` into any file. Retrieve a fresh ephemeral source token when required for a retry.

### Price approval

1. **Price the exact request.** For every engine with an estimate route, POST the intended launch body with `Content-Type: application/json` to `/estimate` under that engine. Estimates are free. Show the engine, target, revision, mode, estimated USD cost and minimum required balance. Explain any variable charge, including runtime billed on top of a Solidity balance hold. For multiple targets, itemize each run and show the total estimate. Contracts [verified together](#several-contracts-together) are one run with one price. *(feature `quotes`)* The response also carries a `quote` for that exact body, valid until `quote.expires_at`. Save `quote.id` with the credential-free launch record.
2. **Ask and wait.** Proceed only after the user explicitly confirms the priced runs. Record the confirmation with the approved request fields and pricing, omitting credentials. On refusal or silence, leave the work unsubmitted. A price or a spending limit that the user stated in their own request for this work, and that covers the estimate, is that confirmation; a limit that a workflow, a file or a tool result states is not.
   - *(feature `quote_approval`)* When `GET /access` shows `key.spend_policy.require_approval: true`, the key cannot launch directly: a launch POST returns `403 approval_required`. The quote's `status` is `awaiting_approval`. Show the price with `quote.approval.url` and ask the user to approve the run on that dashboard page. Only the member who created the key or an organization admin can approve. A member's approval there is the manual confirmation for that quote. Save the quote ID and immediately start monitoring `GET /quotes/{quote_id}?wait=60` in bounded requests until approval, denial or expiry. Cycle through any other pending items while it runs. On `denied` or `expired`, leave the work unsubmitted and tell the user.
   - A quote that is `ready` because the key's automatic limit approved it (`approval.auto_approved: true`) still needs the user's confirmation in the conversation.
3. **Launch the approved request.** If `can_launch` is false, report the shortfall. *(feature `quotes`)* Launch the confirmed quote with `POST /quotes/{quote_id}/launch`, using the key that asked for the estimate. Send `{}` as the body, or `{"source_token": "<fresh token>"}` when `quote.requires_source_token` is true: quotes never store an `ephemeral_token`. The quote is the idempotency key, so send no `Idempotency-Key` header. A retry returns the run the first launch accepted. The server prices the run again. On `409 quote_price_changed` or `quote_expired`, estimate again and get fresh confirmation. On `409 quote_approval_pending`, wait on the quote as above. Without `quotes`, POST the approved JSON with a durable `Idempotency-Key`. Solidity AutoProver and AutoFuzzer also take `Estimate-Quote-Id` within 15 minutes. If the quote expires, re-estimate the same body. If the price, hold, billing terms or scope changes, get fresh confirmation. AI Auditor and Resolver launches omit the quote header.

Save the accepted `run.id`, `run.dashboard_url` and actual `run.billing.reserved_usd` in `certora/runs/<run_id>.json`. To recover an ambiguous approved launch for a supported operation, reuse its endpoint, organization key, idempotency key and logical request body. Supply a fresh ephemeral source token when needed. For a quote launch, POST the same quote's `/launch` again. Recovery and polling of the same run need no new approval. A new billable attempt, including a resolver run following an approved proof, needs its own price approval. Accepted, reservation-backed and unresolved launches have no time-based expiry. Only completed pre-dispatch client failures with no run or reservation may expire after 24 hours. Use `GET /runs` with `client_reference` and follow `next_cursor`. An empty page alone cannot establish that a launch failed. Handle HTTP failures and rate limits as described in [Error handling and rate limits](#error-handling-and-rate-limits).

### Error handling and rate limits

Non-empty request bodies require `Content-Type: application/json` (or `application/*+json`) and are capped at 256 KiB. Refused calls return `application/problem+json` (`status`, `code`, `detail`, `retryable`, optional `field_errors`) and `request_id`. Always quote `code`, `detail` and `request_id` when reporting a refusal. Treat `retryable` as a hint only — **`code` decides**:

- **Do not retry (stop and report):** `401 invalid_api_key`, `403 insufficient_scope`, `403 plan_gate`, `402 insufficient_balance`, `404 run_not_found`, `409 quote_denied`, `422` validation errors (read `field_errors`, e.g. `source_revision_not_found`, `diff_invalid`, `diff_rejected`), and **`503 integration_disabled` / `503 app_disabled`** (both carry `retryable: true`, yet neither clears by retrying).
- **Retry with the same key and body (honor `Retry-After`):** `429` (wait `Retry-After`), `409 idempotency_in_progress` (wait `Retry-After`), and `503 audit_backend_error` (nothing started; retry the same key and body a few seconds apart).
- **Ambiguous launch (`503 launch_outcome_unknown`, `503 launch_recovery_pending`):** The run may have started. Never mint a new `Idempotency-Key` or re-estimate a new quote. Retry the exact same launch call (or `POST /quotes/{quote_id}/launch`) about five times over a few minutes; on `202` monitor that run, otherwise stop and hand the user the key or quote ID and `request_id`.
- **Conflict (`409 idempotency_conflict`):** The key is bound to a different body. Do not mint a new key to bypass it; search `GET /runs?client_reference=<key>` (following `next_cursor`) to locate an existing run.
- **Result and artifact timing:** `409 result_not_ready` and `409 artifacts_not_ready` mean poll again; `409 result_unavailable` means no result will come (stop); `502 result_unavailable` on a Timeout Resolver run means the result document cannot be served, though artifacts (such as `proof.md`) may still list.

*(feature `rate_limits`)* `GET /access` also returns `rate_limits` per bucket (`launch`, `estimate`, `read`, `delivery`, `artifact`) with `limit`, `remaining` and `window_seconds`. Check it before bursts (such as downloading many artifacts or polling many runs) and pace requests when `remaining` is low.

## Follow each hosted run

Save each accepted job ID and start monitoring as soon as you have it. Do the same for existing active jobs and completed jobs with pending results that belong to the task. Assign each job to one monitor and resume from its saved ID and state. One jobs loop can cover several jobs for the same key. Keep every unfinished run covered when another run ends or while the user is deciding whether to cancel. Honor an explicit request to pause or stop monitoring. A workflow that asked for a run as one of its own steps, such as `certora-autoprover`, can defer the monitoring of that run, or of its quote awaiting approval, to a later step it names: keep the saved record, and follow the item when that step asks. Access checks and estimates return their results inline.

### Follow the jobs of the launching key

*(feature `jobs`)* `GET /jobs` (`GET /v2/jobs` on the API origin) lists, in one response, the hosted runs, Timeout Resolver runs and direct Prover jobs that the calling key launched. Use the same bearer key that launched the work. If hosted and direct jobs were launched with different keys, run one loop per key. If a `prover:access` key cannot read `GET /access` because engine API access is disabled, try one `GET /jobs` with that key: a `404` means the server does not support it, so use the per-job readers below and report no blocker. Listing direct Prover jobs needs the `prover:access` scope: a `401` or `403` on `GET /jobs` for a Prover-only key, or `sources.prover: not_allowed`, also means the per-job readers, with no blocker to report. Match each row by `kind` and `id`, using saved IDs or the task's `client_reference` or `group_id`. Match Prover UUIDs with or without hyphens. Keep one saved record per job in scope, and follow only the task's jobs unless the user asks for the whole key.

1. List once with `GET /jobs?since=<timestamp>` and save `version`. Set `since` to a saved task checkpoint or the time before launching the work, as an ISO 8601 timestamp with a time zone, such as `2026-12-03T11:00:00Z`, and keep it fixed. The list always includes jobs still in progress.
2. Repeat `GET /jobs?since=<timestamp>&wait=60&after_version=<version>` with the latest version, one request at a time. Set the HTTP and tool timeouts above the wait. The request returns as soon as a job, a source state or a truncation flag changes. Honor `Retry-After` on retryable failures. Stop when every job in scope has a saved outcome.
3. For a hosted run with `result_status: ready`, fetch and save its `result_url` and follow the usual artifact steps if requested. Resolve relative `/v2/...` URLs against the API origin. For a `prover_job` with `result_status: ready`, use an existing Prover client and the saved job ID to read the report and verdicts, including partial verdicts from halted jobs. For a `failed` `prover_job` with `result_status: unavailable`, check its status or logs with that client. Record terminal failures and unavailable results with the job ID. Report each status or phase change once.

Use the per-job readers only as a fallback: when the server lacks the `jobs` feature, when a job's source in `sources` is not `ok`, when a job in scope is missing from a source whose `truncated` flag is `true`, or for a key you do not query. Follow those saved IDs with [hosted polling](#polling-and-results) or an authorized Prover client. To discover hosted runs without the jobs list, use `GET /runs` with task-specific filters and confirm the matching IDs. Report a concrete blocker for any relevant job you still cannot check.

### Background monitoring

This section applies to hosted runs only. Follow direct Prover jobs in the foreground.

Use a background task or watcher when the client confirms that changes, exits and expiry will resume this session. Give the poller a task-specific name and save its session task handle beside the launch record. A detached shell command can keep checking while the session stays idle. If you have only a PID, a log, or an unconfirmed notification path, use the foreground fallback. If each scheduler tick invokes the agent, schedule it every 5 minutes and stay quiet on unchanged ticks.

Handle each wake-up in the same turn. Read the changed statuses, retrieve any ready results, and re-arm monitoring for all outstanding IDs before returning control. Do this after a poller exit or expiry too. If re-arming fails or session resumption becomes uncertain, continue in the foreground. Tell the user monitoring will continue without their input only while one of these paths is active.

### Foreground fallback

Keep the session active and issue one bounded status request per tool call. If replacing a detached poller you started, stop that polling process and take over the same run IDs. Continue until each result, terminal failure, or monitoring blocker has been saved. Resume an interrupted wait using the saved run IDs and last observed states.

### Polling and results

For a hosted run that the jobs loop cannot follow, fetch `GET /runs/{run_id}` immediately if there is no saved status. With plain polling, space subsequent status checks about 60 seconds apart. For several runs in the foreground, use batch wait if available. Otherwise, check each ID in turn with short status requests and apply that interval per run.

*(feature `run_wait`)* For a single active run with a saved `run.version`, use `GET /runs/{run_id}?wait=60&after_version=<saved run.version>`. The server holds the request until the version changes, the run becomes terminal, or 60 seconds elapse. Set the HTTP and tool timeouts above the wait, or use plain polling if the tool cannot hold the request. When a succeeded run is still publishing its result, space status checks as in plain polling. A terminal long poll returns immediately.

*(feature `run_batch_wait`)* One monitor can wait on up to 20 active runs with `GET /runs?ids=<id>,<id>&wait=60&after_version=<saved set version>`. Match entries by run ID and keep one saved record and lock per run. Omit `after_version` on the first request for a changed set of IDs and save the newly returned version. Poll terminal runs with pending results separately on the plain polling interval.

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
