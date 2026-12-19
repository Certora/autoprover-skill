# Spec validation · vacuity, mutation, triage and reporting

Read this file once a rule typechecks, and again before you trust or report any verdict. It distils how Certora engineers checked their own specs across 76 audits: sanity and vacuity, `satisfy` witnesses, discovery rules, mutation testing, coverage and unsat cores, a lint list of mistakes found in the audits' own specs, the assumption ledger, triage of each verdict, and the report format.

Other steps live elsewhere. Rule recipes are in [cvl-patterns.md](cvl-patterns.md). Summaries, mocks and harnesses are in [cvl-modeling.md](cvl-modeling.md), and every model must pass [cvl-modeling.md#verify-every-model](cvl-modeling.md#verify-every-model). Confs, flags and timeouts are in [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md). Property choice is in [property-design.md](property-design.md). For CVLR, read the Solana notes below together with [solana-techniques.md](solana-techniques.md#validation-before-you-report).

A green rule proves only what its assumptions leave reachable. Reported "Verified" results in these audits later turned out to be vacuous (a `SANITY_FAILED` run, a contradictory summary, a hook that never fired), tautological (`x == x`), or conditional on a `require` nobody listed. Each check below exists because one of those happened.

## Gates before a verdict counts

| Gate | Check | Passes when |
|---|---|---|
| Setup | The [setup ladder](#setup-ladder) for every in-scope contract | Every method has a non-reverting path, summaries are applied, call resolution has no unexplained havoc |
| Sanity | `rule_sanity: "basic"` on the run you report | No `SANITY_FAILED` child on the rule or on any method instance |
| Witness | A `satisfy` for the interesting branch of each assert | The witness is Verified |
| Lint | The [spec lint](#spec-lint) list | No hit, or each hit explained |
| Ledger | Every require, summary, bound, munge, flag and exclusion is in the [ledger](#assumption-ledger) | Each has a reason, a soundness direction and a justification |
| Mutation | [Mutation testing](#mutation-testing) | Each property kills at least one behaviour-named mutant |
| Final run | The reported run used the final spec, conf, harness and source revision | No leftover debug pins, the same bytes as delivered |

## Setup ladder

Prove the scene works before you write properties. Six audits ran stages like these per contract before writing properties, kept each stage's conf, and promoted only the confs that passed.

1. **Typecheck.** `certoraRun "$conf" --compilation_steps_only`.
2. **Reachability.** The builtin sanity rule checks that each method has at least one non-reverting path:
   ```cvl
   use builtin rule sanity filtered { f -> f.contract == currentContract }
   ```
   Write it by hand when you need a filter or a message. Name the variable `certoraF`, because some contracts have a function named `f`:
   ```cvl
   rule sanity(method certoraF) {
       env e; calldataarg args;
       certoraF(e, args);
       satisfy true, "sanity check failed";
   }
   ```
3. **Each modelling option.** Repeat stage 2 with each candidate model, such as ERC20 as a CVL model, ERC20 through `DISPATCHER`, or the default summaries. Compare vacuity and run time before you commit to one.
4. **State change and cost per method.** A method that times out here needs a summary before any property can use it. Follow the [timeout playbook](cvl-config-and-timeouts.md#timeout-playbook).
   ```cvl
   rule changesState(method f) filtered { f -> !f.isView } {
       storage before = lastStorage;
       env e; calldataarg args;
       f(e, args);
       satisfy before != lastStorage;
   }
   ```
   Older generic suites call it `timeoutChecker` and use `assert before == lastStorage`. That form fails for every method that can change state, so read it as a discovery rule.
5. **Discovery.** Run the [discovery rules](#discovery-and-witness-rules-expected-to-fail) to map privileged methods, the revert surface and the value flows.

The setup is green when every in-scope method is reachable, `assert_autofinder_success: true` passes (the run fails when the prover cannot locate the internal functions that internal summaries need), every relevant call resolves to an allowed callee, and nothing times out. Some methods fail sanity for a legitimate reason: an `initialize` blocked by `_disableInitializers`, an unimplemented interface stub, or a setter that always reverts under linking. Exclude each one by name in a `definition` with a comment giving the reason, and add it to the ledger. One audit dropped `decimals()` from its parametric set with the note "fails sanity". Never drop a method silently.

When sanity will not turn green, follow an "aggressive sanity" order. Summarize every heavy helper the property does not need, get sanity green, then restore the real code one summary at a time and rerun sanity after each. Every summary that remains goes into the ledger.

## Vacuity

### What `rule_sanity` checks

| Mode | Checks | Catches | Misses |
|---|---|---|---|
| `none` | Nothing | Nothing | Everything. The audits used it for discovery rules, rules expected to fail and heavy exploratory jobs. Never use it on a run you report as Verified (one audit's production run did) |
| `basic`, the default (1,335 audit confs) | Some path reaches each assertion (`rule_not_vacuous`). The invariant postcondition is not trivially true (`invariant_not_trivial_postcondition`) | Contradictory requires, calls that always revert, pruned paths | Tautological asserts, an unreachable interesting branch, a require that removes the bug and leaves another path |
| `advanced` (5 confs) | `basic`, plus an assert-tautology check, a check of the assertion structure (the operands of `=>`, `<=>` and `\|\|`), and a redundant-require check | `x == x`, an `a => b` whose `a` never holds, a require implied by the others | Infeasible branches inside summaries |

Run `basic` on every job. Run `advanced` at least once on the final spec before you report. One audit's frame rule asserted `balanceAfter == balanceAfter` in every run, including the reported ones, and `basic` never flagged it.

### Read the sanity results

- **A `SANITY_FAILED` child means not Verified**, whatever the top-level status says, because no path reached the assertion. One audit reported a property as "Verified after fix" from a `SANITY_FAILED` run. Another report listed three close-account invariants as Verified while their sanity children had failed.
- **Read sanity per method instance** of a parametric rule. One view-reentrancy rule failed sanity only for the bridge entry points, which always revert in that scene.
- **Read every induction obligation of an invariant.** The obligations are "Induction base: After the constructor", "Induction step: after external (non-view) methods", "Induction step: Reset transient storage" (in scenes with transient storage) and the per-method preserved steps ("Using specific requirements"). A failed base case is a failed invariant. One audit reported sum-of-balances invariants as Verified although their constructor case was violated. If deployment is out of scope, say so in the report's assumptions, not only in a spec comment.
- **A vacuity check that times out is not a pass.** Rerun it in its own job and link that run, as one audit did.
- **Expect `invariant_not_trivial_postcondition` to fail on immutability invariants** such as `impl() == currentContract`. The property is true of the scene by construction. Document it instead of rewriting the invariant.
- **Treat the warning "Rule depends on a `require` without reason" as a ledger gap.** Add the reason string.
- **`assert_uint256` inside a summary generates cast-safety sub-checks.** They are proof obligations, not noise.
- **Keep runs with and without sanity** for rules whose verdict depends on it. One spec header linked both runs.

### Pair every assert with a witness

`basic` sanity shows that some path reaches the assert. It does not show that the case the property is about is reachable. Add a `satisfy` for the interesting branch, in the same rule or in a twin rule. A `satisfy` is Verified when the prover finds an execution that reaches it with the condition true. The examples assume view getters declared `envfree`.

```cvl
rule withdrawDecreasesShares(env e, uint256 assets, address receiver, address owner) {
    uint256 before = balanceOf(owner);
    withdraw(e, assets, receiver, owner);
    assert balanceOf(owner) <= before, "withdraw never raises the owner's shares";
    satisfy balanceOf(owner) < before;            // the decrease actually happens
}
```

Give every "only X can change Y" rule a twin showing that X can:

```cvl
definition canMint(method f) returns bool =
    f.selector == sig:deposit(uint256,address).selector ||
    f.selector == sig:mint(uint256,address).selector;

rule onlyMintersRaiseSupply(method f) filtered { f -> !f.isView } {
    env e; calldataarg args;
    uint256 before = totalSupply();
    f(e, args);
    assert totalSupply() > before => canMint(f);
}
rule mintersCanRaiseSupply(method f) filtered { f -> canMint(f) } {
    env e; calldataarg args;
    uint256 before = totalSupply();
    f(e, args);
    satisfy totalSupply() > before;
}
```

Pair every rejection with an acceptance, so a function that rejects everyone cannot pass:

```cvl
rule finalizeOnlyAfterDelay(env e, uint256 id) {
    bool early = e.block.timestamp < requestTime(id) + DELAY();
    finalize@withrevert(e, id);
    bool reverted = lastReverted;
    if (early) { assert reverted, "finalize before the delay must revert"; }
    else       { satisfy !reverted; }
}
```

Other witness forms from the audits:

- **Antecedent.** For `assert A => B`, add `satisfy A`. One defaulting rule adds `satisfy err != 0` to make sure there is at least one error case. Another audit puts the input relation in the assert's antecedent instead of a `require`, then witnesses it.
- **Revert guard.** Assert that every reachable revert is guard G. Then, in a separate rule, `satisfy lastReverted` under G's precondition.
- **Per-method liveness.** `f@withrevert(e, args); satisfy !lastReverted;`.
- **Conjunction of required invariants.** `requireInvariant` all of them, call `f`, then `satisfy true`. If the invariants contradict each other, every rule that requires them is vacuous.
- **Pre-state consistency.** Right after a `require`-based setup helper, assert the predicate it should establish, as one audit's window rules did.
- **Ghosts and hooks.** `satisfy` that the hooked ghost changes, and assert that it agrees with storage.
- **Summary branches.** Write one `satisfy` per branch of a conditional summary. Sanity does not report an infeasible branch inside a summary.
- **Model probes.** Assert a deliberately false fact about a model (write 42, assert 43) and expect the counterexample. It shows that the rule observes the model.

With `"independent_satisfy": true`, each `satisfy` in a rule gets its own witness. Without it, the witness for a `satisfy` must also meet the earlier `satisfy` statements on its path. Set it when a rule carries several witnesses that need not co-occur, such as one per branch.

### Causes of vacuity seen in the audits

- **Contradictory requires, often inside a summary.** One summary required both `a * n > x` and `a * n <= x` on one branch, so every rule through it passed. Another rule assumed both `< max` and `>= max`. Write a witness per branch, and derive conditions from the code.
- **Inverted conditions in models and mocks.** A permit model required `timestamp > deadline`, so only expired permits succeeded. A withdrawal-queue mock subtracted from the receiver, and a share mock used the inverse ratio of its price getter. Unit-test every model with small rules ([cvl-modeling.md#verify-every-model](cvl-modeling.md#verify-every-model)).
- **Counterexample-pinning requires left in.** One audit's after-fix run still carried five `require ..., "concrete cex"` pins and came back `SANITY_FAILED`. Delete every pin before any run you count. A pinned rule shows at most that one scenario is gone.
- **Linking that makes setters vacuous.** When the scene links an address that a one-time setter writes, the setter always reverts and every rule over it is vacuous. Linked slots cannot be assumed zero either. Run the setters in a separate scene without those links, and exclude them from the linked scene with a reason.
- **Length bounds tied to `loop_iter`.** One audit's checkpoint invariants assumed `length < 25`, the length the loop bound could handle. Another verified vault queues with 2 iterations while the production maximum is 30. In a third, an "exactly one borrow" property was trivially true at 1 iteration. Compare every bound with the production maximum, raise it for the rules that depend on it, and report the bound per property.
- **Optimistic flags.** `optimistic_loop` turns the unwinding check into an assumption, so executions longer than `loop_iter` disappear. With a Babylonian square root under `loop_iter 2`, real executions were pruned. `optimistic_hashing` drops hashed inputs longer than `hashing_length_bound`. Optimistic dispatch and the optimistic recursion flags also drop paths. Ledger each one, and see [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md) for their exact semantics.
- **`require_uintN` casts.** A CVL ERC20 with `require_uint256(balance - amount)` assumes the balance is sufficient, so revert and liveness rules over it are meaningless. `require_uint192` on a packed slot drops every state with high bits set. `require_uint256` on a summary result drops the overflow paths on which the code would revert. Use `assert_uint256` where the value must fit, and model a revert as `if (...) { revert(); }`.
- **Reverting expressions.** A call without `@withrevert`, whether in a rule, a CVL helper or an invariant expression, drops the paths on which it reverts. A branch meant to check "reverts and changes nothing" proves nothing without `@withrevert`. Summaries written as `require denominator != 0` or SafeERC20 as `require success` remove revert paths. One audit had to restate an invariant whose equivalent form failed its vacuity check. Keep invariant expressions total, and confirm with the invariant's sanity children.
- **Stubbing the code under test.** One borrow-rate monotonicity rule ran against the default nondet stub of the rate function. A NONDET'd validation function in a shared snippet made rules about that validation vacuous. One audit summarized `_afterTokenTransfer` as `CONSTANT`, removing debt-token logic that two findings involved. A NONDET `upgradeToAndCall` hid `_authorizeUpgrade`. A constant hash summary made every report hash equal. For each rule, list the summaries active in its conf, and run the rule where the code it is about is real.
- **Scenes that always revert.** A free-memory-pointer rewind collapsed the memory model, and three methods in one audit verified vacuously until a munge, confirmed by an experiment and by mutation testing, removed it. Requiring a non-scene sender for methods that only another scene contract can call made those rules vacuous. Make the requirement conditional on the method class (`if (!onlyCallableByVault(f)) { ... }`).
- **Dispatch lists with only well-behaved callees.** A robustness rule over an arbiter was vacuous until the `DISPATCH` list included an always-reverting mock.
- **Validity predicates that are too strong.** One key-validity requirement "breaks sanity". Prove such predicates as invariants instead of assuming them.
- **Required invariants that are themselves violated.** One audit's helper that required every invariant included two violated invariants. Require only invariants that are Verified, with sanity, in a reported run.

A vacuous assertion can also be the finding. In one audit, the rebalancing asserts passed only because the guarded path always reverted. A violated `satisfy` on the success path became a Critical finding: the rebalancing path always reverts. When sanity fails, check whether the code, not the spec, makes the path unreachable.

### Solana equivalents

- Recent CLIs add a `rule_not_vacuous_cvlr` child ("satisfy reached") to every rule. Keep `rule_sanity: "basic"` in every conf anyway.
- Run a `cvlr_satisfy!(true)` property through every base. An instruction whose sanity rule fails has no reachable success path, and every property on it is vacuous.
- Error-path rules need the domain widened again, or `is_err()` is unreachable. `early_panic` turns error returns into panics.
- A post-state view must not `unwrap` a load of an account the instruction can close.
- Feature-gated mocks can stub the function under test. Check `cargo_features` per conf.
- For a vacuous rule, rerun it with `--unsat-core` and read `cvlr vacuity` ([solana.md](solana.md)).

## Discovery and witness rules expected to fail

Discovery rules enumerate behaviour before you write strict rules. Their verdicts are read per method instance, not as pass or fail.

- **Privileged methods.** Two senders start from the same storage. The rule is Verified for each method that at most one address can call successfully, and Violated for open methods. A method that always reverts is also Verified, so read the instances with the sanity results.
  ```cvl
  rule discover_privilegedMethods(method f, address privileged) filtered { f -> !f.isView } {
      env e1; env e2; calldataarg a1; calldataarg a2;
      require e1.msg.sender == privileged;
      require e2.msg.sender != privileged;
      storage init = lastStorage;
      f@withrevert(e1, a1);
      bool firstOk = !lastReverted;
      f@withrevert(e2, a2) at init;
      assert !(firstOk && !lastReverted), "DISCOVERY: two different senders can both call f";
  }
  ```
- **Value flows.** Prefer `satisfy`, so that Verified means "this can happen":
  ```cvl
  rule discover_sendsEth(method f) filtered { f -> !f.isView } {
      env e; calldataarg args;
      require e.msg.sender != currentContract, "no self-calls";
      mathint before = nativeBalances[currentContract];
      f(e, args);
      satisfy nativeBalances[currentContract] < before;   // Verified: f can move ETH out
  }
  ```
- **Revert surface.** `noRevert` (`assert !lastReverted`) and `alwaysRevert` (`assert lastReverted`) per method, plus "never reverts" variants for getters and payable functions (one audit's warm-up suite).
- **Other surface maps** from that warm-up suite: failing low-level calls lead to a revert, self-calls, one-time functions (two consecutive calls, then `satisfy true`; a violated `satisfy` marks a one-time function), privileged storage writes and time-sensitive writes.
- **Turn the output into strict rules.** One audit turned "which functions send ETH" into money-flow assertions and reused the discovery rule in another spec with `use rule`.

Several kinds of rule are expected to fail:

- **Known-bug rules.** They carry an assert message such as `"VIOLATION (known bug): ..."`, are kept with their finding, and become Verified after the fix.
- **Information rules.** They turn a design caveat into a checkable statement and are reported Violated together with an informational finding, kept in a spec of their own.
- **Strength bounds.** These show how strong a property is. One audit's injectivity and inverse rules for a lossy encoding were "violated (as expected)".
- **Probes.** An `assert false` placed after a call shows that the call is reachable.

Report expected failures so that "Violated = good" never confuses a reader:

- Prefer `satisfy`. One report's "witness rule intended to fail" statuses read as failures to anyone who had not written them.
- Name these rules with `discover_`, `_witness` or `expected_violation_` prefixes, and state the expectation in the assert message.
- Keep them in their own spec and conf, out of the CI conf and out of the "N rules verified" count. `rule_sanity: "none"` is acceptable for them.
- Report them in a separate table with the columns Rule, Expected, Observed and Meaning, and write the meaning in plain words ("only the owner can call `setFee`").

## Mutation testing

A mutant is the code with one deliberate bug. A rule that is green on the code and red on the mutant has shown that it can tell them apart. This is the strongest evidence that a rule is not vacuous. The `mutations` conf key appears in twelve audits, and two more mutated by script.

1. **Write the mutation table before the rules.** For each row give the mutation, the vulnerability it models, and the property that should kill it. One audit contest documented every mutant as such a triple: a mutation that skips the existing-debt check in `borrow`, the vulnerability that a user can borrow from two markets at once, and the property that no user ever has debt in both. Use the table as acceptance: every row must be killed.
2. **Make manual mutants realistic and behaviour-named.** Each mutant is a full copy of one source file with exactly one change, such as a missing access-control check, a missing nonce increment, a duplicated signature index, a removed default beneficiary, `==` flipped to `!=`, or an un-decremented total. Name it `<Contract>-<function>-<Behaviour>.sol` (`Vault-withdraw-NoAllowanceCheck.sol`) and mark the changed line with a comment. Give each rule at least one manual mutant that it should kill. One audit kept one directory per rule, `mutations/<RuleName>/`, holding the mutant and a patch annotated at the changed line.
3. **Re-inject every finding as a manual mutant.** One audit turned each of its findings into a mutant, so the final spec still catches every bug the audit found, and a fix cannot silently weaken the spec.
4. **Add gambit mutants** for breadth: 2 to 5 per file is what the audits used.
5. **Run from the conf.** `certoraMutate certora/confs/Vault.conf` reads the `mutations` block:
   ```json
   "mutations": {
     "gambit": [ { "filename": "src/Vault.sol", "num_mutants": 5 } ],
     "manual_mutants": [
       { "file_to_mutate": "src/Vault.sol", "mutants_location": "certora/mutations/Vault" }
     ],
     "msg": "Vault spec, mutation run"
   }
   ```
   Put `solc`, `packages` and `solc_allow_path` explicitly in the conf, even when `certoraRun` did not need them. When `certoraMutate` cannot be used, script it instead: copy each mutant over the source in a scratch worktree, run `certoraRun` with `--msg "mutant <name>"`, then restore the source (a `mutate.sh` script). Never leave a mutant in the tree.
6. **Start from a clean original run.** The tool ignores rules that are not Verified, or fail sanity, on the original code. All rules must pass on the unaltered code. One mutation contest also discarded submissions with tool errors or timeouts.
7. **Read the metrics.** The docs name three: coverage (the share of mutants killed), the rules that killed each mutant, and "solo rules" (as far as the docs describe them, the rules that are the only ones to kill some mutant; check the pinned docs). A reported property should kill at least one behaviour-named mutant. A rule that kills nothing is redundant or vacuous.
8. **Mutate the models and munges too.** Mutation testing showed one audit that CVL `keccak256` equality over dynamic bytes crossing the contract boundary is content-blind, so payload fidelity had to be compared on decoded scalars. It also validated a memory-reset munge.

When a mutant survives, classify it and act:

| Cause | Check | Action |
|---|---|---|
| Missing property | No rule talks about the mutated behaviour | Write the property ([property-design.md](property-design.md)) |
| The rule that should kill it is vacuous or over-constrained | Sanity, witnesses, coverage core, the ledger entries of that rule | Remove or narrow the assumption, and add a witness for the mutated path |
| A summary replaces the mutated code | The mutated function is summarized in that conf | Prove the summary equivalent, or add a rule on the real code |
| A bound or flag hides it | `loop_iter`, optimistic flags, fixed parameters | Rerun with the bound widened, or record the gap |
| The killing rule was excluded or timed out on the original | The tool's ignored-rules list | Fix the rule first |
| Equivalent or unreachable mutant | The behaviour does not change, or the code is dead | Record it with the argument. It does not count against coverage |

CVLR: no `certoraMutate` results appear in the Solana audits. Mutate by hand, with a patch or a cargo feature, and rerun the rule. The same kill criterion applies. Keep the build script reproducible so that mutants can be rebuilt.

## Coverage and unsat cores

`coverage_info` (`none`, `basic`, `advanced`) asks the prover, after a rule verifies, for a minimal subset of spec and source lines that the proof needed (an unsat core). Use it on Verified rules only. It costs an extra run.

- **"Do I need all these requires?"** A `require` outside the core did not matter. Drop it, or keep it labelled as unused.
- **A core that contains no line of the function under test** means the assertion followed from the assumptions alone. Treat the rule as tautological or vacuous, and confirm with `advanced` sanity.
- **A core that contains an unproven require, axiom or summary** shows that the verdict depends on it. Justify that ledger entry first.
- **Code outside the core of every rule** is not constrained by the spec. Write a mutant there and see whether it survives.

The audits set `"coverage_info": "basic"` in 10 confs "for unsat cores" and to see "which requires and code are used". Two more left `"advanced"` commented out, with the notes "use for vacuity issues" and "for unsat cores". Check the docs of the pinned CLI for the difference between `basic` and `advanced`. In CVLR, use `--unsat-core` and `cvlr vacuity` as [solana.md](solana.md) describes. Seven Solana audits passed the internal flag `-unsatCoresForAllAsserts true` to get cores for every assert. Use it only to diagnose a specific rule.

## Spec lint

Run this list over every spec before you report it. Each item is a mistake found in an audit's own spec.

**Assertions**

- [ ] No `x == x`, `x <= x` or other self-comparison. One spec asserted `amountPre == amountPre`, and another asserted `balanceAfter == balanceAfter` in its reported frame rules.
- [ ] No assert made true by checked arithmetic or by the precondition. One draft asserted `after <= before => before - after <= before`. Assert the business-level bound instead.
- [ ] Units match on both sides. One spec compared seconds with an epoch index.
- [ ] Every `=>` inside `&&` or `||` is parenthesized. `=>` binds looser than `&&` and is right-associative:
  ```cvl
  // written: a <= x && x < z => r == 0 && x == z => r == 1
  // parses:  (a <= x && x < z) => ((r == 0 && x == z) => r == 1)
  // meant:
  (a <= x && x < z => r == 0) && (x == z => r == 1)
  ```
- [ ] Post-conditions use `assert`. A `require` after the call prunes the counterexample it should report:
  ```cvl
  f(e, args);
  require assetOf(poolA) != assetOf(poolB);   // wrong: hides the violation
  assert  assetOf(poolA) != assetOf(poolB);   // right: checks it
  ```
  Place preconditions before the call, including ones about pre-state values.
- [ ] Revert claims call with `@withrevert` and read `lastReverted` immediately. `satisfy lastReverted` is not access control (one audit marked such a rule as incorrect).
- [ ] The prover expects a rule to end in an `assert` or `satisfy`. When every assert sits inside an `if` branch, end the rule with `assert true;`, and give each branch that matters its own witness.
- [ ] The property is not stronger than what the code maintains under rounding. One audit had to restate its utilization invariant in the code's three-floor form, and another spec rounded down where the code rounds up.

**Dispatch and parametric rules**

- [ ] Selector dispatch is an `if / else if / else` chain. With independent `if`s ending in `if ... else { f(e, args); }`, the generic call runs again after the specific one.
  ```cvl
  if (f.selector == sig:deposit(uint256,address).selector)   { deposit(e, assets, receiver); }
  else if (f.selector == sig:mint(uint256,address).selector) { mint(e, shares, receiver); }
  else { f(e, args); }
  ```
- [ ] A dispatch that must classify every method ends in `else { assert false; }`.
- [ ] A rule that takes `method f` calls `f`. One that never calls it proves nothing per method. A selector-dependent arm that only checks a view can be vacuous: give it its own rule.
- [ ] The parametric variable does not share a name with a contract function. Use `certoraF`.
- [ ] Harness-only methods are filtered out of parametric rules. One audit's rules were first "violated" through harness methods.
- [ ] A `definition` that lists methods (user-callable, privileged) has a completeness rule. One audit asserted that every method outside its user-callable list reverts for a standard user, with a message telling the reader to add the method to the definition.
- [ ] Literal selectors carry their signature in a comment. Prefer `sig:` forms.

**Two-state, multi-env and quantified rules**

- [ ] `storage init = lastStorage;` is placed before the first call, and each run uses `at init` in the intended order. A front-running rule needs the attacker's call from `init`, then the victim's call `at init`. One rule had `at` on the wrong call.
- [ ] Pre- and post-state captures use the same getter. One audit captured the "before" value with the wrong getter.
- [ ] Copied rules call the function they are named after. The ERC4626 template `convertToSharesWeakAdditivity` called `convertToAssets` in three audits. Another audit's copied ghost axioms referenced the wrong ghost.
- [ ] Pairwise helpers get distinct arguments. One spec called `valid(x, x)`. Literal bounds have no typos: one spec had `2^556`.
- [ ] A free variable is not a quantifier:
  ```cvl
  // constrains ONE solver-chosen address, not "every other address"
  require balanceOf(other) == 0 || other == alice || other == bob;
  // quantify over a ghost mirror instead
  require forall address a. a == alice || a == bob || balanceGhost[a] == 0;
  ```
  One audit wrote the first form under the comment "for any other address". Another audit's "exactly two positions" rule used it too.

**Ghosts, hooks and invariants**

- [ ] Every ghost a rule reads is reset at the rule's start. `init_state axiom` constrains only the base case of invariants (for example an accrual flag or a log counter).
- [ ] Hooks bind every variable they use, and no assignment overwrites another. One hook wrote `oldFee, newValue = ...` and overwrote `newValue`.
- [ ] Raw `(slot N).(offset K)` offsets are in bytes. One hook used `offset 3` instead of `offset 64` and never fired, which made a ghost invariant vacuous. Prefer named or `ext_` storage paths, and witness that the ghost changes.
- [ ] Preserved blocks only `require` or `requireInvariant`. One invariant's preserved blocks called contract functions and assigned ghosts. A preserved `require` on the sender narrows the step and needs its own justification. One such block carried the comment "otherwise not inductive".
- [ ] Every `requireInvariant` names an invariant Verified in some reported run. One audit required two invariants that were themselves violated. In another audit's rule-filtered confs, the required helper invariants never appeared among the checked results.
- [ ] Mirror-correctness rules check hook wiring, not behaviour. Do not count them as properties.

**Assumptions and summaries**

- [ ] Every `require` carries a reason string. Helpers named like getters contain no `require`: one such helper hid two.
- [ ] Every axiom is guarded by the condition its comment states, for example `x <= z => mulDiv(x, y, z) <= y`. An unguarded axiom that is defined but not active today becomes unsound once someone imports it.
- [ ] Every summary is applied. Set `assert_autofinder_success: true`, and add a witness that the summary fires. One `sqrt` summary was "not applied". An internal summary does not intercept an external call to the same public function. A wildcard does not fire on a resolved, linked callee.
  ```cvl
  methods { function MathLib.sqrt(uint256 x) internal returns (uint256) => sqrtCVL(x); }
  persistent ghost bool sqrtHit;
  function sqrtCVL(uint256 x) returns uint256 {
      sqrtHit = true;
      uint256 r;
      require r * r <= x && (r + 1) * (r + 1) > x, "floor square root";
      return r;
  }
  rule sqrtSummaryIsApplied(env e, uint256 amount) {
      require !sqrtHit, "fresh ghost";
      addLiquidity(e, amount);
      satisfy sqrtHit;
  }
  ```
- [ ] A wildcard summary on a function whose signature uses a user-defined value type is spelled with that type in an exact `Contract.f(...)` entry. A wildcard written with the base type matched nothing, so the real code ran.
- [ ] Each function has one summary owner across the import closure. Do not import conflicting snippets together, and keep one shared `expect` per function (one audit declared `canCall` with two return shapes).
- [ ] Equivalence meta-rules combine the two revert flags correctly: assert `revertedA == revertedB`, and guard the value comparison with `!(revertedA || revertedB)`. One munge check used `&&` where `||` was meant, which voided the justification of its munge.

**Report drift**

- [ ] The English property, the rule title and the CVL say the same thing. One audit's English msb bound differed from its CVL. Another audit's property said "does not revert" while its rule asserted a revert, and another said "at most 2 wei" while the rule allowed 10. One report stated a bound of 10^19 while its spec used 10^23. One rule title claimed more than the rule asserts.
- [ ] No commented-out, WIP, stub (`assert false; // stub`) or "many requires are unsafe" rule appears in the delivered spec or the report. One report listed invariants as Verified that its spec had commented out as violated.
- [ ] Every reported status, rule name and description matches its run. One report listed a Violated rule as Verified. Two had overview tables that disagreed with their detail tables, and another report swapped two descriptions.

## Assumption ledger

Every `require`, `requireInvariant`, summary, ghost axiom, bound, munge, flag, filter and excluded method is an assumption until a rule proves it. Record each one. One audit's published redeem-solvency rules fixed the receiver to one address and the amount to five values, and neither appeared in the reported assumptions. Another audit's submitted source carried a `require` that was not among its eight listed assumptions. Diff the verified sources against the audited revision and list every change.

| Field | Content |
|---|---|
| ID | `G-n` global, `M-n` per module, `R-n` per rule, `E-n` exclusion |
| Statement | The exact CVL line, conf key or munge |
| Kind | require, required invariant, preserved require, summary, axiom, bound, munge, flag, exclusion or filter, scene (linking, parametric scope, distinct addresses, token model), trusted role |
| Reason | Why it is needed, in the words of the reason string |
| Direction | **Equivalent** (proven, hides nothing on its domain), **over-approximation** (sound, may produce spurious counterexamples) or **under-approximation** (can hide bugs, so a Verified result is conditional) |
| Could hide | The concrete bug class it excludes |
| Justified by | The rule or invariant that proves it, the run that checks it, or "unproven" |
| Rules | Every rule that uses it |

Give each `require` a reason string with a category, so that the ledger can be grepped: `"deployment: ..."`, `"honest config: ..."`, `"bounded proof: ..."`, `"fresh ghost: ..."`, `"unreachable state: ..."`, `"trusted: ..."`. Group a rule's assumptions like this:

```cvl
rule redeemPaysAssets(env e, uint256 shares, address receiver, address owner) {
    // Proven invariants
    requireInvariant totalSupplyIsSumOfBalances();
    // Rule restrictions (ledger R-3, R-4)
    require receiver != currentContract, "deployment: the vault never redeems to itself";
    require owner != feeRecipient(), "trusted: the fee recipient gains by design";
    // Unproved assumptions (ledger R-5)
    require price() == 10^18, "bounded proof: price fixed at 1, see R-5";
    uint256 assets = redeem(e, shares, receiver, owner);
    assert shares > 0 => assets > 0, "a non-zero redemption pays something";
}
```

Direction of the common entries:

| Entry | Direction | What to record |
|---|---|---|
| `require` on inputs or pre-state, not backed by an invariant | Under | Each one, per rule |
| `requireInvariant` of an invariant Verified with sanity | Sound | The invariant's name and run |
| Preserved-block `require` | Under | A revert or access rule that justifies it |
| Summary proven equivalent, value and revert | Equivalent | "Replaced by an equivalent CVL model" plus the proof rule |
| NONDET of a view, wider value ranges | Over | The summary |
| NONDET of a state-changing function, `ALWAYS` or `CONSTANT` pins, fixed prices or decimals, axioms stronger than the code | Under | Per rule, as a "Limitation:" line |
| `loop_iter` with `optimistic_loop` | Under | The bound per property group, against the production maximum |
| `loop_iter` without `optimistic_loop` | Sound | Executions that need more iterations fail the unwinding check |
| `optimistic_hashing` with `hashing_length_bound` | Under | The bound |
| Linking, parametric scope, distinct addresses, token model | Under | Aliasing, donations and other implementations it excludes |
| Munge | Either | Every edit, with its equivalence rule or argument |
| Excluded method or filter | Under | Its justification class (below) |
| `assume_no_casting_overflow` | **Under, unsound** | One audit ran with it while silent downcasts were a reported finding. Never rely on it in a reported run without a second run that omits it |
| `-divideNoRemainder` (internal flag) | **Under, unsound** | Assumes divisions leave no remainder, which removes every rounding effect. Never use it for a rule about rounding, and disclose it |

Summary and flag details are in [cvl-modeling.md](cvl-modeling.md) and [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md). One report labelled every summary equivalent, overapproximative or underapproximative and named each under-approximation in every rule that used it. Make a ledger entry for each under-approximation in each rule, and show it in that rule's report row.

**Justify every exclusion.** A filter removes everything the method does from the property. One audit's invariants filtered out the cross-chain receive function, which is exactly where a Low-severity finding lived. An exclusion is acceptable only in one of these classes, and the class goes in the ledger:

1. **Unreachable pre-state on its own.** Callbacks, flash-loan mid-states, hot-potato objects, and methods only callable inside a broader transaction. Back it with an access or call-site rule.
2. **An admin legitimately breaks it.** Lowering a limit below current usage, forgiving debt, a config change. Report it, and add a rule on what the admin can do.
3. **Verified compositionally.** `multicall` delegatecalls only methods that are each verified. Another property covers the method (one audit cross-referenced its filters to two other properties). A frame or summary is proven in a separate rule.
4. **Proven to revert in the state the rule assumes**, for example public methods while paused.

```cvl
// E-1 multicall: verified compositionally (every delegatecall target is in scope)
// E-2 emergencyWithdraw: admin legitimately breaks the invariant (see adminCanOnlyWithdrawToTreasury)
// E-3 onFlashLoan: pre-state unreachable on its own (only called inside flashLoan)
definition excluded(method f) returns bool =
    f.selector == sig:multicall(bytes[]).selector ||
    f.selector == sig:emergencyWithdraw(address).selector ||
    f.selector == sig:onFlashLoan(address,uint256,bytes).selector;
```

Never weaken a predicate silently to make an admin path pass. Exclude the method and say why.

**Make sure no assumption excludes the bug region.**

- One audit assumed both token supplies positive, and the next audit of the same code found a zero-supply bug.
- In one Medium-severity finding, the code checked a field's bound when initializing it but not when updating it. When you assume a bound on a field, check every writer of that field.
- Derive configuration ranges from the setter's validation, not from intuition.
- Do not require distinct tokens or actors by default. One Low-severity finding needed the sell token to equal the buy token.
- Prices and decimals pinned for tractability hide rounding bugs: keep at least one rule or one job per case with them symbolic.

**Keep the ledger true.**

- Every required invariant is Verified in a reported run.
- An invariant inlined as a `require` because of CVL import restrictions still matches its source.
- Re-check verified lemmas in the same run with `use rule` or `use invariant`.
- A setup function's assumptions are listed per rule (one audit tagged them `@safe_assumption` with the justifying rule).
- Generate the report's assumption list from the ledger. One report carried an assumption list copied from another project.

## Triage of results

Inspect each rule and each method instance as its result arrives. Map every result to one of the statuses below.

### Verified

A Verified result counts only when all of these hold: the sanity child passed for the rule and for every instance; the witness `satisfy` is Verified; the lint list is clean; the ledger entries are complete; the run used the final bytes. Then use `coverage_info` to see which assumptions the proof used. Report it as Verified, with its assumptions cell.

### Violated

**1. Find the first discrepancy.** Walk the counterexample from the pre-state. Stop at the first value that differs from what production would hold or compute, and classify:

| Class | First discrepancy | Action |
|---|---|---|
| Real bug | Production code computes the wrong value from a reachable state with honest inputs | Reproduce it (step 2), notify the user, keep the rule as regression evidence |
| Spec error | The CVL expectation is wrong: rounding direction, units, actor, quantifier, a copy-paste | Fix the rule while keeping the claim, then rerun. Not a finding |
| Model error | A summary, mock, ghost or link returns what the real code cannot. Typical causes: a mixed real and ghost model, independent NONDETs for preview and actual, a NONDET value read twice, a fresh `env` inside a summary | Fix the model and prove it ([cvl-modeling.md#verify-every-model](cvl-modeling.md#verify-every-model)) |
| Missing invariant or precondition | The pre-state is unreachable: a balance above the total, a ghost out of sync with storage, an entry for a future window already filled, a reentrancy guard already entered | Prove the invariant, then `requireInvariant` it. Never a bare `require` |
| Unrealistic environment | A counter at 2^256, a timestamp past 2^64, scene contracts aliasing each other, a self-transfer, the fee recipient acting as a user, a gas price that changes mid-transaction | `require` it with a `"deployment:"` or `"unreachable state:"` reason, after checking that it does not cover the bug region |

The classes can overlap. One audit treated an unchecked `int256` downcast as an unrealistic counterexample, then still reported it as an informational finding, because the code was unsafe, and it was fixed. Another needed a timestamp bound to avoid spurious overflows and reported the bound itself as an informational finding. Parametric rules start from arbitrary storage, not from the constructor, so expect missing-invariant counterexamples.

**2. Reproduce a suspected bug before you report it.**

- Pin the counterexample values in a copy of the rule (`require x == 1, "concrete cex";`) and confirm that the violation persists. Then delete the pins.
- Write a concrete-value test: a Foundry test, or a call-free CVL mini-rule on the math, with the counterexample's numbers. One audit reported a Low-severity finding with such a mini-rule and two concrete value sets. Another simulated the implementation before reporting its rounding findings.
- Narrow the scope until the cause is clear. Use a counterexample-seeking variant, a special configuration with one farm, one LP or one token, or intermediate asserts checked one by one with `multi_assert_check`.
- Split by direction and by scenario. One AMM audit split one solvency property into equality and inequality forms, one LP and two LPs, current tick and range, and localised the violation to one cell.
- Separate rounding from logic with harness twins. A twin without normalization showed that one violation was rounding only. A twin that rounds up tests the proposed fix before the customer changes code.
- Keep strict and relaxed variants. Keep the strict rule Violated and prove a relaxed one with an explicit slack (`+1`, or a slack derived from protocol parameters), as several audits did for a redeem limit, a margin and a slippage bound. Never replace the strict rule silently.
- Prove a violation benign with a separate rule where you can. One audit proved that its cap violation was rounding only.

**3. Record the analysis in the spec** next to the rule, with the run link. One audit noted, next to each violated rule, the case it hit (bad debt) or why it was not a real issue (a maximum-borrow getter can under-estimate). A violated rule that encodes intended but surprising behaviour either becomes a finding and leaves the property table (in one audit, three such rules became two informational findings and a Medium one) or stays Violated with the explanation (reported as an informational finding, or marked as intentional behaviour). In CVLR, read the trace with `cvlr cex`; the same classes apply.

### Timeout

A timeout is not evidence of anything. One report recorded a rule as "Timeout or Counterexample without fix": only the counterexample is evidence of the bug, and only a Verified run with sanity is evidence of the fix. Follow [cvl-config-and-timeouts.md#timeout-playbook](cvl-config-and-timeouts.md#timeout-playbook). Report a remaining timeout as Timeout, with its job link and what you tried. A "too much data" message in the report UI is a display limit, not a result: split the rule. If you prove a specialised rule because the general one times out, report both. Fuzzing or manual review of an intractable rule ("Tested and Manually Audited" in three audits) is reported beside the Timeout, not instead of it.

### Not run

A rule with no verdict is Not run. Reasons: never submitted, a job error, a prover bug, proven only on an unreleased prover version (several audits withheld such rules; another reported one as "Verified on unreleased prover versions"), or no longer applicable to the fixed code ("Not applicable in the fix version", "Manually reviewed after fix"). Report each one with its reason. One audit left a timed-out rule out of its report entirely. Do not drop rules.

## Reporting

### Status vocabulary

| Status | Meaning | Required evidence |
|---|---|---|
| Verified | Holds for every state, under the listed assumptions | Sanity passed, witness Verified, assumptions cell, run link |
| Violated | A counterexample exists | A finding ID, or the explanation. For expected violations, the expectation |
| Verified after fix | Violated on the audited revision, Verified on the fix revision | Both run links; the same spec except documented changes; no pins; sanity passed on the after-fix run |
| Timeout | No verdict within the limits | Job link, what was tried |
| Not run | No verdict | The reason |

Map other labels you meet onto these:

- "Acknowledged violation" becomes Violated, with the acknowledged finding.
- "Implied" becomes Verified only when the implying rules are named and Verified.
- "Manually audited" and "Tested" become Timeout or Not run, plus the manual evidence.
- "Verified on an unreleased prover" becomes Not run.

When several revisions were verified, give a status per revision. One audit linked three runs per property: the audit commit, a second commit and the fix commit. Another noted that a rule could not be proven against the fix-review commit because another bug triggered.

### Re-check after every fix

Rerun the whole suite, not only the violated rule. In one audit, a fix that rounded a fee up broke a no-loss-of-tokens rule, and that needed a second fix. Another audit reran its entire testbench on the fix version and marked rules for removed instructions as not applicable. When a fix is only partly effective, add a rule for the remainder. Fix reviews stay cautious about side effects in other call sites.

### Property tables

Group the properties by category or module (valid state, state transitions, integrity, access control, solvency, risk assessment), and give one row per property, with these columns:

- **ID**, and the **property** in the user's words.
- **Impact**: the attack or loss the property prevents.
- **Rules**: one or more rule names. Give a rule split by method one row per subset, for example "Verified for `deposit()`; Violated for `withdraw()`, see <finding ID>".
- **Status**.
- **Assumptions**: ledger IDs plus a one-line "Limitation:" such as "price fixed at 1, decimals 6 and 18".
- **Runs**: the before and after links.

Keep the property-to-rule mapping complete. Every property has a rule or a stated gap: one report stated that no rules were written for a component because its trusted operators were assumed correct. Every reported rule belongs to a property. Name rules after the property, or tag them.

Make the spec the source of the report. Tag the file header with `@module`, `@global_assumption` and `@property`. Tag each rule with `@title`, `@description`, `@link_property`, `@assumption`, `@status`, `@report` and `@ignore` for helpers. Update `@status` and `@report` after each run, then generate the tables from the run results, not by hand. Cross-check every reported status against its run. Five audit reports each disagreed with their own runs or tables somewhere. For agent-written rules, add a commentary block (what it means, why it should hold, possible consequences) so that a reviewer can judge the rule quickly.

### Findings

Give each finding these fields:

- ID, title and severity, justified by impact and likelihood.
- **Violated Property** (some reports call it "Violated Rule" or "Property violated"): the property ID and the rule names. Cross-link both ways, so that the property row says "Uncovered issue: <finding ID>".
- Description (expected and observed behaviour, affected code), with the concrete counterexample values.
- Recommendation: a code change, and the rule that should verify it.
- The customer's response, and the fix review with "Verified after fix" and both runs.

Attribute each finding to the method that found it: formal verification or manual review. An audit in which formal verification found nothing is a normal outcome. Report the assurance together with the assumptions that bound it.

### Report structure

Certora reports converged on this order:

1. **Scope.** Revision, files, compiler and settings, and the deployment evidence.
2. **Threat model.** Trust assumptions and roles, expected invariants, attack vectors and adversarial incentives. Map each to the properties that cover it, and list the risks that no rule covers.
3. **Findings**, with the fields above.
4. **Methodology.** Rules and inductive invariants (base case: the constructor; step: each relevant non-view external method). A statement on over- and under-approximation. The notation legend (the status table above).
5. **General assumptions and simplifications**, from the global ledger. Compiler, loop bounds, the token model, each summary labelled equivalent, over or under, munges ("modifications that do not affect functionality", each listed), excluded methods, trusted roles, and the trusted base (for example, signature verification assumed correct with only its invocation checked).
6. **Properties overview.** ID, title, impact, status.
7. **Per module.** Module assumptions, then the property tables.
8. **Gaps.** Timeouts, rules not run, out-of-scope components and manual-only areas.
