# Solana · CVLR techniques from Certora audits

This reference distils the CVLR work in about ten past Certora audits of Solana programs: lending, staking, trading and token programs. Read [solana.md](solana.md) first for the setup and the commands. Read [property-design.md](property-design.md) for the claim itself. Use this file once you write the rule, its harness and its models.

Macro and API names vary between `cvlr` releases. Check every name against the generated `cvlr.md` and `author.md` for the crate versions in the project before you use it.

## Pick the harness semantics first

A Solana rule observes the instruction in one of three ways. Each is a separate harness. Do not mix them in one rule.

| Claim | Harness | Configuration |
|---|---|---|
| "If the instruction succeeds, then ..." | Call it and `.unwrap()` the result. With panics not asserted, a panic path is pruned. | Default panic handling. Optional `#[cvlr::early_panic]` on the handler prunes error exits faster. |
| "The instruction fails when ..." or "an error leaves state unchanged" | Keep the `Result`. Assert or assume `is_err()`, then assert the frame. | No `early_panic` on the path. It turns error returns into panics, so `is_err()` never holds. |
| "The instruction never panics" | Call it, ignore the result, end with `cvlr_assert!(true)`. | `assert_on_panic: true`. No feature-gated `panic!()` pruning and no `early_panic` in that build. |

Error-path rules need the domain widened again. Bounds that keep success rules tractable, such as u64-sized values in u128 fields, can make the failing inputs unreachable. The error rule then passes vacuously.

Phrase "must always fail" so the prover can slice backwards: `if res.is_ok() { cvlr_assert!(false); }`. One lending audit used this form for liquidation checks.

## The base × property matrix

The mature audits converged on one shape. Write one **base** per instruction (and per branch when needed). A base snapshots a logical pre-state, assumes the property's precondition, calls the instruction, snapshots the post-state and checks the property. Then generate one rule per (property, base) pair. N properties and M instructions give N × M rules from N + M definitions. The same bases also drive the sanity rules and the interference rules.

```rust
#[cvlr::predicate]
fn solvency(ctx: &Ctx) { ctx.vault_balance >= ctx.total_deposits + ctx.reserves; } // each statement is a conjunct

#[inline(always)]
pub fn base_withdraw<Spec: cvlr::spec::CvlrSpec<Context = Ctx>>(spec: Spec) {
    cvlr_global_init!();                         // re-initialise havoced globals and mocks
    let accounts = cvlr_solana::cvlr_deserialize_nondet_accounts();
    let amount: u64 = nondet();                  // create inputs before the pre snapshot
    let pre = Ctx::from((&accounts, amount));    // logical view, NativeInt fields
    spec.assume_requires(&pre);
    processor::process_withdraw(&accounts, amount).unwrap(); // success paths only
    let post = Ctx::from((&accounts, amount));
    clog!(pre, post);
    spec.check_ensures(&post, &pre);
}

cvlr::spec::cvlr_rules! {
    name: "solvency",                            // emits solvency_deposit, solvency_withdraw, ...
    spec: cvlr_invar_spec! { assumption: cvlr::pif!(solvency), invariant: cvlr::pif!(solvency) },
    bases: [ base_deposit, base_withdraw ],
}
```

This composite comes from the most recent specs. Older `cvlr` versions lack `cvlr::spec`. Earlier audits used a hand-written trait instead, with the same effect:

```rust
pub trait CvlrProp: CvlrLog {
    fn new(state: &State) -> Self;
    fn predicate(&self) -> bool { true }
    fn assume_pre(&self) { cvlr_assume!(self.predicate()) }
    fn check_post(&self, _old: &Self) { cvlr_assert!(self.predicate()) }
}
// one macro arm per instruction: #[rule] fn solvency_deposit() { base_deposit::<SolvencyProp>(); }
```

- **Initialisation is the base case.** Its base skips `assume_pre`. List the `initialize_*` bases with the step cases so the invariant is proved inductively.
- **Effects.** When a property relates a state delta to an amount the instruction returns, pass the effects to the check: `check_post(&self, old: &Self, effects: &Effects)`.
- **Composition.** A property may assume another invariant in its pre-state, provided that invariant has its own rule for every instruction. Embed the prerequisite property and chain its `assume_pre`, but assert only the property's own claim. State the dependency in a comment.
- **Rules expected to fail** can stay generated but out of the CI conf. Record each one, with its finding, in the report.
- **Name rules `<property>_<instruction>`.** A failing rule then names the instruction that breaks the property.

## Property shapes that found bugs

- **Exact-delta integrity.** The instruction moves exactly the stated amount, and other users' balances do not change. One audit's mint integrity rule checked five effects in one rule. Another proved a sum fact without ghosts by relating the user's delta to the total's delta: `amount_diff == total_diff`, and the other bucket's diff is 0.
- **Solvency as a chain of small invariants.** One staking audit split solvency into links: `minted_supply <= recorded_supply <= recorded_lamports <= reserve + Σ validators + Σ transient`. Each link is proved under every instruction and under every **interference** step. An interference base havocs what the environment can change: airdropped lamports, reward accrual, a hijacked stake account, a burnt pool token. A link that holds only under the protocol's own instructions is not an invariant of the deployed system.
- **No dilution and share-price monotonicity.** Cross-multiply instead of dividing: `old.total_lamports * new.supply <= old.supply * new.total_lamports`. A const generic can flip the direction for operations meant to lower the price, such as socializing a loss.
- **Rounding direction against an exact reference.** Compute the reference in `NativeInt` with `muldiv`, `muldiv_ceil` or `div_ceil` and compare with the implementation. Put `cvlr_assert!(false)` in the `None` branch of a checked computation. That branch is reachable exactly when an intermediate value overflows although the result fits. This found a Low-severity bug in one audit.
  ```rust
  let r1 = pool.lamports_per_share();
  let r2 = NativeInt::from(pool.total_lamports).div_ceil(pool.share_supply.into());
  cvlr_assume!(NativeInt::from(pool.total_lamports).is_u64());
  cvlr_assert!(r2 < u64::MAX.into());
  if let Some(r1) = r1 { cvlr_assert_eq!(NativeInt::from(r1), r2); } else { cvlr_assert!(false); }
  ```
- **The math-function trio.** For each conversion or fee helper, prove `bound` (result ≤ input where expected), `monotone` (two calls, `x1 <= x2 ⇒ f(x1) <= f(x2)` when both return `Some`) and `integrity` (equal to the `NativeInt` reference). Add fee additivity, `fee(x) + fee(y) >= fee(x + y)`, and fee positivity, `x > 0 && bps > 0 ⇒ fee(x) > 0`.
- **No lost funds.** A non-zero deposit mints a non-zero amount, and a non-zero redemption pays something. A redemption rule of this shape was violated in one audit and became an Informational finding.
- **Health and liquidation.** Lending rules: the loan-to-value ratio stays at or below the unhealthy threshold, no collateral implies no debt, a healthy position cannot be liquidated, and liquidation reduces the ratio and both debt and collateral. Compare numerators rather than floor-divided ratios, and record what the strengthening changes.
- **Gating and staleness.** A stale oracle or clock makes the instruction return `Err`.
- **Account binding.** The passed key equals the stored key, the authority signed, the account has the program as owner and the right length, and a loader rejects an account of another type. Rules of this kind on key checks and account loaders caught type confusion in one audit.
- **State machines and epochs.** Each transition needs its condition: a deactivation rule (cooldown to inactive needs one full epoch) found a High-severity bug. Another audit proved that a successful update leaves `last_update_epoch >= clock.epoch`.
- **Liveness and progress.** State sufficient conditions as assumptions, then assert `result.is_ok()`. One withdrawal rule assumed the ticket is at the head of the queue and enough liquidity is available, then asserted success. A progress rule asserts a strict decrease in the remaining amount.
- **Hyperproperties.** Two executions in one rule: idempotent settlement, monotonicity in the slot, batch versus single instruction.
- **Differential equivalence.** For a rewrite of an existing program, link both implementations into one binary. Copy identical nondet bytes into both account sets and the instruction data. Split by outcome: neither panics; if the reference succeeds then the rewrite succeeds; when both succeed the post-states are equal; if the rewrite fails then the reference fails with the same error; the decoders agree. Pick each implication's direction from which side is meant to accept more inputs. Enumerate every error variant with a macro.
- **Data-structure refinement.** One audit checked each red-black-tree function and fix-up case against the CLRS algorithm on a small window of nodes. Untouched subtrees had nondet children and colours, and the window was anchored at a fixed depth. The code that used the tree was then proved against a mock tree, separately.

Elicit properties per stakeholder (staker, vault operator, slasher, protocol) and per instruction effect (token in, token out, mint, burn). Then add the cheap mechanical families: account-count sanity per instruction, pubkey binding, loader type confusion, fee additivity and positivity.

## Harness construction

- **Through the production entry point when the claim is about accounts.** Build the Anchor accounts struct and `Context` from nondet `AccountInfo`s, as one audit did with a `from_infos` constructor per accounts struct and a macro that builds the `Context`. Calling an internal operation on havoced structs, as another audit did, is much cheaper but skips deserialisation, signer, owner, PDA and alias checks. That is acceptable only for accounting claims, and the report must say so.
- **Typed nondet accounts.** Assume the owner matches the account type and the account is not an empty system account. Bundle an instruction's arguments in a `Params` struct with `impl Nondet`, so one `nondet()` builds them all.
- **Nondet inputs before the pre snapshot.** Create the oracle price, slot and amount before the pre-state view so the predicates can mention them.
- **Logical views.** Map each concrete struct to a small `#[derive(CvlrLog, Nondet, Clone, Copy, PartialEq)]` view with `NativeInt` amounts. A pubkey can be four `u64` words. Comparisons become one `==`, range assumptions live in one place, and counterexamples are readable. Implement `CvlrLog` by hand for large structs and log only the fields that matter.
- **Pin roles and branches.** Constrain which account plays which role (`cvlr_assume!(*source_stake.key == VALIDATOR_STAKE_KEY)`) and which branch runs. Mocks of PDA derivation that return fixed constants make this possible.
- **Tie sysvars together.** Assume `Clock::get()` agrees with the clock account passed in, and the same for `Rent`. Pin a float parameter such as the rent exemption threshold by its IEEE bits.
- **Restrict enums deliberately.** A custom `Nondet` for an enum dispatches on `nondet::<u8>()`. Restricting the variants in a base is a narrowing assumption; record it.
- **Derive configuration assumptions from code.** One audit's `cvlr_assume_config_ok!` mirrored the setter's `validate_config`. An invented bound hides the configurations the setter allows.
- **Box accounts stored in heap collections** (`Box::new(account.clone())`). Pass an empty iterator instead of nondet accounts the code does not need. In one audit, nondet accounts that the code never read made the prover build full structs and time out.

## Arithmetic in specs

- Do spec arithmetic in `cvlr::mathint::NativeInt`. The audits that did passed `-solanaTACMathInt true`. Lift machine values with `NativeInt::from(x)` and guard them with `.is_u64()`.
- Cross-multiply instead of dividing. Floor-divided ratios in a property produce rounding-noise counterexamples.
- Never form a negative `NativeInt`. Write `post_x + pre_y == pre_x + post_y`, and split signed quantities into positive and negative parts. One audit found that negative values wrap under bit-vector arithmetic. Use the signed API (`sext`, `sge`, `slt`, `mask`) with `-solanaTACSignedArithmetic true` when signed comparisons are unavoidable.
- **Checked assumption, saturating assertion.** Assume the pre-state invariant with checked arithmetic, so unrepresentable states are excluded. Assert it with saturating arithmetic, so an overflow in the code cannot satisfy the equality by wrapping.
- An arithmetic model that saturates near `2^128` makes most properties fail. One audit bounded wide fields to 64 bits for its main rules, and proved the model equal to native Rust semantics in a separate rule.

## Models, mocks and summaries

Every model is an assumption until a rule checks it. The audits validated their models with equivalence rules, summary-verification rules, write-then-read probes and per-model sanity rules.

- **Feature-gated substitution.** Gate the production item with `#[cfg(not(feature = "certora"))]` and provide the model under `#[cfg(feature = "certora")]`:
  - A trait with the same method name, imported under the feature, shadows the inherent method without changing call sites. The inherent method must be compiled out: an inherent method silently wins over a trait method, and the mock is then dead code.
  - `#[cfg_attr(feature = "certora", cvlr::mock_fn(with = path::to::mock, when = "certora-x"))]` swaps a free function, optionally per feature.
  - `#[cfg_attr(feature = "certora", path = "../certora/mocks/fraction.rs")] mod fraction;` swaps a whole module, such as a fixed-point type.
- **Verified summaries.** A summary asserts the caller's obligations, returns nondet outputs and assumes its guarantees. A separate rule runs the real function on the same inputs and asserts those guarantees.
  ```rust
  fn f_summary(x: T) -> U { cvlr_assert!(pre(x)); let y: U = nondet(); cvlr_assume!(post(x, y)); y }
  #[rule] fn verify_f_summary() { let x: T = nondet(); cvlr_assume!(pre(x)); let y = real_f(x); cvlr_assert!(post(x, y)); }
  ```
  One audit chained a partial summary (a copy of the code with unreachable errors replaced by `panic!()` and intermediate asserts) and a full summary (nondet amounts constrained by the key inequality). Each had its own verification rule.
- **Lemmas.** Prove an arithmetic fact once with `CvlrLemma::verify()` in its own rule, then inject it into a larger rule with `.apply()`. This was one audit's main lever against nonlinear timeouts.
- **No-op abstractions need a companion rule.** One audit replaced an account-update helper with `Ok(())` in most rules. Callers then assumed the post-state shape the real function establishes, and a separate rule, compiled without the mock, proved the real function establishes it.
- **CPI models.** Use the model crates (`cvlr_spl_token` for transfer, mint, burn and supply; `cvlr_solana_stake` for the stake program) rather than stubs. A stubbed CPI that moves nothing cannot support a conservation claim. One audit re-implemented a CPI target locally with prices fixed at 1.
- **PDA models.** Authority PDAs can return a nondet pubkey. Validator PDAs can return fixed constants so a rule can pin roles. One audit modelled `find_program_address` as a nondet key and account creation as a no-op, and stated both.
- **Serialization.** One audit replaced Borsh (de)serialization of its large state with one havoced global object read and written by hand-written impls. It allows one pool account per rule; say so.
- **Bounded storage that fails loudly.** In one audit, the account table mock tracked two indices and asserted false on any other. That bounds the state and proves account isolation for free, because touching an untracked account fails the rule. Another audit's validator-list mock handled at most two validators.
- **Narrow number types for the bulk of the rules.** One audit swapped its 128-bit fixed-point type for a 64-bit one behind a feature, another noted in comments that `u128` timed out where `u64` was fast, and both fixed prices, decimals and rate-model constants in hard rules. Check each narrowed model against production with an equivalence or upper-bound rule, and list it under assumptions.
- **Ghost state without a ghost API.** One audit kept a sum-of-deposits counter in a padding field of the zero-copy account, updated by certora-only code in production. Another added scalar sum fields to its top-level state struct instead of summing over tree nodes.
- **Stub only what the rule does not test.** A rule about `get_borrow_rate` is vacuous against the default nondet stub of `get_borrow_rate`. One audit needed a feature that restored the production `get_borrow_rate` for its monotonicity rule. Check which mocks each conf activates.

## Tractability

The remaining timeouts in these audits were all monolithic functions. Split before you tune.

1. **Split by instruction, branch and phase.** One base per instruction and sign of the amount, per aliasing case (self-transfer), per account shape, per liquidation reason, and per fix-up case. One audit refactored its trade instruction into four phases joined by a context struct. A phase harness rebuilt a nondet context constrained to be consistent with the accounts.
2. **Bound the world.** One or two users, validators or traders; one order; `MAX_ACCOUNTS = 4` under the feature instead of 4096; shrunk fixed arrays (`NUM_BORROWS` 5 → 2). Use constant pubkeys instead of 96 free bytes. Extend the list of bounded fields whenever a counterexample shows an out-of-range value.
3. **Remove loops rather than bounding them.** Extract the loop body into a function, verify it alone with `loop_iter` 2, then summarize it. Unroll small fixed loops by hand. One audit turned recursive fix-ups into functions that return the next node to fix and needed no loop flags. Another unrolled `len == 1` and asserted false beyond the modelled range, so an out-of-range execution fails instead of passing.
4. **Keep pointer analysis precise.**
   - Access global slots through per-slot `#[inline(never)]` accessors at constant addresses. A slot chosen by a symbolic index compiles to address arithmetic the analysis cannot split.
   - Use fixed arrays instead of `Vec` in account structs under the feature.
   - Turn `msg!`, `format!` and logging into no-ops or `clog!`. Strings inflate the program.
   - Box large account arrays and raise `-solanaStackSize` or `-solanaHeapSize` when large structs live on the stack or heap.
5. **Assume freshness to remove accrual** when the claim is not about accrual (`Clock == last_update`, zero slots elapsed). Record it.
6. **Guide the solver.** Feature-gated intermediate `cvlr_assert!`s, checked one at a time with `multi_assert_check`, and lemma `.apply()` calls give it the facts it needs.
7. **Then tune.** Nonlinear rules used `-smt_useNIA true -smt_useLIA false` with `-backendStrategy singleRace`, or a portfolio of z3 seeds (`-solvers [z3:def{randomSeed=5},z3:def{randomSeed=7},...]`), plus `-splitParallel true -dontStopAtFirstSplitTimeout true`. Several audits ran many small rules with `-split false` and a short `smt_timeout` instead. Record why each flag is present in a conf comment.

## Configuration patterns

- **Layered confs.** A shared `base.conf` carries the build and prover settings. Each family conf sets `override_base_config`, `msg`, its `rule` list and its `cargo_features`. One conf then corresponds to one mock configuration.
- **`cargo_features` per conf** select the abstractions for that family (`certora-mock-margin`, `certora-liquidation-full-summary`, `certora-extra-asserts`). Gate rule modules the same way so a build includes only the rules it runs.
- **`solana_inlining` and `solana_summaries`** point to the generated inlining and points-to summary lists. Add a project entry only for a concrete need, such as `Rc::drop_slow` for SPL `AccountInfo`.
- **`assert_on_panic: true`** only in panic-freedom confs.
- **`rule_sanity: "basic"`** in every conf. Recent CLIs also add a `rule_not_vacuous_cvlr` child to each rule.
- **`loop_iter`** 1 to 3, with `optimistic_loop` off unless an unwinding bound is justified and reported.
- Flags seen in the audits, with their observed purpose. Prefer the defaults of the pinned tooling and add a flag only for a diagnosed problem:

| Flag | Observed purpose |
|---|---|
| `-solanaTACMathInt true` | `NativeInt` arithmetic in specs |
| `-solanaTACSignedArithmetic true` | signed `NativeInt` comparisons |
| `-solanaStackSize 8192`, `-solanaHeapSize 32768` | large processors and havoced structs |
| `-solanaTACOptimize 2`, `-solanaRemoveCFGDiamonds true`, `-solanaSlicerIter 6`, `-solanaSkipCallRegInst true` | front-end simplification and slicing |
| `-solanaOptimisticJoin/Overlaps/MemcpyPromotion/Memcmp/NoMemmove true` | optimistic memory assumptions; list them under assumptions |
| `-solanaTACAccountWrites true` | `CVT_is_account_written`, to model the runtime's "written implies owned" check |
| `-solanaCpiAnalysis false` | noted in one conf as increasing verification time |
| `-unsatCoresForAllAsserts true` | unsat cores, to see which assumptions a proof used |
| `-smt_useNIA true -smt_useLIA false -backendStrategy singleRace`, `-solvers [...]` | nonlinear arithmetic |
| `-split false` | many fast rules instead of deep splitting |

## Validation before you report

- **Read `SANITY_FAILED`.** One report listed three invariant rules on an account-closing instruction as verified, but their sanity children failed: the post-state view unwrapped a load of the closed account, so no path reached the assertion. A rule in another audit assumed both `< max` and `>= max`.
- **Per-base sanity rules.** Run a `cvlr_satisfy!(true)` property through every base. An instruction whose sanity rule fails has no reachable success path under the harness, and every property on it is vacuous.
- **Self-test each model.** Sanity after each modelled operation, a functional check of the model, and a deliberately failing probe: write 42, assert 43, and expect a counterexample.
- **Assumptions must not exclude the bug region.** One audit assumed both token supplies were positive; a later audit of the same code found a zero-supply bug. Another field had a bound checked on initialization but not on update. Check every instruction that writes a field you constrain.
- **Report what was changed.** List each munging edit, feature-gated substitution, bound and flag beside the verdicts it affects. Link violated rules to findings with before-fix and after-fix runs. Report a timed-out rule as a timeout, not by leaving it out.
