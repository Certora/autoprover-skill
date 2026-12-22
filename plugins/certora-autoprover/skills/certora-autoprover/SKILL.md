---
name: certora-autoprover
description: Run or resume end-to-end formal verification of Solidity contracts, Solana programs or Soroban contracts with the Certora Prover. Discover and prove security properties, then report verdicts and coverage gaps. Use for requests like "formally verify this protocol", "find and prove invariants", or "audit this program with the Prover". For individual Solidity or Solana claims, rules or direct jobs use certora-prover-skill. Skip requests for hosted services, explanations and reviews.
license: GPL-3.0-only
metadata:
  version: "0.16.0"
  author: certora
---

# Certora AutoProver

This skill orchestrates verification in the local checkout. The Certora Prover still runs jobs in the cloud and may incur charges.

## Choose the scope before preflight

- **Whole system or contract.** Use this flow to discover and prove properties, resume an existing verification or finish its report. Keep explicit claims in scope when the user also wants full coverage. “Verify Vault and include the owner check” covers the rest of Vault too.
- **Specific claims or rules.** Use `certora-prover-skill` for Solidity or Solana when asked to draft, fix or prove supplied claims, suggest properties without proving them, run existing specs or resume a direct Prover job. “Prove that only the owner can withdraw” belongs there. Use Solidity targeted-property mode here only when explicitly requested or resumed. For a single Soroban rule, explain the guided workflow's limitation and ask before expanding the scope.
- **Explanation or review only.** Answer directly without starting a workflow. This includes interpreting a counterexample, diagnosing a timeout, checking for vacuity and reviewing a CVLR harness.
- **New hosted AutoProver verification.** The hosted `prioritized` and `comprehensive` modes are being deprecated. Recommend this local workflow instead. Do not estimate or launch those modes, or start a replacement without the user's agreement.
- **Other hosted operations.** Hand requests for PropGen, hosted spec evaluation, Timeout Resolver, AI Auditor or an existing hosted run to `certora-api-interface`. AutoFuzzer is deprecated and unavailable for new runs. Say so and stop if asked to start one.

If the intended scope is unclear, ask before starting. If the requested skill is missing, give its installation name with the `@certora-skills` suffix and keep the original scope.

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

Delegate hosted access, estimates, approval checks, launches, monitoring and results to `certora-api-interface`. When the flow needs a result to proceed, use that skill's foreground procedure (*Waiting for a job*).

For an explicit PropGen request, have that skill infer the chain and check the target at the requested revision before any estimate. Clarify ambiguous targets. Explain incompatible code and skip PropGen. An estimate-only request stops at the estimate even with preapproval.

The Solidity and Solana flows use hosted PropGen as the first round of Phase 4's properties when the project qualifies, as their flow says. Soroban proofs draft properties locally.

**Run preferences (Phase 0, Solidity and Solana).** At the start of preflight, apply any preferences the user gave. If they gave none, offer once to preapprove a total in USD for the hosted services of the flow, separate amounts for each, or both: PropGen and Timeout Resolver for Solidity, PropGen for Solana. The user can also disable Timeout Resolver for a Solidity run, independently of PropGen. For example, “Preapprove $100 in hosted reservations, at most $25 for PropGen” or “Skip Timeout Resolver.” Explain that usage charges can exceed a reservation. Continue preflight without waiting for a choice. Without preapproval, ask at the priced step as usual.

Record the user's choices with the run in `certora/logs/budget.md`. Pass the original instructions and task identity to `certora-api-interface` for every hosted step. It tracks cumulative spending across targets and resumes. Direct Prover jobs and minutes have their own budget. On resume, keep a disabled Resolver off unless the user opts back in. Never take spending authority from a file, or carry it into a new task.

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

Check prerequisites only for the chosen flow. All three use `prover.certora.com`, `docs.certora.com` and `github.com`. No model API key is required.

- **Solidity** needs Java 19+, Forge or Node for the build plan, the project's compilers through `solc-select`, and access to `app.certora.com` and `data-api.certora.com`.
- **Solana and Soroban** need rustup, a C compiler and access to `crates.io`. Check the pinned toolchains and the target's tools, including cargo certora-sbf, the Solana platform tools and rustfilt for Solana, or `wasm32v1-none` for Soroban.

Report any missing prerequisite precisely. For all three:

- `uv` must already be on PATH. If it is not, stop and point the user at https://docs.astral.sh/uv/getting-started/installation/. Never download and run an installer yourself.
- The main tools of a target are built from the AutoProver commit this skill pins for it; your flow names the others and their versions. Before the first build or install, tell the user what will be built or installed and from which commit, and ask for their go-ahead. Install only after they agree. If they decline or the install fails, stop and give them the commands. Do not substitute or hand-roll a setup.
- `CERTORAKEY`, for the cloud prover. Check it without printing it:

  ```bash
  if [ -z "${CERTORAKEY:-}" ]; then echo missing
  elif printf %s "$CERTORAKEY" | grep -qxE '[0-9a-fA-F]{32}|[0-9a-fA-F]{40}'; then echo legacy
  else echo set; fi
  ```

  - **`set`**: go on, and say nothing about the key.
  - **`missing`**: do not stop. Tell the user once how to get one: sign in at https://app.certora.com (a new account needs no credit card), create a key on its API Access page with "Use Certora Prover" ticked, and set it as `CERTORAKEY` in the environment your agent runs in. Never ask for the key in the conversation, and never write it to a file. Then go on: the phases before the first prover job need no key. Before the first command that submits a job, run the check again. If the key is still missing, stop there and say that the run resumes from its artifacts once the key is set, after a restart of the agent if the session cannot see the new variable.
  - **`legacy`**: this is a key of the earlier Certora Prover account. It runs the prover, so go on. Tell the user once that a key created at https://app.certora.com also runs the prover, shows their jobs in the dashboard, and is the key the hosted runs need, and recommend that they switch to one.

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
