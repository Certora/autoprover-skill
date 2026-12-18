"""PR checks: real CLI discovery with a loopback-only fake model, no logins or model usage."""

import json
import os
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import yaml
from run import (
    DECISIONS,
    FIXTURES,
    PLUGINS,
    SKILLS,
    SMOKE,
    cases,
    command,
    prepare,
    score,
)


class RoutingTests(unittest.TestCase):
    def test_implicit_invocation(self):
        for name in SKILLS:
            with self.subTest(name=name):
                root = PLUGINS / name / "skills" / name
                meta = yaml.safe_load((root / "SKILL.md").read_text().split("---\n")[1])
                self.assertIs(meta.get("disable-model-invocation", False), False)
                config = root / "agents/openai.yaml"
                if config.exists():
                    policy = yaml.safe_load(config.read_text()).get("policy", {})
                    self.assertIs(policy.get("allow_implicit_invocation", True), True)

    def test_cases(self):
        matrix = cases()
        self.assertEqual(len(matrix), len({r["id"] for r in matrix}))
        self.assertEqual(len(matrix), len({(r["prompt"], r["fixture"]) for r in matrix}))
        self.assertTrue(set(SMOKE) <= {r["id"] for r in matrix})
        for row in matrix:
            with self.subTest(case=row["id"]):
                self.assertIn(row["first_skill"], (*SKILLS, "none"))
                self.assertIn(row["decision"], (*DECISIONS, ""))
                self.assertIn(row["fixture"], (*FIXTURES, ""))
                self.assertTrue(row["prompt"].strip())
                self.assertFalse(any(name in row["prompt"] for name in SKILLS))
        for lang in ("EN", "FR"):
            self.assertEqual({r["first_skill"] for r in matrix if r["language"] == lang}, {*SKILLS, "none"})

    def test_probe_evidence(self):
        probes = {"random": "certora-prover-skill"}
        call = '{"type":"item.completed","item":{"type":"tool_call","tool":"exec"}}\n'
        result = '{"type":"item.completed","item":{"type":"agent_message","phase":"final_answer","text":"random draft"}}'
        self.assertEqual(score(call + result, probes), ("certora-prover-skill", "draft"))
        self.assertNotEqual(score(result, probes)[0], "certora-prover-skill")
        self.assertEqual(score(call + call + result, probes), ("certora-prover-skill", "draft"))
        shell = '{"type":"item.completed","item":{"type":"command_execution"}}\n'
        self.assertEqual(score(call + shell + result, probes)[0], "unexpected-tools")
        self.assertEqual(score(shell + result.replace("random draft", "NONE"), probes)[0], "unexpected-tools")
        self.assertNotEqual(
            score(call + result.replace("random", "wrong"), probes)[0], "certora-prover-skill"
        )
        self.assertNotEqual(score(call + result.replace("random draft", "NONE"), probes)[0], "none")
        tool = {
            "type": "tool_use",
            "name": "Skill",
            "input": {"skill": "certora-prover-skill:certora-prover-skill"},
        }
        event = json.dumps({"type": "assistant", "message": {"content": [tool]}})
        answer = '{"type":"result","result":"random draft"}'
        self.assertEqual(score(event + "\n" + answer, probes), ("certora-prover-skill", "draft"))
        self.assertEqual(score(event + "\n" + event + "\n" + answer, probes)[0], "unexpected-tools")
        self.assertEqual(score('{"type":"result","result":"NONE"}', probes), ("none", ""))


class Capture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_error(404)

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if "input" in data or "messages" in data:
            self.server.requests.append(data)
        self.send_error(400, "Offline discovery only")


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), Capture)
        self.server.requests = []
        self.addCleanup(self.server.server_close)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)

    def check_catalog(self, client, descriptions=False):
        base = f"http://127.0.0.1:{self.server.server_port}"
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "project"
            work.mkdir()
            probes = prepare(work, client)
            env = {
                "PATH": os.environ["PATH"],
                "HOME": tmp,
                "NO_PROXY": "127.0.0.1",
                "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
                "DISABLE_AUTOUPDATER": "1",
                "ANTHROPIC_BASE_URL": base,
                "ANTHROPIC_API_KEY": "offline-placeholder",
            }
            args = command(client, work, "Write a CVL rule for the vault.", descriptions)
            if client == "codex":
                args[2:2] = [
                    "-c",
                    'model_provider="offline"',
                    "-c",
                    'model_providers.offline.name="offline"',
                    "-c",
                    f'model_providers.offline.base_url="{base}/v1"',
                    "-c",
                    'model_providers.offline.wire_api="responses"',
                    "-c",
                    "analytics.enabled=false",
                ]
            # The expected 400 prevents inference. Only inspect the catalog sent to the model.
            result = subprocess.run(
                args,
                cwd=work,
                env=env,
                stdin=subprocess.DEVNULL,
                check=False,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertTrue(self.server.requests, (result.stderr + result.stdout)[-500:])
            request = max(self.server.requests, key=lambda x: len(str(x)))
            catalog = json.dumps(request)
            for tool in request.get("tools", []):
                self.assertNotIn(tool.get("name"), {"Bash", "exec_command", "shell", "WebFetch"})
                self.assertNotEqual(tool.get("type"), "web_search")
            for name in SKILLS:
                entry = name if client == "codex" else f"{name}:{name}"
                self.assertIn(f"- {entry}:", catalog)
                if descriptions or client == "claude":
                    md = PLUGINS / name / "skills" / name / "SKILL.md"
                    desc = yaml.safe_load(md.read_text().split("---\n")[1])["description"]
                    self.assertIn(json.dumps(desc)[1:-1], catalog)
            for token in probes:
                self.assertNotIn(token, catalog)

    def test_codex(self):
        self.check_catalog("codex")

    def test_codex_with_descriptions(self):
        self.check_catalog("codex", descriptions=True)

    def test_claude(self):
        self.check_catalog("claude")
