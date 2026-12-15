# Evaluating the specs with the hosted spec evaluator

The hosted spec evaluator is AutoProver's `evaluate` run mode, run as a service. Give it a repository, a commit, a main contract and a diff of the files this run wrote. It applies the diff and runs every conf of the project as it is written. It maps each rule to the properties it proves, and judges each property. It writes no specs. Its report says three things: how much of the property list the specs attempt, how faithfully the rules state those properties, and which specs and confs did not run.

Phase 6b uses it as a reviewer from outside the run. The run's own judge reads one unit at a time, against the run's own property list. The evaluator reads all the specs together, against a property list it infers on its own. Its feedback goes back into Phase 6 (and sometimes Phase 4), and the evaluation runs again, until the specs meet the target or stop improving.

You drive it through the Certora Runs API. `runs-api.md` holds what every Runs API service shares: the key, the optional additions a deployment serves, how the API answers, starting a run exactly once, approval keys, waiting, reading the result, and cost. This page says what is the evaluator's own.

## When the project qualifies

The service clones the project from GitHub and applies the diff on top. All of these must hold before you use it:

- The project root is inside a git repository whose `origin` remote is on `github.com`. Write `<repo>` for its `https://github.com/<owner>/<name>` form, without `.git`.
- Write `<sha>` for the full `git rev-parse HEAD`. Whether GitHub has that commit is for the estimate to say (*Estimate*), since a shallow clone cannot tell.
- `diffs` is in `capabilities.features` of `GET <base>/v2/access` (`runs-api.md`, *Optional additions*). Without it the service cannot see the files this run wrote.
- The key in `CERTORAKEY` holds `runs:create` and `runs:read` (`runs-api.md`, *The key*).
- The setup does not depend on changes the diff cannot carry. The diff carries only `.sol`, `.spec`, `.conf` and `.json` files. Some changes do not reach the service: changes to `foundry.toml`, `remappings.txt` or lock files, and dependencies that are installed but not committed. A conf that needs such a change fails to build there.

## When something blocks it

A failed check above, a refused estimate and a refused launch each name a cause that the user can usually fix. The user can push the commit, or commit and push the build changes. The user can also create a key with the permissions, install the organization's Certora GitHub app on the repository, or top up the balance. Tell the user which cause it is, and what fixes it. Then ask whether they want to fix it before you continue. When they have, run the checks again. When they decline, or the request said to work without asking, skip Phase 6b and go to Phase 7. The report then says that the specs were not evaluated, and why. Do not push, commit or stash yourself.

## The target and when to stop

Each round is one evaluate run. Three numbers come from its report (*Reading the numbers*):

- **coverage**: the share of the evaluated properties that some rule attempts.
- **faithfulness**: the share of the attempted properties whose rules state them exactly.
- **unrun**: the count of confs in scope that did not run to a result. Add the count of specs whose confs do not check every rule on every method.

The target is coverage 100%, faithfulness 100% and unrun 0. Compare each round with the best earlier value of each number, on the same property list. If one of these is true, the round makes progress: its coverage is higher than the best coverage, its faithfulness is higher than the best faithfulness, or its unrun is lower than the lowest unrun. Do not compare with the previous round only, because a loop that goes up and down does not make progress.

Stop the loop, and go to Phase 7, at the first of these:

1. A round meets the target.
2. Three rounds in a row make no progress.
3. The prover budget of the run (SKILL.md, *Prover budget*) no longer covers a full run of each unit the feedback reopens.
4. Two runs in a row fail (*Failed runs*).
5. The user asks you to stop.

The first round has no earlier round, so it always makes progress. There is no other cap on the number of rounds. Each round is paid: tell the user the price of each round before you launch it (*Estimate*).

## The property list

Start with the property list that the evaluator infers. It is independent of the list this run wrote, so a gap it finds is a gap this run did not see.

In targeted-property mode, the user agreed to the properties to prove, and the inferred list measures a whole contract that nobody asked for. There, evaluate against this run's own full suite from the first round (*Using this run's suite*).

In full mode, if the inferred list does not fit the contract, you can switch to this run's own suite one time, after a round. First read each property that the round reports as not attempted or not faithful, against the code. If at least a third of them are not properties of this contract, switch. Such a property states behavior that the code does not have and does not claim, repeats another property, or is about another contract. Write down each such property with the reason, in `certora/speceval/switch.json` (`{"after_round": <N>, "reason": "<one paragraph>", "properties": [{"id": "...", "why": "..."}]}`). The switch is one way. The best values and the count of rounds without progress start again from zero, because the two lists give numbers that cannot be compared. Phase 7 reports the switch, its reason and the numbers on both lists.

A property is not off the list because it is hard to prove, because this run decided to skip it, or because its rule fails. Those are the gaps the loop exists to close.

### Using this run's suite

Write `certora/properties/full.property-suite.json` now, as SKILL.md (*Full suite*) describes, and run `validate-properties` on it. Send its path as `documents.property_suite` in the body (*Estimate*). The evaluator then maps rules to properties by their `@property` tags. Do not change the statement of a property in a suite: later phases never reword a property (SKILL.md, Phase 4). If the evaluator names a defect in the statement itself, add a corrected property to the same suite, with `"source": "added"`. Write the pair, and the round whose feedback asked for it, in that round's `plan.md`.

## The diff

Make a new diff in each round, after Phase 6 converged. The diff is the whole difference between `<sha>` and the files the round evaluates: the specs, confs and harness contracts that this run wrote, the source edits of Phase 3, and, after a switch, the property suites. Make it with a temporary git index, so the user's own index is not touched:

```bash
cd "$(git rev-parse --show-toplevel)"
mkdir -p certora/speceval/round-<N>
idx=$(mktemp -d)/index
cp "$(git rev-parse --git-path index)" "$idx"
paths=('*.sol' '*.spec' '*.conf' 'certora/properties/*.json'
       ':(exclude,glob)**/.certora_internal/**' ':(exclude,glob)**/emv-*/**'
       ':(exclude,glob)**/.CertoraProverLiteReports/**' ':(exclude)certora/evaluate')
GIT_INDEX_FILE="$idx" git add -N -- "${paths[@]}"
GIT_INDEX_FILE="$idx" git diff --binary HEAD -- "${paths[@]}" > certora/speceval/round-<N>/changes.diff
GIT_INDEX_FILE="$idx" git diff --stat HEAD -- "${paths[@]}"
```

The commands run from the repository root, so the paths in the diff are relative to it. Then check the diff before you send it:

- Every `.spec` and `.conf` that a unit of this run uses, and every `.sol` file that this run added, is in the `--stat` list. `git add -N` skips ignored files. For each file that is missing, run `git check-ignore -v <path>`, then add it to the temporary index with `git add -N -f -- <path>` and make the diff again.
- The diff is at most 10 MB. A larger diff holds files the service does not need: find them in the `--stat` list and add an exclude for them.
- The diff changes no file that the user changed and this run did not. To find such files, compare the `--stat` list with `certora/analysis/source_edits.json` and with the files this run wrote. Tell the user about each such file before the first round, because the service then evaluates their uncommitted change too.

Write the sha256 of the file as `<diff_sha>` (`shasum -a 256` or `sha256sum`).

## Uploading the diff

`POST <base>/v2/diffs`, as JSON, with `{}` as the body. The reply holds `diff.id`, `diff.upload_url`, `diff.upload_headers` and `diff.expires_at`. Upload the file with every header in `diff.upload_headers`, before `diff.expires_at` (one hour):

```bash
curl -sS -X PUT --data-binary @certora/speceval/round-<N>/changes.diff \
  -H "Content-Type: <the Content-Type of upload_headers>" \
  -H "x-amz-tagging: <the x-amz-tagging of upload_headers>" \
  "<diff.upload_url>"
```

Send each header the reply names, with its value exactly as given. A `403` from the upload means a header is missing or changed, or the URL expired: ask for a new upload with `POST <base>/v2/diffs`. Never print the upload URL in your report: it is a credential for one hour.

Estimate and launch right after the upload. An upload that no run uses is deleted after about a day, so a quote that waits longer than that for approval fails at launch. Then upload the diff again and start the round over with the new `diff.id`, and with `<U>` one higher in the key (*Launching*).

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
  "run_mode": "evaluate",
  "diff_id": "<diff.id>",
  "client_reference": "<key>"
}
```

`contract.path` is relative to the repository root. Choose `authentication.type` as `property-generation.md` (*Estimate*) describes. After a switch, and in targeted-property mode, add `"documents": { "property_suite": "<repository-relative path of certora/properties/full.property-suite.json>" }`. If Phase 1 found a design document, also add its path as `documents.design`. `<key>` is the idempotency key from *Launching*.

The reply holds `estimate.estimated_cost_usd`, `estimate.balance_usd`, `estimate.can_launch` and `estimate.estimate_quote_id`, and *(with `quotes`)* a `quote` for this body. An evaluate run has a fixed estimate. Before the first round, tell the user the price of one round, and that each round is charged. Say that the loop stops at the target, or after three rounds in a row without progress. Ask for their go-ahead, unless the request said to work without asking. Then, if `can_launch` is true, launch each round. Say in one line that the round was launched, with its price. *(with `quote_approval`)* A quote that is `awaiting_approval` is waited on, as `runs-api.md` (*Approval keys*) describes.

A refusal of the estimate is handled as in `property-generation.md` (*Estimate*): the same codes mean the same causes. `422 diff_invalid` on `diff_id` means the id was made for another key or `Data-Api-Target`, or is no longer valid: upload the diff again. At launch, `422 diff_rejected` means the upload is missing, expired or over 10 MB: check the size, then upload again.

## Launching

Launch exactly once per round, as `runs-api.md` (*Starting a run exactly once*) describes. Build the idempotency key from the input: `speceval-<name>-<sha>-<ContractName>-r<N>-<D>-u<U>`. `<name>` is the repository name and `<N>` is the round number. `<D>` is the first 12 characters of `<diff_sha>`. `<U>` is the count of uploads in this round, 1 for the first. It is at most 200 characters. Shorten `<name>`, never the other parts. The same string is `client_reference`. Record the key, the exact body and `<diff_sha>` in `certora/speceval/keys.json`, under the round, before the first send.

`POST <base>/v2/auto-prover-runs`, as JSON, with the header `Idempotency-Key: <key>` and the body you estimated. *(with `quotes`)* Launch the estimate's quote instead, as `runs-api.md` (*Launching from a quote*) describes, and record `quote.id` with the key.

A `202` holds `run.id` and `run.status`. Write `{"round": <N>, "run_id": "<run.id>", "key": "<key>", "diff_sha256": "<diff_sha>"}` to `certora/speceval/round-<N>/run.json`. Every refusal is handled as in `runs-api.md`. A refusal you cannot fix stops the loop (*When something blocks it*).

## Waiting

A run takes from tens of minutes to a few hours: it runs every conf in scope on the Prover. Wait for it in the foreground, as `runs-api.md` (*Waiting*) describes. While you wait, do not change any file that the diff holds. The next round needs to start from the state this round evaluated.

## Failed runs

`failed` means the run did not complete. Read `run.failure.code` and `run.failure.detail`:

- A failure in the patch phase means the diff did not apply on `<sha>`, or it holds a file type the service refuses. Fix the diff, and start the round again with a new upload and a new key (*Launching*).
- Any other failure: quote `code` and `detail` to the user. Do not start a new run because `retryable` is true. Ask the user first.

Log every launched run, failed ones too (*The attempts log*). A failed run does not count as a round without progress. Two failed runs in a row stop the loop.

## Reading the numbers

Read the result as `runs-api.md` (*Reading the result*) describes, and save the whole reply to `certora/speceval/round-<N>/result.json` before you read anything from it. Check that `result.run_type` is `auto_prover` and `result.run_mode` is `evaluate`. The report is in `result.data.report`. Its `evaluation_summary` holds the counts:

```bash
"$(uv tool dir)"/ai-composer/bin/python - certora/speceval/round-<N>/result.json <<'EOF'
import json, sys
r = json.load(open(sys.argv[1]))["result"]["data"]["report"]
s = r["evaluation_summary"]
p, c, sp = s["properties"], s["confs"], s["specs"]
coverage = p["attempted"] / p["total"] if p["total"] else 0.0
faithfulness = p["faithfulness_exact"] / p["attempted"] if p["attempted"] else 0.0
unrun = (c["in_scope"] - c["ran"]) + sp["incomplete"] + sp["orphaned"] + sp["unknown"]
print(json.dumps({"coverage": round(coverage, 4), "faithfulness": round(faithfulness, 4),
                  "unrun": unrun, "evaluation_summary": s}))
EOF
```

These numbers are the round's numbers. Do not compute them in another way, and do not adjust them by hand.

## The attempts log

`certora/speceval/attempts.jsonl` records every launched run, one line each, in launch order. It is the record that Phase 7 reports from, and the record that shows the loop was not gamed. These rules hold for it:

- Append one line to it only in the step below, right after you saved a run's `result.json`, or right after the run failed. Never at another time.
- Never write a line for a run that was not launched, or for a run that has not ended.
- Never write numbers that do not come from that run's `result.json`.
- Never edit, reorder or delete a line. A line that is wrong stays, and the next line says why it is wrong, in `note`.
- Never change the log to make the loop stop, or to make it go on.

Each line is chained to the line before it by a hash, so a change to an earlier line shows. Append with the command below. `<status>` is `succeeded` or `failed`. `<source>` is `inferred` or `suite`. `<note>` is one sentence, or empty:

```bash
"$(uv tool dir)"/ai-composer/bin/python - <N> <status> <source> "<note>" <<'EOF'
import hashlib, json, os, sys
n, status, source, note = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
d = f"certora/speceval/round-{n}"
run = json.load(open(f"{d}/run.json"))
log = "certora/speceval/attempts.jsonl"
lines = [json.loads(l) for l in open(log)] if os.path.exists(log) else []
prev = lines[-1]["hash"] if lines else "0" * 64
metrics = None
if status == "succeeded":
    r = json.load(open(f"{d}/result.json"))["result"]
    s = r["data"]["report"]["evaluation_summary"]
    p, c, sp = s["properties"], s["confs"], s["specs"]
    metrics = {
        "coverage": round(p["attempted"] / p["total"], 4) if p["total"] else 0.0,
        "faithfulness": round(p["faithfulness_exact"] / p["attempted"], 4) if p["attempted"] else 0.0,
        "unrun": (c["in_scope"] - c["ran"]) + sp["incomplete"] + sp["orphaned"] + sp["unknown"],
        "evaluation_summary": s,
    }
    result_sha = hashlib.sha256(open(f"{d}/result.json", "rb").read()).hexdigest()
else:
    result_sha = None
same = [l for l in lines if l["property_source"] == source and l["metrics"]]
best = None
if same:
    best = {"coverage": max(l["metrics"]["coverage"] for l in same),
            "faithfulness": max(l["metrics"]["faithfulness"] for l in same),
            "unrun": min(l["metrics"]["unrun"] for l in same)}
streak = same[-1]["no_progress_streak"] if same else 0
progress = None
if metrics:
    progress = best is None or (metrics["coverage"] > best["coverage"]
        or metrics["faithfulness"] > best["faithfulness"] or metrics["unrun"] < best["unrun"])
    streak = 0 if progress else streak + 1
target_met = bool(metrics and metrics["coverage"] == 1 and metrics["faithfulness"] == 1
                  and metrics["unrun"] == 0)
entry = {"round": n, "run_id": run["run_id"], "key": run["key"],
         "diff_sha256": run["diff_sha256"], "status": status, "property_source": source,
         "result_sha256": result_sha, "metrics": metrics, "progress": progress,
         "no_progress_streak": streak, "target_met": target_met, "note": note, "prev": prev}
body = json.dumps(entry, sort_keys=True, separators=(",", ":"))
entry["hash"] = hashlib.sha256((prev + body).encode()).hexdigest()
with open(log, "a") as f:
    f.write(json.dumps(entry, sort_keys=True) + "\n")
print(json.dumps(entry, indent=2))
EOF
```

The printed line says whether the round made progress, the count of rounds in a row without progress, and whether the target is met. Use it to decide whether to stop (*The target and when to stop*).

Phase 7 checks the log before it reports from it:

```bash
"$(uv tool dir)"/ai-composer/bin/python - <<'EOF'
import hashlib, json
prev = "0" * 64
for i, line in enumerate(open("certora/speceval/attempts.jsonl"), 1):
    e = json.loads(line)
    h = e.pop("hash")
    body = json.dumps(e, sort_keys=True, separators=(",", ":"))
    assert e["prev"] == prev, f"line {i}: chain broken"
    assert hashlib.sha256((prev + body).encode()).hexdigest() == h, f"line {i}: changed after it was written"
    if e["result_sha256"]:
        d = f"certora/speceval/round-{e['round']}/result.json"
        assert hashlib.sha256(open(d, "rb").read()).hexdigest() == e["result_sha256"], f"line {i}: {d} changed"
    prev = h
print("attempts log intact")
EOF
```

If the check fails, do not repair the log. Report the failure and the line it names in Phase 7.

## Acting on the feedback

Read the round's report before you change anything. Write the plan to `certora/speceval/round-<N>/plan.md`: each item of feedback below that the round reports, the phase it sends you back to, the unit it reopens, and what you will change. Then go back to the earliest phase that the plan names. Run the flow forward from there to the end of Phase 6 again, for the reopened units only. The per-unit round cap (SKILL.md, *Per-unit round cap / deadlock*) starts again from zero for a unit that a round of the evaluator reopened. The prover budget does not start again.

The report fields below are in `result.data.report`. In `conf_coverage[]`, `methods_excluded` is a list of `{rule, methods}`, and `unchecked_combinations` lists the method combinations that no conf runs:

| What the report says | Where to look | Go back to |
|---|---|---|
| A property that no rule attempts | `properties[]` whose `coverage.status` is `uncovered` | Phase 4: add it, in the evaluator's words, to the suite of its component, with `"source": "added"`. Or write in the plan why it is not a property of this contract (*The property list*). Then Phase 6 for that unit. |
| A property that the rules cover only in part | `coverage.status` `partial`, and its `coverage.reason` | Phase 6: the generator of the unit gets the reason as judge feedback, and extends or adds rules. |
| A rule that does not state its property, or states only part of it | `coverage.faithfulness.status` `wrong` or `partial`, and `coverage.faithfulness.note` | Phase 6: the generator gets the note, and rewrites the rule so that it asserts the claim as stated. |
| A rule that can pass vacuously | `coverage.faithfulness.vacuity_risk` true | Phase 6: rewrite the rule, or add the `satisfy` check that shows its assertion is reachable. |
| A rule or method that no conf runs | `conf_coverage[]` with `status` `orphaned` or `incomplete`, `rules_unchecked_before_completion`, `methods_excluded`, and `unchecked` remarks in `rule_feedback` | Phase 6: change the confs so that they run every rule on every method. |
| A conf that does not build or run on the service | `conf_coverage[].runs`, `build-failed` remarks | Phase 3 if the setup is the cause, for example a compiler, a remapping or a file that the diff did not carry. Otherwise Phase 6. |
| A rule that the evaluator cannot place | `unmapped-rule` remarks | Phase 4: state the property that the rule proves, in the suite of its unit. If the rule checks nothing about the contract, delete it. |
| A doubtful modeling choice | other `rule_feedback` remarks: a tolerance with no stated source, an environment model that removes real behavior, a filter, an optimistic flag | Phase 6, or Phase 5 for a summary. A remark you disagree with is answered in the unit's commentary, with the reason, and not by a change. |
| A concern about the scene | `scene` | Phase 3. |

When a property that the evaluator adds is one this run had and dropped in Phase 4, read the drop reason again. If the reason still holds against the code, keep the property dropped and write the reason in the plan. It stays in the numbers.

### What you must not do to raise the numbers

The numbers measure the specs. A change that moves a number without making the specs prove more of the contract is not allowed:

- Do not weaken a rule so that the Prover verifies it.
- Do not delete or comment out a rule that fails or that the evaluator judges wrong. The one exception: a rule that states the same claim faithfully replaces it.
- Do not add a filter, a method exclusion or a `rule` selection to a conf to close a coverage gap. Close it by running the rule on the methods.
- Do not move a spec or a conf into a directory that the evaluator skips: `lib/`, a hidden directory, a dependency root or `certora/evaluate/`.
- Do not leave a spec or a conf out of the diff.
- Do not add an `@property` tag, or a comment, that claims a rule proves a property it does not prove.
- Do not add vacuous or trivial rules so that a property counts as attempted.
- Do not change the statement of a property (*Using this run's suite*).
- Do not add a weaker copy of a property to match what a rule asserts.
- Do not write to `certora/speceval/attempts.jsonl` outside the step in *The attempts log*.

Prime directive 2 still holds: a rule that fails because it shows a bug is a success. A round whose numbers fall because a faithful rule now shows a violation is a better round, and Phase 7 says so.

## What Phase 7 reports

- The property list that each round used. If there was a switch, the switch and its reason.
- One row per launched run: round, run id, status, coverage, faithfulness, unrun, progress, and the charge (`run.billing.charged_usd`).
- The reason the loop stopped (*The target and when to stop*).
- For the last round that succeeded: each property still not attempted or not exact, with the evaluator's reason and this run's answer to it. Each conf or spec still counted in unrun, with the reason.
- The result of the log check.

## Cost

An evaluate run is charged as `runs-api.md` (*Cost*) describes. It has a fixed estimate. It also runs prover jobs on the service, outside this run's prover budget and its group id, so the budget count does not see them.
