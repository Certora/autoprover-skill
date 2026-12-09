# Static data-flow rules

**Status of this file: not exercised.** Nothing below was run while building this skill; neither engine was installed on the machine it was built on. Treat every command and every piece of rule syntax as a pointer to the docs, read the docs page for the installed version before using it, and replace this notice with what you verified once you have.

## When a property goes here

A property of the shape "no value from A reaches B" or "every C passes through D" is a claim about *all* paths, and a test visits only the paths its generator finds. Examples: no request value reaches a SQL string, a shell command or a file path unescaped; no stored secret reaches a response or a log call; every route handler is registered behind the authentication middleware.

Route such a property to a static rule **and** a dynamic check. The rule covers paths no test reached. The dynamic check gives a replayable counterexample when the flow is real, and catches what the engine cannot follow. Neither replaces the other.

## What a static result is worth

- **A match is a lead.** Confirm it by driving the flow with a dynamic check. Confirmed: the check fails and is a finding. Not drivable: report the lead as unconfirmed, with the path the engine printed.
- **Silence is "not found within the engine's model".** Report it as `HELD (static)` only together with the engine, the rule, and the limits that apply: flows through dynamic property access, framework wiring by decorators or string names, serialization, storage round trips, and `eval` are commonly lost. An engine that follows taint only inside one function says nothing about a flow that crosses two.
- **The control for a rule is its fixture pair**: `autoprover/rules/<slug>/<rule>.bad.ts`, a minimal file where the rule must fire, and `<rule>.ok.ts`, where it must not (the same flow, sanitized). Run the rule on both before you run it on the project. A rule that stays silent on its own bad fixture is vacuous.

## Engines

**Semgrep** (`https://semgrep.dev/docs/`). Rules are YAML; taint rules use `mode: taint` with sources, sinks and sanitizers. The open-source engine tracks taint within a single function; cross-function and cross-file analysis is a feature of the commercial engine. State which engine ran. Check current platform support before relying on it on Windows. Pages to read: rule syntax, taint mode, testing rules.

**CodeQL** (`https://codeql.github.com/docs/`). Queries are written in QL against a database built from the source; data flow is tracked across functions and files. Its licence restricts use on code that is not open source: the user must confirm they are entitled to run it on this codebase before you do. Pages to read: CodeQL for JavaScript and TypeScript, analyzing data flow, the CLI's database and analyze commands.

**Neither installed.** Do not hand-roll a grep and call it a rule. Check the property dynamically where a test can reach the flow, and report the unreached paths as a coverage gap.

## Recording

In `property_checks.json`, a statically checked property has `"checker": "static"`, the engine and its version, the rule file, and the two fixtures. `mutation-gate.mjs` skips these entries. The report lists, per rule: the engine, whether the bad fixture fired and the ok fixture stayed silent, the matches on the project, and which of them a dynamic check confirmed.

For cryptographic library usage targets (OpenSSL / `node:crypto`, BoringSSL, libsodium), see **`references/crypto-static-symbolic.md`** and the bundled Semgrep rule pack + bad/ok fixture pair under **`assets/crypto-rules/semgrep/`**.
