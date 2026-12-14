# Follow Prover jobs with the jobs list

*(feature `jobs`)* `GET https://app.certora.com/v2/jobs` lists, in one response, the direct Prover jobs and hosted runs that the calling key launched. Call it with the key that launched the Prover jobs, usually `CERTORAKEY`, as `Authorization: Bearer <key>`. Never print the key. Send an ordinary `User-Agent`, such as curl's: the API's edge refuses some library defaults with `403` and Cloudflare error 1010. Listing Prover jobs needs a Certora API key with the `prover:access` scope.

The list is optional. Follow the jobs with the bounded [Solidity](solidity.md#follow-the-prover-jobs) or [Solana](solana.md#follow-the-prover-jobs) wait instead, and report no blocker for it, when:

- `GET /v2/jobs` answers `404`: the server does not support it.
- It answers `401` or `403`: the key is a Prover-only key or lacks the permission.
- `sources.prover` is `not_allowed`.

## Follow the jobs of the launching key

Match each `prover_job` row by `id` against the saved job IDs, with or without hyphens, or by the task's `group_id`. Follow only the task's jobs unless the user asks for the whole key.

1. List once with `GET /v2/jobs?since=<timestamp>` and save `version`. Set `since` to a saved task checkpoint or the time before launching the jobs, as an ISO 8601 timestamp with a time zone, such as `2026-12-03T11:00:00Z`, and keep it fixed. The list always includes jobs still in progress.
2. Repeat `GET /v2/jobs?since=<timestamp>&wait=60&after_version=<version>` with the latest version, one request at a time, in the foreground. Set the HTTP and tool timeouts above the wait. The request returns as soon as a job, a source state or a truncation flag changes. Honor `Retry-After` on `429` and other retryable failures. Stop when every task job has a saved outcome.
3. Once a row shows its job ended, read the verdicts with the chain's Prover CLI reader, including the partial verdicts of a halted job. For a `failed` job with `result_status: unavailable`, check its status or logs through the Prover CLI. Record terminal failures and unavailable results with the job ID. Report each status change once.

Use the bounded wait for a job only while `sources.prover` is not `ok`, or while the job is missing from the list and `truncated.prover` is `true`. Go back to the list alone once the source is `ok` again. Report a concrete blocker for any task job you still cannot check.
