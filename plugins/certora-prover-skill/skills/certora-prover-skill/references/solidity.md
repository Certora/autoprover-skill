# Solidity · author and run CVL

Use the project's existing spec, deployment configuration and prover command when they cover the requested claim. Run from the project root with Java 19+, the project's Solidity compiler(s) and `CERTORAKEY` for cloud submissions.

## Build the scene

Identify the concrete main contract, its production entry point and the dependency graph it actually calls. Match the deployed revision, compiler, optimizer, via-IR, EVM version, library links, constructor/initializer arguments and proxy implementation/storage as relevant to the claim. A verified implementation in isolation can still say nothing about the initialized proxy. Distinguish the current deployment from all configurations reachable through upgrades or admin setters.

If a matching setup is missing, use the pinned AutoProver tools. Set `SKILL_DIR` to the installed skill directory. If installation is needed, explain it and obtain approval first.

```bash
ref=$(cat "$SKILL_DIR/AUTOPROVER_REF.txt")
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='url.https://github.com/.insteadOf' GIT_CONFIG_VALUE_0='git@github.com:' \
  uv tool install --python 3.12 --with-executables-from certora-cli \
  "ai-composer[certora-cli] @ git+https://github.com/Certora/AutoProver@$ref"
```

For Foundry use `forge compiler resolve --json -vv`. For Hardhat inspect the resolved build info, including per-file overrides. Match binaries and settings to the production build. Provide versioned compiler executables on this run's PATH (e.g. `solc8.17` for 0.8.17). If AutoSetup cannot express a required override, use a validated project configuration or resolve the discrepancy before submitting.

Example for a Vault that calls Escrow. Substitute the actual contracts and use one group ID across related jobs. AutoSetup submits cloud jobs. Add `--proxy-mapping Proxy=Implementation` when supported by deployment evidence. Use `--clear-cache` when changing the contract set or setup flags.

```bash
group_id=$(python3 -c 'import uuid; print(uuid.uuid4())')
ANTHROPIC_API_KEY=skip-llm-placeholder certora-autosetup \
  --main-contract src/Vault.sol:Vault src/Vault.sol:Vault src/Escrow.sol:Escrow \
  --no-strip-contracts --skip-llm --extra-args "--group_id $group_id"
```

For a long AutoSetup command, use a session handle you can query in bounded waits. Save the cloud job IDs as they appear. If the command is interrupted after submission, [follow the accepted jobs](#follow-the-prover-jobs) before retrying setup.

Check the generated `certora/confs/<Main>.conf`, sanity report and actual call resolution. Copy the sanity spec's imports into the authored spec, including base summaries and call resolution. Confirm each relevant external call reaches an allowed implementation or a justified model covering its state changes, callbacks, return values and failures. Scope dispatch to all production possibilities. An unconstrained return alone cannot model a stateful transfer. Choose each summary, token model and harness with [CVL modeling](cvl-modeling.md), and check every model you add as its [Verify every model](cvl-modeling.md#verify-every-model) section describes.

## Write and prove the user's claim

1. Identify the actors, inputs, starting state, action, expected state and revert behavior in the user's words. Use a CVL rule for a transition, an inductive invariant for a state predicate across all writers, and `satisfy` for an existence claim. Keep units, actors, rounding and quantifiers explicit. Consult the relevant [CVL rules](https://docs.certora.com/en/latest/docs/cvl/rules.html) and [statements](https://docs.certora.com/en/latest/docs/cvl/statements.html). Start from the skeleton for the property's shape in [CVL patterns](cvl-patterns.md).
2. Use symbolic inputs and `env` for the caller, value and block context. Read the pre-state, call the real entry point, then assert the expected result. For required success or failure use `@withrevert` and capture `lastReverted` immediately. An ordinary call discards reverting paths. Ground each `require` in the claim, deployment evidence or a separately proven invariant. Check reachability of the case and both branches where relevant. Leave the code and effects under test executable.
3. Put the spec under `certora/specs/`. Copy the validated conf, set `verify` to `Main:certora/specs/<name>.spec`, enable `rule_sanity: "basic"`, and check rule/method filters. Examine optimistic bounds and imported summaries for effects on this claim. [CVL configuration](cvl-config-and-timeouts.md) gives each key's soundness effect. Add a prover flag only for a diagnosed problem and record why. Complete the three production reviews in the main skill before submitting the proof.

For example, if the requirement is “only the owner may set the fee,” the ABI exposes `owner()` and `setFee(uint256)`, and the production target has no other authorized role, the rule body can be:

```cvl
rule onlyOwnerMaySetFee(env e, uint256 fee) {
    address ownerBefore = owner(e);
    require e.msg.sender != ownerBefore;
    setFee@withrevert(e, fee);
    assert lastReverted, "a non-owner must be rejected";
}
```

For this example, check that a non-owner can reach the call and separately witness a valid owner's successful call. A contract that rejects everyone satisfies the rejection rule. If the claim instead covers every way the fee can change, include all production writers.

```bash
certoraRun "$conf" --compilation_steps_only
# Once the typecheck succeeds:
certoraRun "$conf" --group_id "$group_id" --wait_for_results none
```

Use a fresh group ID for an existing setup if none exists. Save the job ID and report link as soon as the CLI accepts the job. Record the exact spec, conf and revision alongside them.

### Follow the Prover jobs

Start or resume monitoring automatically for each accepted or existing job, in the foreground. Use the job ID from the report link. If the submission was interrupted, recover the ID from the submission log, the matching entry in `.certora_internal/.certora_recent_jobs.json`, or, through `certora-api-interface`, the job of the launching key that matches the task's group ID.

When the `certora-api-interface` skill follows the job with the key that launched it, wait there and do not also run `prover-cli --wait`. Once it reports the job ended, read the result with `--job-id "$job_id" --verdicts` as below. Use the bounded wait below for a job that skill cannot follow, or when it is not installed.

```bash
"$(uv tool dir)"/ai-composer/bin/prover-cli --wait "$job_id" --timeout 45
```

Repeat the bounded wait while it reports `RUNNING`. Give the shell timeout room for the status requests. For several jobs, pass their IDs together. If a wait is interrupted, resume with the same IDs. `CHECK_FAILED` is a status-check error. Retry a transient error or identify the blocker. If a wait call exceeds the tool timeout, use the same installed CLI for paced `--job-id "$job_id" --status-only --format json` checks in the foreground.

When a job ends, inspect its final status and leaf verdicts, vacuity checks, call resolution and failing traces. Use `--job-id "$job_id" --verdicts` with the same CLI for verdicts and counterexamples. Triage each verdict with [spec validation](spec-validation.md). Rerun affected rules after edits to code, spec, dependencies or modeling.
