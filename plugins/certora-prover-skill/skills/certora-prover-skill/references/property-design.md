# Property design · from an English claim to the right property

Read this file when you define a claim (step 1 of the main skill), when the user asks you to suggest properties, and again before you report a verdict. It is chain-agnostic: it applies to CVL for Solidity and to CVLR for Solana. It distils the property work in 76 past Certora formal-verification audits, including which property shapes found real bugs and which choices hid them.

This file decides *what* to prove. For *how* to write it, read [cvl-patterns.md](cvl-patterns.md) (rule skeletons, ghosts, hooks, storage snapshots), [cvl-modeling.md](cvl-modeling.md) (summaries, token and oracle models, harnesses), [spec-validation.md](spec-validation.md) (sanity, vacuity, mutation, reporting) and, for Solana, [solana-techniques.md](solana-techniques.md).

## Read the claim before you write anything

Answer these questions in writing, next to the user's words, before you choose a rule kind.

1. **Who is harmed if the claim is false?** Name the stakeholder (depositor, borrower, liquidator, LP, staker, signer, protocol treasury, a bystander) and the asset they lose. A claim with no victim is usually a restatement of the code. The victim tells you which balance, share price or permission the assertion must observe.
2. **Who acts?** The caller, the beneficiary, the attacker and any third party are separate symbolic addresses unless the claim says otherwise. See [Actor and adversary model](#actor-and-adversary-model).
3. **From which states?** Every reachable state (an invariant or a rule preceded by proven invariants), or a named subset (paused, after expiry, healthy position). Write the subset as a precondition with a reason.
4. **Which calls?** One entry point, every entry point (`method f`), or a sequence (deposit then redeem, queue then finalize, send then deliver).
5. **What must hold, and on which outcome?** Pick the outcome semantics from the table below. Most English claims are success-conditional even when they do not say so.
6. **What tolerance is acceptable, and where does it come from?** See [Strict, relaxed and tolerance variants](#strict-relaxed-and-tolerance-variants).

| The claim says | Outcome semantics | Rule shape | Mandatory companion |
|---|---|---|---|
| "If X succeeds, then Y" / "every successful withdrawal pays the owner" | success-conditional | call without `@withrevert` (revert paths are pruned), assert Y | `satisfy` that a successful X exists. Without it the rule passes when X always reverts (a Critical finding was found exactly this way). |
| "X fails when C" / "only the owner may ..." | must-revert (revert-if) | `require C; X@withrevert(...); assert lastReverted;` | `satisfy !lastReverted` under `!C`: a contract that rejects everyone satisfies the rule. |
| "X reverts exactly when C1 or ... or Cn" | revert-iff | read every `Ci` before the call, then `assert lastReverted <=> (C1 \|\| ... \|\| Cn)`, or one `Ci => lastReverted` per cause plus `lastReverted => (C1 \|\| ... \|\| Cn)` | Use revert-iff only when the causes are closed. When other causes exist (interest accrual, oracle reverts), write revert-if and say so. |
| "X never reverts" / "the owner can always withdraw" | must-succeed (liveness) | state every legitimate revert cause as a labelled `require` (msg.value, balances, pause, guard, time), then `X@withrevert(...); assert !lastReverted;` | List the enabling conditions in the report: they are the claim's scope. Any revert outside them is a denial of service. |
| "X is possible" / "a user can exit" | existence | `satisfy` | Only shows one execution. Never present it as "always". |
| "A cannot stop B" / "the result does not depend on D" | relational | two runs from one `storage` snapshot | See [cvl-patterns.md](cvl-patterns.md#storage-snapshots). |
| "Never panics" (Solana) | panic-freedom | separate harness with panics asserted | See [solana-techniques.md](solana-techniques.md#pick-the-harness-semantics-first). |

Rules for outcome semantics:

- **Pair every success-conditional rule with a reachability witness** (`satisfy` on the success path, or `rule_sanity`). Pair every must-revert rule with a witness that the permitted caller succeeds.
- **Do not prove "raising X reverts" with a success-only rule.** "Min only decreases" checked without `@withrevert` says nothing about whether an increase reverts or is silently ignored. Write the revert rule as well.
- **"Op reverts in state S" can be written success-conditionally**: "if the call succeeded, the post-state is not S". Use this when S is recomputed inside the call.
- **"Must always fail"** can be phrased so the prover slices backwards: `if (succeeded) assert false` (CVLR) or `assert lastReverted` (CVL).
- **A missing liveness rule is a missing property.** In one audit, a High-severity bug (a minimum in the wrong decimals blocked every redemption) was found manually: no rule said "a redeem request is possible" for that entry point. Give every user exit (withdraw, redeem, repay, claim, unstake, deliver) a must-succeed rule under stated conditions.

## Actor and adversary model

**The attacker is any address the deployment does not trust.** Start from the deployment's roles, list who is trusted, and let everyone else be symbolic.

- **Exclude privileged roles as attackers, but check privilege transitions.** Do not assume the owner is malicious in a "user cannot steal" rule. Do prove who can become owner, who can grant roles, that two-step ownership needs both steps, that the role hierarchy holds ("whatever the guardian can do, the owner can": the same calldata replayed by two senders from one snapshot, `assert revertedOwner => revertedGuardian`), and that one address cannot hold two roles that must be separate. A Medium-severity bug in one audit was one address acting in two such roles and paying itself.
- **Include admin and emergency paths in state-machine and terminal-state rules.** In one governance audit, a bug (an Executed proposal left that state through emergency and reset functions) was caught because the parametric rule ran over every function, admin ones included.
- **Do not assume distinct tokens, addresses or accounts by default.** Let the prover try aliasing; split the aliasing case into its own rule instead of requiring it away.
  - A Low-severity bug: `sellToken == buyToken` consumed the flash-loan fee. The repayment rule failed because the scenario allowed equal tokens.
  - In a restaking audit, the conservation rule failed on `depositor == vault`, a path that updated accounting without a transfer.
  - Self-transfer, `receiver == owner`, `to == currentContract`, and recipient equal to the wrapped-native contract each deserve a rule.
  - When you must separate addresses for tractability, label it ("deployment: vault is not the legacy token holder"). Writing several addresses as distinct constants (`require asset == 0x11; require currentContract == 0x12;`) also fixes their order and excludes `address(0)`: record that as an assumption.
- **Leave adversary-chosen fields unconstrained.** In one cross-chain audit, the deliverability rule left the bytes32 recipient free and trusted only the configured peer and pause flags. An invalid recipient made the destination decode revert and lose the burned value. In another audit, a High-severity bug (a wrong variable in a hint-index check) was missed because the rules used only well-formed hints. A Solana program accepted an attacker-supplied config account. Indices, hints, encoded payloads and passed-in accounts are attacker input.
- **Trusted roles become labelled requires.** Write `require !paused(), "honest config: receive is not paused";`. The label tells the reader which trust assumption the verdict depends on.
- **The parametric scope is part of the threat model.** For donation and front-running claims, let `method f` range over the token contracts and mocks too. A bug where a token transfer to the escrow stopped a withdrawal batch from closing was found only because the token mocks were in scope. Restricting `f` to `currentContract` is a per-rule choice; state it.
- **Exclude the contract itself as a caller only after proving it never calls itself** (a `CALL` hook rule such as "the contract never calls itself"). Otherwise `require e.msg.sender != currentContract` can hide a self-call path.
- **Enumerate environment steps.** Donations, direct ETH (selfdestruct, coinbase, pre-deployment sends), airdropped lamports, reward accrual, oracle moves, time passing, a hijacked or burnt external account. One Solana staking audit proved each solvency link under every instruction and under every such interference step; five of its eight invariants needed them. Do not assert that a contract holds zero native balance (one bridge audit dropped that invariant for this reason).
- **Model time honestly.** Monotone time across envs in one rule is sound. Assuming more (no time passes, clock equals last update) removes accrual from the claim. A fee larger than the amount when `now < depositTime` is the kind of bug a fixed clock hides.
- **Aggregate preconditions must be per account, not netted.** In one perpetuals audit, one user's negative PnL "subsidised" another's capital under a netted precondition.

Every exclusion above is an assumption. Record it with its effect:

| Assumption | Effect on soundness | Report |
|---|---|---|
| Actor excluded (admin, hook receiver, fee recipient, protocol contract) | Under-approximation: hides any bug that actor can trigger. A High-severity bug (a hook ran before the reentrancy guard) was invisible under "the hook receiver is trusted". | The excluded actor and why it is trusted |
| Addresses or tokens assumed distinct | Under-approximation: hides aliasing bugs | The aliasing rules that cover the other case, or the gap |
| Environment step not modelled (donation, airdrop, time) | Under-approximation | The steps covered |
| Method filtered out of a parametric rule | Under-approximation: in one audit a Low-severity bug lived in the cross-chain receive function, which several invariants excluded | Where the filtered method is covered |
| Parameter pinned (price, decimals, rate, array length) | Under-approximation | The pinned values, and at least one run with them symbolic |
| Adversarial input left free | Sound; may give counterexamples the deployment rules out | The deployment fact that rules them out, if any |

## Strict, relaxed and tolerance variants

**Write the strict property first.** If it fails only by rounding, keep the strict rule, report its violation, and add a relaxed rule beside it. Do not silently weaken the strict rule: its violation is often the finding.

- A max-redeem rule: `shares <= maxRedeem` was violated by 1 wei, in two reviews of the same code. The `+1` form verified. Reported as an acknowledged violation.
- "The tick equals `getTickAtSqrtPrice(price)`" was violated (a Medium finding), "the price lies in `[P(tick), P(tick+1)]`" verified. Proving both pins down how far the code deviates.
- One audit graded solvency: `==` (fails only on stuck funds, a Low finding), `>=` (fails on insolvency, a Medium finding), `>= - 1 gas unit` (isolates rounding, another Low finding). The pattern of failures classified the bugs.
- One audit published strict solvency as Violated and proved a bounded version with slack `amount * price * (1e18 - maxSlippage)`.
- Two other audits kept `_margin1` / `+ 1` variants beside the strict rules to bound the rounding error at one unit.

**Name the source of every tolerance.** Acceptable sources: one rounding unit per division on the path (1 wei per mulDiv), one share's worth of assets, one price or index unit, a protocol parameter (max slippage, fee bound), one gas unit. An empirical constant is not a source: in one audit a `+ 20` shares variant was still violated, and the relaxed variants timed out where the strict ones returned counterexamples quickly. Write the tolerance as a named `definition` and give its derivation in a comment.

**Split equality from inequality and by scenario to localise a violation.** One DEX audit split internal solvency into `Eq` vs `Leq` × (donation to the current tick only / to a range) × (1 LP / 2 LPs). Two variants failed and two verified, which located the drift.

**Split by direction.** Prove the direction that protects users and report the other. In one DEX audit, "adding liquidity does not increase rewards" verified; "does not decrease" was violated and became an informational finding. Write increase and decrease as separate asserts (`after > before => canIncrease(f)`, `after < before => canDecrease(f)`).

**Separate one-off dust from a repeatable drain.** For example, require that a first removal lost value, then assert a second identical removal cannot lose value again. A rounding loss that repeats is a finding; one that does not may be informational.

**Prefer a direct rounding-direction rule over round trips.** Round-trip equalities are usually false and only surface unfixable 1-wei noise (in one audit `toAssets(toShares(x)) == x` and the lenient "difference < 1e9" both failed, while `<= x` verified). Assert the rounding direction against an exact reference instead.

**Write arithmetic so the spec does not round.** Cross-multiply instead of dividing; carry the code's virtual offsets on both sides; make units explicit (`assetsValue * 10^18 >= receiptValueRaw` exposed a Low-severity bug where `assets >= receipt / 1e18` did not); run with non-18 and unequal decimals so conversions actually round (one audit used 17 and 16 to find a Low-severity bug). State an invariant in the rounding form the code maintains: one lending protocol's utilization invariant had to be written in the code's own three-floor form, because the exact multiplicative form gave spurious counterexamples.

**Restate a property that is false by design.** When a state invariant legitimately breaks, turn it into a transition rule about when the condition is newly created (for example, "senior loss implies junior effective NAV is 0" became "a newly created senior loss sets junior NAV to 0" and "while senior loss is positive, junior NAV does not increase"). When rewards make plain solvency false, prove a bounded delta: the deficit grows by at most one rounding unit plus the rewards term.

## Pick the property kind

Certora reports group properties by the categories below. Use them to choose the rule kind, and to check coverage: a suite with only unit rules has no coverage of what other functions do.

| Category | What it states | Rule kind |
|---|---|---|
| Valid states | A predicate over storage holds in every reachable state: sums, bounds, implications between fields, data-structure well-formedness | `invariant` (base case: constructor or initializer; step: every non-view external function). Use `strong invariant` to also check it around unresolved external calls (reentrancy observation points). |
| State transitions | A status, phase or epoch only moves along allowed edges; terminal states stay terminal | parametric rule over `method f` with an allowed-edge `definition`; check the post-state |
| Variable transitions | Who may change X, in which direction; monotone counters and indices | parametric rule: `assert after != before => canChange(f)`, split by direction |
| High-level / system | Solvency, conservation, share-price monotonicity, no value creation, "liquidation helps" | invariant, parametric rule, or relational rule |
| Unit tests / integrity | One entry point has exactly the intended effect on the caller, the target and nobody else | rule per entry point (exact deltas plus a frame on an arbitrary third party) |
| Risk assessment | Threat-driven: front-running, denial of service, donation, reentrancy, replay, round-trip profit, access to exits | relational rules, must-succeed rules, parametric rules with opcode hooks |
| Liveness / reachability | Something can happen, or always can under conditions | `satisfy`, or must-succeed rule |
| Equivalence | Two implementations or two entry points agree on result and revert | relational rule over one snapshot |
| Preview / max integrity | A view predicts the state-changing call it describes | rule (call the view, then the operation) |

One lending audit's report headings are a usable checklist for any lending or vault system: integrity of each method; methods only affect the expected users; the protocol does not deny access ("anyone may deposit", "anyone may repay"); only specified methods change important variables; risk assessment; integrity of preview and max methods; customer-suggested properties; reentrancy-guard integrity.

Choosing between kinds:

- **Invariant when the claim is about every reachable state; rule when it is about one call.** An invariant needs a base case: keep the constructor in scope (`preserved constructor()` where needed). In one audit, two findings (the constructor did not sanitise its inputs) were caught only because the constructor was not filtered out of the base case.
- **Parametric when the claim is "no function may ..."**: in one series of lending audits, the bug-finding rules were the parametric "who can change X" and "no untrusted call while unlocked" rules, not the per-function integrity rules. A per-function rule misses the function nobody thought of (a High-severity bug lived in a permissionless helper).
- **Per entry point when the claim is economic and depends on the call's arguments** (no-op must revert, preview equals actual, round trip). Generate one rule per entry point from a template.
- **Split one function out of a parametric rule only for a structural reason**, prove it in its own rule with stated assumptions, and say where it is covered (for example, a function that makes several in-memory transitions and stores once).
- **Per-method preservation rule instead of an invariant** when the predicate needs a view that takes an `env` or a precondition an invariant cannot express (for example, global solvency: assume before, call `f`, assert after). Report it as such: it is induction only if the precondition is itself proven.
- **Relational (two runs from one snapshot)** for front-running, donation independence, additivity, idempotence, monotonicity in an input, caller independence and equivalence. See [cvl-patterns.md](cvl-patterns.md#storage-snapshots).
- **Assume-guarantee decomposition** (prove a lemma once, assume it elsewhere) changes the claim: each assumed fact needs a pointer to the rule that proves it. One lending audit proved most core-contract properties assuming accrual had run in the current block, justified by a rule proving accrual always runs first.

## Shapes that found bugs

Each shape below caught at least one real bug in a published Certora audit. Generic English first, then the rule kind, why it works, and where it found bugs. Treat this list as the first draft of any property set. Kinds: invariant, parametric (rule over `method f`), rule, satisfy, relational (two runs from one `storage` snapshot). Syntax is in [cvl-patterns.md](cvl-patterns.md); Solana forms are in [solana-techniques.md](solana-techniques.md#property-shapes-that-found-bugs).

### Share price or exchange rate never decreases

"No user operation lowers the value of one share."

- **Kind.** Parametric rule, comparing the ratio by cross-multiplication. Exclude only the operations meant to lower it (loss application, bad-debt forgiveness), each with a reason.
- **Why.** It is a universal rounding oracle: any wrong floor anywhere in any path lowers the ratio, so it catches rounding bugs without a dedicated rounding rule. Cross-multiplying keeps the spec from rounding itself.
- **Caught.** Two Medium findings in one vault (with the code's virtual offset on both sides); a Medium and two Low findings in an AMM (D / total supply; strong enough to fail on a single wrong `//`); four Low findings from one rule in another audit; a Medium double-rounding bug; a Low rounding bug.

```cvl
rule sharePriceDoesNotDecrease(env e, method f, calldataarg args)
    filtered { f -> !f.isView && !isLossApplication(f) } {
    mathint assetsBefore = totalAssets();
    mathint sharesBefore = totalSupply();
    require sharesBefore > 0, "ratio undefined when empty; the empty state has its own rule";
    f(e, args);
    // assetsBefore / sharesBefore <= assetsAfter / sharesAfter, without division
    assert assetsBefore * totalSupply() <= totalAssets() * sharesBefore;
}
```

With virtual shares, compare `(assetsAfter + K) * (sharesBefore + K) >= (assetsBefore + K) * (sharesAfter + K)`. The `sharesBefore > 0` precondition excludes the empty vault: one audit assumed positive supplies and the next audit of the same code found a zero-supply bug. Cover transitions into and out of the empty state separately.

### Rounding direction against an exact reference

"Shares minted never exceed the exact proportional amount; assets paid never exceed it; debt never rounds below it."

- **Kind.** Rule per conversion, comparing the result with an exact `mathint` reference by cross-multiplication. Where the code returns an optional or checked result, make the error branch fail the rule.
- **Why.** It targets the bug class directly and gives concrete numbers. Most rounding findings are a floor where a ceiling was needed, or a floor of an already-floored intermediate.
- **Caught.** A Low double-floor bug (`shares * N <= S * V`); an informational finding (loss magnitude against a ceil reference; signed division truncated toward zero); a Low finding in a Solana program (the error branch was reachable: an intermediate overflowed although the result fit); a Low unit-scaling bug; a Medium finding (a borrow exchange price rounded down); a Low finding ("the computed repay never exceeds the debt", reproduced in a pure-math rule for concrete values).

Rules of thumb the audits converged on: mint rounds down, burn and debt round up, never divide by a floored intermediate ratio, a debt worth zero must be rejected.

### No-op must revert, fee configured implies fee charged, output implies input

"A successful call that takes something gives something." "If a fee is configured, a non-zero trade pays a non-zero fee." "If the user received X, the pool received the inputs."

- **Kind.** Success-conditional rules per entry point.
- **Why.** Generic, cheap, and they catch outputs and fees that round to zero, which every exact-formula rule written in the same rounding misses. They need real arithmetic and non-trivial decimals.
- **Caught.** Four Low findings in one audit: two operations paying 0 for a non-zero input, a fee that rounded to 0 (`require fee != 0; assert out != 0 => feeCharged != 0;`), and output without input on one variant only; an informational finding (`deposited == 0 || minted > 0` for redeem and queued withdraw); two Low findings in a vault (non-zero deposit minted zero shares; shares burned, nothing paid); a High finding ("if a fee is expected, it is always assessed"); a Medium finding (fee positivity `x > 0 && bps > 0 => fee(x) > 0`).

```cvl
rule redeemPaysSomething(env e, uint256 shares, address receiver, address owner) {
    mathint paidBefore = asset.balanceOf(receiver);
    require receiver != currentContract, "aliasing case has its own rule";
    redeem(e, shares, receiver, owner);
    assert shares > 0 => asset.balanceOf(receiver) > paidBefore, "shares burned for nothing";
}
```

Write the iff form when both directions matter: an iff rule (`userDebit < 0 <=> userCredit > 0`) caught a regression introduced by the fix for an earlier finding.

### Round trip gives no profit

"Depositing then redeeming, or opening then closing, never returns more than was put in." "Starting then cancelling is a no-op."

- **Kind.** Two-call rule (sequential), or relational.
- **Why.** It catches value leaks across the pair of operations that neither single-call rule sees.
- **Caught.** A remove-after-add liquidity rule found a High-severity bug (minted shares depended only on the share count); a Low finding (1 wei, both orders); an informational finding (start then cancel changed a reward-weight bias; kept as intended behaviour). Mint-then-redeem rules verified in other audits.

Also prove a two-step version where dust is expected: require that the first operation lost value, then assert a second one cannot.

### Front-running and donation independence

"No other user's action, run first, can make my call revert or worse off." "The result is the same whether or not someone donated tokens first."

- **Kind.** Relational rule: the victim call from a snapshot, then the attacker's arbitrary `f` from the same snapshot followed by the victim call.
- **Why.** It needs no model of the attack: the prover searches every function, including token transfers, as the front-run.
- **Caught.** A bug (a token donation stopped a withdrawal batch from closing); two Medium findings (donation independence of a rebase, written as a regression rule; without the fix it gave a counterexample or a timeout, which is weak evidence); a High finding (a `cannotDos_<fn>` rule on a withdrawal) and a paymaster front-running finding; a Medium finding (funding a redemption window cannot be prevented); a Medium finding (the deposit limit cannot be inflated by minting).

```cvl
rule victimCannotBeBlocked(env eV, env eA, method f, calldataarg args, uint256 amount) {
    require eA.msg.sender != eV.msg.sender, "the attacker is someone else";
    require eA.block.timestamp <= eV.block.timestamp;
    storage init = lastStorage;
    withdraw(eV, amount);                 // restricts to states where the victim succeeds alone
    f(eA, args) at init;                  // any front-run, token transfers included
    withdraw@withrevert(eV, amount);
    assert !lastReverted, "another user's call blocked the withdrawal";
}
```

Filter only functions that obviously obstruct by design (renew, unregister) and cover them elsewhere. Check where `at init` sits: a misplaced snapshot makes the two traces start from different states.

### Liveness and deliverability

"The owner can always withdraw." "Every message sent can be delivered." "The max returned by `maxRedeem` can be redeemed."

- **Kind.** Must-succeed rule under explicit enabling conditions; `satisfy` for a business path that must exist.
- **Why.** Safety rules pass on a contract that blocks everyone. Liveness is the only kind that sees a permanent denial of service.
- **Caught.** An informational finding on a cross-chain path (send on the source chain, rebuild the payload, deliver on the destination, `assert !lastReverted`); a Medium finding (every legitimate revert cause listed as a commented `require`, then `assert !lastReverted`: an overflow made an operation permanently revert); a Medium finding (interest accrual must not revert); a Low finding (`maxRedeem` and `maxWithdraw` achievable); a Medium finding (a `satisfy` that a same-token multihop swap succeeds failed, proving arbitrage swaps impossible); a Critical finding (a `satisfy` on the rebalance success path failed, which exposed that the success-conditional asserts were vacuous); a High finding ("no action by a non-provider can make the provider's call revert").

List the enabling conditions explicitly: not paused, not blacklisted, not frozen, guard not entered, sender non-zero, sufficient balance and allowance, structural invariants (enumerable indices consistent, queue solvent). Missing ones produce spurious reverts; extra ones narrow the claim. "Withdrawal succeeds when the ticket is at the head of the queue and liquidity suffices" also needs a progress companion: the remaining amount strictly decreases.

### Only X can change, or decrease, Y

"Only withdraw, redeem and reallocate decrease the vault's holdings." "Only the designated provider changes NFT balances." "The contract's ETH balance never increases."

- **Kind.** Parametric rule with the allowed methods in a `definition`, one assert per direction.
- **Why.** It covers functions the author did not think about, including permissionless helpers and newly added methods.
- **Caught.** A High finding (a permissionless helper drained the vault's market positions); a Medium finding (only the contract itself or an allowlisted router may increase anyone's share balance; one entry contract skipped the recipient check); a High finding (any NFT owner could burn); an informational finding (payable functions kept ETH); an informational finding (funds moved while the mode was NONE); a Low finding, and two more in an earlier draft (the reentrancy-guard status changed on functions that should not touch it).

```cvl
definition canDecreaseHoldings(method f) returns bool =
    f.selector == sig:withdraw(uint256,address,address).selector ||
    f.selector == sig:redeem(uint256,address,address).selector;

rule onlyExitsDecreaseHoldings(env e, method f, calldataarg args) {
    require e.msg.sender != currentContract, "proved: the vault never calls itself";
    uint256 before = asset.balanceOf(currentContract);
    f(e, args);
    assert asset.balanceOf(currentContract) < before => canDecreaseHoldings(f);
}
```

When porting a spec suite to a fork, write these rules for the fork's new surface. In one fork audit, both findings came from new rules, not the ported ones. A variant forces every method into a declared class with `else { assert false; }` in the selector dispatch, so a new method fails loudly.

### Approval and allowance hygiene

"A removed or zero-cap counterparty has zero allowance." "Spending another user's balance requires and consumes their approval."

- **Kind.** Invariant over every approved target; parametric rule on balance and allowance decreases.
- **Why.** Leftover allowances are a latent drain that no functional rule observes.
- **Caught.** A Low finding (no allowance revoke for removed markets: "no cap implies no approval", "not in the withdrawal queue implies no approval"); a finding in an earlier draft (transferring 0 debt opened a position; caught by "a debt transfer needs the receiver's reverse approval"); mutants killed by "only the owner or an approved spender decreases a balance" and "allowance decreases on a third-party burn".

```cvl
invariant removedTargetHasNoAllowance(address target)
    !isEnabled(target) => asset.allowance(currentContract, target) == 0;
```

### Additivity, split versus merge

"Two deposits of x and y never give more shares than one deposit of x + y." "Two withdrawals never pay more than one."

- **Kind.** Relational rule: two calls, then one merged call from the same snapshot.
- **Why.** Floor rounding lets users split operations to avoid fees or extract dust. The rule encodes "rounding favours the house" without naming the rounding site.
- **Caught.** An informational finding (fee rounding made split withdrawals profitable); a Medium finding (`fee(x) + fee(y) >= fee(x + y)` failed: users could split deposits to pay no fee); a Low rounding bug. Verified elsewhere: additivity of supply and of deposit and withdraw, split versus combined repay, and one-way additivity of token transfers (only "the merged call succeeds implies both parts succeed with the same end state").

```cvl
rule splitDepositNotBetter(env e, uint256 x, uint256 y, address receiver) {
    require x + y <= max_uint256, "the merged call is expressible";
    storage init = lastStorage;
    uint256 sx = deposit(e, x, receiver);
    uint256 sy = deposit(e, y, receiver);
    uint256 sxy = deposit(e, assert_uint256(x + y), receiver) at init;
    assert sx + sy <= sxy, "rounding must favour the vault";
}
```

Put the input relation inside the assertion when a `require` would make the rule vacuous (`assert sum == a1 + a2 => after12 == afterSum`).

### Idempotence and order independence

"Accruing twice in a block equals accruing once." "Accruing market A then B equals B then A equals both at once." "Fee collection has no effect on any other function's result."

- **Kind.** Relational rule comparing whole storage (`lastStorage == snapshot`), or the main contract's storage only when ghosts legitimately differ.
- **Why.** Cheap, and it rules out hidden state changes in functions documented as pure bookkeeping.
- **Caught.** Customer claims became rules in one lending audit (accrual idempotence, the three-way accrual order rule, "fee withdrawal does not influence any other function"); other audits proved checkpoint idempotence and commutativity, idempotent settlement, and commutativity of account restrictions. These verified; use them to confirm claims rather than expect findings.

### State-machine transitions

"A status only moves along the documented edges." "Executed and Closed are terminal." "Cooldown to Inactive needs one full epoch."

- **Kind.** Parametric rule with an allowed-edge `definition`, checking the post-state; implication invariants between status and fields ("closed implies opened", "pending implies local origin").
- **Why.** State machines break on rarely used paths: emergency, reset, setters, liquidation.
- **Caught.** A High finding (a transition one epoch early); a governance bug (Executed left via emergency paths); a Medium finding (redemption-window lattice: closed ⇒ opened, settled ⇒ closed, windows cannot reopen, only the current window is open, the id only increases by 1); a Medium finding (pending changes made illegal one-step transitions; queue entries not ascending and unique); an informational finding (implication invariants between cached market state and losses showed setters did not recompute the state); a Low finding (`unvested <= tracked` broken by a setter that re-activated a finished window); an informational finding (config updated while triggered). Manual-only seed: a Low finding (a closed pool could be reopened).

Draw the state diagram first; each forbidden state becomes an invariant, each legal edge a disjunct.

### Constructor and initializer base cases

"After deployment or initialization, every valid-state invariant holds." "Every writer of a bounded field enforces the bound."

- **Kind.** Invariant with the constructor in scope; one rule per writer of a bounded field.
- **Why.** Bounds and non-zero checks are often enforced on the setter but not at initialization, or the reverse.
- **Caught.** An informational and a Low finding (constructor did not sanitise inputs); an informational finding in a smart wallet (owner may be zero after initialization; the excluding `require` was left commented out so the violation stays visible); a Low finding (zero recovery address); a Medium finding (`fee_bps < 10_000` checked on init only). Also prove "initialize succeeds at most once" and "a fresh instance can be initialized" (`satisfy`).

Parametric rules start from an arbitrary storage, not from the constructor: constructor facts must be invariants before rules may assume them.

### Account and key binding, check on the right subject

"The account passed in is the one stored in state." "The health check ran on the user whose position changed." "The fee is paid only by the redeemer." "Every operation names the owner as the subject."

- **Kind.** Rule per instruction (passed key equals stored key; loader rejects another account type, with a positive witness); parametric rule with a summary whose return value is an uninterpreted per-subject ghost (see [cvl-modeling.md](cvl-modeling.md)); success-conditional "if it succeeded, X signed".
- **Why.** Wrong-subject bugs pass every functional rule that assumes the honest wiring.
- **Caught.** A Low finding (after an ownership transfer, a closed receipt's rent went to the new owner); key-binding rules on a Solana program (a violation already fixed by the client); two Medium findings (an unauthorized caller absent from the admin map skipped the auth check; missing `require_auth`), written as "an unauthorized caller always fails" per entry point. Verified elsewhere: "solvency is checked on the user", "every pool operation names the owner", "signatures verified for the right message type".

### No replay as three rules

"A message, order or signature is accepted at most once."

- **Kind.** Three small rules instead of one temporal claim: (1) parametric: the nonce never decreases and grows by at most one per call, and the processed flag never returns to false; (2) success implies not processed before; (3) success implies processed after. For signatures, re-execute from the initial snapshot with a different nonce, signer or `(r, s)` and assert a revert.
- **Why.** Each piece is inductive and cheap; together they give at-most-once.
- **Caught.** An informational finding (the unchecked nonce increment wraps after 2^256 - 1 batches); a Medium finding (the same oracle report usable in two epochs: a second submission one epoch later must revert); an informational finding (an expired trigger could still raise); replay and expiry rules in another audit (verified: "call twice, the second reverts").

```cvl
rule processedOnce(env e, bytes32 id, bytes payload) {
    bool before = processed(id);
    receiveMessage(e, id, payload);
    assert !before && processed(id);
}
```

### Liquidation must help

"Liquidation reduces both debt and collateral, does not worsen the position's health, and a healthy position cannot be liquidated."

- **Kind.** Rules on the liquidation entry point; invariant "no collateral implies no debt".
- **Why.** It states the economic purpose of liquidation, not the code. Bonus and rounding interactions break it.
- **Caught.** A Critical finding (liquidation could worsen the health factor: seized collateral value bounded by repaid debt value, and monotone debt decrease with collateral increase); a Medium finding (`ltv_after <= ltv_before` failed when LTV exceeded 1 / (1 + bonus)); a Low finding (dust repay gave the liquidator 0 collateral); two Medium findings (liquidation solvency); a Medium and a Low finding ("no collateral implies no debt": a collateral factor set to 0 blocked liquidation; a dust borrow valued at 0 passed the health check).

Compare LTV by cross-multiplying numerators (`debtAfter * collateralBefore <= debtBefore * collateralAfter`), not floor-divided ratios. Prices are usually fixed within the rule; say so, because the claim is then "health only degrades through price moves or interest".

### Solvency as a chain of small invariants

"The protocol can pay everyone it owes." Decompose it into links that are each inductive: physical tokens ≤ virtual tokens ≤ tracked assets ≤ real balance + receivables. Add strengthening invariants until each link is preserved by every function and every environment step.

- **Kind.** Invariants (often `strong`), plus per-function preservation rules for links that need an `env`.
- **Why.** A monolithic solvency rule times out or is not inductive; the strengthening invariants are where the High findings came from.
- **Caught.** Three High and two Medium findings in a Solana program (strengthening invariants such as "active implies usable" and "virtual balance > 0 implies usable"); a Medium and three Low findings (exact equality of native balance with the sum of all liabilities and in-flight funds); a Critical finding (the locked total equals the sum of current allocations plus positive pending changes); a Medium finding (ETH ≥ sum of active bids); a High finding (paymaster ETH ≥ sum of user balances); a Medium and a Low finding (sum of per-module values against the core contract, and solvency against external balances); a Medium finding (ledger equals the real external balance per counterparty); two Medium findings (solvency after revenue collection and liquidation); two Medium findings (per-leg solvency, utilization); a High and a Low finding (vault equals order book plus withdrawable, per side); a Low finding (redeemable ≤ total collateral); a Low finding (hard caps); an informational finding (a cap bypassed on an alternative fill path); two Low findings (an ordering between two protocol prices broken by rounding).

Prefer exact equality where the code keeps exact books (only `==` caught a Low finding, ETH stuck as excess balance), and add `>=` beside it. Compare ground truth with the code's cache: recompute an aggregate from the individual positions in the spec instead of reading the cached aggregate (a Low finding: incrementally maintained health drifted from the recomputed value).

### Equivalence and differential checks

"The batch call equals the single calls." "The rewrite equals the reference." "The munged code equals the original." "The new entry point equals the old one."

- **Kind.** Relational rule over one snapshot comparing both the revert flags and the storage.
- **Why.** The reference is the specification, so no property has to be invented; comparing revert flags catches inputs one side accepts and the other rejects.
- **Caught.** An informational finding (a batch of `[id, id]` with amounts `[1, 0]` succeeded where the two single calls reverted: `assert batchReverted == (r1 || r2); assert !batchReverted => sBatch == sSingles;`); several informational findings in a program rewrite checked against the legacy program (implication direction chosen by which side may accept more inputs); a Low finding (red-black tree fix-up against the textbook algorithm); a Medium finding (funding accrual against the intended "old rate for the elapsed interval", written against correct behaviour). Verified elsewhere: batched positions against individual positions, assembly against Solidity twins, every CVL summary against its code ([cvl-modeling.md](cvl-modeling.md#verify-every-model)).

### View consistency: preview, max and getters against the real call

"`previewX` equals or bounds what `X` does." "A view that says an action is needed is right." "A getter equals the raw storage it summarises."

- **Kind.** Rule: call the view, then the operation, from the same state; for "view predicts revert", a relational rule in both directions.
- **Why.** Integrators trust views; a view that ignores accrued fees or a cast misleads every caller.
- **Caught.** A Low finding (views ignored accrued fees: compare every view before and after accrual); an informational finding (claim did not pay what the preview said); a Low finding (`checkUpkeep` returned true while `performUpkeep` would revert); a Low and an informational finding (max functions); a Low finding (reformulated as "any amount below the max keeps utilization at most 100%", which exposed an over-estimate); an informational finding (a getter against raw storage in `mathint` exposed unsafe signed casts).

ERC-4626 directions: `previewDeposit <= deposit`, `previewRedeem <= redeem`, `previewMint == mint` or `>=`, `previewWithdraw == withdraw` or `<=` as the standard requires; `maxX` used as input never reverts. Document why a max function is conservative before demanding equality (for example, a `maxBorrow` that may under-estimate).

### Integrity with exact deltas and a frame

"The operation changes the caller's and the target's balances by exactly the amount, and nobody else's."

- **Kind.** Rule per entry point, exact deltas in `mathint`, plus asserts on an arbitrary observer (`other != sender && other != receiver`). One rule with an arbitrary (token, account) observer and a case split gives the effect and the full frame at once.
- **Why.** Exactness catches double counting and unsafe downcasts; the frame catches wrong-owner and wrong-receiver bugs.
- **Caught.** A Medium finding (adding shares did not change the owner's shares by exactly the amount); a Low finding (received amount differed from sent amount: an unsafe downcast); a High finding (repaid total double-counted) and a Medium one (a full repay did not mark the loan paid); a Medium finding (user delta equals total delta, other bucket unchanged); a Medium finding (a stake-token transfer lost the sender's unclaimed rewards: a frame across a transfer); a Medium finding (one operation decreases the sponsor balance by at most the max op cost); a governance bug (index and array of a registry out of sync after unregister).

When exact amounts depend on an external quote, assert "exactly one balance increased" instead.

### Ordering: X must happen before Y

"Interest accrues before any debt field is read or written." "Any PnL increase resets the warmup."

- **Kind.** Parametric rule with a sticky ghost flag set in storage hooks or in a summary of the first step.
- **Why.** Missed updates leave stale indices that every later computation trusts.
- **Caught.** A Low finding (a debt index not updated when only a secondary debt component existed, caught by index monotonicity); a Medium finding (funding profit skipped the warmup reset). Verified elsewhere: "accrual ran first", "only accrual changes revenue and timestamps".

### Queue fairness

"While the queue is non-empty, a direct redeem cannot pay the full amount ahead of queued users."

- **Kind.** Rule.
- **Caught.** A High finding (FIFO broken).

## Elicitation: where properties come from

Use several sources; each one finds properties the others miss.

1. **Threat model, then invariants and attack vectors, then key properties.** List assets, actors and trust levels; state the expected invariants (signed orders execute as signed, no authority or assets left behind after an action, solvency after every action); list the attack vectors and adversarial incentives (griefing, adverse execution within a signed limit, cross-user extraction); give each vector its key properties. Several audits worked in this order. Every finding should then name the property that catches it, or say why formal verification cannot.
2. **Stakeholder × effect.** Classify entry points by effect (token in, token out, mint, burn, slash, admin withdraw) and state, per stakeholder, what may change their balance (for example: contributor, receiver, owner, denied user and yield recipient). Then instantiate each property for every entry point in the matching class.

   | Stakeholder | Typical properties |
   |---|---|
   | Depositor / staker | no dilution; non-zero in gives non-zero out; can always exit; others cannot reduce my redeemable amount |
   | Borrower | healthy stays healthy without price moves; can always repay; cannot be liquidated while healthy |
   | Liquidator | liquidation is profitable at zero bonus up to rounding |
   | Protocol / treasury | fees always assessed; rounding favours the protocol; solvency |
   | Bystander | unaffected by calls that do not name them |
   | Admin | can always pause, remove a market, rescue; cannot exceed documented powers |

3. **Per entry point × generic families.** For every state-changing function generate the cheap mechanical families: integrity (exact deltas), revert conditions (iff or if), third-party frame, one-way additivity; no-op must revert; preview equals actual; round trip; front-running independence; "only X changes Y" membership; fee additivity and positivity; and, on Solana, account-count sanity, key binding and loader type confusion. Templating these found most rounding bugs: about 13 of 20 bugs in one DeFi batch were rounding or truncation, and the generic economic shapes found them, not bespoke properties.
4. **State diagrams.** Turn each documented machine into transition rules and forbidden-state invariants.
5. **Design documents and client property lists.** Copy the client's key properties with their document ids, or a plain-English customer list (for example: interest accrual never reverts, accruing twice is the same as once, debt in two markets at once is impossible, everybody can exit). A customer claim that turns out false is still a result: in one audit the claim that interest accrual never reverts was violated. Map a claim to an existing rule that entails it and report it as "Implied by" that rule rather than duplicating it.
6. **Math-first plans for accounting cores.** Define the aggregate terms, state the identities, then list the lemmas each identity needs and the rule per case.
7. **Goal decomposition plus environment enumeration.** State the physical goal, split it into links, strengthen until inductive, then list external events and prove each link against them.
8. **Findings of previous audits.** Write a regression rule for every earlier finding, including other firms' findings, and re-inject each historical bug as a manual mutant. Write suspected bugs as rules against the intended behaviour; the counterexample is the bug report.
9. **Mutation triples before rules.** For each plausible bug write *Mutation / Vulnerability / Formal property* ("skip the other-market debt check in borrow / a user borrows from both markets / a user never has debt in both markets"), then require every row to be killed. See [spec-validation.md](spec-validation.md).
10. **Reference implementations.** A textbook algorithm, the legacy program for a rewrite, the old entry point for a new one, an exact `mathint` formula for every conversion.
11. **Discovery rules, expected to fail.** "Which methods are privileged" (a second sender cannot succeed from the same storage), "which functions send ETH", never-revert and always-revert, "some method changes a balance". Read the failures to map the revert and privilege surface, then write precise assertions.
12. **Scenario matrices.** Run the same rules over every combination of pluggable implementations (for example entry contract × accounting contract; one Low finding appeared only in some scenarios) and every deployment configuration.
13. **Prioritise.** Write first the parametric "who can change X" rules, approval hygiene, share-price monotonicity, solvency links and exit liveness; then integrity rules. Rank candidate properties by impact before writing CVL, and drop or defer ones whose risk you cannot state.

## Catalogue by protocol type

Properties experts wrote, phrased generically. Kinds: **[inv]** invariant, **[param]** parametric rule, **[rule]** rule, **[rel]** relational (two runs from one snapshot, including equivalence), **[sat]** satisfy, **[live]** must-succeed rule.

### Tokens (ERC-20, ERC-1155, ERC-721, share tokens)

- Total supply equals the sum of balances [inv]; any two or three balances sum to at most the supply [inv].
- Per function: exact deltas [rule]; revert iff payable, zero owner, zero spender, insufficient balance or allowance [rule]; third party unchanged [rule]; one-way additivity [rel].
- Only the owner or an approved spender decreases a balance; a third-party burn consumes allowance [param].
- Only designated functions mint or burn, each with a `satisfy` twin [param, sat]; only multi-transfer changes more than two balances [param].
- Nonce weakly monotone, and each increase is attributed to permit or a meta-transaction [param]; a signature cannot be reused with another nonce or signer [rel].
- Blacklisted or denied party implies revert; denied balances never increase; total supply at most the cap, on every mint path including cross-chain receive [param, inv].
- Batch equals singles, revert flags included; batch balance getter equals the single getter [rel].
- An expired or locked token cannot be transferred [rule]; deprecated functions always revert [rule].
- Role bookkeeping: at least one holder of a required role, kept as an expected-violation informational rule [inv].

### ERC-4626 vaults, yield and tranches

- Share price never decreases [param]; rounding favours the vault against an exact reference [rule].
- Solvency: `totalAssets >= convertToAssets(totalSupply)`, supply zero iff assets zero, tracked balance at most real balance [inv]; ledger equals real balances [inv].
- Preview versus actual in the standard's direction; `maxX` achievable and `X` above max reverts [rule, live].
- Conversion math: zero converts to zero; weak monotonicity; weak additivity; `toShares(toAssets(x)) <= x` [rule].
- Non-zero deposit mints non-zero shares; burn implies payout [rule]; split no better than merged [rel]; deposit then redeem not profitable [rule].
- Only listed methods change total assets, supply or holdings, per direction [param]; approvals cleared for removed targets [inv].
- Others cannot decrease my redeemable amount; nobody can make my withdraw revert [rel].
- Pause: paused implies every user method reverts [param]; paused freezes the values [param].
- Admin repricing neutral (a vesting setter leaves total assets unchanged) [rule]; unvested at most balance [inv].
- Queues and windows: balance at least the sum owed to processed requests [inv]; an eligible claim never reverts and pays exactly the amount owed [live]; FIFO fairness [rule]; window state lattice and monotone window id [inv]; no double claim [rule].
- Tranches: effective NAV sum equals raw NAV sum (losses are transferred, not created); market-state implications [inv].

### Lending, borrowing and liquidations

- Solvency per leg and per token kind (ERC-20 and native) [rule]; supply-side value at most assets after every operation, admin paths included [param].
- Exchange price and interest index never decrease [param]; utilization equals its formula in the code's rounding form [inv].
- Sum of user positions equals raw totals [inv]; sum over registered sub-components equals the core contract's record, with no double registration [inv].
- Healthy stays healthy under fixed prices, health recomputed from positions [inv]; an account whose debt increased or collateral decreased was checked, on that account [param].
- No collateral implies no debt [inv]; debt implies a controller or collateral market is set [inv]; debt in at most one market of a pair [inv].
- Liquidation: only unhealthy positions [rule]; reduces debt and collateral [rule]; health does not worsen [rule]; liquidator profit at zero bonus up to rounding [rule]; slippage bound respected [rule].
- Borrow limit respected across two sequential borrows [rule]; computed repay never exceeds the debt [rule].
- Interest accrual never reverts unexpectedly [live]; accrual is idempotent [rel]; borrow rate monotone in utilization [rel].
- Price ordering invariants between protocol quantities [inv]; collateral bound "redeemable at most total" [inv].
- Anyone may repay or deposit for anyone; a sender with at least another's balance and allowance succeeds where they do [rel].

### AMMs, DEXs and order books

- Pool value per LP share (D over supply, or the invariant over supply) does not decrease except through the documented admin path [param].
- Round trip and swap back-and-forth not profitable [rule]; add-liquidity monotone in the amounts [rel].
- Swap integrity: price moves in the right direction, stops at the amount or the limit [rule]; zero in gives zero out [rule]; output implies input [rule].
- Only the owner changes a position; a position change affects nobody else [param, rule]; only the caller and the hook gain or lose deltas, only in the pool's currencies [rule].
- Lock state: functions that must be unlocked revert when locked, with a `satisfy` for the rest [param, sat]; deltas are zero between transactions [inv].
- Structural: tick and price correlate (strict and relaxed) [inv]; liquidity gross and net equal sums over positions [inv]; aligned ticks only [inv].
- Rewards for LPs: no rewards for a new position or after removal; adding liquidity does not increase rewards [rule] (the other direction was violated).
- Donation does not decrease a position's fees [rel]; the result is independent of hook return data [rel].
- Order books: vault equals order book plus withdrawable, per side [inv]; a matching maker exists implies a match, match implies crossed prices, fully matched iff removed [rule]; consent: any fill-status change requires preapproval or an accepted signature [param]; overfill reverts; filled latch never cleared [param]; fee at most cap and at most proceeds [rule].
- Data structures against a textbook reference [rel].

### Staking, restaking and slashing

- Solvency chain: shares at most virtual assets at most real holdings, plus strengthening invariants, under every instruction and every interference step [inv].
- No dilution: share price never drops [param]; minted shares at most deposited rewards converted [rule].
- Fees: always assessed when configured [rule]; additivity and positivity [rule]; bound enforced on every writer [rule]; fee parameters immutable after creation [rule].
- Capacity respected on every mint path, reward mints included [rule].
- Exact sum of parts for locked or allocated amounts [inv]; the maximum allocatable amount only decreases [param]; no over-slashing (cross-multiplied, plus an "at most one wei" rule) [rule].
- Pending changes take only legal transitions; queues ascending, unique, cleared outside bounds [param, inv].
- Validator or operator status moves only along allowed edges, with timing per epoch [param, rule]; delegation changes only through undelegation [param].
- Withdrawal delay enforced (revert-if before unlock) [rule]; add then remove shares is a no-op [rule]; register then unregister never reverts [live].
- ETH held at least the sum of active bids or liabilities [inv]; rebase independent of donations [rel].
- Epoch freshness: a successful update leaves the pool updated for the current epoch [rule].

### Governance, timelocks and voting

- Only legal state transitions; terminal states stay terminal through every path, emergency included [param].
- One-step progress: once the timelock passed, activating the next state moves the normal state to the expected one, with a `satisfy` in the same rule [rule, sat].
- A scheduled, executable proposal can be executed [live]; can only be called once [rule].
- Changes cannot take effect before their earliest time, and that time is monotone [rule]; a second commit cannot reset or bypass a delay (manual seed).
- Role hierarchy: the owner can do whatever the guardian can [rel]; only the initiator retracts; only admin sets deposits [rule].
- Proposal or ballot id strictly increasing [param]; registry index and array consistent after removal [inv].
- Front-running cannot stop a queue or batch from closing [rel].
- Voting power: global total at least the sum of user weights [param]; larger balance gives at least as much weight [rel].

### Multisig, smart accounts, modules and signatures

- Nonce monotone, +1 per execution, single writer, no wrap-around [param]; execution reverts on empty batch, wrong nonce, expired deadline [rule].
- Atomicity: any failed inner call makes the batch revert [rule].
- Owners and modules: linked list acyclic and consistent, count correct, threshold at most owner count, add/remove/swap change only their target [inv, rule].
- Only `exec*` and setup reach execution; modules added only through the enabling function; the configured guard is called before and after [param, rule].
- Never delegatecall except to the implementation or a known target [param with an opcode hook].
- Signature checks: the composed check equals the split checks [rel]; a valid signature stays valid after any interleaved call [rel]; signer derivation is injective and creation equals prediction [rule].
- Initialization once; owner non-zero; recovery address non-zero [rule, inv].
- Paymasters: ETH at least the sum of user balances [inv]; one app cannot drain another's sponsorship [rel]; one operation costs at most the max op cost [rule].
- ERC-4337: every executed call was validated, with `satisfy` that some execution happens [param, sat].

### Bridges and messaging

- Inbound: success implies not paused, not processed before, processed after, source chain supported, target chain is this chain, token supported, signatures verified for the right message type, right amount after decimal conversion to the decoded recipient [rule].
- Outbound: amount positive, recipient length correct, nonce +1, exactly one event whose fields match the state change [rule].
- Nonce per message type monotone, at most +1; processed flag never unset [param].
- Tokens move iff bridged: only the signed-transfer entry point lowers the vault balance [param]; send burns exactly what it sends [rule].
- Every sent message is deliverable [live]; received amount equals sent amount [rule]; receive does not always revert [sat].
- Rate limits: window sum at most the limit [inv]; the window cannot shrink without time passing [rule]; only init and limit updates change the limit [param].
- Daily and global credit limits [inv] (an acknowledged violation in one audit).
- Gap seen in practice: per-chain specs had no cross-chain consistency property, and an asymmetric blocklist was found manually (a Medium finding). Write the claim that spans both chains, even if only as a manual check.

### Oracles and keepers

- A report or answer is usable at most once [rule]; staleness gates the operation (`stale implies revert`) [rule]; staleness bound below the epoch or veto window [rule].
- A keeper view predicts the action, in both directions [rel]; the action calls exactly the branch the pending flag selects [rule].
- Resolution status monotone along allowed edges; resolved is terminal; finalisation is caller-independent [param, rel].
- A failing external hook never bricks the lifecycle (needs a reverting model in the dispatch list) [rule].
- Modelling note: an oracle summarised as constant within a rule removes intra-transaction price moves from every claim; say so ([cvl-modeling.md](cvl-modeling.md)).

### Rewards, distributors and Merkle claims

- Sum of weekly or per-period rewards equals total deposited [inv]; claimable at most weight × cumulative distributed [inv].
- Cursor or index monotone and bounded; a later claim advances the cursor at least as far [param, rule].
- Disallowed tokens earn nothing [rule]; cannot claim the same pool twice; signed claim replayed reverts [rule].
- Claim pays what the preview says [rule]; transfer does not lose unclaimed rewards [rule].
- Reward processing never reverts for soft-fail paths [live]; total claimed never decreases [param].
- Merkle or proof verification is usually summarised: the report must say that proof validity is assumed, and claim-once must still be proven on the bitmap or claimed flag.

### Insurance, derivatives, perpetuals and prediction markets

- Per asset, the sum over markets of locked plus accrued at most the pool balance [inv]; solvency before and after expiry [inv].
- Lifecycle lemmas: before expiry not separated; triggered or paused iff pending raises; expired triggers cannot raise; no config updates while triggered [inv, rule].
- No-op must revert, fee charged, output implies input, preview equals actual, round-trip matrix, front-run resilience [rule, rel].
- Fee non-increasing in time; fee monotone in amount and base fee [rel].
- Perpetuals: vault at least collateral plus insurance [inv]; aggregates track account deltas [rule]; losses rounded conservatively against a ceil reference [rule]; funding uses the old rate for the elapsed interval [rule]; any PnL increase updates warmup [rule]; mark-to-market equity applies the haircut [rule]; error implies no mutation [rule]; monotone in slot, idempotent settlement, no value creation from two opposite positions [rel].
- Prediction markets: assets at least supply plus worst-case liability over every resolution, encoded as a ghost of the maximum payout [param]; redemption pays at most one unit less than funded, exact when divisible [rule]; combinatorial mint and burn preserve payouts at every complete resolution [rule]; write-once definition storage [rule].

### Stablecoins and CDPs

- Reserves plus total assets at least total supply [inv]; per-asset tracked at most real balance [inv].
- Minted or issued per collateral at most its hard cap [inv].
- Swap module: zero in gives zero out; fee at least zero against a feeless reference conversion; redeem respects min-out and deadline [rule].
- Batch position equals individual position for the same action from the same snapshot [rel] (verified); sum of positions in a batch equals the batch debt [inv].
- Interest accrual never reverts [live].

### Access control, initialization and generic data structures

- Every successful non-view call was permitted by the authority predicate, delegated permissions included [param]; privileged operations: a second sender cannot succeed from the same storage [rel].
- Only the pauser pauses, only the unpauser unpauses; pause always succeeds for the pauser [rule, live].
- Initialization: version moves only from fresh to 1, initialize succeeds at most once, a fresh instance can be initialized [param, sat].
- No untrusted external call while the reentrancy guard is unlocked; every public method reads the guard; the guard is unlocked between transactions [param, inv].
- Enumerable sets, arrays and queues: index and value bijection, no duplicates, slots beyond the length zero, sorted checkpoints, push then pop neutral [inv, rule].

## Anti-patterns in property choice

### Restating the implementation

- An invariant over an implementation detail (`initialized == max`) instead of the behaviour ("cannot re-initialize").
- Reading the code's cached aggregate instead of recomputing ground truth (would have hidden a Low finding).
- A mirror-versus-getter rule where the hook already requires equality, or a post-state assert implied by checked arithmetic: both are tautologies. Move the check to the point where the requirement applies (compare the burn amount with the vested balance before the call).
- Testing a function against its own stub or summary: a borrow-rate monotonicity rule against the default nondeterministic rate stub, a library rule that summarises the library under test, independent NONDETs for preview and actual. Leave the code under test executable.
- An exact formula written in the same rounding as the code proves nothing about rounding. Use a reference in exact arithmetic, or a shape (no-op must revert, monotonicity) that does not depend on the formula.

### Assumptions that exclude the bug region

- Positive supplies assumed in one audit; the next audit found a zero-supply bug.
- A bound checked on one writer only (it hid a Medium finding): enumerate every writer of a constrained field.
- A function-specific `preserved` block (a Medium finding appeared once it was removed); `require msgSender == userA || msgSender == userB` in a preserved block; `require totalBridged == 0` in the step. Keep preserved requires minimal and justified by a rule.
- Filtering the dangerous method: a Low finding lived in an excluded cross-chain receive function. In one lending audit, "no debt in both markets" failed only on admin and arbitrary-call methods, a justified exclusion that must be reported.
- `assume_no_casting_overflow` while silent downcasts were a finding. Run at least one configuration without it.
- Identity-decimal or 18-decimal summaries (would have hidden a Low finding); fixed prices and decimals; fixed oracle at 1. Keep one rule or job with them symbolic.
- Honest inputs only (hid a High finding); trusted hooks (hid another High finding); NONDET hooks with no storage effect, so callback reentrancy is out of scope (one audit recommended a separate hook audit for this reason); a munge that turns DELEGATECALL into a no-op; summarising away the code under audit (`_afterTokenTransfer => CONSTANT` removed the logic behind an earlier-draft finding).
- Parametric scope restricted to the main contract (would have hidden a donation bug).
- Single-call rules where the exploit needs two calls (deposit without transfer then redeem; a High finding on a borrow limit needed a two-call rule).
- Loop bounds that cover two queue entries when the real maximum is 30, or "exactly one borrow" checked with one iteration: report loop bounds per property group.
- A monotone-clock or fresh-price assumption that removes the accrual or clock bug.
- The assumption can itself be the finding: a timestamp bound that a hook needed showed that the code's narrow timestamp type overflows in the future.

See [cvl-modeling.md](cvl-modeling.md) for the soundness label of each summary and [spec-validation.md](spec-validation.md) for the assumption ledger.

### Trusting an admin adversary, or distrusting it everywhere

- Excluding the admin from an "attacker cannot profit" rule is fine; excluding it from state-machine, terminal-state, cap and solvency rules is not, because admin and emergency paths break them.
- Excluding an omnipotent function (an arbitrary-call function that would break most properties) is acceptable only with a stated trust assumption and a separate rule on who can call it.
- Prove role exclusivity and hierarchy instead of assuming roles are distinct.

### Properties that pass when everything reverts

- Success-conditional asserts on a path that always reverts; must-revert rules on a contract that rejects everyone. Add the witness.
- CVL token models that `require` sufficient balance, and math summaries that `require denominator != 0`, prune the revert paths a revert or liveness rule is about. Model reverts as reverts.
- Contradictory requires (`< max` together with `>= max`; contradictory summary branches) and SANITY_FAILED rules reported as Verified. A sanity failure is never a pass. See [spec-validation.md](spec-validation.md#vacuity).
- An invariant whose filter keeps only view functions is unproven, whatever its status says.
- A ghost flag declared with `init_state axiom` is arbitrary at a rule's start: reset it in the rule.
- `satisfy lastReverted` is not access control.
- Error-path rules need the domain widened again; bounds that keep success rules tractable can make the error unreachable.

### Per-function properties where a parametric one is needed

- "Only X changes Y", bounds on a field, approval hygiene and reentrancy are claims about every function: write them parametric. In one series of lending audits, the per-function integrity rules found none of the bugs that the parametric rules found.
- Consolidate per-function "preserves backing" rules into one parametric invariant.
- Conversely, give economic properties (no-op must revert, round trip, liveness) one rule per entry point; a missing entry point is a missing property (a High finding was missed this way).

### English drifting from the CVL

- Template copy-paste: `convertToSharesWeakAdditivity` called `convertToAssets` in three suites, so the shares property was reported but never checked.
- Tautologies such as `assert a1_pre == a1_pre;` in frame rules. Lint for `x == x`.
- A title that over-claims (a "utilization monotonicity" rule that only asserted NAV conservation); "2 wei" in English versus `+10` in CVL; a comment saying "can still be used" over an assert that it reverts; report bound 10^19 versus 10^23 in the spec.
- A free variable read as "for all": "for any other address" constrains one prover-chosen address; a true "no third member" needs a quantifier.
- Unit mismatch (seconds against an epoch index); operator precedence in implications (`A => B && C => D` without parentheses).
- Statuses that disagree between the report and the runs. Generate tables from run results.

## Phrase, name and report a property

**Phrase.** Keep three things together for every property: the user's words, one English sentence that states the formal claim (actors, states, outcome semantics, tolerance), and the rule. Write the English so a reader can find the execution it forbids. Prefer "No user operation lowers the value of a share, except loss application" over "share price is correct". Put the English in the rule's doc comment; audits generated their report tables from tags such as `@title`, `@notice`, `@property`, `@assumption` and `@status`.

**Name.** Name rules so a failure tells the reader what broke:

- `<property>_<function>` for templated families (`noOpMustRevert_redeem`), so the failing rule names the entry point.
- `onlyAllowedMethodsMayChange<X>`, `<fn>Integrity`, `<fn>RevertingConditions`, `<fn>DoesNotAffectThirdParty`, `<fn>IsOneWayAdditive`, `cannotDos_<fn>`, `<x>NeverChanges`, `<x>Liveness`.
- `_strict` and `_margin1` (or the tolerance) for graded variants; `_sanity` for the witness twin; `_base` and `_step` when an invariant is written as two rules.
- Group ids by area or threat (`SOLV-01`, `ACC-03`) and keep the client's ids when they supplied the list.

**Statuses.** Report each property with one of:

| Status | Meaning | Must accompany it |
|---|---|---|
| Verified | Passed for every state and input under the stated assumptions, sanity passed | The assumptions that apply, the run link |
| Violated | A counterexample exists | The finding id, or why it is not a bug (expected behaviour, spec error being fixed) |
| Verified after fix | Violated on the audited revision, passes on the fix | Both runs and the finding id |
| Timeout | No verdict | The run link; never drop it from the report, and never read a timeout on buggy code as a counterexample |
| Not run | Written but not executed, or blocked by a tool error | The reason |

Qualifiers seen in reports map onto these: "acknowledged violation" (strict variant Violated, relaxed variant Verified); "implied by R" (no rule of its own, entailed by Verified rule R); "manually audited" or "tested and manually audited" (not a formal result: say so); "verified on an unreleased prover version" (state it, or leave the rule out). A sanity failure is not Verified.

**Assumptions per property.** List three levels: global (compiler, loop bounds, token model, excluded functions, munging), per module (what is abstracted for that family), and per rule (pinned values, excluded actors, bounded scenes, assumed invariants with the rule that proves each). Label each as proven, over-approximation (may cause spurious counterexamples) or under-approximation (may hide bugs), and state its consequence when you know it ("without this, the prover reports the counterexample described in the fee-rounding finding"). Give every `require` a reason string; useful prefixes are "deployment:", "honest config:", "bounded proof:", "unreachable state, proved by R:". Report every method a parametric rule or invariant excluded and the rule that covers it.

**Link findings and rules both ways.** Each finding names the violated rule ("Violated property: SOLV-01"); each property row names the finding it uncovered. Keep the strict rule that found a bug as a regression rule and re-run it on the fix. When the fix is declined, keep the violation visible: leave the excluding `require` commented out with its reason rather than adding it silently, and add the relaxed variant that quantifies the impact. Before reporting a violation as a bug, check that the deployment allows the counterexample's actors and state; when it does not, the spec needs a justified assumption, and the report should say which. Reporting mechanics, vacuity evidence and the assumption ledger are in [spec-validation.md](spec-validation.md).
