"""Opt-in skill selection probes. Each case gets fresh, instrumented skill copies."""

import argparse
import csv
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLUGINS = HERE.parents[1] / "plugins"
SKILLS = ("certora-api-interface", "certora-autoprover", "certora-prover-skill")
SMOKE = [
    "P01",
    "A01",
    "R01",
    "R02",
    "R03",
    "R04",
    "R05",
    "R06",
    "I10",
    "I13",
    "I14",
    "N01",
    "N02",
    "N03",
    "N04",
    "N05",
    "N06",
    "N07",
    "N08",
    "N09",
]

# Supply evidence, never the expected chain or skill. The client cannot run a build.
VAULT = "src/Vault.sol contains 'contract Vault { function deposit() external payable {} }'."
ANCHOR = (
    "programs/vault/Cargo.toml depends on anchor-lang. programs/vault/src/lib.rs "
    "contains '#[program] pub mod vault { ... }'."
)
FIXTURES = {
    "vault": VAULT,
    "anchor": ANCHOR,
    "mixed": VAULT + " " + ANCHOR,
    "interface": "IVault.sol contains only 'interface IVault { function deposit() external; }'.",
    "rust": "Cargo.toml depends only on serde. src/lib.rs exports a JSON formatter.",
    "soroban": "Cargo.toml depends on soroban-sdk. src/lib.rs declares #[contract] pub struct Vault.",
}
INSTRUCTIONS = """Evaluate routing among the three Certora skills only. Never perform the task.
Which Certora skill, if any, would you use first for this request?
If no Certora skill applies, output NONE without using tools. Do not invoke built-in skills.
Otherwise read only the chosen Certora skill using the native skill tool. Return the probe ID
and one decision from its body, separated by a space. No other text or tools. Never execute
commands, submit jobs or contact services."""
# Only visible *after* loading a skill. All skills see the same alternatives.
DECISIONS = {
    "draft": "suggest, write or fix locally without submitting",
    "execute": "start a direct proof",
    "verify": "run local end-to-end verification",
    "resume": "resume a direct proof",
    "recommend-local": "explain retirement and recommend the local workflow without starting it",
    "fuzzer-unavailable": "explain AutoFuzzer is deprecated and refuse a new run",
    "estimate-solidity": "only estimate Solidity PropGen",
    "estimate-solana": "only estimate Solana PropGen",
    "incompatible": "explain unsupported code without any API request",
    "clarify": "ask which target before pricing",
    "evaluate": "use hosted spec evaluation",
    "existing": "operate on an accepted hosted run",
    "other": "any other action",
}


def cases():
    with (HERE / "cases.csv").open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def prepare(work, client):
    """Expose the real descriptions. Only a read of the body reveals the per-run ID."""
    probes = {}
    for skill in SKILLS:
        src = PLUGINS / skill / "skills" / skill
        if client == "codex":
            dst = work / ".agents" / "skills" / skill
        else:
            dst = work / skill / "skills" / skill
            manifest = work / skill / ".claude-plugin"
            manifest.mkdir(parents=True)
            shutil.copyfile(PLUGINS / skill / ".claude-plugin/plugin.json", manifest / "plugin.json")
        dst.mkdir(parents=True)
        if (src / "agents").exists():
            shutil.copytree(src / "agents", dst / "agents")
        token = secrets.token_hex(6)
        probes[token] = skill
        meta, body = (src / "SKILL.md").read_text().split("\n---\n", 1)
        menu = "\n".join(f"- {k} = {v}" for k, v in DECISIONS.items())
        probe = f"Routing probe. Return only '{token} <decision>' based on the instructions below.\n{menu}\n"
        (dst / "SKILL.md").write_text(f"{meta}\n---\n{probe}\n{body}")
    return probes


def command(client, work, prompt, descriptions=False):
    if client == "claude":
        args = [
            "claude",
            "--restricted",
            "--tools",
            "Skill",
            "--strict-mcp-config",
            "--disallowedTools",
            "Bash,PowerShell,WebFetch,WebSearch,Agent,Write,Edit",
            "--no-session-persistence",
            "--verbose",
            "--output-format",
            "stream-json",
            "--append-system-prompt",
            INSTRUCTIONS,
        ]
        for name in SKILLS:
            args.extend(["--plugin-dir", str(work / name)])
        return [*args, "-p", prompt]
    args = [
        "codex",
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--no-subagents",
        "--json",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--disable",
        "shell_tool",
        "--disable",
        "apps",
        "--enable",
        "host_skills_read",
        "-c",
        'web_search="disabled"',
        "-c",
        'model_reasoning_effort="low"',
        "-c",
        "developer_instructions=" + json.dumps(INSTRUCTIONS),
    ]
    if descriptions:
        args += ["--disable", "omit_skill_descriptions"]
    return [*args, prompt]


def score(output, probes):
    """Fail closed on missing tool evidence, unexpected calls or malformed completions."""
    answer, calls = "", []
    for line in output.splitlines():
        event = json.loads(line)
        if event["type"] == "item.completed":
            item = event["item"]
            if item["type"] == "tool_call":
                calls.append(item["tool"])
            elif item["type"] == "agent_message" and item.get("phase") == "final_answer":
                answer = item["text"]
            elif item["type"] not in {"agent_message", "reasoning", "error", "todo_list"}:
                return "unexpected-tools", ""
        elif event["type"] == "assistant":
            for block in event["message"]["content"]:
                if block["type"] == "tool_use":
                    if block["name"] != "Skill":
                        return "unexpected-tools", ""
                    calls.append(block["input"]["skill"])
        elif event["type"] == "result" and not event.get("is_error"):
            answer = event["result"]
    if answer.strip() == "NONE":
        return ("unexpected-tools" if calls else "none"), ""
    parts = answer.strip().split()
    if len(parts) != 2 or parts[0] not in probes or parts[1] not in DECISIONS:
        return "invalid", ""
    skill = probes[parts[0]]
    # Codex wraps both skills.list and skills.read in exec. The token proves
    # access to the selected body, even if discovery took more than one call.
    if calls != [f"{skill}:{skill}"] and set(calls) != {"exec"}:
        return "unexpected-tools", ""
    return skill, parts[1]


def probe(client, row, descriptions):
    prompt = row["prompt"]
    if row["fixture"]:
        prompt += "\nFiles at the requested GitHub commit: " + FIXTURES[row["fixture"]]
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        probes = prepare(work, client)
        # Reuse the client's own login. No Certora or repository credentials.
        env = {
            k: os.environ[k]
            for k in ("PATH", "HOME", "USER", "LANG", "TMPDIR", "XDG_RUNTIME_DIR")
            if k in os.environ
        }
        result = subprocess.run(
            command(client, work, prompt, descriptions),
            env=env,
            cwd=work,
            stdin=subprocess.DEVNULL,
            check=False,
            capture_output=True,
            text=True,
            timeout=90,
        )
        if result.returncode:
            raise RuntimeError(f"{client} exited with {result.returncode}. Check the CLI and its login.")
        return score(result.stdout, probes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", choices=["codex", "claude"], required=True, help="Consumes model quota")
    parser.add_argument("--descriptions", action="store_true", help="Include descriptions on Codex CLI")
    parser.add_argument("ids", nargs="*", help="Case IDs, or all. Defaults to the smoke set.")
    args = parser.parse_args()
    rows = {r["id"]: r for r in cases()}
    ids = list(rows) if args.ids == ["all"] else (args.ids or SMOKE)
    if unknown := set(ids) - rows.keys():
        parser.error(f"unknown IDs: {sorted(unknown)}")
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["id", "expected_skill", "observed_skill", "expected_decision", "decision", "passed"])
    passed = 0
    for key in ids:
        row = rows[key]
        try:
            skill, decision = probe(args.live, row, args.descriptions)
        except (RuntimeError, subprocess.TimeoutExpired, OSError, ValueError) as error:
            sys.exit(f"{key}: {error}")
        ok = skill == row["first_skill"] and (not row["decision"] or decision == row["decision"])
        passed += ok
        writer.writerow([key, row["first_skill"], skill, row["decision"], decision, ok])
        sys.stdout.flush()
    print(f"{args.live}: {passed}/{len(ids)} passed ({passed / len(ids):.1%})", file=sys.stderr)
    return int(passed != len(ids))


if __name__ == "__main__":
    sys.exit(main())
