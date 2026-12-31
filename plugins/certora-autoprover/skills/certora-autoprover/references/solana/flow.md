# Solana flow

The flow of `certora-autoprover` for a Solana program: CVLR rules in the program's crate, `certora-cvlr`, the Certora Solana Prover. `SKILL.md` holds what this flow shares with the Solidity and Soroban flows: what a verdict means, the prime directives, the phases, the rules for waiting, the common preflight, the search for a design document, the rules for properties, and the framing of the report. `references/generate-judge-loop.md` holds the Phase 6 rules the flows share. This file adds what a Solana target needs, and repeats neither.

Two directory names differ by one letter. `references/` is this skill's own. `reference/` is the directory `certora-cvlr setup` writes for the project (Phase 3).

## Background: how Certora verifies a Solana program

The **Certora Solana Prover** symbolically executes the program's compiled SBF code, so every rule is checked against **all possible inputs and account states**, not test cases. Rules are written in **CVLR**, a Rust library: a rule is a `#[rule]` function in the program's own crate that builds an arbitrary starting state with `nondet()`, narrows it with `cvlr_assume!`, calls one instruction handler, and checks the result with `cvlr_assert!`. `cvlr_rules!` instantiates one specification across many handlers.

Three facts drive most of the work:

- **Nothing proves an invariant for you.** CVLR has no counterpart of CVL's `invariant`, which the prover checks against every function by itself. A property that must hold of every account state is proved by hand: a base case per instruction that creates the state, and one step rule per instruction that writes it (Phase 5). Rules then assume the proved predicate with `cvlr_assume!`.
- **Calls the prover does not analyze are external.** An external call's return value is unconstrained, and it may write everything its pointer arguments reach, so a rule that reads that memory after the call reads arbitrary values. The prover assumes it changes no pointer, and that drop glue and formatting write nothing a rule reads. A recursive function is external too until its recursion bound is raised (recipe K21). How much platform code starts external depends on the Solana generation: on `solana-program` 1.18, all of `solana-program`; on 2.x, only what is left in `solana-program` after the split into `solana-*` crates; on the 3.x crates, none. The prover warns about these, and a points-to **summary** stands in for code the pointer analysis refuses. A summary applies at every call it matches, the program's own functions included. It is unsound by construction and must not cover code the property depends on.
- **Vacuity.** A rule whose assumptions contradict each other or the program proves nothing. The prover checks this and reports such a rule `SANITY_FAILED`.

**Authoritative sources (prime directive 1).** Your authoritative sources on CVLR and the prover are the reference text `certora-cvlr setup` writes (below), the CVLR crates' own source at the versions it names, and https://docs.certora.com/en/latest/docs/solana/index.html. On prime directive 2, `reference/author.md` says why a rule is never narrowed because a case looks unexploitable or harmless.

## Inputs, artifacts, commands

**Inputs**: a project root (a Cargo workspace or package), the program to verify when the workspace holds more than one (its package name), optionally a design document, and optionally a statement of which parties the deployment trusts (Phase 7 uses it to classify findings).

The artifacts of this flow, which a resumed run reuses as `SKILL.md` says (*Phases, artifacts, resume*). The rules themselves live in the program's crate:

| Artifact | Written by |
|---|---|
| `certora/logs/budget.json` | Phase 0 (the prover budget and the run's job group) |
| `certora/logs/budget.md` | Phase 0 (hosted run preferences) and Phase 6 (*Prover budget*: the counts and what was decided from them) |
| `certora/propgen/run.json` | Phase 1 (the hosted property generation run that `certora-api-interface` launched), completed in Phase 4 with what it charged |
| `certora/analysis/application.json` | Phase 2 (component model) |
| `certora/logs/setup.log`, and the edits it lists | Phase 3 (`certora-cvlr setup`) |
| `certora/analysis/dependency_moves.json` | Phase 3, only when setup refused on dependency versions |
| `certora/propgen/property_set.json`, `certora/propgen/assignment.json` | Phase 4 (hosted property set read and assigned) |
| `certora/properties/<module>.properties.json`, `certora/properties/invariant_rules.properties.json`, `certora/analysis/phase4_classes.md` | Phase 4 |
| `<package>/src/certora/specs/invariants.rs`, `invariant_rules.rs` | Phase 5 |
| `<package>/src/certora/specs/<module>.rs`, `<package>/src/certora/summaries/<module>.txt`, `certora/properties/<module>.status.json`, `certora/properties/<module>.commentary.md`, `certora/properties/<module>.judge-round<N>.md` | Phase 6 |
| `certora/analysis/source_edits.json` | Phase 6 barrier, only when the program's source was edited |
| `certora/report/report.json`, `certora/report/report.md` | Phase 7 |

On a resumed run, re-run `setup` naming every component before reusing anything: it is safe, and it refreshes what `certora-cvlr` writes into the project (the Prover summaries `prove` composes, `reference/`, and any CVLR crate added since the project was set up), which an upgrade of this skill changes.

`<module>` is a component's rule module name: snake_case, a valid Rust module name, unique in the program. It names the component everywhere, including its artifacts. The shared invariants (Phase 5) are proved by the module `invariant_rules`, so their artifacts carry that name.

Create the artifact directories up front: `mkdir -p certora/analysis certora/properties certora/report certora/logs certora/propgen`.

**All mechanical work goes through one command, `certora-cvlr`,** from the AutoProver commit this skill pins for Solana. Never hand-write what it does: the scaffold, the cargo features, the build, the prover configuration, the rule list a job checks. Each of those fails quietly when done by hand. Its subcommands:

| command | what it does |
|---|---|
| `toolchain` | checks the Rust and Solana tools, and prints the command that installs each missing one |
| `setup <project> --component M ...` | scaffolds the crate, declares the rule modules, compiles, writes the reference text |
| `check <project> --component M` | type-checks one module for the SBF target, in seconds |
| `prove <project> --component M --group-id G [--rule R] [--loop-iter N] [--optimistic-loop WHY] [--recursion-bound N] [--optimistic-recursion WHY] [--precise-bitwise] [--heap-size BYTES] [--unsat-core]` | builds one module, submits its rules in the run's job group (*Prover budget* in Phase 6), prints the job link |
| `wait <link> --for S` | waits at most `S` seconds, then prints `RUNNING`, or `FINISHED` and every rule's verdict, or `FAILED` |
| `cex <link> --rule R` | prints the counterexample of each violated instance of a rule: the call trace and the values the rule logged with `clog!` |
| `vacuity <link> --rule R` | prints the unsat core of a `prove --unsat-core` job, and whether the rule's assertion is in it |

`setup`, `check` and `prove` take `--package P` where the workspace has more than one program. Each subcommand's `--help` lists its other flags.

**Waiting for a job.** `prove` returns once the job is accepted; then call `certora-cvlr wait <link> --for <seconds>` in the foreground, and repeat it while it prints `RUNNING`, under the rules of `SKILL.md` (*Waiting for a job*). `--for` is the bound of that section. Read the foreground limit of your shell tool and pass it on every `wait` call, rather than a remembered default. A foreground limit of two minutes fits `--for 90`. A limit of 30 seconds does not: `wait` is still sleeping when the runtime backgrounds the call, which is the wake-up wait that section forbids. A limit of 600000 milliseconds fits `--for 480`; use that pair when the tool allows it. If its maximum is lower, pass the maximum and set `--for` two minutes under that maximum, in seconds. If the tool has no such parameter, use `--for 20`. After each `RUNNING`, emit the progress note (elapsed time and the status).

## Phase 0 — Preflight

The checks the flows share are in `SKILL.md` (*Preflight*): `uv`, the go-ahead before any build or install, the Certora key (and the line that loads it before each Certora command), and the prover budget. This flow adds:

- **`certora-cvlr`.** It is a command of the `ai-composer` package (https://github.com/Certora/AutoProver), which is not on PyPI. The commit is pinned because this skill names its subcommands and flags: it is the single line in `SOLANA_AUTOPROVER_REF.txt`, in the skill directory beside `SKILL.md`. Run it through `uvx`, never `uv tool install`: the Solidity flow of this skill installs the same package as a tool at its own pin (`AUTOPROVER_REF.txt`), and the Soroban flow runs it through `uvx` at `SOROBAN_AUTOPROVER_REF.txt`; installs at different pins would replace each other.

  Write a wrapper once, from the project root, substituting the pin for `<ref>`, and call it for every command below:

  ```bash
  mkdir -p .certora_internal/cvlr
  cat > .certora_internal/cvlr/certora-cvlr <<'EOF'
  #!/bin/sh
  exec env -u CERTORA \
    GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='url.https://github.com/.insteadOf' GIT_CONFIG_VALUE_0='git@github.com:' \
    uvx --python 3.12 --from 'ai-composer[certora-cli] @ git+https://github.com/Certora/AutoProver@<ref>' \
    certora-cvlr "$@"
  EOF
  chmod +x .certora_internal/cvlr/certora-cvlr
  ```

  The `GIT_CONFIG_*` rewrite clones AutoProver's public `graphcore` submodule over HTTPS, so no GitHub SSH key is needed. `env -u CERTORA` is load-bearing: a `CERTORA` variable in the environment makes the prover CLI refuse every submission before upload, with a message that names neither. Below, `certora-cvlr` means this wrapper, `<project root>/.certora_internal/cvlr/certora-cvlr`; give sub-agents its absolute path. When `SOLANA_AUTOPROVER_REF.txt` changes, or the wrapper points at another pin, rewrite it, and on a project an earlier pin set up, follow *After an update of AutoProver* in Phase 3: `status.json` does not record the pin, so the wrapper's old pin is how you know.

  The first call builds the package, which takes a few minutes; later calls reuse the build. Before that first call, tell the user what will be built (`ai-composer` with `certora-cli`, from the AutoProver repository at the pinned commit) and ask for their go-ahead.
- **The toolchain.** Run `certora-cvlr toolchain`. Every line must read `ok`. For a `MISSING` line with an `install:` command, show the user the commands and ask for their go-ahead, run them only after they agree, and run `toolchain` again. A `MISSING` line without one (rustup, a C compiler) is the user's to install: stop and tell them.
- No model API key is needed: AutoProver makes no model call in this flow.
- Optional: the `certora-api-interface` skill is installed. The hosted property generator (Phases 1 and 4) runs through it, and it checks the access of the key itself (`SKILL.md`, *Hosted runs go through `certora-api-interface`*). Its absence blocks nothing here: Phase 4 then drafts the properties itself. Note that it is missing, and tell the user once how to install it.
- **`prover-cli`**, which counts the run's prover jobs against its budget. It is the `certora-prover-cli` package on PyPI, run through `uvx` like `certora-cvlr`. Write a second wrapper beside the first, and call it for every `prover-cli` command below:

  ```bash
  cat > .certora_internal/cvlr/prover-cli <<'EOF'
  #!/bin/sh
  exec uvx --python 3.12 --from 'certora-prover-cli==0.2.6' prover-cli "$@"
  EOF
  chmod +x .certora_internal/cvlr/prover-cli
  ```

  Below, `prover-cli` means this wrapper; give sub-agents its absolute path.
- **The prover budget.** Every `prove` of the run passes the group id of `certora/logs/budget.json` (`SKILL.md`, *Preflight*).
- **The program.** The project builds with `cargo`, and the program's package has a library target and is an Anchor, Pinocchio (0.8 to 0.12), jiminy or plain `solana-program` program. Other frameworks are not supported yet. `setup` refuses a project on a Solana platform generation this AutoProver does not support, or one that links two generations, with the reason. Many such projects verify after a change to their dependency versions alone: see *When setup refuses* in Phase 3.

## Phase 1 — Design document (optional but valuable)

Find the design document as `SKILL.md` says (*Design document*). For a program, look near the program too. Intended behavior includes the accounts and who may change them, and natural-language descriptions of instruction flows ("a pool's recorded deposits never exceed its vault balance" is an invariant a doc may state). An IDL does not qualify.

**Then ask for hosted property generation** when the project qualifies (a GitHub commit the service can read, no uncommitted change to the workspace's Rust sources or manifests, and `certora-api-interface` installed). Pass the user's Phase 0 choices to `certora-api-interface` and follow `references/solana/property-generation.md` for the request, estimates, approval and fallback. Skip an extra price prompt when the user's preapproval covers the run. Continue Phases 2 and 3 while the run or dashboard approval is pending. In Phase 4, follow the run and use its property set or draft locally.

## Phase 2 — Component analysis

Properties are formulated against *intent*, so first extract a structured model of what the program is supposed to be. Act as a system architect. Explore the source (skip `target/`, `tests/`, `node_modules/`, `.git`, generated clients and IDLs, and any existing `certora/` or `.certora_internal/` leftovers; read whole files, not fragments). Produce `certora/analysis/application.json`:

- `application_type` (broad category: "AMM", "Lending", "Vault", "Staking", ...) and a 2-3 sentence description.
- **Programs** — the program under verification, with its package name, and any other program of the workspace it invokes.
- **Account types** — each `#[account]` or zero-copy struct, or each state struct the program serializes by hand: name, path, role, and which instructions create, write and close it. PDAs with their seeds.
- **External actors** — anything the program invokes but does not own (the System Program, the token programs, oracles, other protocols) and the signers it trusts (an admin key, an upgrade authority): name, role, and explicit **assumptions** about its behavior.
- **Components**: groups of related instructions (deposits, liquidation, admin configuration). For each: a `module` name (above), a description of *what* it does, its instruction handlers by their Rust names, the account types they read and write, requirements phrased as "The implementation must ...", and its CPIs, naming the external actor.

Rules that keep the model sound: every instruction handler belongs to exactly one component; names unique; every CPI names a declared external actor; halt at external-actor boundaries (never speculate about what an oracle does inside). Natural language only — no pseudo-code. Validate these rules against your own JSON before moving on.

The components become the unit of work for phases 4-6.

## Phase 3 — Setup

Run, from anywhere:

```bash
certora-cvlr setup <project> --component <module> [--component <module> ...] 2>&1 | tee certora/logs/setup.log
```

It edits the program's crate, and reports every edit: a `certora` cargo feature and the CVLR dependencies, Certora's forks of `anchor-lang` and `anchor-spl` (crates.io Anchor cannot be verified) and of `fixed`, for each of them the program links, `anchor-lang/certora` in the program's `certora` feature, which makes Anchor's System Program helpers change the accounts instead of issuing a CPI the prover cannot follow, `cvlr-fixed` with its `fixed` feature when the program links one copy of `fixed`, 1.23 or a later 1.x (the cheaper fixed-point types of recipe K15), a `#[cfg(feature = "certora")] mod certora;` line, and `src/certora/` with the harness root, the prover's tuning files and one rule module per component behind a feature of its own. On a Pinocchio or jiminy program it also writes the module that builds that framework's accounts for a rule (`src/certora/pinocchio.rs` or `jiminy.rs`), and on a `no_std` program it gates `#![no_std]`, the program's panic handler and the framework's allocator off under the `certora` feature, since CVLR links `std`. It also declares two modules of its own, `invariants` and `invariant_rules` (Phase 5), and compiles the result. Nothing it adds is compiled into the program unless the `certora` feature is on.

Then read the end of its output:

- **`reference:`** names the directory of the CVLR reference text for this project's versions. Read its `README.md` now: it says what each file holds, and how to read the parts written for AutoProver's own agents. Read `cvlr.md` before writing any rule. Below, `reference/` means that directory.
- **The rule modules**, each with the features that compile it.

Re-running `setup` is safe and changes nothing it already did. Every run must name **every** component: the list replaces the previous one, and a module file already written is kept. `setup` owns `src/certora/mod.rs` and `src/certora/specs/mod.rs` and rewrites them, so a module you declare there is dropped at the next run. Shared harness code of your own (stand-ins, helpers, `Nondet` impls) goes in `invariants.rs` or in a submodule of it, `src/certora/specs/invariants/<name>.rs`, declared from `invariants.rs` (Phase 5).

**After an update of AutoProver**, on a project an earlier version set up, run `setup` again. A newer pin can move to a newer CVLR release, and `setup` then refuses with `this project declares <crate> =<old>, and this build supports only <crate> <new>`: this is not a refusal to relay. Change the requirement of each crate it names in the program's `Cargo.toml` to `=<new>` (`cvlr-fixed` is pinned with `cvlr`, so it moves with it) and run `setup` again. Then read its note about `anchor-lang`. If it says the fork is at a commit from before its `certora` feature, run `cargo update -p anchor-lang` in the workspace, then `setup` once more, which adds `anchor-lang/certora`. Then prove every component again, whatever the framework: in the earlier build an unresolved call wrote nothing, so an old VERIFIED can be wrong. On Anchor, `init` and `system_program::transfer` changed nothing either, and properties skipped for that reason can be stated now (recipe K13).

**When setup refuses.** Read the reason. `setup` does not adapt a project it cannot verify, so any change is yours to propose and the user's to approve. A refusal over dependency versions (a Solana generation it does not support, two Solana generations in one build, a forked crate linked twice or at a version its fork does not cover) can often be cleared by moving the dependencies, with no change to the program's source. `references/solana/dependency-moves.md` says how, and when it is not possible. Propose the move, wait for the user's go-ahead, record each edit in `certora/analysis/dependency_moves.json`, and run `setup` again. A refusal over the CVLR release, on a project an earlier pin set up, is cleared as *After an update of AutoProver* says. Any other refusal, or a move that file says is not possible: stop, and relay the reason. If Phase 1 launched a hosted property generation run (`certora/propgen/run.json`) or left a quote awaiting dashboard approval, include its run ID or approval link in the stop message and have `certora-api-interface` retire any unlaunched quote; ask the user whether to cancel an active run (or leave the run ID for them when working unattended).

List the edits setup made in the Phase 7 report (`git diff` shows them, and `setup.log` names them).

## Phase 4 — Property formulation (per component)

Formulate the properties of each component as `SKILL.md` says (*Properties*): the three sorts, properties that state something must be possible, the classes of `references/property-classes.md` (the classes all targets share, then the section for a Solana program), the hard rules, the direction of formalization, and up to 3 rounds.

**When hosted property generation was requested in Phase 1**, get its property set first (`references/solana/property-generation.md`, *Getting the property set*). Its properties are the first round for each component: assign them to the Phase 2 modules as that page says, then run one round of your own per module against the rules below. When it was not launched or ended without a property set, draft every round yourself.

In this flow:

- **Read `reference/properties.md` first:** it says what makes a property checkable by a rule, which is narrower than what is true.
- **A description names the instruction handlers the property is checked at.** A generated property keeps its description verbatim, and its `handlers` field names them (`references/solana/property-generation.md`).
- **The three sorts, for a program:**
  1. **invariant** — a relationship among account fields that every instruction preserves. Good: "a pool's `total_shares` is zero exactly when its vault holds no tokens". Bad: "accounts are consistent".
  2. **safety_property** — a statement about what an instruction must (not) allow. Good: "`withdraw` rejects a signer who is not the position's owner"; "`deposit` mints shares in proportion to the vault's balance before the deposit". Bad: "users can't steal funds".
  3. **attack_vector** — Good: "passing the same account as both source and destination of `transfer` could double-count the amount".
- **Something must be possible:** "after an outsider sends tokens to the vault's token account, a depositor can still withdraw their whole balance". It names the state and the inputs, since "can always withdraw" names neither and has no rule (`references/property-classes.md`, *What must not be blocked*). It is checked with a reachability probe beside the property's rule, as `reference/cvlr.md` says under *Checking that a call can succeed*.
- **The record of the classes** goes to `certora/analysis/phase4_classes.md`, one section per component.
- **Also excluded,** beside what `SKILL.md` lists: how a PDA is derived (recipe K13), hash and signature collisions, log messages and events, client-side code, and "cannot panic" (a panic reverts the transaction; `reference/properties.md` has the reasons and what to state instead).

Write the result to `certora/properties/<module>.properties.json` (`[{title, sort, description, handlers, source, rank}]`). `source` is `property_generator` for a property of the hosted property generator and `added` for one you drafted. `rank` is the generator's rank, and `null` for a property you drafted or one the generator left unranked. Later phases never reword a property in the file.

**Then merge what several components state.** Read every component's properties together. Where several state the same program-wide claim (lamport conservation, "no instruction lets a non-owner move a position's funds"), keep one statement of it, over every handler the members name, and move it to a component of its own, `protocol`. A merged property may state only what its members state: it names no handler none of them names, and covers every member. A generated property is never merged into a reworded one (`references/solana/property-generation.md`, *Using it in Phase 4*). Remove the members from their components. A property about one component's handlers stays where it is. When you add `protocol`, re-run `setup` naming it too. A program-wide property is one rule instantiated per handler with `cvlr_rules!`, so stating it once costs one rule, not one per component.

Additionally formulate **shared invariants** as their own batch (`certora/properties/invariant_rules.properties.json`): "sane state" facts that rule out impossible starting states (a position with debt and no collateral) and so kill spurious counterexamples later. The header `setup` writes into `invariants.rs` calls them structural invariants; it is the same thing. Read `reference/invariants.md` for what makes a good candidate, and what an invariant may be about: one account's fields, or accounts every writer is given together. A relationship over every account of a type has no rule, since no handler sees them all; restate it as what each instruction does to the accounts it touches.

A shared invariant differs from an `invariant`-sort property in what it is for. Other rules assume a shared invariant, so it is proved at every writer in the program before anything assumes it. An `invariant`-sort property is a claim reported in its own right, checked at the handlers it names, in its component's module, and nothing assumes it. When a component's `invariant` property is one that other rules need to assume, move it to the shared batch instead of stating it twice.

## Phase 5 — Shared invariants first

The invariants are proved before any component, because components assume them. The method is the "State invariants: a base case and one step per writer" section of `reference/author.md`. In short:

- **`invariants.rs`** holds each invariant as a `pub fn` returning `bool`, over the account data it reads. Its doc comment lists every writer of each field it reads, found in the code and followed up to the handlers, across the whole program. This module is compiled into **every** component's build, so it also owns the shared trait impls the predicates need (`impl Nondet for Pool`). A component that repeats one fails to compile (`E0119`), and uses the shared one instead. For the same reason it is where every component's shared harness code lives: CPI stand-ins and helpers, in submodules under `src/certora/specs/invariants/` when they grow. It holds no rules.
- **`invariant_rules.rs`** proves them: a base case per instruction that creates the state (it has no "before": run it from arbitrary inputs and assert the invariant), and one step rule per writer (assume the invariant, run the writer, assert it). An instruction that may either create or modify the same account (`init_if_needed`) is both. A `realloc` is a writer: the bytes it adds are part of the post-state its step asserts over. Write each base case as a rule of its own, and generate the steps with a local `macro_rules!`, as `reference/invariants.md` shows. cvlr-spec's `cvlr_invariant_rules!` generates step rules only: every rule it makes assumes the invariant on the pre-state, and its `bases:` are the operations the steps run, not base cases. It also takes a `cvlr_predicate!`, not the `bool` function above.
- A step that fails from a pre-state no instruction produces means the invariant is too weak: strengthen it, and give the new conjunct its own steps.

Run it as a single batch through the Phase 6 generator and judge procedure, with `--component invariant_rules`. **The gate:** the judge accepted it, and a full `prove` of `invariant_rules` shows every rule VERIFIED. When Phase 4 found no shared invariant, the batch is empty: write `invariant_rules.properties.json` as `[]`, record in `certora/analysis/phase4_classes.md`, under `invariant_rules`, why each candidate considered was not one (for example, its step depends on a CPI the prover does not model), submit no job, and the gate is passed; components then assume nothing from `invariants.rs`. Nothing is ever marked expected-to-fail here: a component that assumed an invariant whose step was marked would assume exactly what failed to prove.

A component uses an invariant with `cvlr_assume!(<predicate>(...))` on the rule's pre-state, the counterpart of CVL's `requireInvariant`, and its commentary names the step rules behind it. The judge rejects an assumption of a predicate that is not in `invariants.rs`, or whose steps did not all verify.

## Phase 6 — Rules and the prover loop (batched ping-pong across components)

Each component's rules go in its module, `<package>/src/certora/specs/<module>.rs`.

`references/generate-judge-loop.md` holds the rules of this loop that the flows share: the orchestrator's role, parallel and sequential mode, the rules of a round, what a generator and a judge may do, the round cap, the prover budget and the completion gate. Read it before the first round. What follows is what this flow adds.

- **Parallel mode**: each round is two barrier-synchronized batches, both spawned by you. Start a batch's sub-agents together and wait for them in the foreground: if your agent's sub-agent tool can run them in the background, do not, and never end your turn while one is running. A background sub-agent's completion is a notice that wakes you, and the rule for prover jobs applies to it too: in a headless run, an orchestrator that ended its turn "waiting for" a generator had that generator stopped by the runtime ten minutes later. Generators of different components may build and prove at the same time: `prove` queues on the crate until a job is accepted, and one component's module is not compiled into another's build.
- **When sub-agents always run in the background** (the tool returns before the sub-agent finishes, with no way to wait on it), wait on files instead. As its very last step, after everything it hands over, every generator writes `certora/properties/<module>.done-round<N>` and every judge `certora/properties/<module>.judge-done-round<N>`, so the file means its output is complete; no other file does. Wait in the foreground with a bounded shell loop that checks for the batch's done files every few seconds and stops when all exist, under the same foreground limit as `wait`, e.g. `for i in $(seq 1 45); do [ -f a.done-round1 ] && [ -f b.done-round1 ] && break; sleep 10; done`. Repeat it with a progress note naming the sub-agents still running, and never end your turn in between.

**Cloud jobs in parallel mode.** A sub-agent waits with `certora-cvlr wait` until its job is no longer `RUNNING`, then reads the result. Before you call a silent sub-agent idle, run `certora-cvlr wait <link> --for 1` on its job.

### What changes only at the barrier

`invariants.rs` and **the program's own source** are compiled into every component's build, so they change only between generation and judging, by you, never by a generator: an edit inside the generation window changes the build underneath a parallel sibling, and underneath a module a judge already accepted. `invariant_rules.rs` is compiled only into its own build, but every component assumes what it proves, so it too changes only at the barrier. A generator that needs a new invariant or a change to the program writes a request and hands it back.

At the barrier, apply the requests, re-run the Phase 5 gate, and for a change to the program's source, re-run the full `prove` of every component whose build it reaches, including those already accepted: a clean run against source that has since changed is not evidence. A change to the program's source is made only behind a feature where it can be, never changes what the property is about, and is recorded with its reason in `certora/analysis/source_edits.json` for the report. An edit one component asked for, such as a stand-in for a method or a cheaper computation of the program's fixed-point or wide-integer arithmetic, is gated on that component's own feature, `certora_unit_<module>`, so it reaches that component's build alone; only an edit every component needs, or one inside a local library crate (which sees only `certora`), goes behind `certora`. `references/solana/source-edits.md` gives the shape of each edit the recipes name and what it costs the component's verdicts. Record that cost with the edit.

### The ping-pong loop

Keep a set of **open** components (initially all of them). Each round:

1. **Generate** — run one *generator* per open component, and **wait for the whole batch**. Give each generator: its component's property list verbatim (each title, sort, description, handlers and rank exactly as in `certora/properties/<module>.properties.json`), the handlers' source, the path of the reference directory, the shared predicates in `invariants.rs`, and — on rounds after the first — its previous module plus the judge feedback that rejected it. It runs the **Generator procedure** below.
2. **Barrier** — apply the requests (above), and re-run what they invalidate.
3. **Judge** — run one *judge* per component a generator just produced, and wait for all of them. Each writes accept / reject + concrete feedback to `certora/properties/<module>.judge-round<N>.md` before any fix is applied.
4. **Partition** — a component *leaves* the open set only when, this round, its judge **ACCEPTED** the module **and** its last full `prove` (no `--rule`) was clean: every rule VERIFIED or marked expected-to-fail. A barrier re-run that is not clean **reopens** a component, with the change that broke it as its feedback.
5. Repeat until the open set is empty, or a component hits the round cap (`references/generate-judge-loop.md`, *Round cap*).

### Sequential mode (no sub-agents)

`references/generate-judge-loop.md` (*Sequential mode*) has the discipline. In this flow, the judge's checklist is `reference/judge.md`: the verdict file gives a finding or an explicit "no issue" for each of its points, and the judge re-reads the module, the program source, the properties and the recorded status.

### Generator procedure

Read `reference/cvlr.md` before the first rule, and `reference/author.md` by section as questions come up: it is what AutoProver's own rule author works from, and its sections answer most first-draft questions (reaching a handler on this program's framework, the loop ladder, a bounded stand-in for a computation that will not finish, when a rule should fail). `reference/recipes/index.md` lists situations by trigger, each with its fix in `reference/recipes/<id>.md`; match a trigger before improvising. `reference/README.md` translates the tools both name. Check what exists in the CVLR crates' own source rather than guessing a helper.

The rules every generator obeys are in `references/generate-judge-loop.md` (*The generator*): each property gets its own rule(s) in the **"VERIFIED = good"** direction, the property is written strict, a round has at most 8 `prove` jobs, and a rule is closed after 2 principled fixes. In this flow:

- **Touch only your own component's files**: its module, `summaries/<module>.txt`, and its files under `certora/properties/`. Never delete a directory, or a file another component or the barrier wrote: parallel generators share `src/certora/`, and a generator that removed `summaries/` with its own unused file in it broke another component's next job. To drop your summaries, delete `summaries/<module>.txt` alone.
- Call the instruction handler, never the program's entrypoint or dispatcher.
- Assume shared invariants from `invariants.rs`; never restate one locally. If you need one that is not there, write a request.
- After every edit: `certora-cvlr check <project> --component <module>`, until it prints `ok`. Run `check` and `prove` only after the edits they should see have landed, never in the same batch of parallel tool calls as an edit to the module, a summaries file or the program's source (this holds at the barrier too): calls in one batch can run in any order, and a build that ran first checked the old draft while reporting on the new one.
- Then check that the job fits the budget (*Prover budget* below), run `certora-cvlr prove <project> --component <module> --group-id <group_id>`, and `wait` for it. `prove` prints the rules the job checks; a rule you wrote and it does not list is not a rule (a missing `#[rule]`, or a module the feature does not compile).
- For each rule not VERIFIED, read the report `wait` prints and act. When it ends by naming recipes, read each one before you change anything: they are what AutoProver hands its own rule author on the same result.
  - **VIOLATED**: read the counterexample with `certora-cvlr cex <link> --rule <rule>`; never dig it out of the job's files. `clog!` the values your assertion reads, and the counterexample shows them. A starting state no instruction can produce is a missing invariant: request one. A rule that asserted something the property does not say is a rule bug: fix it. Before you call it real, list each `bool`, `u8`, `u16`, `u32` or narrow signed value the violation depends on, with the value the counterexample gives it and the program's last write to it: the prover keeps one 64-bit cell per address of account and heap memory, so a narrow field can read back outside its type, or unrelated to a wider write that covered it (a whole-struct assignment, a copy, a zeroing). Such a counterexample is the encoding, not the program (*Values the program cannot produce* in `reference/cvlr.md`). A real violation of the property is a finding: mark it **expected-to-fail** with the reason `genuine issue`, a description of the pre-state and the call, the narrow values, and keep the rule as it is. Never weaken a rule until it passes.
  - **SANITY_FAILED** (vacuous): `certora-cvlr prove <project> --component <module> --group-id <group_id> --rule <rule> --unsat-core`, `wait`, then `certora-cvlr vacuity <link> --rule <rule>`, and read the core as `reference/vacuity.md` says. When the assertion is in the core, weakening the assumptions is not the fix.
  - An unwinding failure on a loop: recipe K4, which "The loop ladder" in `reference/author.md` points to. Bound the inputs that set the trip count first. Then, if the loop is in code the property does not depend on, summarize it out of the way; if the property is about the loop, skip it. Then raise `--loop-iter`; `--optimistic-loop "<why>"` is unsound and last.
  - A recursive function: recipe K21. `wait` lists the recursive functions it left external, and a rule that recurses past its bound stops on `Recursion bound reached`. The bound starts at 0, which inlines no recursive call. Pass `--recursion-bound N` on every `prove` of the component, starting at 2 or 3 (1 allows no recursive call, 2 one level); bound the data that sets the depth (a tree's size, a path's length) with `cvlr_assume!` first, then raise it to the smallest value the property needs. `--optimistic-recursion "<why>"` drops the deeper paths instead of failing them: it is unsound like `--optimistic-loop`, and last. Never summarize a recursive function to make it go away: the summary drops what the recursion computes, usually what the property is about.
  - **TIMEOUT**: recipe K8, and "When a computation will not finish: a bounded stand-in" in `reference/author.md`. The statistics `wait` prints under the verdicts name the functions that held the rule's time; a stand-in for the one that dominates is usually the fix, when the property only consumes its result. A stand-in for a method is a `mock_method`: write the stand-in, taking the receiver first, and request the edit. When the property is *decided* by the heavy arithmetic (a cap, a health check, a valuation compared against a limit), no stand-in serves it. If the statistics put the time in the `fixed` crate's own `mul` or `div`, read recipe K15, which `wait` does not attach on its own: `exact_fixed` first, which changes no value, then `narrow_fixed`, which re-scales every value in the component, so every rule is re-checked under it. If it is in the program's own wide integer (`U256`, a multiply-by-ratio helper), recipe K17: `native_muldiv`, then `narrow_wide_int`. If it is in a checked-arithmetic helper whose work is the standard library's `checked_` or `saturating_` `add`, `sub`, `mul` or `div` on `i64`, `i128`, `u64` or `u128` (a `SafeMath`-style trait), `native_math`, which changes no value, before any `redirect_module` of the helper; never before a timeout, since it can turn a violation the original finds into a timeout. Each of these is a change to the program's source, which you request (see "What changes only at the barrier"). A rule that timed out on few paths (`wait` attaches K17 when, in a job that did not halt and past static analysis, the rule's path count is `2^64` or below, its statistics show nonlinear operations, and no function holds 40% or more of its branching or nonlinear operations) is held by a small nonlinear core that no stand-in cuts: split it as K17's last section says, into lemma rules over fresh values and a rule that drives the program once and assumes those lemmas with `cvlr_assume!`, all in the same component, and name in the commentary which rules the composed rule assumes. A rule on few paths with no nonlinear operations is held by its memory, not its arithmetic, and a split does not help it. A lemma that times out on its own rule ends the split: skip the property, citing that rule. Choose the lever after the first timeout: *Prover budget* below closes a rule that has timed out twice, and a source edit waits for the barrier. After two jobs in a row with a timed-out rule, stop restating the timed-out rules: renaming, rewording or dropping a conjunct does not change what a rule runs over, and each of those jobs runs to the time limit. Change what is under the rule (a stand-in for the function the statistics name, or one of the edits above), split a rule on few paths into lemmas, drop a handler-level rule whose fact a rule on the program's accounting function already proves and say how the two connect, or skip the property and cite the timed-out jobs. A job that **halted**, with no verdicts or with every unfinished rule cut off, is recipe K9: find the rule that halts it before resubmitting the rest.
  - A pointer-analysis failure that names a function the property does not depend on: recipe K10. Summarize the function in `<package>/src/certora/summaries/<module>.txt`. A directive is `;` lines saying why it is sound here, then at least one `#[type(<location>:<kind>)]` line typing what the function returns, a `#[reads_only]` line if the function writes no memory at all (its only type is then `r0:<kind>`), then the pattern:

    ```
    ; to_string only formats the error message of an #[error_code]; no rule reads the message.
    #[type((*i64)(r1+0):ptr_heap)]
    #[type((*i64)(r1+8):num)]
    #[type((*i64)(r1+16):num)]
    ^<T as alloc::string::SpecToString>::spec_to_string$
    ```

    `prove` adds `#[force]` before every directive, so a summary applies at every call it matches, even to a function the prover would otherwise inline, the program's own functions included. Before it builds, `prove` refuses a file the prover would reject, prints `summaries rejected, nothing submitted: <path>, line N: <reason>`, and submits nothing: a pattern with no `#[type]` line, a malformed type, a `#[reads_only]` directive that types memory, any other `#` line (an inlining directive does not belong here), a duplicate pattern, or type lines with no pattern after them. Fix the line it names. On a job it submits, it says which directives match nothing.

    **Never summarize a function that returns an enum, a `Result` or an `Option`.** A type line says a word is a number, never which number, so the summary cannot fix the variant: an error can come back as `Ok`. Measured on an Anchor program: a summary of its `From<ErrorEnum> for anchor_lang::error::Error` cleared the [3308] in its `#[error_code]` message formatting, and an overflow then came back from the handler as `Ok` with the balance unchanged. For that [3308], summarize the call further in that returns the message as a `String`: the `to_string` directive above made the same rules VERIFIED. Never summarize a handler, or a function that writes what a rule reads or returns what a rule asserts over.

    The word order of a `String` or `Vec` depends on the toolchain; recipe K10 gives both orders, and for an `#[error_code]` enum the `to_string` directive first, then `name()` under the enum's full path where it kept a symbol. Your directives come before the starting ones, and the prover uses the first that matches a function, so yours replaces a starting summary it overlaps. Escape a `{` that is part of a symbol's name (`\{\{closure\}\}`); `prove` refuses it otherwise. The starting summaries already cover `Vec` growth (`grow_one`, `do_reserve_and_handle`), `alloc::fmt::format::format_inner`, and Anchor's own `ErrorCode::name`. The program's own `name()` is normally inlined, so it still needs your directive. A growth step `wait` still lists as external has another name in your build, and is summarized the same way, typing only the pointer at `(*i64)(r1+8)`.
  - **Prover errors and wrong values.** The recipes cover the common ones by error code, and `wait` names them on the result: K10 (`[3308]`, `[3006]`), K11 (no verdicts, including the tail-merge `processArgument` error), K16 (`[3001]`, `ruint`), K18 (`[6001]`), K19 (`[6000]`, `[6002]`, `[6003]`), K20 (`[3003]` and byte comparisons). `reference/cvlr.md` has the rule shapes that keep verdicts honest and the counterexample values the prover's encoding produces (*Values the program cannot produce*). Where a recipe says a setting or a build change is not the author's, it is yours: `--heap-size BYTES` and `--precise-bitwise` on `prove ... --rule <rule>` for the rules that need them, never a whole component, and quote an imprecision line in the rule's commentary. `references/solana/prover-blockers.md` has what only you can do: patched copies of dependencies (fail-fast `try_accounts`, the duplicate-account check, the system-program encoder, Token-2022 padding, `msg!` loops, `rust_decimal`), the tail-merge build setting, and the blockers no recipe covers yet.
  - **An error that file does not match, or a fix in it that does not remove it:** you may read the prover's source to find what the analysis refused and why. Clone `https://github.com/Certora/CertoraProver` at the release tag that matches the job's prover version (`8.21.0`, for example); the Solana front end is under `src/main/kotlin/sbf/`, the error codes in `src/main/kotlin/sbf/support/Errors.kt`, the pointer analysis in `src/main/kotlin/sbf/domains/memory/`. Read only: never run a modified prover. Record the cause and the workaround in the commentary as a candidate recipe. The search spends from the property's allowance like any other attempt (*Prover budget*). With no network, close the property as a `prover limitation` citing the job.
  - The notes `wait` prints after the verdicts about functions treated as external are not a failure, but read them. They group the functions by what each leaves out: those that may write through their arguments, drop glue, comparisons (whose result is arbitrary), formatting, panics the prover does not treat as ending the program, and recursive functions (K21). What a type's own `Drop` writes is lost. After an external panic the path goes on through states the program would have aborted in, so a violation there, or a reachability probe that passes, may be one the program cannot reach. A verified rule over an external call proved less than it seems, and a violation can be the call's havoc rather than the program: the counterexample shows memory changing across a call that does not write it. When the real function writes less, read its source, then summarize it in `summaries/<module>.txt`: with `#[reads_only]` if it writes no memory, otherwise naming the locations it writes. A summary of a function that does write is unsound.
  - A property no rule can express, after a real attempt: **skip** it, with the reason. A reason that blames the prover cites the job that showed it.
- Record the module's state in `certora/properties/<module>.status.json`, in exactly this shape, which Phase 7 reads mechanically:

    ```json
    {
      "property_rules": {
        "<title>": ["<rule>", "..."],
        "<skipped title>": {"skipped": "<reason>"}
      },
      "partial": {"<title>": "<the part of the property its rules do not check>"},
      "expected_failures": {
        "<rule>": {"kind": "genuine issue", "reason": "<why>", "pre_state": "<the pre-state and the call>", "narrow_values": "<each narrow value the violation depends on, its value and the program's last write to it, or none>"}
      },
      "settings": {"loop_iter": 2, "optimistic_loop": null, "recursion_bound": 0, "optimistic_recursion": null},
      "last_full_job": {"link": "<job link>", "verdicts": {"<rule>": "VERIFIED"}}
    }
    ```

    Every property title appears in `property_rules`. `kind` is `genuine issue` or `prover limitation`. `optimistic_loop` and `optimistic_recursion` are each `null` or the reason for using it. A verdict is the status `wait` printed for the rule, unchanged; what it means goes in `expected_failures` or the commentary, never in the verdict. `partial` and `expected_failures` may be empty objects.
- Iterate until a full `prove` is clean or the principled fixes are exhausted, within the 8 jobs a round allows. A full `prove` counts as 1, and so does a `prove --rule` or `--unsat-core` job; `check` does not count. A rule closed after 2 principled fixes is expected-to-fail with the `kind` `genuine issue` or `prover limitation`, or skipped, with the reason.
- Write `certora/properties/<module>.commentary.md`: what each rule drives, every assumption and why it holds, every summary. For a genuine issue, record who acts (the `actors` of `expect_rule_failure`, as *When a rule should fail* in `reference/author.md` says); Phase 7 classifies the finding from it. **Hand over** the module, the status file and the commentary, and any barrier requests; as the very last step, write `certora/properties/<module>.done-round<N>`; then stop.

### Judge inputs

Give the judge (`references/generate-judge-loop.md`, *The judge*): `reference/judge.md` (its brief), the module, the handlers' source, the property list from `certora/properties/<module>.properties.json` (never the generator's brief), the paths of the other components' modules, the design document when there is one, `invariants.rs` with the Phase 5 status, the status file and the commentary. After its verdict is on disk, it writes `certora/properties/<module>.judge-done-round<N>` as its very last step. It checks in particular that every `cvlr_assume!` of a shared predicate names one whose steps all verified, that every summary avoids code the property depends on and none returns an enum, a `Result` or an `Option`, and that no rule was weakened until it passed. Give it the component's entries in `certora/analysis/source_edits.json` too: a narrowed type is a precondition on every verdict in the component, and a rule about rounding, precision or a value the narrowing excludes cannot be accepted as VERIFIED under it. `judge.md` says how it weighs a part left to another component (it reads that component's module to find the rule) and a part excluded on impact grounds.

### Prover budget

The rules of the budget are in `references/generate-judge-loop.md` (*Prover budget*). In this flow:

- **What counts.** Every `prove` is one cloud job, a `--rule` or `--unsat-core` job included, and every one passes `--group-id <group_id>`, the id in `budget.json`; `check` submits no job. The count attributes a job to a component by the first word of its message, and `prove` starts it with the component's module.
- **The count,** with the wrapper of Phase 0:

  ```bash
  prover-cli --budget --budget-file certora/logs/budget.json
  ```
- **Before Phase 6,** run it after Phase 5 (the shared invariants). If they took more than a quarter of the budget, say so to the user before the components start.
- **A submission** is one job: `--more-jobs 1` before each `prove`. Iterate with `--rule` on the rules that failed or changed, and give no component less than one full `prove`.
- **Rank.** When the property lists carry the generator's `rank`, weight by it as `references/generate-judge-loop.md` says, smallest rank numbers first.
- **A rule that has timed out twice** is closed, expected-to-fail as a `prover limitation`, with what was tried. This flow has no further recourse for it.

### Completion (per component)

The gate is the one in `references/generate-judge-loop.md` (*Completion*). The full run is a `prove` with no `--rule`, and the mapping is `property_rules` in the status file.

## Phase 7 — Report

Write `certora/report/report.json` and a human-readable `certora/report/report.md`:

- Per property: title, sort, description, component, handlers, the rules that check it, and each rule's outcome mapped to GOOD (VERIFIED) / BAD (VIOLATED) / VACUOUS (SANITY_FAILED) / ERROR / TIMEOUT / SKIPPED / UNKNOWN, plus the job link.
- Group the properties into audit-style sections — each group one auditable claim with a short title and 1-3 sentence description; every property in exactly one group.
- Next to a property listed in its status file's `partial`, say what part of it no rule checks, and why. Do not present it as established in full.
- List skipped properties with reasons, and split the expected-failure rules by *why* they were marked, as `SKILL.md` says (*Report*). For a finding, describe the pre-state, the instruction and its impact.
- Classify every finding by the trust it needs, as `SKILL.md` says (*Report*). For a program:
  - **Trusted parties.** Use the user's statement if one was given. Otherwise: every authority the program stores or checks (an admin, a config, pool or fee authority, any role key recorded in an account), the program's upgrade authority, whoever initializes a global or config account, and every program or account that a trusted party configures or that is fixed at initialization (an oracle feed, a mint, a vault, a whitelisted program). The System Program, the token programs and the other native programs behave as specified. A counterexample in which one does something its specification does not allow shows a CPI the prover did not model, not a trusted party misbehaving: that is a `prover limitation`, not a finding. A trusted account is assumed to hold what its owner program and a trusted configuration put there; the rule's arbitrary accounts are deliberately freer than that.
  - **Every account an instruction takes is chosen by its caller.** A caller who passes an account of the right type but the wrong identity (another user's position, a look-alike mint, a vault of another pool) is an unprivileged attacker, not a trusted party, unless the program checks that account against something a trusted party fixed.
  - **The three classes.** Take the recorded actors (Phase 6 commentary). For each call, read the signer and account checks that gated it. For each external program or account, compare what it did or held with what its specification and an honest implementation would. Then pick one trust class:
    - `unprivileged`: a caller with no stored authority triggers it, every trusted party behaves honestly and within the ranges its setters accept, and the harm falls on someone other than the caller.
    - `trusted_party`: it needs a trusted party to act maliciously, to set a harmful value, to initialize non-atomically, or a trusted program or account to deviate from its specification or from honest behaviour. Name the party and what it must do.
    - `self_harm`: only the caller loses, for example by naming a wrong destination account or sending lamports to an account it cannot recover from.
  - **An availability finding** is one where a call that should succeed cannot, funds locked included. It rests on an unreachable reachability probe whose control is reached and that no cause in the model explains (*Checking that a call can succeed* in `reference/cvlr.md`); state the inputs and whether another call reaches the same result. It still has a trust class: an attacker who blocks others' withdrawals is `unprivileged`, an admin who can is `trusted_party`.
  - Grade an `availability` finding by who is blocked and whether another call gets them the same result: informational when the inputs are out of reach of normal use or a workaround exists. Grade a `self_harm` finding by how plausible the mistake is and what it costs: informational when it takes an input no normal use of the program leads to, higher when an ordinary call through the documented instructions, or a common client or CPI integration, silently loses a material share of the caller's funds.
  - In `report.json`, give each finding `trust_class` and `trusted_precondition` (`<party>: <what it must do>`, required for `trusted_party` and absent otherwise), the fields and values of AutoProver's results schema (`certora-autoprover-results/1`). In `report.md`, mark each `availability` finding as such in its title.
- Coverage and confidence: totals per outcome, and everything that limits confidence: sanity failures, every summary with its reason and its component, every `optimistic_loop` and `optimistic_recursion` with its reason, every recursion bound, every bare `cvlr_assume!` that is not a proved invariant, and the functions the prover treated as external in verified rules. Name the property classes that produced no property for any component, with the one-line reason Phase 4 recorded.
  A summary applies to every rule of its component, at every call it matches, so a rule over a summarized function checked the summary, not the function. Where a summary covers code a property depends on, the rule passed having checked nothing: state the function writes keeps its old value, and an assertion that it is unchanged or within bounds holds trivially. For each summary, name the properties whose handlers reach it, and say next to their verdicts what the summary removed.
- The changes made to the user's crate: the edits `setup` made, every dependency move from `certora/analysis/dependency_moves.json`, and every edit to the program's source from `certora/analysis/source_edits.json`, each with its reason. A `narrow_fixed` or `narrow_wide_int` edit bounds every verdict of its component: state the bound next to those verdicts. A property proved after a dependency move is a property of the build with the moved dependencies. Say so next to the verdicts. On an Anchor program, say also that every verdict is about the build with Certora's fork of Anchor; from Anchor 0.29.0 on, its `require!` macros panic instead of returning `Err` (`reference/cvlr.md`). Name the fork branch the build used and, where its `require!` panics, the properties whose rules that changes.
- Property sources: when the hosted property generator ran, say which properties it produced and which the local round added, the properties it produced that Phase 4 dropped with the reason for each (`certora/propgen/assignment.json`), and its run id and the amount it charged, both from `certora/propgen/run.json`. When it did not run, say why in one line.
- How to re-run: `certora-cvlr prove <project> --component <module>` for each component, with the settings each one needs.

Finish by telling the user: counts per outcome, suspected bugs (genuine-issue findings) first, `unprivileged` before `trusted_party` and `self_harm`, then prover-limitation gaps and skips with reasons, and links to the prover jobs.
