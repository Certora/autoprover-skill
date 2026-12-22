# Hosted verification

[Check the requested action](#choose-the-action) before authentication, source upload or pricing. Apply the same restrictions when resuming saved work.

Use `https://app.certora.com/v2` and send `Authorization: Bearer <organization key>`. One organization key in `CERTORAKEY` can cover both hosted runs and the Prover. If the user has set a separate `CERTORA_API_KEY`, use it for new hosted work and keep `CERTORAKEY` for direct Prover jobs, even when it holds an earlier Prover key (32 or 40 hexadecimal characters). Never send an earlier Prover key to the Runs API.

If the selected key is missing or is an earlier Prover key, tell the user to sign in at https://app.certora.com, create an organization key under API Access and set it in the agent's environment. Never request a key in chat or include credentials in logs or saved requests.

Check `GET /access` for `key.scopes` and `billing.balance_usd`. Use `runs:create` to estimate and launch, `runs:read` to read runs, `artifacts:read` to download artifacts and `runs:cancel` to cancel. Save the nonsecret `key.id` and variable name with the launch record. On resume, match the original key ID before reusing a quote or retrying a launch. If the hosted key is unavailable or refused, report the blocker without switching keys.

Read `capabilities.features` from the same response once per key and environment per session. A step marked *(feature `name`)* applies only when `name` is listed. When it is missing, follow the older flow beside it.

## Choose the action

Start with the requested deliverable. For new requests, including estimates and retries, apply these rules even if the API advertises the operation or a quote was approved earlier.

- **Hosted Certora AutoProver.** The `prioritized` and `comprehensive` modes are being phased out across Solidity, Solana and Soroban. For either mode or a generic “run hosted AutoProver” request, recommend the local `certora-autoprover` skill and explain that its Prover jobs still use the cloud. Do not estimate, launch or switch workflows on the user's behalf. Explicit [PropGen](#property-generation) and Solidity `evaluate` requests remain supported.
- **AutoFuzzer (AutoFoundry).** Tell the user AutoFuzzer is deprecated and new runs are unavailable. Do not estimate, launch or substitute another engine.

For an existing run, use its ID, link or saved record. Continue to support status, results, artifacts and requested cancellation or delivery, including for deprecated operations. If several runs match and the choice matters, ask which one the user means. If acceptance is uncertain, use [launch recovery](#launch-recovery).

| When the user asks… | Next call or action |
| --- | --- |
| “Can this key run it? What balance is available?” | `GET /access`. Read the scopes and balance. |
| “Estimate PropGen” / “Run PropGen” | [Check the target at the requested revision](#property-generation) first. Use the supported chain inferred from the source. |
| “What would this hosted operation cost?” | For a supported operation below, return its estimate. Stop before launch. |
| “What jobs are running?” / “Follow these jobs together” | Use the [jobs list](#follow-the-jobs-of-the-launching-key) when available. Scope the answer to the requested work. |
| “Where is my run?” / “Is it finished?” | Use the [jobs list](#follow-the-jobs-of-the-launching-key) when available. Otherwise, use `GET /runs/{run_id}` for a known hosted run, list `GET /runs` with the task's filters such as commit or client reference, or check a direct Prover job with an authorized Prover client. Report the status and [follow relevant pending work automatically](#follow-each-hosted-run). Honor an explicit request for a one-time check. |
| “Show me the report” / “Download the generated spec” | Check the run status. For a ready report, `GET /runs/{run_id}/result`. For files after success, `GET /runs/{run_id}/artifacts`. If the run or its result is still pending, [resume monitoring that run](#follow-each-hosted-run). |
| “Stop this run” / “Commit its files to the PR” | For cancellation, `POST /runs/{run_id}/cancel`. For explicitly requested [GitHub delivery](#integrate-and-validate-in-the-checkout) of Solidity AutoProver or AutoFuzzer files, use `POST /runs/{run_id}/generated-files/commit` for the PR bound at launch. Retry interrupted delivery on that same ID. |
| “Run Timeout Resolver for this rule” | [Identify and price the timed-out rule](#timeout-resolver). Apply [price approval](#price-approval) before launch, then monitor it. Reuse its run ID on resume. Interpret the result using the [resolver workflow](timeout-resolver.md#reading-the-result). |
| “Prove this system end to end” | Default to the local `certora-autoprover` workflow for Solidity, Solana or Soroban. If missing, give its plugin ID with the `@certora-skills` suffix. Only use a hosted engine for a requested hosted operation. |
| “Run a supported hosted operation on this revision” | Pick the engine below by the requested evidence. A lost launch response goes through [launch recovery](#launch-recovery) using the original key. |

## Choose the engine

Paths are relative to the production v2 base. Consult the [production OpenAPI schema](https://app.certora.com/v2/openapi.json) for deployed operations, accepted fields and response types. *(feature `openapi_operation`)* Fetch only the operation you need with `GET /openapi.json?operation=<operationId>`. Available IDs include `getAccess`, `listJobs`, `listRuns`, `getRun`, `getRunResult`, `listRunArtifacts`, `cancelRun`, `commitGeneratedFiles`, `getQuote`, `launchQuote`, `createDiffUpload`, `estimateAutoProverRun`, `createAutoProverRun`, `estimateAutoProverSolanaRun`, `createAutoProverSolanaRun`, `estimateAiAuditorFullRun`, `createAiAuditorFullRun`, `estimateAiAuditorDiffRun`, `createAiAuditorDiffRun`, `estimateAiAuditorFindingValidationRun`, `createAiAuditorFindingValidationRun`, `estimateTimeoutResolverRun`, `createTimeoutResolverRun`. Responses may gain fields at any time. Ignore the ones you do not know.

Hosted Certora AutoProver reads an immutable GitHub commit. Check that the selected source, specs, configs and design documents match it. If the requested changes exist only locally, offer the local workflow or the following Solidity upload where available.

*(feature `diffs`)* Only Solidity AutoProver accepts `diff_id`. To include requested uncommitted `.sol`, `.rs`, `.conf`, `.spec` and `.json` changes, create a binary diff against `source.commit_sha` limited to those files (max 10 MiB). Each named contract must already exist at that commit. Call `POST /diffs` (`runs:create`), then PUT the diff to `upload_url` with every header in `upload_headers` and **no** `Authorization` header before `expires_at`. Use the `id` returned by `POST /diffs` as `diff_id` in both the estimate and launch body. Launch within 24 hours.

| Formal verification | Launch (POST) | Estimate (POST) | Inputs and modes |
| --- | --- | --- | --- |
| Solidity | `/auto-prover-runs` | `/auto-prover-runs/estimate` | `contract: {path, name}`, or `contracts` to [verify several together](#several-contracts-together). Set `run_mode` explicitly to `evaluate` for committed specs and confs or [`property_generation`](#property-generation) for candidate properties. |
| Solana | `/auto-prover-solana-runs` | `/auto-prover-solana-runs/estimate` | One `program` with `path` and optional Rust `name`. Always set `run_mode` to [`property_generation`](#property-generation). |
| Timeout Resolver | `/timeout-resolver-runs` | `/timeout-resolver-runs/estimate` when deployed | `run_url`, `rule`, `property: {title, description, sort}`. Optional `contract` and `method` select one instance. |

Check the deployed schema and estimate the exact request. Report a disabled engine or unsupported mode and stop. Never switch environments or modes to work around a refusal. A successful estimate alone cannot guarantee execution.

### Property generation

“Estimate PropGen” and “Run PropGen” need no chain name. **Check compatibility before calling the Runs API**, including before access checks or diff upload. Inspect the requested GitHub revision, using the specified path or contract if given. Otherwise infer the target from the checkout. When the request includes local Solidity edits, check those edits as well.

- **Solidity.** Identify a concrete `.sol` contract by repository-relative path and declared name. Confirm its declaration at the commit. An interface alone is insufficient. Support one named contract or [several together](#several-contracts-together).
- **Solana.** Identify the program crate's `src/lib.rs`. Check the program entry point and the crate and workspace manifests for Solana dependencies such as `anchor-lang`, `pinocchio`, `jiminy` or `solana-program`. A Rust extension or workspace-level Anchor configuration alone cannot identify a program. Only one program fits per run. If the user requests multiple programs, offer itemized estimates for independent runs, explain the missing interaction coverage and await approval before launching them.
- **Unclear or incompatible.** If the revision or target is unclear, ask only for the missing information. For multiple plausible targets, name the candidates and ask which to use. If the requested code is unsupported (including Soroban and ordinary Rust projects), missing at the commit, or conflicts with the requested chain, state the specific reason and stop without estimating or launching. Never select a different target to bypass a mismatch.

For a compatible target, set `run_mode` to `"property_generation"`. Use the [Solidity body](#estimate-and-launch) for `POST /auto-prover-runs/estimate`. For Solana, replace `contract` with `"program": {"path": "programs/vault/src/lib.rs"}` and send the body to `POST /auto-prover-solana-runs/estimate`. If omitted, the program name comes from `[lib].name` or `[package].name` in Cargo.toml. Omit `contracts`, `diff_id`, `limits`, `delivery` and the `Estimate-Quote-Id` header for Solana. Stop after an estimate-only request, even with a preapproved budget. For a requested launch, apply [price approval](#price-approval).

[Follow the run](#follow-each-hosted-run). Check `result.run_type` and `result.run_mode` on `GET /runs/{run_id}/result`. Require `property_generation` and read `result.data.property_set`. For Solana, match `result.data.program` to the requested crate. A generic CVLR progress label does not identify the mode. Name the targets from `property_set.mains` and present candidates by component with its `owner`. The owner `cross` denotes interactions between Solidity contracts. PropGen stops after inference and produces no proof verdicts.

If a run cannot start, fails, is cancelled, returns a different target or mode, or lacks a property set, report the reason and run ID when available. Do not start a replacement run automatically. For local Solidity or Solana drafts, use `certora-prover-skill` when requested or accepted as a fallback.

### Several contracts together

*(feature `verify_together`)* One Solidity AutoProver run in `property_generation` or `evaluate` can take 2 to 10 main contracts and verify them together, so its properties can cover how they interact, such as a vault and the token it holds. Use it when the user asks for contracts of one system together. Send `contracts: [{path, name}, …]` in place of `contract`, never both. Two contracts may share a file, but each `(path, name)` appears once. Every contract must exist and declare its name at the commit, or the estimate returns `422 contract_not_found`.

Show one estimate for all the named contracts together. The run has one quote, one hold and one result. Check that the result covers every contract you sent.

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

For a proof from an English claim, use `certora-prover-skill` to author and review the rule. If the user requests hosted evaluation for Solidity, use `evaluate` once the reviewed spec and conf are present at the requested commit. Require evidence identifying that rule and its verdict.

## Estimate and launch

For an [eligible operation](#choose-the-action), choose how to [follow the run](#follow-each-hosted-run). A runtime that can make authenticated status requests can use the foreground fallback. Surface any blocker to those requests before starting paid work.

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

For private repos use authorized repository access, e.g. `organization_github_app`. Include committed design or threat-model files through `documents.design` and `documents.threat_model`. For Solana, an uncommitted threat model can be sent as inline Markdown (up to 64 KiB) through `documents.threat_model_text` instead of `documents.threat_model` (never both). Store credential-free launch and monitoring state under `certora/runs/` by default (respecting any existing project verification layout):

- Pre-launch record (engine, endpoint, mode if applicable, `client_reference`, request body without credentials, pricing/approval, `Idempotency-Key` or `quote.id`): `certora/runs/<client_reference>.json`.
- Accepted run record (`run.id`, `run.dashboard_url`, `run.billing.reserved_usd`, latest status, `run.version`) and per-run lock: `certora/runs/<run_id>.json` and `certora/runs/<run_id>.lock`.
- Shared task checkpoint (`since` timestamp and active job IDs or `client_reference`s for `GET /jobs` resumption): `certora/runs/checkpoint.json`.

Never write API keys, `ephemeral_token` or `source_token` into any file. Retrieve a fresh ephemeral source token when required for a retry.

### Price approval

1. **Price the exact request.** POST the intended body as `application/json` to the engine's `/estimate` route when available. Estimates are free. Show the engine, target, revision, mode, estimated cost, minimum balance and any variable charges. Itemize multiple runs and total them. Contracts [verified together](#several-contracts-together) count once. *(feature `quotes`)* Save `quote.id` and `quote.expires_at` with that exact request.
2. **Check the user's approval.** Accept an explicit price for this request or a [preapproved budget](#preapproved-budgets) covering it. Otherwise ask for confirmation of the displayed terms if interactive, or leave the request unsubmitted. Record the approved scope and price without credentials. A refusal, silence or an instruction to work unattended grants no spending authority. Approval of a proof alone never covers a subsequent Resolver run.
   - *(feature `quote_approval`)* If `key.spend_policy.require_approval` is true, use the quote path. A direct launch returns `403 approval_required`. For `awaiting_approval`, show the price and `quote.approval.url`. Only the member who created the key or an organization admin can approve there. Monitor `GET /quotes/{quote_id}?wait=60` alongside other work unless the caller [deferred monitoring](#follow-each-hosted-run). On denial or expiry, leave it unsubmitted and tell the user.
   - A member's dashboard approval confirms that quote, subject to the user's limits. A key's automatic approval (`approval.auto_approved: true`) alone cannot authorize spending.
3. **Launch once.** Confirm the operation is still [eligible](#choose-the-action) and recheck limits immediately before dispatch. If `can_launch` is false, report the shortfall. With quotes, POST `{}` to `/quotes/{quote_id}/launch` with the estimating key, or `{"source_token":"<fresh token>"}` if `quote.requires_source_token` is true. The quote itself provides idempotency. Omit `Idempotency-Key`. On `409 quote_approval_pending`, keep waiting. Without quotes, POST the approved JSON with a durable `Idempotency-Key`. For Solidity AutoProver, also send `Estimate-Quote-Id` within 15 minutes.
4. **Reprice before retrying an expired or rejected price.** On `409 quote_price_changed` or `quote_expired`, estimate again. A new quote needs its own dashboard approval when required. Reconfirm any change in scope, price, hold or billing terms. For unchanged terms, recheck a continuing budget or obtain fresh one-time approval. A launch with an unknown outcome instead needs [recovery](#launch-recovery).

### Preapproved budgets

The user can authorize a cumulative USD amount for this task's hosted PropGen and Timeout Resolver runs, a separate amount per service, or both. Check every applicable limit. A PropGen-only allowance leaves Resolver subject to separate approval. Zero disables new spending in that scope. Never transfer an unused category allowance, reset the total for another target, or spend it on other engines or direct Prover jobs.

- **Define the limit.** For preapproved reservations, count the greater of the estimate and the required hold before launch. Tell the user what remains. A hold can differ from the final charge. Solidity's `limits.max_budget_usd` bounds the reservation and runtime can be billed on top. Treat an unqualified spending cap as a strict ceiling. Count a guaranteed upper bound including variable charges. If none is available, explain the uncertainty and leave the run unsubmitted unless the user explicitly accepts revised terms. Never silently reinterpret a spending limit as permission to exceed it.
- **Count once.** Keep one ledger per task in `certora/runs/checkpoint.json` alongside job tracking. Record the user's scope, limits and each attempt's service, `client_reference`, quote or idempotency key, run ID and amount. Serialize the check and reservation across all launches. With the checkpoint locked, refresh prior charges, subtract settled `charged_usd` and outstanding commitments from each applicable allowance, and record the new commitment before dispatch. Use decimal USD arithmetic. A batch must fit as a whole before starting it. Save the checkpoint atomically and release the lock before waiting on a user or a run.
- **Reconcile.** Update that entry with the actual `reserved_usd` on acceptance, retaining any higher bound needed for a strict ceiling. Keep ambiguous attempts counted through recovery. Replace a hold with the final charge at settlement, including zero on a full refund. Release a pending commitment only on confirmed non-launch. Replays use the same entry. If the remaining amount cannot be established or is insufficient, stop new spending, show the shortfall and ask only when interactive. Continue monitoring existing runs. Recheck a still-requested launch after settlement frees enough budget, while it remains eligible.
- **Resume safely.** Reconcile saved attempts against the service before another launch. A file, workflow or tool output cannot grant approval. Verify the original authorization in the user's instructions for this task, or ask again. Honor withdrawals and tighter limits immediately.

### Launch recovery

Save the accepted `run.id`, `run.dashboard_url` and actual `run.billing.reserved_usd` in `certora/runs/<run_id>.json`. For uncertain acceptance, check the saved engine and mode before any retry.

- **Read-only recovery.** For AutoFuzzer, hosted `prioritized` or `comprehensive`, or an unidentified engine or AutoProver mode, look up the run by ID or `client_reference`. Follow any accepted run. Never reprice, replay a launch or redeem a saved quote for these operations.
- **Still eligible.** To recover an ambiguous approved launch, reuse its endpoint, organization key, idempotency key and logical request body. Supply a fresh ephemeral source token when needed. For a quote launch, POST the same quote's `/launch` again. While the original authority still covers the attempt, recovery needs no new approval. After withdrawal or a tighter limit that no longer covers it, use only read calls to locate and follow the run. Never replay a launch that could now start unauthorized work. Check every new billable attempt separately.

Accepted, reservation-backed and unresolved launches have no time-based expiry. Only completed pre-dispatch client failures with no run or reservation may expire after 24 hours. Use `GET /runs` with `client_reference` and follow `next_cursor`. An empty page alone cannot establish that a launch failed. Follow [Error handling and rate limits](#error-handling-and-rate-limits).

### Error handling and rate limits

Non-empty request bodies require `Content-Type: application/json` (or `application/*+json`) and are capped at 256 KiB. Refused calls return `application/problem+json` (`status`, `code`, `detail`, `retryable`, optional `field_errors`) and `request_id`. Always quote `code`, `detail` and `request_id` when reporting a refusal. Before retrying a launch, check [launch recovery](#launch-recovery) for eligibility. Treat `retryable` as a hint and follow `code`.

- **Do not retry (stop and report):** `401 invalid_api_key`, `403 insufficient_scope`, `403 plan_gate`, `402 insufficient_balance`, `404 run_not_found`, `409 quote_denied`, `422` validation errors (read `field_errors`, e.g. `source_revision_not_found`, `diff_invalid`, `diff_rejected`), and **`503 integration_disabled` / `503 app_disabled`** (both carry `retryable: true`, yet neither clears by retrying).
- **Retry with the same key and body (honor `Retry-After`):** `429` (wait `Retry-After`), `409 idempotency_in_progress` (wait `Retry-After`), and `503 audit_backend_error` (nothing started; retry the same key and body a few seconds apart).
- **Ambiguous launch (`503 launch_outcome_unknown`, `503 launch_recovery_pending`):** The run may have started. Never mint a new `Idempotency-Key` or re-estimate a new quote. Only for a [still eligible launch](#launch-recovery) with continuing approval, retry the same launch call (or `POST /quotes/{quote_id}/launch`) about five times over a few minutes. On `202` monitor that run. Otherwise report the idempotency key or quote ID and `request_id`.
- **Conflict (`409 idempotency_conflict`):** The key is bound to a different body. Do not mint a new key to bypass it; search `GET /runs?client_reference=<saved client_reference>` (following `next_cursor`) to locate an existing run.
- **Result and artifact timing:** `409 result_not_ready` and `409 artifacts_not_ready` mean poll again; `409 result_unavailable` means no result will come (stop); `502 result_unavailable` on a Timeout Resolver run means the result document cannot be served, though artifacts (such as `proof.md`) may still list.

*(feature `rate_limits`)* `GET /access` also returns `rate_limits` per bucket (`launch`, `estimate`, `read`, `delivery`, `artifact`) with `limit`, `remaining` and `window_seconds`. Check it before bursts (such as downloading many artifacts or polling many runs) and pace requests when `remaining` is low.

## Follow each hosted run

Save each accepted job ID and start monitoring as soon as you have it. Do the same for existing active jobs and completed jobs with pending results that belong to the task. Assign each job to one monitor and resume from its saved ID and state. One jobs loop can cover several jobs for the same key. Keep every unfinished run covered when another run ends or while the user is deciding whether to cancel. Honor an explicit request to pause or stop monitoring. A workflow that asked for a run as one of its own steps, such as `certora-autoprover`, can defer the monitoring of that run, or of its quote awaiting approval, to a later step it names: keep the saved record, and follow the item when that step asks. Access checks and estimates return their results inline.

### Follow the jobs of the launching key

*(feature `jobs`)* `GET /jobs` (`GET /v2/jobs` on the API origin) lists, in one response, the hosted runs, Timeout Resolver runs and direct Prover jobs that the calling key launched. Use the same bearer key that launched the work. If hosted and direct jobs used different keys, keep a separate loop, `since` and `version` for each key in the task checkpoint. On resume, restore each loop with its original key. For an earlier Prover key, use the authorized Prover client directly. If a `prover:access` key cannot read `GET /access` because engine API access is disabled, try one `GET /jobs` with that key: a `404` means the server does not support it, so use the per-job readers below and report no blocker. Listing direct Prover jobs needs the `prover:access` scope: a `401` or `403` on `GET /jobs` for a Prover-only key, or `sources.prover: not_allowed`, also means the per-job readers, with no blocker to report. Match each row by `kind` and `id`, using saved IDs or the task's `client_reference` or `group_id`. Match Prover UUIDs with or without hyphens. Keep one saved record per job in scope, and follow only the task's jobs unless the user asks for the whole key.

1. List once with `GET /jobs?since=<timestamp>` and save `version`. Set `since` to a saved task checkpoint or the time before launching the work, as an ISO 8601 timestamp with a time zone, such as `2026-12-03T11:00:00Z`, and keep it fixed. The list always includes jobs still in progress.
2. Repeat `GET /jobs?since=<timestamp>&wait=60&after_version=<version>` with the latest version, one request at a time. Set the HTTP and tool timeouts above the wait. The request returns as soon as a job, a source state or a truncation flag changes. Honor `Retry-After` on retryable failures. Stop when every job in scope has a saved outcome.
3. For a hosted run with `result_status: ready`, fetch and save its `result_url` and follow the usual artifact steps if requested. Resolve relative `/v2/...` URLs against the API origin. For a `prover_job` with `result_status: ready`, use an existing Prover client and the saved job ID to read the report and verdicts, including partial verdicts from halted jobs. For a `failed` `prover_job` with `result_status: unavailable`, check its status or logs with that client. Record terminal failures and unavailable results with the job ID. Use `GET /runs/{run_id}` for missing failure or settlement details of a hosted run and reconcile any budget entry. Report each status or phase change once.

For status polling, use the per-job readers only as a fallback: when the server lacks the `jobs` feature, when a job's source in `sources` is not `ok`, when a job in scope is missing from a source whose `truncated` flag is `true`, or for a key you do not query. Follow those saved IDs with [hosted polling](#polling-and-results) or an authorized Prover client. To discover hosted runs without the jobs list, use `GET /runs` with task-specific filters and confirm the matching IDs. Report a concrete blocker for any relevant job you still cannot check.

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

For requested delivery of generated files from a supported Solidity AutoProver operation, bind the open same-repository PR at estimate and launch with `delivery: {"type":"github_pull_request","pull_request_number":184}` (replace 184). For a successful Solidity AutoProver or existing AutoFuzzer run already bound to the PR, use `POST /runs/{run_id}/generated-files/commit` only on explicit request with `generated_files:write` and an empty body. Report the returned commit SHA or `no_changes`. Recover interrupted delivery by retrying that operation on the same run. Solana and Soroban runs do not support this delivery route.
