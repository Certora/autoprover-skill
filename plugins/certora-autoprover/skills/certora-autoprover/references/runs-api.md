# The Certora Runs API

The hosted property generator (`property-generation.md`), the hosted spec evaluator (`spec-evaluation.md`) and the Timeout Resolver (`timeout-resolver.md`) are all driven through the Certora Runs API. This page holds what they share: the key, the optional additions a deployment serves, how the API answers, starting a run exactly once, approval keys, waiting for a run, reading its result and what it costs. Each service's page says what is its own.

Every call is a plain HTTPS request, by whatever means your agent has. Every call carries the key as a bearer token, sends and receives JSON, and answers with a `request_id`. `<base>` is `https://app.certora.com`.

## The key

The organization API key is in the environment variable `CERTORAKEY`, the same key the prover runs on. The user creates it on the API Access page of the organization, which is the **API** entry in the sidebar at `app.certora.com`. Each service's page lists the permissions it needs. Permissions cannot be changed after the key is created. A key from the older `prover.certora.com` settings is not an organization API key, and the Runs API answers it with `401 invalid_api_key`. The Runs API also needs a plan that includes it. Never print the key.

Before the first run of a service, read the key's permissions from `GET <base>/v2/access`. `key.scopes` lists them. Do not test `capabilities.run_types`: it is the same fixed list for every key and proves nothing. `billing.balance_usd` is the organization's balance. `capabilities.features` lists the optional additions the deployment serves (*Optional additions*). Read it from the same reply.

The organization's own limits can show on any call, this one included. `403 plan_gate` means the plan does not include the Runs API, and its `detail` names the plan that does. `503 integration_disabled` means an administrator turned API access off. `503 app_disabled` means the service is off. Both 503s carry `retryable: true`, and neither clears by retrying. Report the code and continue without the service.

## Optional additions

A deployment can serve additions that make waiting and approval easier for an agent. `capabilities.features` in `GET <base>/v2/access` names the ones it serves. Read the list once per session, with the permissions, and keep it for the session. A step on these pages marked *(with `<name>`)* applies only when `<name>` is in that list. When it is not, follow the step written beside it, which works on every deployment. A deployment only ever adds names. Ignore a name these pages do not mention.

The names these pages use:

- `run_wait` and `run_version`: a read of a run waits until the run changes (*Waiting*).
- `run_batch_wait`: one read waits on up to 20 runs (*Waiting*).
- `result_status`: `run.result.status` tells a result that is still coming from one that never will (*Waiting*).
- `quotes`: an estimate stores the body it priced as a quote, and the quote launches exactly that body (*Launching from a quote*).
- `quote_approval`: a key can require a member's approval before each run (*Approval keys*).
- `rate_limits`: `GET <base>/v2/access` reports the request allowance left (*How the API answers*).
- `openapi_operation`: the API's contract can be read one operation at a time (*How the API answers*).
- `diffs`: a run can take a diff of uncommitted changes on top of its commit (`spec-evaluation.md`, *Uploading the diff*).

## How the API answers

Send an ordinary `User-Agent` header, curl's default for one. The API's edge refuses some HTTP library defaults, Python `urllib`'s among them, with a plain-text `403` that reads `error code: 1010`. That reply is not a Runs API refusal and has no `code`. Send it again with another `User-Agent`.

A refused call answers with `application/problem+json`. The body holds `status`, `code`, `detail`, `retryable`, and sometimes `field_errors`. When you report a refusal, quote `code`, `detail`, and `request_id`. A 422 names the bad field in `field_errors`. A 429 carries a `Retry-After` header in seconds. Wait that long, then retry. Read `retryable` as a hint only: `code` decides, and these pages name each code that is worth another call. A request body is capped at 256 KiB. Replies can gain fields at any time. Ignore the fields you do not know.

These refusals can come from any call:

- `401 invalid_api_key`: the key is wrong, revoked, or not an organization API key. Stop and ask the user for a valid key.
- `403 insufficient_scope`: the key lacks a permission the call needs. `detail` names it. Stop and ask for a key that has it.
- `403 approval_required`: the key requires a member's approval before each run, so it cannot launch directly. Launch from a quote instead (*Approval keys*).
- `402 insufficient_balance`: the organization's balance cannot cover the hold. Tell the user to top up the balance, and launch nothing else.
- `404 run_not_found`: the service cannot see the run you named, or the key belongs to another organization than the run's owner. Check the run and the key.
- `503 audit_backend_error`: the service could not reach its backend, and nothing started. Retry with the same idempotency key and the same body, a few seconds apart.
- `409 idempotency_in_progress`: a request with the same key is still being handled. Wait the `Retry-After` seconds, then send the same request again.

*(with `rate_limits`)* `GET <base>/v2/access` also holds `rate_limits`, one entry per bucket (`launch`, `estimate`, `read`, `delivery`, `artifact`), each with its `limit`, `remaining` and `window_seconds`. Read it before a burst of calls, such as downloading many artifacts or waiting on several runs at once, and space the calls out when `remaining` is low, rather than finding the limit with a 429.

To check a field or a code, read the API's contract at `<base>/v2/openapi.json`. *(with `openapi_operation`)* Read one operation instead: `<base>/v2/openapi.json?operation=<operationId>` returns that operation and only the schemas it uses. The operations these pages call are `getAccess`, `estimateTimeoutResolverRun`, `createTimeoutResolverRun`, `getQuote`, `launchQuote`, `listRuns`, `getRun`, `getRunResult`, `listRunArtifacts`, `cancelRun` and `createDiffUpload`.

## Starting a run exactly once

A create call needs an `Idempotency-Key` header of 1 to 200 characters, and the same string goes in the body as `client_reference`. Each service's page says how to build the key from the input it launches, and where to record it. When you first send a key, write it and the exact body you sent to that file. On a retry or a resume, send the stored body under the stored key. Do not build the request again, because a body you rebuild is a body that can differ.

The service ties a key to the organization, the API key and the endpoint, and compares bodies as JSON values: key order and whitespace do not matter, any changed value does. Then:

- The same key and the same body return the same run and start nothing. A record that holds a run never expires, so this holds across later sessions too.
- A refused launch may be answered with the same refusal for up to 24 hours, even after its cause is fixed.
- A key sent under another API key is a new key. A new key starts a new run, and a new run is a new charge.

`409 idempotency_conflict` means the key is already bound to a different request. Any change to the body counts. Reaching this refusal without meaning to is a sign that the body was rebuilt instead of replayed, and the first request launched. Do not mint a key to get past it. List the runs for that `client_reference`, and use the run that exists. A new key belongs only to an attempt you mean to start, and its body is recorded with it.

A `503 launch_outcome_unknown` is the one refusal that leaves the outcome open: the run has possibly started. Retry the create call with the original key and the unchanged body, a few seconds apart. The service looks for a recovered run before it replays anything, so the original key is what surfaces a run that did start. Never mint a second key for the same attempt, because that starts a second paid run. A `202` naming a run settles it, whether that is the replayed success or a run the service recovered: wait on that run. Another `launch_outcome_unknown`, or a `503 launch_recovery_pending`, means the outcome is still open. Retry the same key about five times over a few minutes, then stop and hand the user the key and the run link. Launch nothing else.

The run list tells you whether a run exists: `GET <base>/v2/runs?run_type=<run_type>&client_reference=<key>`. A run in the list is the one to wait on. An empty list proves nothing: `client_reference` is written only after a launch returns a run id, so an ambiguous launch leaves it unset while the run exists. An empty list is never permission to create.

### Launching from a quote

*(with `quotes`)* An estimate's reply also carries a `quote`: the body it priced, stored for 24 hours. `quote.id` names it, `quote.estimated_cost_usd` is its price, `quote.status` says what it allows now, and `quote.expires_at` ends it. Launch the run from the quote, not from the create call:

- `POST <base>/v2/quotes/<quote_id>/launch`, as JSON, with `{}` as the body and no `Idempotency-Key`. The quote is the idempotency key: it launches at most one run, and the same call sent again returns that run, at any later time. The reply is the same `202` with a `run` object as the create call's.
- Record `quote.id` beside the key and the body, in the file the service's page names, before the first launch call. On a retry, on a `503 launch_outcome_unknown` and on a resume, send the same launch call for the same quote. Do not estimate again to retry a launch that may have started.
- The body still holds `client_reference`, so the run list finds the run by it, and `GET <base>/v2/quotes/<quote_id>` names the run in `quote.run_id` once it launched.
- Only the API key that asked for the quote can read or launch it.
- The launch prices the run again. `409 quote_price_changed` means it now costs more than the quote, and `409 quote_expired` means the 24 hours passed before a launch. Both started nothing. Estimate the stored body again, record the new `quote.id`, and launch that quote. A higher price needs the same consent the first one did.

When the deployment does not list `quotes`, use the create call above.

### Approval keys

*(with `quote_approval`)* A key can be created to require a member's approval before each run. `key.spend_policy.require_approval` in `GET <base>/v2/access` says whether this key is one. The create call refuses such a key with `403 approval_required`, so it always launches from a quote:

1. Estimate the body. The reply's `quote.status` is `awaiting_approval`, or `ready` when the price is within the key's automatic limit (`key.spend_policy.auto_approve_up_to_usd`). In that case `quote.approval.auto_approved` is true. Record `quote.id` as *Launching from a quote* says.
2. For `awaiting_approval`, give the user, in one message, the service, the target, the price and `quote.approval.url`, and say that the member who created the key or an organization admin approves or denies it on that page. Do not approve it yourself.
3. Wait for the decision with `GET <base>/v2/quotes/<quote_id>?wait=60`, one request per shell call, the same way *Waiting* waits on a run. The request returns as soon as the quote is no longer `awaiting_approval`, or after 60 seconds. Give it a client timeout above 60 seconds, curl's `--max-time 90` for one.
4. At `ready`, launch the quote. At `denied`, the run must not start: tell the user, and continue the way the service's page says for a launch that is blocked. At `expired`, nobody decided in 24 hours. Tell the user, and estimate again only if they ask. A launch sent while the quote is `awaiting_approval` answers `409 quote_approval_pending` with a `Retry-After`. Wait, then go on waiting on the quote. `409 quote_denied` is final.

Each service's page says when to wait for the decision.

## Waiting

Wait for a run in the foreground, the same way `prover-loop.md` (*Waiting for a run*) waits for a prover job. Each wait is one shell call. Save each reply to a file and read it with the `ai-composer` tool's Python. The reply has `run.status`. A refusal has no `run`, and its `status` and `code` say why. The call ends early when the run reaches `succeeded`, `failed` or `cancelled`, or when the reply is a 4xx refusal.

How a call waits depends on the deployment:

- *(with `run_wait`)* The call is one request, `GET <base>/v2/runs/<run_id>?wait=60&after_version=<version>`. `<version>` is the `run.version` of the last reply you saved. Leave `after_version` out on the first call, and when a reply has no `run.version`. The server holds the request until the run changes or is terminal, for up to 60 seconds, so give it a client timeout above that, curl's `--max-time 90` for one. A change of status or phase therefore reaches you within seconds. Send the next call as soon as one returns: the server paces its own reads.
- Otherwise the call polls `GET <base>/v2/runs/<run_id>` every 60 seconds and stops after 90 seconds at most.

*(with `run_batch_wait`)* When you own several runs at once, several resolver runs for one, one call can wait on all of them: `GET <base>/v2/runs?ids=<id>,<id>,...&wait=60&after_version=<version>`, with up to 20 ids. `<version>` is the top-level `version` of the previous reply, left out on the first call. The reply holds `runs` in the order asked. It returns when any of them changes, so check each one. An unknown id makes the whole call answer `404`.

A `429` refusal means wait and make the same call again. Any other 4xx refusal means stop waiting and report the code: the key was revoked, lost a permission, or names another organization, and calling again does not change that. If the status is still another value, write a one-line progress note (elapsed time, the status and `run.progress.phase`) and make the same call again. Repeat until the run is `succeeded`, `failed` or `cancelled`. The bound follows the rule in `prover-loop.md`: 90 seconds fits a 2-minute shell timeout, and a longer bound needs a longer timeout passed on every call. Do not wait through a background monitor, a timer or a turn that ends in the hope of a notice. A sub-agent that started the run never ends its turn while the run is moving.

`run.status` is one of `queued`, `running`, `finalizing`, `succeeded`, `failed`, `cancelling`, `cancelled`. Stop waiting at `succeeded`, `failed`, or `cancelled`. The other values mean the run is still moving. `run.progress` is null while the run is `queued`. From `running` on, `run.progress.phase` names the current step.

`succeeded` means the run finished. `run.result.available` says whether its result can be served. It stays false on a succeeded run whose result was never written. *(with `result_status`)* `run.result.status` says more, and decides instead: `ready` means read the result now, `pending` means it is not there yet, so wait on the run again, and `unavailable` means no result will come. `failed` means the run did not complete. Then `run.failure` holds `code`, `detail`, and `retryable`. Quote `code` and `detail` in your report. Do not start a new run because `retryable` is true. Ask the user first.

To stop a run, cancel it: `POST <base>/v2/runs/<run_id>/cancel`, as JSON, with an empty object as the body. A `202` means the cancellation was taken, and the run moves through `cancelling` to `cancelled`. A `200` means the run was past cancelling already, `finalizing` included, and the reply's `run.status` is the real state. Neither answer is an error.

## Reading the result

Read the result once the run is `succeeded`, and *(with `result_status`)* once `run.result.status` is `ready`: `GET <base>/v2/runs/<run_id>/result`. The reply body is `{request_id, result}`. The envelope carries `result.schema_version`, the string `"1"`, beside `result.run_id` and `result.run_type`, and the document is `result.data`. Each service's page says what the document holds.

`409 result_not_ready` means the result is not there yet. Wait on the run a few more times. `409 result_unavailable` means the run ended without a result: a failed or cancelled run, or a succeeded run whose `run.result.available` is false, or *(with `result_status`)* whose `run.result.status` is `unavailable`. Never start a second run to get around either.

## Cost

A run is charged to the organization's balance. At launch the service holds an amount, and at settlement it refunds the unused part. `run.billing.reserved_usd` is the hold and `run.billing.charged_usd` the settled charge, which `GET <base>/v2/runs/<run_id>` shows once the run settles.
