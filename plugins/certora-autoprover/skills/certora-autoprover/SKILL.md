---
name: certora-autoprover
description: End-to-end formal verification of a Solidity contract, a Solana program, or a Soroban contract with the Certora Prover. The skill detects the target from the request and the project (a Foundry or Hardhat project, an Anchor, Pinocchio, jiminy or solana-program crate, or a Soroban contract crate on soroban-sdk 22 or 25), analyzes the system's components, sets up the prover, formulates security properties (invariants, safety properties, attack vectors) per component, formalizes them as CVL or CVLR rules, and iterates the prover until every rule is verified, excused as a suspected bug, or skipped with justification — ending with a verification report. Use this whenever the user wants to formally verify a contract or a program, prove properties about one, or write and check CVL or CVLR rules — e.g. "formally verify src/Vault.sol:Vault", "verify the Solana program in programs/vault", "formally verify the Soroban contract in contracts/token", "come up with properties for this contract and prove them". Also use it when the user asks to "audit X with the prover" or wants machine-checked guarantees rather than a manual review.
license: GPL-3.0-only
compatibility: >-
  Requires uv, a Certora key for the cloud prover (the certora-api-interface skill signs the
  agent in to get one, or the user sets CERTORAKEY), and network access to app.certora.com,
  prover.certora.com, docs.certora.com and github.com. A Solidity target also needs Java 19+,
  forge or node to read the project's build plan, network access to app.certora.com and
  data-api.certora.com, and the compilers the project pins, which the skill installs with
  solc-select. A Solana target also needs rustup, a C compiler and network access to crates.io;
  the skill checks for the pinned Rust toolchain, cargo certora-sbf, the Solana platform tools
  and rustfilt, and installs them with the user's go-ahead. A Soroban target also needs rustup,
  a C compiler and network access to crates.io; the skill checks for the pinned Rust toolchains
  and the wasm32v1-none target, and installs them with the user's go-ahead. No model API key is
  needed. The optional hosted services of the Solidity and Solana flows run through the
  certora-api-interface skill. The Solana flow can also use Lusterna, if the user has installed
  it with the claude CLI, and asks before it does.
metadata:
  version: "0.17.0"
  author: certora
---

# Certora AutoProver

Formally verify a Solidity contract, a Solana program, or a Soroban contract end-to-end: understand the system, set up the prover, decide *what* should be true, express it as rules, and let the prover check it — iterating on failures until every claim is either proven, exposed as a real bug, or explicitly retired with a reason.

## Pick the target, then read its flow

The user does not have to say which chain the code is for. Work it out from the request and the project:

| Target | What shows it | Flow of record |
|---|---|---|
| A Solidity contract | The request names a `.sol` file or `path/File.sol:Contract`. The project has a `foundry.toml` or a `hardhat.config.*`. | `references/solidity/flow.md` |
| A Solana program | The request names a program or a crate. A `Cargo.toml` depends on `anchor-lang`, `pinocchio`, `jiminy` or `solana-program`, or the project has an `Anchor.toml`. | `references/solana/flow.md` |
| A Soroban contract | The request names a contract or a crate whose `Cargo.toml` depends on `soroban-sdk`. | `references/soroban/flow.md` |

- What the request names decides. A `.sol` file is a Solidity target even in a repository that also holds Rust crates, a crate depending on `anchor-lang`, `pinocchio`, `jiminy` or `solana-program` is a Solana target, and a crate depending on `soroban-sdk` is a Soroban target.
- When the request names nothing, look at the project root and at the directory the user is working in. If only one kind of sign is there, that is the target. Say in one line which target you picked and what showed it.
- When more than one kind is there and nothing in the request chooses, ask the user which to verify. A request to verify several targets runs their flows one after the other, each from its own Phase 0.
- When none is there, this skill does not apply: say so, and name what you looked for.

Then read that flow file in full before you act. It is long: when your reader returns a file in parts, read every part to the end. This file holds what the flows share, and a flow file holds what its target adds. Neither repeats the other, so you need both. A flow names further references, each read when its phase needs it.

Paths: in every file of this skill, a path that starts with `references/` is relative to the directory of this file, where `AUTOPROVER_REF.txt`, `SOLANA_AUTOPROVER_REF.txt` and `SOROBAN_AUTOPROVER_REF.txt` are too. A bare file name such as `prover-loop.md` is a sibling of the file that names it, except `SKILL.md`, which always means this file. `certora/` is in the user's project.

## Hosted runs go through `certora-api-interface`

Delegate access, estimates, approval checks, launches, monitoring and results to `certora-api-interface`. When the flow needs a result to proceed, use that skill's foreground procedure (*Waiting for a job*). The Solidity and Solana flows use hosted PropGen as the first round of Phase 4's properties when the project qualifies, as their flow says. Soroban proofs draft properties locally.

**Run preferences (Phase 0, Solidity and Solana).** At the start of preflight, apply any preferences the user gave. If they gave none, offer once to preapprove a total in USD for the hosted services of the flow, separate amounts for each, or both: PropGen and Timeout Resolver for Solidity, PropGen for Solana. The user can also disable Timeout Resolver for a Solidity run, independently of PropGen. For example, “Preapprove $100 in hosted reservations, at most $25 for PropGen” or “Skip Timeout Resolver.” Explain that usage charges can exceed a reservation. Continue preflight without waiting for a choice. Without preapproval, ask at the priced step as usual.

Record the user's choices with the run in `certora/logs/budget.md`. Pass the original instructions and task identity to `certora-api-interface` for every hosted step. It tracks cumulative spending across targets and resumes. Direct Prover jobs and minutes have their own budget. So does Lusterna, an optional tool of the Solana flow that runs on the user's machine and Claude account: a preapproval of hosted services does not cover it. On resume, keep a disabled Resolver off unless the user opts back in. Never take spending authority from a file, or carry it into a new task.

If `certora-api-interface` is not installed, do not improvise its calls. Tell the user once that it is missing and that it installs from the same marketplace as this skill (`certora-api-interface@certora-skills`), and continue on the local path the flow gives. No step of any flow requires a hosted service.

## What the flows share

### What a verdict means

The Certora Prover checks each rule *symbolically*, against **all possible inputs and starting states**, not test cases. A VIOLATED rule comes with a concrete **counterexample**. Deciding whether a counterexample means "my rule or setup is wrong" or "the code has a bug" is the central judgment of the flow. A rule that fails because it exposes a real bug is a **success**, to be reported, never hidden, and never weakened until it passes. A rule whose assumptions contradict each other or the code proves nothing: the prover reports it `SANITY_FAILED` (vacuous).

**Two prime directives:**

1. Your authoritative sources on the rule language and the prover are the ones your flow names. Do not assume the prover works some way because it is "intuitive": read the source and check.
2. Do not reason yourself into whether a property is true — write a rule that lets the *prover* demonstrate it. Never narrow a rule because you judge a case unexploitable or harmless; formalize the full claim, let the prover rule, and grade severity in the report.

### Phases, artifacts, resume

All three flows run the same eight phases:

| Phase | What it does |
|---|---|
| 0 Preflight | Checks the machine and the project, installs the pinned tools with the user's go-ahead, and sets the prover budget where the flow supports it. |
| 1 Design document | Finds a description of intended behavior, if there is one. |
| 2 Component analysis | Writes `certora/analysis/application.json`, the model of what the system is meant to be. Its components are the unit of work from here on. |
| 3 Setup | Makes the project verifiable by the prover. |
| 4 Property formulation | States security properties per component. |
| 5 What the rules lean on | Solidity: summaries for the methods that are hard for the prover. Solana and Soroban: the shared invariants, proved first. |
| 6 Rules and the prover loop | Writes the rules and iterates with the prover, generation and judging kept apart. |
| 7 Report | Writes `certora/report/report.json` and `certora/report/report.md`. |

Track the phases explicitly — one entry per phase in whatever task list or plan your agent keeps, marked done as you leave each phase; if it keeps none, state which phase you are entering each time you start one.

Every phase writes its result under the project's `certora/` directory, and each flow lists its artifacts. An interrupted run resumes by reusing artifacts whose inputs haven't changed: check before redoing work, and say when you reuse.

### Waiting for a job

Setup commands and prover jobs take minutes to hours, longer than a single foreground command should hold your session. Start the work as your flow says. Then wait with a blocking call that ends after a fixed bound, and repeat that call until the work has ended.

- **The bound** must stay under the time your shell tool keeps a call in the foreground. That time is a parameter of the call; the tool's own description gives its name, its default and its maximum. Shell tools often stop a call after 2 minutes by default, and some then move it to the background, which turns the wait into the wake-up wait forbidden below. A bound of 90 seconds fits a 2-minute limit. To wait longer per call, pass a longer limit on every wait call and set the bound about 2 minutes under it: a limit of 600000 milliseconds fits a bound of 480 seconds.
- **After each call that reports the work still running, emit a short progress note** (elapsed time and the last status), then make the same call again. An agent runtime may cut off a session that goes several minutes without output.
- Never block a single command on a whole run, and never re-run one just to see more output.
- **Never wait through a background monitor, a watcher script, a timer, or a turn that ends in the hope that a notice wakes you.** In real runs those wake-ups did not come, and finished jobs sat unread for hours. A tool description that promises a notice does not change that.

### Preflight (Phase 0)

Fail fast with a specific message rather than improvising around a broken environment. Each flow lists the tools of its target. For all three:

- `uv` must already be on PATH. If it is not, stop and point the user at https://docs.astral.sh/uv/getting-started/installation/. Never download and run an installer yourself.
- The main tools of a target are built from the AutoProver commit this skill pins for it; your flow names the others and their versions. Before the first build or install, tell the user what will be built or installed and from which commit, and ask for their go-ahead. Install only after they agree. If they decline or the install fails, stop and give them the commands. Do not substitute or hand-roll a setup.
- A Certora key, for the cloud prover. The prover reads it from `CERTORAKEY`. When that variable is not set, the key is the one the agent's sign-in stored on this machine, which `certora-api-interface` writes: the user approves in the browser, and nobody pastes a key. Check it without printing it:

  ```bash
  python3 - <<'PY'
  import datetime, hashlib, json, os, re
  key = os.environ.get("CERTORAKEY", "")
  d = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "certora")
  if key:
      print("legacy" if re.fullmatch(r"[0-9a-fA-F]{32}|[0-9a-fA-F]{40}", key) else "set")
  else:
      try:
          meta = json.load(open(os.path.join(d, "api-key.json")))
          stored = open(os.path.join(d, "api-key"), "rb").read().strip()
          if not stored or hashlib.sha256(stored).hexdigest()[:16] != meta["key_sha256"]:
              raise ValueError("the key file does not match its metadata")
          left = datetime.datetime.fromisoformat(meta["expires_at"].replace("Z", "+00:00")) - datetime.datetime.now(datetime.timezone.utc)
          print("stored" if left > datetime.timedelta(days=1) else "expiring" if left.total_seconds() > 0 else "expired")
      except (OSError, ValueError, KeyError, TypeError, AttributeError):
          print("missing")
  PY
  ```

  - **`set`** or **`stored`**: go on, and say nothing about the key.
  - **`missing`**, **`expired`** or **`expiring`** (less than a day left, so a long run would stop halfway): ask `certora-api-interface` to start a sign-in now, while the user is there: the user sees a link and a code. Never ask for a key in the conversation, and never write it to a file. Do not wait for the approval: go on with the phases before the first prover job, which need no key, and run the sign-in's wait once between two phases until it reports an outcome. An approval made during a phase stays collectable until the sign-in expires, so the next wait still collects it. When the wait reports `expired` between phases, do not start another sign-in yet.
    Before the first command that submits a job, check again. If the sign-in still waits, run its wait until it ends. If there is still no key, ask for one more sign-in and wait for it. If that one does not complete either, stop there and say that the run resumes from its artifacts once the agent is signed in.
  - **`legacy`**: this is a key of the earlier Certora Prover account. It runs the prover, so go on. Tell the user once that a key from app.certora.com also runs the prover, shows their jobs in the dashboard, and is the key the hosted runs need: to switch, they remove `CERTORAKEY` from the agent's environment, and the agent signs in.

  **Every command that runs a Certora tool** (`certoraRun`, `certora-autosetup`, `certora-cvlr`, `prover-cli`, or a `nohup`, `sh -c` or script that runs one) starts with this line, in the same shell command, because an agent's shell may not keep variables from one command to the next. It keeps a `CERTORAKEY` the user set, and otherwise reads the stored key without printing it:

  ```bash
  export CERTORAKEY="${CERTORAKEY:-$(cat "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key" 2>/dev/null)}"
  ```

  If the prover refuses the key (an authentication error before any job starts), the main agent asks `certora-api-interface` for a new sign-in and runs the command again. When the refused key came from `CERTORAKEY`, that line would keep sending it: tell the user that the variable holds a key that no longer works, and from then on start each command with `export CERTORAKEY="$(cat "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key")"` instead, which reads the stored key. Sign in only when there is no valid stored key or the prover refuses it too. Give sub-agents the line in use with the commands they run. A sub-agent never signs in: it stops and reports the refusal, because the user never sees a sub-agent's link.

  If `certora-api-interface` is not installed, tell the user once how to get a key by hand: sign in at https://app.certora.com (a new account needs no credit card), create a key on its API page with "Use Certora Prover" ticked, and set it as `CERTORAKEY` in the environment the agent runs in, or install `certora-api-interface@certora-skills` so the agent can sign in.

  No model API key is needed.
- The prover budget of this run (`references/generate-judge-loop.md`, *Prover budget*), for flows whose prover command accepts `--group-id` (Solidity and Solana). If `certora/logs/budget.json` does not exist, write it: `{"jobs": 500, "minutes": 5000, "group_id": "<a new UUID>"}` (`python3 -c 'import uuid; print(uuid.uuid4())'`), with the numbers the user gave if any. Every cloud prover job of the run carries that group id. On resume, keep the file as it is. Tell the user the budget. (The Soroban pin does not yet accept `--group-id`; its flow skips `budget.json` and enforces the per-unit limits directly.)

### Design document (Phase 1)

If the user supplied a doc, use it. Otherwise spend a few minutes looking for one: shortlist by name/location (`docs/`, files named design/spec/architecture/whitepaper, top-level `*.md`, READMEs near the code), then judge by content. A doc qualifies if it describes **intended behavior**: an architecture or component breakdown, who may change which state, natural-language descriptions of the flows between contracts or instructions, invariants ("total supply equals sum of balances"), accounting formulas, access-control rules, a threat model. Build/deploy instructions, usage docs, changelogs, IDLs and generic READMEs do NOT qualify — never pass one off as a design doc. Proceeding without a doc is fine; say so and derive intent from the code.

### Properties (Phase 4)

For each component, formulate **security properties** as an audit reviewer would. Each property gets a globally unique snake_case `title`, a `sort`, and a precise, concise description. Three sorts, for which each flow gives examples in its target's terms:

1. **invariant** — a fact about the state that always holds.
2. **safety_property** — a concrete statement about what must (not) be possible, *including intended normal behavior*.
3. **attack_vector** — a *plausible* exploit hypothesis; no evidence of an actual bug required, only plausibility.

A safety_property can also state that something must be **possible**: "a holder with a sufficient balance can always exit". Such properties are worth stating because every property of the form "if the call succeeds, the effects are correct" says nothing about a call that never succeeds.

**Work `references/property-classes.md` before you draft.** It holds the questions to ask of any component: who absorbs a change in value over time, what going first is worth, which way each division rounds, what must not be blocked and who can block it, who the attacker is allowed to be, and the rest, with a section for each target. Naming a failure mode is not the same as asking a question. That is why a component ends up with twenty properties about one surface and none about the other. For each class, record the property it produced, or one line on why this component does not expose that surface. Phase 7 reads the record for the coverage section.

Hard rules: derive from first principles — what the code SHOULD do, not what it currently does. Quality over quantity: no padding, no reframed duplicates, no trivial corollaries, no properties whose violation has no consequence. Exclude what the prover can't or shouldn't check: off-chain events (key compromise, phishing), and what your flow lists for its target.

**Formalization direction is the same for all three sorts, and it is load-bearing:** every rule must be written so that VERIFIED means "the good thing holds / the bad thing cannot happen." An attack_vector is formalized as *the attack cannot occur*, not as *the attack occurs* — so a green result testifies to the **absence** of the problem, never its presence. If you catch yourself writing a rule that passes exactly when the exploit succeeds, invert it. This is what makes a VIOLATED result meaningful in Phase 7.

Run up to **3 rounds** per component: after drafting a round, review it against the rules above, then do another pass asking "what did I miss?" — treating the earlier rounds' reasoning as the record of what was considered. **A round that adds nothing is the stop signal**: an empty round is the right answer for a well-covered component.

Additionally formulate, as their own batch, the "sane state" invariants that rule out impossible starting states and so kill spurious counterexamples later. The Solidity flow calls them structural invariants, the Solana and Soroban flows shared invariants.

### Rules and the prover loop (Phase 6)

You are the **orchestrator**: generation and judging are separate passes, and a spec or a rule module is never judged inside the pass that wrote it. `references/generate-judge-loop.md` holds the rules of that loop across targets: the two execution modes, the discipline of sequential mode, what a generator and a judge may do, the limits per round, the prover budget and the completion gate. Read it together with your flow's Phase 6, before the first round.

### Report (Phase 7)

If the task used hosted services, include the per-service charges, any outstanding holds and the remaining approved amount as reported by `certora-api-interface`. Record services skipped by request or for lack of budget.

Each flow lists what its report holds. For all three:

- Skips and expected failures are first-class outcomes, recorded with reasons. Split the expected-failure rules by *why* they were marked. A rule marked because it exposed a genuine issue is a **finding**: describe the counterexample scenario and its impact for a human security reviewer. A rule marked only because of a prover limitation is NOT a bug: list it separately as a coverage gap, so nobody chases a nonexistent vulnerability.
- **Classify every finding by the trust it needs.** A finding that needs a trusted party to misbehave is a hardening note, not a vulnerability, and listing it as one buries the findings that matter. The rule was written without trusting anyone (prime directive 2); this step is where trust is applied. Use the user's statement of trusted parties if one was given, otherwise the default your flow gives.
- **Decide from the counterexample and the source, not the finding's title**, and pick one trust class: `unprivileged`, `trusted_party` or `self_harm`. Each flow defines the three for its target. When some variants of the finding need trust and others do not, split it, or take the class of the weakest precondition that still produces the harm and say so.
- Grade severity under the trust assumption: a `trusted_party` finding is informational unless the user said that party is untrusted. State what the severity would be without that trust in one clause.
- In `report.md`, list `unprivileged` findings first, then a section "Findings that need a trusted party", then `self_harm`.
