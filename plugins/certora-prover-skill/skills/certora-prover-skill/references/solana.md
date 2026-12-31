# Solana · author and run CVLR

Follow the project's existing CVLR harness when it models the deployed program. Otherwise use the pinned `certora-cvlr` for Anchor, Pinocchio, jiminy or solana-program. Set `SKILL_DIR` to the installed skill directory. For new tool installations, explain the changes and obtain approval first. Use the Certora key for cloud jobs, loaded by the `export CERTORAKEY=…` line of [SKILL.md](../SKILL.md) in front of each command that runs `certora-cvlr` or `prover-cli`.

```bash
solana_ref=$(cat "$SKILL_DIR/SOLANA_AUTOPROVER_REF.txt")
cvlr() {
  env -u CERTORA GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='url.https://github.com/.insteadOf' \
    GIT_CONFIG_VALUE_0='git@github.com:' uvx --python 3.12 \
    --from "ai-composer[certora-cli] @ git+https://github.com/Certora/AutoProver@$solana_ref" \
    certora-cvlr "$@"
}
cvlr toolchain
```

Install missing prerequisites from the toolchain diagnostic. In the project root, run `cvlr setup . --component <module>` with every existing component you intend to keep and the new one. Supply `--package <name>` consistently for multi-program workspaces. Inspect scaffold and dependency changes against the deployed lockfile, features, program ID and instruction ABI. Explain material differences and resolve them before claiming production coverage. Read the generated reference's `cvlr.md` and the framework-specific instructions in `author.md` for these crate versions. [Certora Solana reference](https://docs.certora.com/en/latest/docs/solana/index.html)

Write the `#[rule]` in the scaffolded `src/certora/specs/<module>.rs`. Start with nondeterministic arguments and accounts. Invoke the production instruction path, including validation, handler and account writeback when relevant. A direct Anchor handler call can bypass signer, owner, PDA, alias and serialization checks. For authorization claims exercise invalid accounts as well as valid ones. The Prover gives each PDA derivation an unconstrained address, so no rule shows that a wrong PDA, seed or bump is refused: check those by reading the source and say so. Model writable flags, token authority and CPI effects when the claim depends on them. A stubbed CPI that leaves balances unchanged cannot establish token conservation. Check success/error paths explicitly with `cvlr_assert!` and justify every `cvlr_assume!`. For a reachable-state invariant, prove initialization and preservation at every writer, including close and reinitialize paths. Verify that summaries and feature gates preserve every effect under test.

After the three production reviews in the main skill, run the exact authored module. For a multi-program workspace append the package option to check and prove.

```bash
cvlr check . --component "$module"
# After a successful check:
cvlr prove . --component "$module"
```

### Follow the Prover jobs

Save the returned report link and job ID, and start monitoring automatically in the foreground. When the `certora-api-interface` skill follows the job with the key that launched it, wait there and do not also run `cvlr wait` or `prover-cli --wait`. Once it reports the job ended, use `cvlr` or `prover-cli --verdicts` only to read the result. For a job that skill cannot follow, or when it is not installed, use the bounded wait below. Use the original Prover report link for the CVLR commands. Resume with the same link for an existing job or an interrupted wait.

```bash
cvlr wait "$report_url" --for 20
```

If you recovered only the job ID, look for the original link in the saved submission output. With `prover-cli` available from the [installed AutoProver tools](solidity.md#build-the-scene) and the launching key in `CERTORAKEY` (loaded as [SKILL.md](../SKILL.md) says), you can read rule verdicts by ID, and wait by ID for a job the jobs list cannot follow.

```bash
"$(uv tool dir)"/ai-composer/bin/prover-cli --wait "$job_id" --timeout 45
"$(uv tool dir)"/ai-composer/bin/prover-cli --job-id "$job_id" --verdicts --chain solana
```

If report access is blocked, record the terminal job status and the missing rule verdict. A finished job status alone gives no rule verdict.

Repeat the bounded wait while the job is queued or running. When it ends, match submitted rule names and per-instance verdicts against the intended properties. For a violation use `cvlr cex "$report_url" --rule "$rule"`. For vacuity, rerun that rule with `--unsat-core` and read `cvlr vacuity "$new_report_url" --rule "$rule"`. Inspect external-call, recursion and loop warnings. An external call may write everything its pointer arguments reach, so a violation can be that havoc rather than the program; a recursive function stays external until `cvlr prove` is given `--recursion-bound N` (recipe K21 in the `reference/` text setup writes). Record unmodeled CPI effects, any optimistic loop or recursion bounds and deployment assumptions with the verdict.
