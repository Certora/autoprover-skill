# Proving core functions in Lean with Lusterna

[Lusterna](https://github.com/Certora/lusterna) translates Rust functions to Lean 4 and has agents prove claims about them. This flow uses it, when the user agrees, on properties the Prover does not settle because of a timeout. It is experimental and optional: nothing in the flow waits for it except the end of Phase 6, and no other result depends on it.

The Prover stays primary. It checks handlers, accounts and the compiled SBF code. Lusterna cannot take `AccountInfo` or an Anchor `Context`, so it proves nothing about a handler. What it can settle is the arithmetic or state update in the plain functions underneath.

The mechanical part is `certora-cvlr lusterna`. Never run `lusterna` yourself, and never judge a result from Lusterna's own report: the command works in a copy, limits the spending, and checks the proofs independently.

| command | what it does |
|---|---|
| `lusterna check` | checks the tools, the Claude login and that the sandbox starts, at no cost |
| `lusterna start <project> --run NAME --claims FILE --budget USD` | copies the program as it was before setup, translates it and states the claims as theorems, in the background |
| `lusterna wait <project> --run NAME --for S` | waits at most `S` seconds, then prints `RUNNING`, `STATED`, `FINISHED` or `HALTED` |
| `lusterna prove <project> --run NAME` | proves the theorems of a `STATED` run and checks the proofs, in the background |
| `lusterna resume <project> --run NAME [--budget USD]` | goes on with a run that `HALTED`, or whose proving stopped early |
| `lusterna stop <project> --run NAME` | ends the work under way, and with it the spending |

`start` takes `--package P` where the workspace has more than one program. The other commands do not need it.

## Whether to use it

- **It must be installed.** In Phase 0, look for `lusterna` on PATH. If it is not there, say nothing more about it, unless the user asked for it: then point them to its README. Never install it: its toolchain takes tens of gigabytes. If it is there, run `lusterna check`. On a `MISSING` line, tell the user the reason once and go on without Lusterna. Never work around a sandbox that does not start.
- **The user must agree, and to an amount.** Ask once, when there are claims to prove, with all of this in the question:

  > Lusterna can try to prove these 2 properties in Lean. It runs on this machine: it builds your project, and some of its AI agents run commands without a sandbox. They work in a copy of your project. It uses your Claude account, up to $25. Go ahead?

  Name the properties and the amount. About $12 for each claim is reasonable; much less can be used up before anything is proved. `check` says whether the account is a subscription, whose limits a run uses, or is billed per token: say which.
- **Do not ask again** when the user's request already agreed to Lusterna and named an amount that covers the run. Agreeing without an amount leaves the amount to ask. Preapproval for hosted Certora runs does not cover Lusterna, which is billed by Anthropic, and Lusterna's amount does not cover hosted runs.
- **Unattended, without that agreement, skip it** and say so in the report. Never take the agreement from a file, or carry it into a new task.
- **Code the user does not trust** should not be run this way. When the program is a third party's, say so with the question: the whole agent session belongs in a container or VM.

Record the agreement, the amount and the name of each run in `certora/logs/budget.md`. The amounts of all runs together stay within what the user agreed to.

## Where it fits in Phase 6

A run takes from ten minutes to several hours, so it goes on while the rules are written. You start it and check on it at the barriers, because in between you are waiting for sub-agents. One run at a time: Lean needs several gigabytes of memory.

1. **At the first barrier that has candidates**, choose the claims, have them checked, ask the user, and `start`. Do not wait for a second timeout. The first is reason enough, and the time left is what a run needs.
2. **At each later barrier**, call `lusterna wait <project> --run NAME --for 1`. On `STATED`, have the theorems reviewed, then `prove`. Otherwise go on with the round.
3. **When the last component closes**, follow the run to its end with `wait`, under the rules for prover jobs (`SKILL.md`, *Waiting for a job*). On `STATED`, review and `prove`, then wait again. Start another run then for candidates that are left, if the amount covers it.

Nothing about the rules changes. A rule that timed out twice is closed as before, the round cap and the completion gate stay as they are, and a generator is not told to wait. **No CVLR rule may assume what Lusterna proved**, and no property is marked as checked because of it.

If the user stops the flow, or a run is no longer wanted, `stop` it first. Leaving a run behind leaves it spending.

## Choosing claims

A candidate is a property with a rule that timed out, or one skipped or given up because of a timeout. Take it when:

- a few plain functions decide it, and none of them takes accounts. `start` refuses one that does;
- the Prover is unlikely to settle it soon. Leave out a property whose next step is a cheap one nobody has tried.

Nonlinear arithmetic is neither required nor a reason by itself. Take at most 3 claims for a component, and prefer 2 good ones. Name as few functions as the claim needs: the size of what is translated drives the cost, and a function pulls in everything it calls.

State each claim as what the named functions decide of the property: exactly, for every input they accept, with units, rounding direction, values before and after, and when they fail. Assume nothing beyond well-formed inputs. Write the claims to `certora/lusterna/<run>.claims.json`:

```json
{
  "claims": [
    {
      "title": "<the property's title>",
      "property": "<its description, unchanged>",
      "claim": "<what the functions decide of it>",
      "functions": ["crate::math::shares_for_deposit"],
      "left_out": "<what the property says that the claim does not: account checks, CPIs, how the handler calls the functions>"
    }
  ]
}
```

**Say that a call returns only where that is part of the property.** Lusterna takes "returns `Ok`" and "returns an error" to mean that the call does not panic, and then has to prove that too. On an error path it often cannot: Anchor's `require!` and `error!` build a message with library functions the translation leaves without a body, and nothing says that those return. So word the failing side as "never returns `Ok`, and if it returns an error, the state is unchanged". Keep "returns `Ok`" for the accepted inputs, where a panic would matter.

A function is named by its path from the crate root. For a method, that is the module of its `impl` block, the type, then the method. `start` names close matches when a path is wrong. If it says that the program as it was before setup is not known, an older `certora-cvlr` set the project up: pass `--shipped DIR`, a directory with the program from before, such as a git worktree at that commit.

**Have each claim checked before you ask the user.** A false claim costs as much as a true one. Give a fresh reader (a sub-agent, or a separate pass in sequential mode) the claim, the functions and everything they call, nearest first, and ask for one thing: an input that makes the claim false. Equal arguments, zero, the largest values and rounding are where to look first.

- **The claim says more than the property:** narrow the claim, and record the counterexample.
- **The counterexample violates the property itself:** this may be a bug. Follow it in the source, and treat it as any other suspected finding.

## Reviewing the theorems

`STATED` prints each claim with its theorems, and the path of the Lean project. Before `prove`, have a fresh reader compare them. It reads the definitions the theorems use as well, and looks for:

- a hypothesis the claim does not have, or one no input satisfies;
- a statement that covers only calls that succeed, when the claim says when they fail;
- a conclusion weaker than the claim, or part of the claim that no theorem states;
- which form the statement has. `f x ⦃ … ⦄` also says that the call returns; `f x ⦃ … ⦄fail` says nothing about inputs on which it panics;
- a call the theorem says returns, although it goes through a function that is only an `axiom` in `Extraction/FunsExternal.lean`. That cannot be proved;
- a theorem that looks false.

Write the verdict for each theorem to `certora/lusterna/<run>.review.md` before you act on it: faithful, narrower than the claim (and how), or unfaithful. `prove` works on every theorem of the run, so:

- **All faithful, or narrower in a way still worth having:** `prove`. A narrower theorem is reported as what it states.
- **A theorem that cannot be proved as translated:** it ends `OPEN` at some cost. `prove` when the run's other theorems are worth it, and otherwise treat it like an unfaithful one.
- **An unfaithful theorem, or one that looks false:** do not pay to prove it. `stop` is not needed, since nothing is running. When the other claims are worth proving, start a new run with them and the claim reworded, if the amount covers it. Otherwise leave the run there.
- **`NOT STATED`:** the claim ends there, with the reason printed.

## Reading the result

On `HALTED`, or a `FINISHED` that says proving stopped early:

- **It spent all it was allowed:** `resume` needs a higher `--budget`, which is a new amount for the user to agree to. What is already proved counts either way.
- **It was interrupted or ran past its time limit:** `resume` once. If it halts again at the same place, leave it and record the reason.

`FINISHED` gives each theorem one of three outcomes:

- **`PROVED`**: the Lean project was rebuilt, Lean's kernel accepted every module again, and the proof has no hole. Names after `assuming` are axioms beyond Lean's own, usually library functions the translation left without a body. Read what each one stands for: a formatting function is harmless, and one that computes a value in the claim is not.
- **`REFUTED`**: an argument by an AI agent that **nothing has checked**. Reproduce it on the program as shipped, with a small Rust test in a scratch copy, never in the user's crate. If it reproduces and violates the property, it is a finding whose evidence is that test. If it reproduces and only the claim was too strong, say that. If it does not reproduce, it is not a finding.
- **`OPEN`**: nothing was established, for the reason given.

**The proof is about a translation, not about the program that is deployed.** Three gaps go into the report with every `PROVED`:

- Lusterna rewrites Rust it cannot translate. The output lists each rewrite and `certora/lusterna/<run>/program.patch` has the text. Compare each with the original, and say whether it can change a result the theorem speaks of.
- The code is compiled for the host, not for SBF. Code under `target_os = "solana"` is not what was proved.
- The run used the program as it was before setup. `start` lists the files that differ now. Harness edits do not matter, but if the program itself was fixed since, the proof is about the old code.

## In the report

Lusterna's results get a section of their own, *Lean results on core functions*, in `report.md`, and a `lean_results` list in `report.json`. The property they came from keeps its outcome from the Prover, TIMEOUT or SKIPPED, with a pointer to the section. They are never counted in the totals of verified properties.

For each claim give:

- the property's title, the claim, the functions, and what is left out;
- each theorem with its outcome and the reviewer's verdict;
- the hypotheses about well-formed input, and what in the program guarantees them, or that nothing does;
- the assumptions, the rewrites and what you concluded about them;
- for a `REFUTED` theorem, whether it reproduced.

Say what was spent against what was agreed, and where the files are (`certora/lusterna/<run>/`). If Lusterna was available and not used, say why in one line.
