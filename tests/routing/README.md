# Test skill selection

[The case table](cases.csv) contains English and French requests without a skill prefix.
`first_skill` is the intended entry point. Use `none` for direct answers and requests
that need clarification before picking a workflow. Later handoffs are outside this check.
For example, writing a specific rule starts with the guided skill even if the user
also wants the API to evaluate it later.

## On every pull request

With Python 3.12, PyYAML and the two CLIs on PATH, run the same checks as CI.

```sh
python3 -m unittest discover -s tests/routing -v
```

[CI](../../.github/workflows/check.yml) pins the client versions. The tests use temporary
homes, dummy credentials and a loopback server that rejects inference. They check the
catalog each CLI actually sends, implicit invocation settings, case data and scoring.
They require no model or Certora account.

## Before a release

Use signed-in CLI profiles with no other Certora skills installed. Live probes consume
model quota. Start with the 20 smoke cases, or specify individual IDs.

```sh
python3 tests/routing/run.py --live codex --descriptions > codex.csv
python3 tests/routing/run.py --live claude > claude.csv
python3 tests/routing/run.py --live codex N02 N03 N04
```

Omit `--descriptions` to measure the Codex CLI default, which can hide skill descriptions.
To run every request in a fresh session on each client, replace the selection with `all`.

```sh
python3 tests/routing/run.py --live codex --descriptions all > codex-all.csv
python3 tests/routing/run.py --live claude all > claude-all.csv
```

Each row reports the observed skill and decision. The command writes the pass rate to
stderr and exits nonzero on any failure. A blank expected decision checks selection alone.
Review failed IDs individually, especially any incorrect choice to start a paid service.

## What the probes measure

Each client receives temporary copies of the three entry points with their original
frontmatter. Codex loads project skills and Claude Code loads plugins. The model chooses a
skill or abstains. A random ID and a shared decision menu inside each body provide evidence
of a read. The menu appears only after selection. Cases with a fixture include a short
summary of the files at a synthetic commit. N03 and N04 have identical user text and
different source evidence.

The harness disables shell access and supplies no Certora credentials. It asks for a
decision without running the underlying task. A correct answer requires a matching ID
and tool activity. Claude Code reports the named invocation. Codex combines discovery
and reads under generic tool events, so the ID confirms access to the reported skill
but cannot establish the exact order of multiple reads. A `none` result requires zero
tool calls. The probes do not execute the workflow or measure unprompted chat behavior.
Keep full workflow scenarios in the individual plugins’ `evals/evals.json` files.
