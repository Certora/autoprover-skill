# CVL patterns: rules, invariants, ghosts and hooks

Read this file once the property is chosen ([property-design.md](property-design.md)) and the scene is modeled ([cvl-modeling.md](cvl-modeling.md)). It gives a CVL skeleton for each property shape, then the recipes for invariants, ghosts, hooks, multi-contract scenes, storage access, arithmetic and spec layout. It comes from Certora's audits of Solidity code. Methods blocks and summaries are covered in [cvl-modeling.md](cvl-modeling.md), confs and timeouts in [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md), and vacuity, mutation and reporting in [spec-validation.md](spec-validation.md).

All code here is generic CVL 2 (`Vault`, `token`, `deposit`, `user`). Adapt names and signatures to the project, then type-check with `certoraRun <conf> --compilation_steps_only`.

Two terms are used throughout:

- **Under-approximation:** it removes behaviours, so it can hide a bug. Report it as an assumption.
- **Over-approximation:** it adds behaviours, so it can produce spurious counterexamples. Triage them.

## Pick the construct

| Claim | Start from |
|---|---|
| "After `f`, x changes by exactly d and nothing else changes" | [Integrity](#integrity) and [Frame](#frame-nothing-else-changes) |
| "`f` reverts exactly when ..." | [Revert characterization](#revert-characterization) |
| "Only these methods or roles change x" | [Only X changes Y](#only-x-changes-y) |
| "x relates to y in every reachable state" | [Invariants](#invariants) |
| "Splitting, ordering or repeating gains nothing" | [Additivity](#additivity-and-split-merge), [Idempotence](#idempotence-and-commutativity), [Storage snapshots](#storage-snapshots) |
| "Rounds in favour of the protocol" | [Rounding direction](#rounding-direction) |
| "Nobody can block or worsen my call" | [Front-running and DoS](#front-running-and-dos-independence) |
| "A user can always withdraw" | [Liveness](#liveness-and-progress) |
| "Status only moves along these edges" | [State machines](#state-machines) |
| "These two paths behave the same" | [Equivalence](#equivalence) |
| "Total equals the sum of the parts" | [Sum ghosts](#sum-of-balances) |
| "No untrusted external call, no reentrancy" | [Opcode and call hooks](#opcode-and-call-hooks) |

## Rule skeletons

Every skeleton needs a reachability witness: a `satisfy` on the interesting case, or `rule_sanity`. See [spec-validation.md](spec-validation.md#vacuity).

### Integrity

Use an integrity rule for "the call does what it says". Capture the pre-state as `mathint`, call the function, then assert the exact deltas.

```cvl
rule depositIntegrity(env e, uint256 assets, address receiver) {
    require e.msg.sender != currentContract && receiver != currentContract, "deployment: vault never calls itself";
    mathint sharesBefore = balanceOf(receiver);
    mathint assetsBefore = token.balanceOf(e.msg.sender);
    uint256 shares = deposit(e, assets, receiver);
    assert to_mathint(balanceOf(receiver)) == sharesBefore + shares, "receiver gets the shares";
    assert to_mathint(token.balanceOf(e.msg.sender)) == assetsBefore - assets, "sender pays the assets";
    assert assets > 0 => shares > 0, "deposit mints shares";
}
```

- **Frame asserts.** Add frame asserts on an arbitrary observer in the same rule (see [Frame](#frame-nothing-else-changes)). For a multi-token transfer, case-split on an arbitrary `(t, u)` pair: `assert t != token => diff == 0; assert t == token && u == recipient => diff == value;`.
- **Keep aliasing in scope.** Leave `receiver == e.msg.sender` and `from == to` in scope unless the claim excludes them. Put self-transfer in its own rule rather than adding `require`s here. A Low-severity bug in one audit needed the same token on both sides, so do not require distinct tokens by default.
- **Bound the actors' balances.** Bound balances by the supply with an aliasing-aware helper. Require that helper only after the sum invariant is proven:

  ```cvl
  function requireBalancesBounded(address a, address b) {
      if (a == b) { require balanceOf(a) <= totalSupply(), "proven by supplyIsSum"; }
      else { require balanceOf(a) + balanceOf(b) <= to_mathint(totalSupply()), "proven by supplyIsSum"; }
  }
  ```

- **Keep scene contracts out of actor roles** with a helper such as `nonSceneAddress(x)`. That is an under-approximation: report it, and check the self-call path separately when it is reachable.
- **Afterwards.** Check that the success path is reachable with a `satisfy`. Use `±1` slack only where the code documents the rounding. A plain integrity rule found a Medium-severity bug in one audit.

### Revert characterization

Use this for "`f` reverts if and only if ...". Capture every input of every revert cause before the call. After the call, the state has changed.

```cvl
rule setFeeRevertConditions(env e, uint256 newFee) {
    bool hasValue = e.msg.value != 0;
    bool notOwner = e.msg.sender != owner();
    bool tooHigh  = newFee > MAX_FEE();
    setFee@withrevert(e, newFee);
    bool reverted = lastReverted;                           // capture immediately
    assert hasValue => reverted;
    assert notOwner => reverted;
    assert tooHigh  => reverted;
    assert reverted => hasValue || notOwner || tooHigh, "uncovered revert cause";
}
```

- **Rule shape.** One `cond => reverted` per cause, plus a final "uncovered" assert, shows which cause is missing. For a simple setter the one-line form `assert lastReverted <=> (cond1 || cond2);` is fine.
- **Overflow causes.** Compute them in `mathint`, for example `bool overflow = balanceOf(to) + amount > max_uint256;` or `to_mathint(ts) > to_mathint(start) + to_mathint(delay)`. An overflowing `uint256` expression in the spec would not match the code.
- **One-way form.** Write only the "reverts if" direction (`cond => lastReverted`) when other causes exist that you do not enumerate, such as interest accrual or external calls. Report the rule as "reverts if", not "iff".
- **Pitfalls:**
  - A bare `require` removes cases. If the rule `require`s something that is itself a revert cause, the `<=>` holds vacuously for that cause.
  - A call without `@withrevert` drops its revert paths. In one audit's integrity rule, a missing `@withrevert` made the invalid-input branch vacuous.
  - Summaries built from `require` remove reverts that the real code has: a mulDiv that does `require d != 0`, a CVL ERC20 using `require_uint256(bal - amt)`, a SafeERC20 summary that requires `success`. Under them, revert and liveness rules are unsound. Use `if (c) { revert(); }` models ([cvl-modeling.md](cvl-modeling.md)).
- **Success implies the checks held.** Call `f` without `@withrevert`, then assert every precondition that must have held, using pre-state values captured before the call: `withdraw(e, amt); assert !pausedBefore; assert healthyAfter;`. This is the cheapest way to prove "the function checks X".
- **No unexpected revert.** `require` each legitimate revert cause, with a reason naming the code site, then `require e.msg.value == 0`, `f@withrevert(...)`, `assert !lastReverted`. Two Medium-severity bugs were found this way, one of them an overflow that blocks the function.
- **Revert propagation.** Summarize the inner check so that it nondeterministically reverts or returns an error, and record that choice in a ghost. Then assert `ghostErr != 0 => reverted` and add `satisfy ghostErr != 0`.
- **Other shapes.** **Post-state**, when the call recomputes the state on entry: `deposit(e, a, r); assert status() != EXPIRED;`. **Absence:** after `cancel(id)`, `getOrder@withrevert(id)` must revert. **Time gate:** `require e.block.timestamp > validTo; fill@withrevert(e, o); assert lastReverted;`.
  **Replay:** the second identical call must revert. **Cancel invalidates:** after `cancel`, each later operation fails. **Initialize once:** `initialize`, an arbitrary `f`, then `initialize@withrevert` must revert.
- **Negative role rule.** Use an unconstrained role ghost: `require !ghostHasRole[e.msg.sender][role]; f@withrevert(e, args); assert lastReverted;`.

### Only X changes Y

Use a parametric rule. It covers every external method in `parametric_contracts`, so it catches writers you did not know about.

```cvl
definition canIncreaseSupply(method f) returns bool =
    f.selector == sig:deposit(uint256,address).selector || f.selector == sig:mint(uint256,address).selector;
definition canDecreaseSupply(method f) returns bool =
    f.selector == sig:withdraw(uint256,address,address).selector || f.selector == sig:redeem(uint256,address,address).selector;

rule onlyAllowedMethodsChangeSupply(env e, method f, calldataarg args) filtered { f -> !f.isView && !isHarness(f) } {
    mathint before = totalSupply();
    f(e, args);
    assert totalSupply() > before => canIncreaseSupply(f), "unexpected increase";
    assert totalSupply() < before => canDecreaseSupply(f), "unexpected decrease";
}
rule supplyCanIncrease(env e, method f, calldataarg args) filtered { f -> canIncreaseSupply(f) } {
    mathint before = totalSupply(); f(e, args); satisfy totalSupply() > before;
}
```

- **Proof of value.** A rule of this shape found a High-severity bug: a permissionless function drained the vault's positions.
- **Variants.** Revert form: `require !hasRole(ADMIN, e.msg.sender); f@withrevert(e, args); assert lastReverted;`, filtered to admin selectors. Success form, without `@withrevert`: `f(e, args); assert isAuthorized(e.msg.sender);`. Iff transition: `assert !openBefore && openAfter <=> canOpen(f);`.
- **Differential privilege (discovery).** This shape finds the methods that only one address can call, without knowing who the admin is:

  ```cvl
  rule privilegedOperation(method f, address privileged) {
      env e1; env e2; calldataarg a1; calldataarg a2;
      storage init = lastStorage;
      require e1.msg.sender == privileged && e2.msg.sender != privileged;
      f@withrevert(e1, a1); bool ok1 = !lastReverted;
      f@withrevert(e2, a2) at init; bool ok2 = !lastReverted;
      assert !(ok1 && ok2), "f is callable by more than one address";
  }
  ```

- **Role hierarchy.** For an owner who should be at least as powerful as a guardian: use the same storage, calldata, timestamp and value, with distinct owner, guardian and pendingOwner, and assert `ownerReverted => guardianReverted`.
- **Access manager.** Declare `ghost permitted(address, address) returns bool;`. Make the `canCall` summary revert when it is false, then assert `permitted(e.msg.sender, f.contract)` after any successful call. This holds for every configuration.
- **Pitfalls:**
  - Every "only" rule needs a `satisfy` twin, or a method that always reverts passes. A `require` placed after the call prunes the bad traces.
  - Harness-only methods enter parametric rules: filter them, or use `parametric_contracts`. Restricting `f` to the main contract hides donations and front-running: one audit found a donation bug only because the token mock's methods were in scope.
  - Selector literals drift when signatures change. Keep the Solidity signature in a comment and re-type-check.
  - Write the dispatch as an `if / else if` chain: a dangling `if ... else` runs `f` twice. End with `else { assert false, "unclassified method"; }`. Name the method variable `certoraF` if the contract has a function `f`.
  - Justify each filter with its own rule: `f@withrevert(e, args); assert !lastReverted => trustedCaller(e.msg.sender);`.
- **Bind arguments per selector** when the property needs them:

  ```cvl
  if (f.selector == sig:withdraw(uint256,address,address).selector) { withdraw(e, amt, receiver, owner); }
  else { calldataarg args; f(e, args); }
  ```

- **Discovery rules.** Some rules are expected to fail and only map the surface: which method sends ETH, which methods are admin-only, which leave ETH behind. Run them first, and keep them out of the reported suite.

### Frame: nothing else changes

- **Third party.** `require other != receiver && other != e.msg.sender; nonScene(other);`, then assert that `other`'s balances, debt and allowances are unchanged. For quantities that may legitimately grow, assert a one-sided bound and pair it with a `satisfy` on the strict case.
- **Key frame.** Pick an arbitrary key and assert `k != target => value(k) unchanged`, for ticks, ids, markets and epochs.
- **Free variables are not `forall`.** `require bal(any) == 0 || any == A || any == B;` constrains only one address. To constrain all of them, use a `forall` or a ghost.
- **Footprint ghosts.** For "only the caller's entries are touched":

  ```cvl
  persistent ghost mapping(address => bool) touched;
  hook Sstore balances[KEY address a] uint256 v { touched[a] = true; }
  rule onlyCallerTouched(env e, method f, calldataarg args, address a) {
      require forall address x. !touched[x], "fresh ghost";
      f(e, args);
      assert touched[a] => a == e.msg.sender;
  }
  ```

  A counter of Sstores gives "only `multiTransfer` writes more than two balances".

### Additivity and split-merge

Use this for "splitting an operation gains nothing" and "merging changes nothing". Run both paths from one snapshot (see [Storage snapshots](#storage-snapshots)).

```cvl
rule depositSplitNotProfitable(env e, uint256 x, uint256 y, address r) {
    require x + y <= max_uint256, "merged amount fits";
    storage init = lastStorage;
    uint256 s1 = deposit(e, x, r);
    uint256 s2 = deposit(e, y, r);
    uint256 sMerged = deposit(e, assert_uint256(x + y), r) at init;
    assert s1 + s2 <= to_mathint(sMerged), "splitting must not pay more";
    satisfy s1 + s2 < to_mathint(sMerged);
}
```

- **Whole-storage additivity.** The merged call succeeds, the two parts called with `@withrevert` at `init` must not revert, and `after1[currentContract] == after2[currentContract]`. Put the condition inside the assert (`assert sum == require_uint256(a + b) => s12 == sSum;`) instead of a `require` that might leave no traces.
- **Inequalities.** Use `claims1 + claims2 <= claims12` for a payout split, and the two-sided `total <= p1 + p2 && total + 1 >= p1 + p2` for a pure-math split. One audit used the snapshot form for its add/remove pairs.

### Monotonicity

- **In an input.** Same state, two inputs:

  ```cvl
  storage init = lastStorage;
  uint256 out1 = previewRedeem(x1);
  uint256 out2 = previewRedeem(x2) at init;
  assert x1 <= x2 => out1 <= out2;
  ```

  Exclude sentinel inputs: add `require x2 < max_uint256` when `max` means "whole balance".
- **In time.** Use two envs with `e2.block.timestamp > e1.block.timestamp` and assert something like `fee(e2) <= fee(e1)`. With three envs (view, arbitrary `f`, view) and `e1.block.timestamp == e3.block.timestamp => after >= before`, the state effect is separated from the effect of time passing.
- **Of a variable.** A parametric `post >= pre`, for example "the nonce only increases, by one, and only through `execute`". An informational finding in one audit was an unchecked assembly increment that can wrap.
- **Of the share price.** Cross-multiply, including the virtual offset: `(assetsAfter + VA) * (supplyBefore + VS) >= (assetsBefore + VA) * (supplyAfter + VS)`. This found two Medium-severity and four Low-severity bugs in two audits. As a universal oracle over every non-privileged method, it also catches double-rounding over-mints, which was a Medium-severity bug in another audit.
- **Comparative.** For example, A's balance ≥ B's balance implies A's weight ≥ B's weight.

### Round trip

- **Basic form.** `redeem(deposit(x)) <= x`: `uint256 shares = deposit(e, assets, e.msg.sender); assert redeem(e, shares, e.msg.sender, e.msg.sender) <= assets;`.
- **Prefer `<=` over `==`.** Equality usually fails by 1 wei. Prove `<=`, and report the equality as violated with its cause.
- **Two-step exploitability.** `require` that the first step lost value, then assert that a second step cannot recover it.
- **No-op pairs.** Start then cancel restores whole storage. Push then pop is neutral.
- **Strict and relaxed pairs.** Keep the strict rule beside a relaxed `+1` twin, and report both (ERC-4626 `maxRedeem` +1).
- **Rounding-direction rules isolate bugs better than round trips.** In one vault audit, every round-trip rule failed on unavoidable 1-wei effects. The rounding-direction rule isolated the real bug, a Low-severity finding, and verified after the fix.

### Rounding direction

- **Cross-multiply; do not divide.** One side: `assert shares * totalAssets <= totalSupply * assets, "mint rounds down";`. Two-sided proportionality:

  ```cvl
  assert afterA * beforeB >= beforeA * afterB;
  assert (afterA - 1) * beforeB <= beforeA * afterB;
  ```

- **Slack helpers.** `definition approxGe(mathint x, mathint y, mathint d) returns bool = x >= y && x - y <= d;`. Write the strict and `_margin1` variants. Split a failing equality into `Eq` and `Leq` rules to localize the error.
- **Match the code's rounding.** Re-implement it in the spec (`(x * beta + WAD - 1) / WAD` for ceil). In one audit, a utilization rule failed spuriously while the spec floored where the code rounded up. Harness twins (no normalization, round-up) separate rounding from logic and let you test a fix.
- **Bug finders.** In three audits, about two thirds of the FV findings were rounding bugs, found by: a no-op must revert, `!reverted => someBalanceIncreased` (two Low-severity bugs); a configured fee is charged, `require fee != 0; assert out != 0 => feePaid != 0;` (a Low-severity bug); output implies input, a deposit mints more than zero, burned shares imply paid assets (two Low-severity bugs in another audit).
- **Units.** Write them explicitly: `assets * 10^18 >= receiptValue` exposed a Low-severity bug.
- **Never axiomatize the math under test.** In one audit, fee axioms could not express "rounds to 0", which hid a Low-severity bug. Use exact `mathint` models ([cvl-modeling.md](cvl-modeling.md)).

### Front-running and DoS independence

Use this for "no one can make my call revert".

```cvl
rule cannotBlockWithdraw(env eV, env eA, method f, calldataarg a, uint256 amt) filtered { f -> !obstructs(f) } {
    require eA.msg.sender != eV.msg.sender && eA.block.timestamp <= eV.block.timestamp;
    require eA.msg.sender != currentContract && token.allowance(eV.msg.sender, eA.msg.sender) == 0, "attacker has no grant";
    storage init = lastStorage;
    withdraw(eV, amt, eV.msg.sender, eV.msg.sender);    // no @withrevert: only states where it succeeds alone
    f(eA, a) at init;                                   // a reverting front-run changes nothing
    withdraw@withrevert(eV, amt, eV.msg.sender, eV.msg.sender);
    assert !lastReverted, "front-run blocked the victim";
}
```

- **Scope.** Keep token contracts in scope for donations and transfers. Exclude only methods that obviously block (pause, an owner action on the victim), and list them.
- **Variants.** `noOneCanMakeMyCallRevert(f, g)` with `f.contract == g.contract`. Donation independence: operation at `init`, donation at `init`, operation again, then compare. Others cannot lower my redeem value: `f(eOther, args) at init; assert previewRedeem(myShares) >= before;`. Anyone may deposit: with `e2`'s balance and allowance at least `e1`'s, `assert e2.msg.sender != 0 => !lastReverted`. Sender independence.
- **Bugs found:** a High-severity bug, a donation bug, and two Medium-severity bugs involving a fork, in three audits.
- **Pitfall.** A misplaced `at` silently starts the two traces from different states. Read the trace's storage.

### Idempotence and commutativity

- **Idempotence.** `op(e); storage s1 = lastStorage; op(e); assert lastStorage == s1;`. Checkpoint twice equals checkpoint once.
- **Commutativity.** Use CVL array literals and compare one contract's storage (one audit used nested literals for batches):

  ```cvl
  address[] l1 = [u1, u2]; address[] l2 = [u2, u1];
  storage init = lastStorage;
  checkpoint(e, l1); storage s1 = lastStorage;
  checkpoint(e, l2) at init; storage s2 = lastStorage;
  assert s1[currentContract] == s2[currentContract];
  ```

- **Order independence across three paths.** Assert pairwise equality. **"Has no additional effect":** compare `f` with `withdrawFees(); f` from the same `init`.

### Equivalence

Use this for two entry points, single versus batch, assembly versus Solidity, a munged contract versus the original, or a summary versus the code.

```cvl
rule batchEqualsSingles(env e, uint256 a1, uint256 a2) {
    storage init = lastStorage;
    batch2@withrevert(e, a1, a2); bool rB = lastReverted; storage sB = lastStorage;
    single@withrevert(e, a1) at init; bool r1 = lastReverted;
    single@withrevert(e, a2);         bool r2 = lastReverted; storage sS = lastStorage;
    assert rB == (r1 || r2), "same revert behaviour";
    assert !rB => sB[currentContract] == sS[currentContract], "same effect";
}
```

- **Proof of value.** A batch-versus-single rule found an informational finding in one audit.
- **Combine revert flags with `||`.** One audit's `mungedEquivalence` rule used `&&`, which hid divergent reverts.
- **Summary versus code.** `assert cvlReverted == solReverted; assert !cvlReverted => cvlOut == solOut;`. Never import the summary into the spec that proves it, because the proof would be circular. See [cvl-modeling.md](cvl-modeling.md#verify-every-model).
- **Shared nondeterminism.** Paths must see the same nondeterminism. Pin receiver callbacks with `ALWAYS(magic)`, and see [Storage snapshots](#storage-snapshots) for NONDET.
- **Performance and flows.** If `==` times out, prove the two `<=` rules separately. Flow equivalence ("never worse"): a bounded difference on the touched token, identical balances for every other token.

### Liveness and progress

Use this for "the user can always withdraw" and "the queue always advances".

```cvl
rule claimSucceedsWhenEligible(env e, uint256 id) {
    validState();                                          // requireInvariant bundle, see Invariants
    require ownerOf(id) == e.msg.sender && isClaimable(id) && !paused(), "eligibility";
    require e.msg.sender != 0 && e.msg.sender != currentContract && e.msg.value == 0;
    require !isFrozen(e.msg.sender) && !reentrancyGuardEntered(), "eligibility";
    mathint before = token.balanceOf(e.msg.sender);
    claim@withrevert(e, id);
    assert !lastReverted, "eligible claim reverted";
    assert to_mathint(token.balanceOf(e.msg.sender)) == before + owed(id);
}
```

- **Supporting invariants.** Liveness needs the structural invariants the code relies on: enumerable indices, an unlocked guard, queue solvency, sum of balances. Without them, the prover starts from corrupt states that revert. Use the same predicate the summary uses: if `isFrozen` is NONDET inside the call, the rule's `require` does not constrain it.
- **Witness then reset.** Discharge environment-dependent revert causes without listing them:

  ```cvl
  storage init = lastStorage;
  deposit(e, someAmount, r);                  // proves this env can deposit at all
  uint256 maxAmt = maxDeposit(r) at init;
  require maxAmt > 0;
  deposit@withrevert(e, maxAmt, r);
  assert !lastReverted, "maxDeposit is depositable";
  ```

- **Multi-step escape hatch.** Each step is `@withrevert` with `assert !lastReverted`. For state machines, use one-step progress under "time has passed" predicates.
- **Deliverability.** For messaging systems: run the source operation, rebuild the payload in a harness, deliver it under "honest config" requires, and assert `!lastReverted`. This found an informational finding in one audit.
- **When end-to-end liveness times out,** prove soundness of the bound instead ("any amount ≤ `maxRedeem` keeps utilization ≤ 100%"). This exposed a Low-severity bug in one audit.
- **Reading the result.** A violated `satisfy` on the success path means the function always reverts; one audit found a Critical bug that way. `satisfy !lastReverted` proves only that success is possible; report it as weaker than liveness. A Medium-severity bug in another audit was a failing `satisfy`. A view that predicts a mutation must agree with it (`checkUpkeep` versus `performUpkeep`); a rule of that shape found a Low-severity bug.

### Satisfy witnesses next to asserts

- **Pair a bound with its strict case.** `assert after <= before; satisfy after < before;` proves the bound and the reachability of the interesting case. With several `satisfy` statements, set `independent_satisfy`. Put a `satisfy` on the antecedent of every implication you assert.
- **Branches.** `if (c) { assert lastReverted; } else { satisfy !lastReverted; }`. If all asserts sit inside branches, end the rule with `assert true;` so that it type-checks and sanity runs. A nondeterministic `mathint choice;` can select which witness to require.
- For vacuity triage, see [spec-validation.md](spec-validation.md#vacuity).

### State machines

```cvl
definition allowed(Vault.Status a, Vault.Status b) returns bool =
    (a == Vault.Status.Open && b == Vault.Status.Closed) || (a == Vault.Status.Closed && b == Vault.Status.Settled);

rule statusTransitions(env e, method f, calldataarg args, uint256 id) {
    Vault.Status before = statusOf(id);
    f(e, args);
    Vault.Status after = statusOf(id);
    assert before == after || allowed(before, after), "illegal transition";
    assert before != after => canMoveStatus(f), "unexpected writer";
}
```

- **Enums and terminal states.** If enums are awkward in CVL, add a harness converter (`isOpen(id)`) or read `require_uint8(currentContract.items[id].status)`. Make terminal states explicit: `before == Executed => after == Executed`. In one governance audit, a rule of this shape found that Executed was not terminal.
- **Forbidden states** become invariants. An invariant tying the initial state to zeroed fields (`status == None => amount == 0 && owner == 0`) makes "set once" rules provable.
- **Mode oracle.** Write the intended decision table as `definition`s, prove the table is exclusive, prove the contract's view equals it, then prove which methods move between modes. A lattice of implication invariants over windows caught a Medium-severity bug.
- **Lazy transitions.** When transitions happen at the start of actions, assert on the state after the call.
- **When a state invariant fails by design,** restate it as a transition property and keep the failed version in the report (in one audit, a state invariant became two precondition rules). Invariants over cached state produce stale-state informational findings; assert on recomputed values instead.

### Events and recorded effects

Event emitters are usually NONDET or dropped. To check effects, record them:

- **`LOG` hooks.** Filter on topic0 and `executingContract == currentContract`. Reset the counter in the rule, then assert `== 1` with matching fields:

  ```cvl
  ghost mathint depositLogs; ghost uint256 loggedNonce;
  hook LOG4(uint offset, uint length, bytes32 t1, bytes32 t2, bytes32 t3, bytes32 t4) {
      if (t1 == DEPOSIT_TOPIC() && executingContract == currentContract) {
          depositLogs = depositLogs + 1; loggedNonce = assert_uint256(t3);
      }
  }
  ```

- **Other recorders.** Call-log ghosts in summaries record each mint, burn or outbound message as arrays (count, id, amount); require `count == 0` at rule start. Recorder mocks store the last call (`lastRecordedId()`). An Sstore-hook state machine can rebuild "push" events from raw writes; validate it with its own rule.

## Storage snapshots

Use snapshots whenever two executions must start from the same state. That covers additivity, front-running, equivalence, monotonicity in an input, idempotence and "with or without X".

```cvl
storage init = lastStorage;
uint256 a = previewRedeem(s);                // view in the current state
deposit(e, x, r);                            // mutate
uint256 b = previewRedeem(s) at init;        // view in the saved state
f@withrevert(e2, args) at init;              // rerun from the saved state
storage after = lastStorage;
assert after[currentContract] == init[currentContract];   // one contract, ghosts ignored
assert after == init;                                       // all contracts and ghosts
```

- **What `==` compares.** `s1 == s2` compares every contract and every ghost. It is strong, and it fails on unrelated counters and logs. `s1[currentContract] == s2[currentContract]` compares one contract's storage. Ghosts roll back with `at`.
- **Pitfalls:**
  - A call without `@withrevert` drops its revert branches. Use that on purpose for the baseline call ("only states where the victim succeeds alone"), never on the call whose reverting you are asserting about. Put `@withrevert` on the final victim call in DoS rules, and on both calls in revert-equivalence rules.
  - Capture `lastReverted` right after each call; the next call overwrites it.
  - A misplaced `at` makes the traces start from different states. Keep `storage init = lastStorage;` before the first call.
  - Histories that legitimately differ make whole-storage equality fail (nonces, logs, checkpoints, trace arrays). Add a harness `deleteTraces()` that clears them on both sides, and exclude it from parametric rules.
  - NONDET summaries return a fresh value per call, so two runs see different values. Share nondeterminism through a ghost function, `CONSTANT` or `ALWAYS`. If you add `require nextA == nextB`, justify it in the reason.
- **Readable traces.** Copy intermediate values into named locals.
- **Other uses.** A validity oracle (queue at `init`, then finalize at `init`). A missing view (run the state-changing operation at the snapshot and read its result). `timeoutChecker`: `assert before == lastStorage` fails fast on every state-changing method, which probes which methods are expensive. "The call changes something": `satisfy before != lastStorage`.

## Invariants

### Preserved blocks

```cvl
invariant solvency() token.balanceOf(currentContract) >= totalAssets()
    filtered { f -> !isHarness(f) }
{
    preserved constructor() { require totalSupply() == 0, "fresh deployment"; }
    preserved with (env e) { require e.msg.sender != currentContract, "vault never calls itself"; }
    preserved withdraw(uint256 a, address r, address o) with (env e) { requireInvariant supplyIsSum(); }
    preserved token.transferFrom(address from, address to, uint256 v) with (env e) { require from != currentContract; }
}
```

- **What a preserved block may do.** Only `require`, `requireInvariant` or reset a ghost. Never call state-changing functions there. Each `require` narrows the induction step, an under-approximation: justify it with a proven rule or invariant, and report it. In one audit, a Medium-severity bug showed up only after a too-strong per-method preserved `require` was removed.
- **Keep the constructor case.** Do not filter the constructor: the base case caught an informational finding, a constructor that did not sanitize its inputs. If the base case is out of scope, say so in the report, not only in a comment. `require ghost == 0` as "initial state" in every preserved block assumes the initial state at every step.
- **Env-dependent invariants.** Bind the call's env to the invariant's env. This proves nothing about time passing; state that in the report.

  ```cvl
  invariant noCheckpointInFuture(env e, address u) lastCheckpoint(u) <= e.block.timestamp
  { preserved with (env e2) { require e2.block.timestamp == e.block.timestamp, "same block"; } }
  ```

- **Tying a free invariant parameter to a call argument** in a per-method preserved block limits the proof to that one key. Report it.
- **Transient locks.** Use `weak invariant` with `preserved onTransactionBoundary { requireInvariant locked(); }`. Invariants over transient storage also get an induction step "Reset transient storage".

### Bundle, chain and co-prove

- **Use one choke point** for state assumptions. Layered setup functions can also return the actors (`address user = setupUser(e);`).

  ```cvl
  function validState() {
      requireInvariant supplyIsSum();
      requireInvariant solvency();
      requireInvariant noDebtWithoutCollateral();
      // If you add an invariant, also require it here.
      // --- unsafe assumptions below this line, each reported ---
  }
  ```

- **Only require proven invariants.** One audit required invariants that were themselves violated. Re-declare lemmas you need from another spec, and keep them out of that spec's report with `exclude_rule`. Cross-spec imports are restricted, and a copied `require` drifts from the proven invariant.
- **Interdependent invariants.** Prove them together: each preserved block requires all the others. In one audit, an adjacency invariant failed with three of them and passed with all. Check the bundle is consistent with `rule bundleSanity(env e, method f, calldataarg a) { validState(); f(e, a); satisfy true; }`.
- **`strong invariant`** must also hold around unresolved external calls, the reentrancy windows. Use it for solvency and price per share in pools that call out. Some audits hit spurious failures with complex arguments and worked around them with filters; record that.

### Hard methods, setup facts, parameters

- **Hard methods.** Filter a method that times out out of the invariant, and prove its preservation in a dedicated rule. In that rule you may pin a free witness after the call (`require j == ghostRemovedAt(m), "j is unconstrained";`). Never leave the filter unexplained: a filter is a hole. If only one method is hard, use a rule instead of an invariant.
- **Setup-dependent facts** (linked addresses, immutable configuration, "initialized") are parametric "once X, always X" rules: `require P; f(e, args); assert P;`. Parametric rules start from havoced storage, not from the constructor. A harness constructor can call the setup, so the base case is meaningful.
- **Parameter versus `forall`:**

  | Need | Use |
  |---|---|
  | One arbitrary key, cheap, neighbouring keys requirable in preserved blocks | `invariant inv(address u) ...` |
  | A statement over all keys inside one formula | `forall address u. ...`. It cannot call contract functions: read storage directly and inline constants. (`allow_solidity_calls_in_quantifiers` was seen in one audit; treat it as unverified.) |
  | "Some element exists" | A witness-index ghost. `exists` errors or times out |
  | Bounded grounding | `require count < 5; requireInvariant v(0); ... requireInvariant v(4);` |

- **Index trick and weakening.** `forall uint256 t. to_mathint(t) == idx - 1 => vals[t] == v`. When the full sum is too hard, a two-element version (`a != b => bal[a] + bal[b] <= total`) may be enough. A length bound tied to `loop_iter` is an under-approximation: report it.
- **A filter that empties an invariant** smuggles in an assumption. A trivially true immutability invariant fails sanity's triviality check, so document why it is kept.
- **Reuse.** `use invariant X filtered { f -> ... }` and `use rule X` import from another spec. `use builtin rule sanity filtered { f -> f.contract == currentContract }` adds the reachability smoke test.
- **Solvency equalities.** Exact `==` solvency classifies the counterexample as stuck funds, insolvency or rounding. A Low-severity stuck-funds bug was found that way, where `>=` would have passed.

## Ghosts and hooks

### Mirror ghosts

Mirror a storage field when you need it inside quantifiers or summaries.

```cvl
ghost mapping(address => uint256) balMirror { init_state axiom forall address a. balMirror[a] == 0; }
hook Sstore balances[KEY address a] uint256 newV (uint256 oldV) {
    require oldV == balMirror[a], "mirror in sync";
    balMirror[a] = newV;
}
hook Sload uint256 v balances[KEY address a] { require v == balMirror[a], "mirror in sync"; }
```

This is sound because every store updates the mirror and every load re-synchronizes it. Check the wiring with a rule that compares the mirror to a getter. That rule is near-tautological when the Sload hook fires on the getter: it checks hook placement and slot arithmetic, not behaviour.

### Sum of balances

**Classic form.** Use it for invariants:

```cvl
ghost mathint sumBal { init_state axiom sumBal == 0; }
hook Sstore balances[KEY address a] uint256 newV (uint256 oldV) { sumBal = sumBal + newV - oldV; }
hook Sload uint256 v balances[KEY address a] { require v <= sumBal, "element <= sum, by supplyIsSum"; }
invariant supplyIsSum() to_mathint(totalSupply()) == sumBal;
```

- **The Sload bound** removes havoced states where one balance exceeds the total, which would underflow in an unchecked `_burn`. It is an assumption backed by the invariant.
- **Built-in sum.** `init_state axiom (usum address a. balMirror[a]) == 0;` with `invariant ... totalSupply() == (usum address a. balMirror[a])`. Use `sum` for signed values.
- **Element bounds inside rules.** `requireInvariant supplyIsSum()` does not give them. Add derived bounds or the aliasing-aware helper from [Integrity](#integrity) to remove impossible overflow counterexamples.
- **Proof of value.** A Medium-severity bug was found by `nativeBalances[currentContract] >= sum of what the contract owes`.

**Lazy-init sum.** Use it from any start state, over keys that cannot be enumerated. It does not assume that untouched entries are zero:

```cvl
ghost mathint sumUntouched;   // part of the initial total not yet seen
ghost mathint sumNow;
ghost mapping(address => bool) seen;
hook Sstore balances[KEY address a] uint256 newV (uint256 oldV) {
    if (!seen[a]) { seen[a] = true; sumUntouched = sumUntouched - oldV; require sumUntouched >= 0, "element <= sum"; }
    sumNow = sumNow + newV - oldV;
}
function sumSetup() { require sumNow == sumUntouched, "fresh ghost"; require forall address a. !seen[a], "fresh ghost"; }
```

Call `sumSetup()` at the start of every rule and in every preserved block. Validate it with a self-test rule.

**Per-rule delta.** No invariant and no quantifier:

```cvl
ghost mapping(uint256 => mathint) sharesDelta;
hook Sstore sharesOf[KEY uint256 epoch][KEY address u] uint256 newV (uint256 oldV) { sharesDelta[epoch] = sharesDelta[epoch] + newV - oldV; }
rule totalTracksParts(env e, method f, calldataarg args, uint256 epoch) {
    require sharesDelta[epoch] == 0, "fresh ghost";
    mathint before = totalShares(epoch);
    f(e, args);
    assert totalShares(epoch) == before + sharesDelta[epoch];
}
```

**Prefix and suffix sums.** Use `havoc ... assuming` with `@old`/`@new`:

```cvl
ghost mapping(mathint => mathint) prefix { init_state axiom forall mathint x. prefix[x] == 0; }
hook Sstore balances[KEY address a] uint256 newV (uint256 oldV) {
    havoc prefix assuming forall mathint x. prefix@new[x] == prefix@old[x] + (to_mathint(a) < x ? newV - oldV : 0);
}
```

Add companion invariants: `prefix[0] == 0`, monotonicity, `prefix[2^160] == totalSupply()`. For suffix sums use `id > k`. To count non-zero entries of a two-key map, flatten the key: `user * 2^160 + token`.

**Conditional sums.** A hook that reads a mode flag misses mode flips that do not write the amount. A sum that updates only on status changes misses writes to the amount while in the summed status. Hook the amount field too, or prove the field is immutable in that status.

### Collection mirrors

- **EnumerableSet.** Ghosts `vals` (index to value), `idx` (value to index + 1) and `len` (with `axiom len < max_uint256`). Hooks on `._inner._values.length`, `._inner._values[INDEX uint256 i]` and `._inner._positions[KEY bytes32 v]` (`_indexes` in older OpenZeppelin). The bijection invariant:

  ```cvl
  (forall uint256 i. i < len => to_mathint(idx[vals[i]]) == i + 1) &&
  (forall bytes32 v. idx[v] == 0 || (idx[v] <= len && vals[require_uint256(idx[v] - 1)] == v))
  ```

- **Arrays.** On pop, clear the popped slot, then add an invariant that slots past `length` are zero:

  ```cvl
  hook Sstore items.length uint256 newLen (uint256 oldLen) { if (oldLen - newLen == 1) { itemMirror[newLen] = 0; } itemLen = newLen; }
  ```

  For arrays of structs, use an `is_push` flag set on the length write and consumed on the field writes. That depends on the field write order, which a munge may fix.
- **Checkpoints and queues.** Mirror `_checkpoints[INDEX i]._key/_value`. For DoubleEndedQueue, mirror `_begin`, `_end` and `_data[KEY int128 k]`, and nullify slots that fall out of bounds.
- **Witness-index ghosts** for struct arrays: when clearing pairings, use the ghost's own old value, not the EVM old value. A ghost-index summary of a search loop ("returns `len` or a matching index") does not encode uniqueness; it is an over-approximation.

### Linked-list reachability

Use this for sentinel-headed linked lists, such as a multisig wallet's owner and module lists, following Itzhaky et al. Run it with the documented `-smt_groundQuantifiers false`.

```cvl
persistent ghost reach(address, address) returns bool {
    init_state axiom forall address X. forall address Y. reach(X, Y) == (X == Y || Y == 0);
}
definition updateSucc(address a, address b) returns bool = forall address X. forall address Y.
    reach@new(X, Y) == (X == Y || (reach@old(X, Y) && !(reach@old(X, a) && a != Y && reach@old(a, Y)))
                         || (reach@old(X, a) && reach@old(b, Y)));
hook Sstore next[KEY address key] address newNext {
    assert key != 0 && !reach(newNext, key), "list stays acyclic";   // or require, with a reason
    havoc reach assuming updateSucc(key, newNext);
}
```

Prove the invariant family over `reach`: reflexive, antisymmetric, transitive, linear, and the count. Local tree invariants such as "the parent's sum equals its children's" fail without reachability, because unreachable nodes in storage can share children.

### Persistent ghosts and fresh starts

- **`persistent`.** A persistent ghost is not havoced by unresolved calls or `HAVOC_ALL`. Per the notes it also keeps values written on a path that later reverts; confirm that on your Prover version before relying on it. Use one only for flags and logs set in hooks or summaries that must survive havoc (call detection, atomicity).
- **Risk.** A persistent value ledger also hides what an unresolved call would have done to it. Pair it with call resolution checks, or with `optimistic_fallback` and a `satisfy` canary.
- **Reset ghosts at rule start.** `init_state axiom` constrains only the invariant base case; rules start from arbitrary ghost values. Write `require !callMade, "fresh ghost";` or `count = 0;` at the top of every rule.

### Ghost functions and axioms

- **Determinism.** A ghost function is deterministic: same arguments, same value. NONDET is not. A 0-ary ghost function is one value per run, which the summary and the rule can share.
- **Axioms.** Add axioms for injectivity or monotonicity (`axiom forall uint256 x. forall uint256 y. x <= y => price(x) <= price(y);`). Each axiom is an assumption: test it against exact math with a rule, imported with `use rule`.
- **Pitfalls.** An unconditional axiom can be stronger than its comment (`mulDiv(x, y, d) <= y` for every `d`). `=>` is right-associative and binds looser than `&&`: parenthesize. For the choice between summaries, see [cvl-modeling.md](cvl-modeling.md).

### Quantifiers, prophecy and hook mechanics

- **Builtin axioms.** At rule start, `require forall` axioms for builtins, for example `ecrecover` injectivity. Struct keys cannot index ghost maps: flatten them or hash them in a harness.
- **Inject an invariant at the point of use** from a load hook: `hook Sload uint256 v balances[KEY address a] { requireInvariant boundedBalance(a); }`.
- **Load hooks as assumption injectors** (address pinning to intervals, bounding hashed keys to a small world, shaping peer storage) are under-approximations: report each one.
- **Prophecy and call logs.** A prophecy ghost is unconstrained at rule start, pinned in a hook or summary, and referenced before the call. A logged mulDiv records its operands per index (`require count == 0` at entry). A loop accumulator built from the contract's own reads bridges loop outputs to CVL sums.
- **Hook paths.** `field.sub`, `map[KEY address a]`, `arr[INDEX uint256 i]`, `arr.length`, and `(slot N).(offset M)` with a byte offset (struct word `k` is at offset `32 * k`). Hooks can be qualified by contract: `hook Sstore token.(slot N)...`. A hook on a wrong path never fires and raises no error: add a `satisfy` that the ghost changes.
- **Asserts inside hooks** are allowed (`assert newV >= oldV, "never decreases";`). Methods that read arbitrary slots (`getStorageAt`) bypass named hooks: filter them out.

## Opcode and call hooks

### External calls

The audits used these signatures:

```cvl
hook CALL(uint g, address addr, uint value, uint argsOffset, uint argsLength, uint retOffset, uint retLength) uint rc { ... }
hook DELEGATECALL(uint g, address addr, uint argsOffset, uint argsLength, uint retOffset, uint retLength) uint rc { ... }
hook STATICCALL(uint g, address addr, uint argsOffset, uint argsLength, uint retOffset, uint retLength) uint rc { ... }
```

Inside a hook, `selector` gives the called function's selector and `executingContract` gives the caller. Opcode hooks are global: put them in a separate spec so they do not interfere with other rules.

- **No untrusted call.** For `DELEGATECALL`, the trusted list must include linked libraries.

  ```cvl
  persistent ghost bool untrustedCall;
  hook CALL(uint g, address addr, uint value, uint argsOffset, uint argsLength, uint retOffset, uint retLength) uint rc {
      if (executingContract == currentContract && addr != token && addr != currentContract) { untrustedCall = true; }
  }
  rule noUntrustedCalls(env e, method f, calldataarg args) {
      require !untrustedCall, "fresh ghost"; f(e, args); assert !untrustedCall;
  }
  ```

- **Trusted-call accounting.** Summaries of trusted callees set `ignoredCall = true`. The hook runs `if (ignoredCall) { ignoredCall = false; } else { hasCall = true; }`, and the rule asserts `!hasCall`. It is unclear whether `CALL` hooks fire at summarized call sites; the notes disagree. Probe with a `satisfy` on the flag before relying on either behaviour.
- **Sticky violation flags.** Each summary checks its subject (owner, spender) and sets `bad = true`; one-line rules assert `!bad` across all methods. An `assert` inside a dispatch summary also acts as a call-resolution canary.
- **Uninterpreted witness.** Summarize `isSolvent(user)` to record `solventChecked[user] = true` in an unconstrained ghost map, then assert `(debtIncreased || collateralDecreased) => solventChecked[user]`. That proves the check ran on the right subject.
- **Atomicity.** For batch or multicall code, set `if (rc == 0) { sawFailure = true; }` in a persistent ghost, require it false at the start, then assert `sawFailure => lastReverted`.
- **Assumptions and flows.** `require argsLength == 0 => rc == 1;` (empty-calldata calls succeed) is an assumption: report it. For money flow, `if (value > 0 && !allowedRecipient(addr)) { illegalPayment = true; }`.
- **Self-calls.** `executingContract == c && addr == c` detects self-calls, which justifies `require e.msg.sender != currentContract` elsewhere. An `assert` inside a `DELEGATECALL` hook (only into the singleton) can be paired with a parametric rule whose body is `assert true;`.
- **Call-site restriction.** A `CALL` hook on `selector`, combined with per-method preserved flags, proves for example "`withdraw` is reachable only through the gateway".

### Reentrancy guards and transient storage

```cvl
ghost bool guardEntered; ghost bool guardRead;
hook ALL_TSTORE(uint loc, uint v) { guardEntered = guardEntered || (loc == GUARD_SLOT() && v == ENTERED()); }
hook ALL_TLOAD(uint loc) uint v { guardRead = guardRead || loc == GUARD_SLOT(); }
```

- **Accumulate the flags** with `flag = flag || (...)`. Writing `flag = loc == SLOT && ...` resets the flag on every other slot.
- **Rules.** The guard is checked: `require !guardRead; f(e, args); assert guardRead;`. No untrusted call while unlocked: in the `CALL` hook, `unsafe = unsafe || (!trusted(addr) && !guardEntered)`. An invariant that the guard is unlocked between transactions. In one audit, these rules found a Low-severity bug (an unprotected fee withdrawal) and two Critical bugs.
- **Storage guards.** With a guard in normal storage, check its status in the `CALL` hook, for example `currentContract.ext_openzeppelin_storage_ReentrancyGuard._status != ENTERED()`.
- **Named transient variables** can be read directly (`currentContract.txSender`). The audits did not use named transient-storage hooks: check the CVL hooks documentation before writing one.

### View reentrancy and storage footprint

- **View reentrancy.** `ALL_SSTORE` sets `storageChanged` (skipping the lock slot); a `STATICCALL` after a store sets a flag; a later store marks the path unsafe. Whitelist safe views through summaries that set an ignore flag. It needs the documented `-enableStorageSplitting false`. The builtin `viewReentrancy` rule needs a scene without time-keyed summaries.
- **`ALL_SSTORE(uint slot, uint val)` and `ALL_SLOAD(uint slot) uint val`** (also with `-enableStorageSplitting false`) check footprints: privileged writes (two senders from the same state; a slot written with different values is not privileged), time-sensitive writes, and before/after-call access (`assert !(accessedBefore && accessedAfter)`).

### Environment opcodes

- **Time.** Monotone and bounded:

  ```cvl
  persistent ghost uint256 lastTs;
  hook TIMESTAMP uint256 t { require t >= lastTs, "time is monotone"; require t < 2^40, "far future"; lastTs = t; }
  ```

  Each bound is an under-approximation. In one audit, such a bound became an informational finding: a narrow timestamp type that overflows in the future. A deploy-time lower bound (`init_state axiom lastTs >= 1 days`) avoids spurious underflow in window arithmetic.
- **Gas price.** `hook GASPRICE uint v { require v == lastGasPrice; }` holds within one transaction.
- **Deployments.** `hook CREATE2(uint value, uint offset, uint length, bytes32 salt) address v` counts or records them. A shared uninterpreted `ghostCreate2(impl, salt)` used by both the deploy and predict summaries checks deterministic addresses.
- **Other opcodes.** `CREATE1`, `SELFDESTRUCT` and other opcode hooks did not appear in the audits. Copy the exact signature from the CVL hooks documentation before using one.

## Multi-contract specs

- **Naming contracts.** `using Token as token;` names a scene contract, and `currentContract` is the verified one. `executingContract` is the contract whose code is running (in an internal SafeERC20 summary, the token holder). `calledContract` is the callee inside a summary; key CVL token models by it.
- **Native balances.** `nativeBalances[a]` gives ETH balances. Do not assert that a contract never holds ETH: ETH can arrive by selfdestruct or before deployment.
- **Parametric scope.** `f.contract == currentContract` filters, and `parametric_contracts` in the conf, choose which contracts `method f` ranges over. Disambiguate an inherited selector with `f.contract == Pool && f.selector == sig:Pool.sync().selector`. Choose the scope per rule: run the same invariant twice, once filtered to the pool's methods and once to the token's.
- **Preserved blocks** can target another contract's method (`preserved token.transfer(address to, uint256 v) with (env e)`, qualified by the `using` alias). Calls on address-typed values (`token.balanceOf(u)`) work when the alias is in the scene.
- **Restricting senders.** `require nonScene(e.msg.sender)` is vacuous for methods only callable by scene contracts. Condition it: `!onlyCallableByScene(f) => nonScene(e.msg.sender)`.
- **Aliasing.** Write deployment separations as one labelled helper (`requireDeploymentSeparation()`, with "deployment:" reasons), for example vault ≠ token and module ≠ exchange. These are reachable-state facts. `require token == 0x11; require currentContract == 0x12;` also fixes an ordering and excludes zero; prefer `!=` facts.
- **Imports.** `using` aliases do not propagate transitively through chained imports. Declare them once per scene, in one file that the other specs import. Swap a small `using-<Variant>.spec` header to run the same suite against several implementations.
- **Meta-transactions.** Compare against `actualCaller(e)` (`msgSender()` through a harness), not `e.msg.sender`.
- **Linking.** Linked slots cannot be assumed zero, and linking makes one-time setters vacuous. See [cvl-modeling.md](cvl-modeling.md).

## Storage access

- **Direct reads.** Read `currentContract.totalShares`, `vault.positions[user].debt`, `currentContract.queue.length`, immutables (`currentContract.ASSET`) and named transient variables without getters or `envfree` declarations. One audit also called `private` functions declared as `internal` in the methods block, to unit-test internal logic without a harness. Check that your Prover version supports this before relying on it, and otherwise expose the function through a harness.
- **ERC-7201 namespaced storage.** Without one of these four set-ups, named `Sstore` hooks on namespaced fields do not fire:

  | Way | Set-up | CVL access |
  |---|---|---|
  | Extension harness | Conf `storage_extension_harnesses: ["Vault=VaultExt"]`. The harness declares a field annotated `/** @custom:certoralink <slot> */ Vault.Storage s;` | `vault.s.balances[KEY address a]` |
  | Annotation | Conf `storage_extension_annotation: true` and `@custom:storage-location erc7201:<ns>` NatSpec on the struct (munge it in if missing) | `currentContract.ext_<ns with dots as underscores>.field`, for example `ext_openzeppelin_storage_ERC20._balances` |
  | Raw slot | None | `hook Sstore (slot 0x...)[KEY address a] uint256 v` or `(slot 0x...).(offset 64)`. Byte offsets; document the slot derivation in a comment |
  | Harness getter | A raw `sload` at `keccak256(abi.encode(key, slot))` (mappings) or `keccak256(slot) + i` (arrays) | `vault.rawBalance(a)` |

- **Packed slots.** Decode with `/` and `%` (`v % 2^96`, `v / 2^96`). Never `require_uint96(v)` on a packed word: it prunes valid states. Munge bitfields into structs, or decode in a harness called from the hook. Hooks accept UDVT slot types.

## Types and arithmetic

- **Arithmetic and casts.** CVL arithmetic is `mathint` and does not overflow. Keep spec arithmetic there (`to_mathint`), and cast only at call boundaries. `require_uint256(x)` assumes that `x` fits, an under-approximation that prunes the overflow case. `assert_uint256(x)` proves that `x` fits, and the cast-safety check appears in the results; inside a model, place it after the revert guards. Casts seen in real specs: `require_uint256/128/112/96/64/48/8`, `assert_uint256`, `require_int256`, `assert_int256`, `require_int24`, `to_bytes32`, `to_bytes4`, `to_bytes20`, `to_mathint`.
- **Signed overflow.** `require x < 2^255, "no signed overflow";` is an assumption. A raw storage value read in `mathint` can differ from the getter's view: an informational and a Low-severity finding, in two audits, were unsafe signed casts found this way.
- **`assume_no_casting_overflow`. UNSOUND.** Do not use this conf key to silence cast failures. It drops the overflow paths of every cast in the run.
- **Keep the solver in linear arithmetic.** Cross-multiply instead of dividing. Scale both sides by a constant D. Write closed-form deltas with a single product. Use `/` and `%` by powers of two for bit fields, which keeps them out of bit-vector theory. Write a branch-free max with a sentinel. Cancel terms only where the claim gets stronger. Define decimal ladders as `definition`s instead of `10^dec`, and write `999999 * 10^12`, never decimal literals. Prove arithmetic lemmas in call-free rules and `require` them with a "proven by" reason.
- **Stepping stones.** For hard nonlinear goals, chain intermediate `assert`s under `multi_assert_check`. Each assert is checked with the earlier ones assumed, and since they are asserts, the chain stays sound. Timeouts are covered in [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md#timeout-playbook).
- **Bitwise caveats.** The default encoding of XOR, AND and OR is imprecise: a counterexample can report "Detected one imprecision" and give two values for one expression. Rewrite as shift-and-add or `/`/`%`, or enable the documented `precise_bitwise_ops` in a separate conf (it bounds `mathint` to the uint256 range, so signed CVL arithmetic breaks under it). Under bit-vector theory, two call sites of an address parser can disagree on dirty high bits: summarize the parser to one persistent ghost.
- **Units.** Watch for mismatched units (seconds versus epochs, WAD versus RAY, decimals). State them in the variable names.

## Spec conventions

- **`definition`s** hold selector sets, constants, enum values and predicates. Helpers named like getters must not contain `require`s.
- **One check function, thin wrappers.** Put the property in one CVL function and add a wrapper rule per case: per operation leg × ERC20/ETH, per operation pair (`else { assert false; }`), per fixed length (`_len1` … `_len5`), or `callMatch(bool)`. A bounded CVL helper ends with an `assert false, "bound exceeded";` tripwire.
- **A reason on every `require`.** The Prover warns about `require`s without one. Use greppable categories: `"deployment: ..."`, `"honest config: ..."`, `"bounded proof: ..."`, `"fresh ghost: ..."`, `"proven by <rule>: ..."`, `"unreachable state: ..."`. Put preconditions before the call, even when a later position would be logically equal.
- **Rule layout.** Use comment blocks `// Rule restrictions ===`, `// Unproved assumptions ===` and `// Helpers ===`. Doc tags: `@title`, `@notice`, `@description`, `@link_property`, `@assumption`, `@status`, `@report`, `@global_assumption`, `@ignore`. Add a short commentary per rule: "What it means / Why it should hold / Possible consequences".
- **Naming.** `<property>_<method>`, family prefixes (`INV`, `PRE`, `POST`, `HLP_`), group numbers (`_01_`), and `certoraF` for the method variable.
- **Setup files carry no summaries.** Imported wildcard summaries cannot be overridden, and duplicate summaries across an import closure are rejected, so give each method exactly one owning file ([cvl-modeling.md](cvl-modeling.md)).
- **Lint before running.** Look for `x == x` tautologies (in two audits, a frame assert and another assert were tautological), a dangling `else`, copy-paste between pre-state and post-state reads, a title that claims more than the asserts, stub rules, a `method f` that is never called, and asserts already implied by Solidity checked arithmetic.
- **Keep work in progress apart.** Keep `inDevelopment` rules, counterexample-pinning `require`s ("concrete cex") and expected-violation rules (`encodeIsInjective`, used to bound how strong an encoding claim is) in separate, labelled specs. One audit reported a rule as verified after the fix from a run that still carried pinning `require`s and failed sanity.
- **CVL conveniences.** Tuple destructuring with `_`; array literals (`uint256[] ids = [id];`); dynamic arrays via `require a.length == 2; require a[0] == x;`; `@withrevert` on CVL functions; and a plain call, used deliberately to keep only successful outcomes.
