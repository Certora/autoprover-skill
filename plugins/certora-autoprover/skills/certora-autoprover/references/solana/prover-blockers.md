# Prover blockers: errors, wrong values and their workarounds

A rule can stop before its property is checked: the prover refuses it with an error, the job
gives no verdict, or a counterexample shows values the program cannot produce. This file lists the
blockers seen most often on Solana programs, how to recognise each one, why it happens, what removes
it, and what the workaround costs. Match the error code, the message or the symptom here before
you improvise. Each entry is one of three kinds:

- **exact**: the workaround changes how the program or the rule is written, not what it computes;
  a verdict means what it meant before;
- **over-approximation**: the workaround admits more behaviours than the program has; a VERIFIED
  rule still holds for the program, but says nothing about the part replaced, and the rule's
  commentary says which part;
- **no workaround**: record the property as a `prover limitation`, quoting the message and the
  job.

The reference text `setup` writes covers the ground AutoProver's own author shares, and this file
does not repeat it. `reference/recipes/index.md` lists the recipes by trigger, and `wait` names the
ones a result matches: K10 for `[3308]` and `[3006]` (the error enum's `name()`, `Vec` growth,
constant tables, CPI builders), K11 for a job with no verdicts, K16 for `[3001]` and `ruint`, K18 for
`[6001]`, K19 for `[6000]`, `[6002]` and `[6003]`, K20 for `[3003]` and byte comparisons, K21 for a
recursive function and `Recursion bound reached`. `reference/cvlr.md` has
reachability probes, the forked Anchor's panicking `require!`, the rule shapes that keep verdicts
honest, `NativeInt` as a 256-bit value, and the counterexample values the prover's encoding produces
(bitwise imprecision, narrow fields, byte order). What is here is what only you can do: patched
dependencies, build settings, and the blockers no recipe covers yet.

## Patching a dependency

Several recipes below change a dependency's source, by the same mechanics as a dependency move
(`dependency-moves.md`). Unlike a move that clears a refusal of `setup`, these patches are
made during Phase 6 without asking the user: the run does not stop for approval. Make one at a
barrier, since the workspace `Cargo.toml` is shared by every component, and record it in
`certora/analysis/dependency_moves.json` with the function changed and why the change keeps the
behaviour. The mechanics:

1. Copy the crate at the exact version `Cargo.lock` names into the workspace, for example
   `certora-patches/<crate>-<version>/`. A registry crate is under `~/.cargo/registry/src/`; a git
   dependency, Certora's Anchor fork included, is under `~/.cargo/git/checkouts/`, at the commit
   the lock names.
2. Make only the change the recipe names.
3. Redirect the crate to the copy: `[patch.crates-io] <crate> = { path = "certora-patches/<crate>-<version>" }`
   in the workspace `Cargo.toml`. For a crate `setup` already patches to a fork (`anchor-lang`,
   `anchor-spl`, `anchor-lang-error`), change that entry's `git` and `branch` to the `path` of the
   copy, and check after every later `setup` run that it still points there. Leave
   `anchor-lang/certora` in the program's `certora` feature: the copy declares it too.
4. Add `certora-patches` to `[workspace] exclude`. Without it, a copied crate that inherits from its
   own workspace (`version.workspace = true`) becomes a member of the program's workspace and fails
   to load.
5. Run `certora-cvlr check` and confirm the build uses the copy.

A `[patch]` applies to every build of the workspace, like the forks `setup` patches in; say in the
report that the verdicts are about the build with the patched crate. A patched
crate is compiled into every component's build, so it is a barrier change, like an edit to the
program's source: a generator that needs one writes a request, the orchestrator applies it at the
barrier, and every component's full `prove` runs again. Before you rely on a change that re-encodes
data (an instruction encoder, a numeric model), compare it with the original crate on many random
inputs in a small host test.

## Anchor accounts and `init`

The generated `<Ctx as Accounts>::try_accounts` of an accounts struct is where most whole-struct
rules (recipe K14) stop. Two changes to the code generator of Certora's Anchor fork, made in a
patched copy (*Patching a dependency*), remove the main causes. No published branch of the fork
fails fast, so the first change is always a patch; the `HashSet` is generated only from Anchor 1.x
(below).

### `try_accounts` times out: fail-fast constraints

- **Recognise:** a rule that calls `try_accounts(..).unwrap()` comes back TIMEOUT or halts the job,
  and the statistics put the branching in `InterfaceAccount::try_from`,
  `TokenAccount::try_deserialize_unchecked`, `Mint::try_deserialize_unchecked` or the struct's own
  `try_accounts`.
- **Cause:** every failed constraint builds an Anchor `Error` (the account name, the compared keys)
  and returns it through every later field to the rule's `.unwrap()`. With several token accounts,
  that `Err` plumbing, not the checks, is what the solver cannot finish.
- **Recipe:** in the patched copy of the fork, in `lang/syn/src/codegen/accounts/`:
  - in `constraints.rs`, make every check that fails a constraint panic where it detects the
    failure: each generated `return Err(...)`, and the error value `generate_custom_error`
    produces, becomes `::core::panic!()`;
  - in `try_accounts.rs`, make a field's own failure panic: the field's
    `try_accounts(..).map_err(|e| e.with_account_name(..))?` becomes
    `.unwrap_or_else(|_| ::core::panic!())`.

  Then state the property success-implies, one rule per struct, with the account data lengths
  pinned to the sizes the program uses.
- **Also shrinks the frame behind `[6002]`** (recipe K19): no `Error` value is built or carried, so
  the frame of `try_accounts` shrinks. Rebuild and check that the build log no longer prints
  "overwrites values in the frame" on a `try_accounts` symbol. On a current Prover `[6002]` is a
  warning and the rules are still checked, so this matters when K19 says the frame broke a rule.
- **Soundness:** exact for success-implies rules: the accepted inputs are the same, and `.unwrap()`
  already discarded every `Err` path. On chain a panic and an `Err` both abort the instruction. A
  rule of the form "this input is rejected, `is_err()`" loses every path and is vacuous; restate it
  success-implies.

### The duplicate-mutable-account check

- **Recognise:** a `try_accounts` rule stops on `Unwinding condition in a loop` in a set-bit loop
  (`x & (x - 1)`, `0x8080...` masks, often with "Imprecision detected: BWAnd"), or times out with
  an enormous path count, and the external functions include `core::hash::BuildHasher::hash_one` or
  `drop_in_place<std::collections::hash::set::HashSet<..>>`.
- **Cause:** from Anchor 1.0 (the fork's `certora-v1.0.0` branch and later; none of the 0.x
  branches), Anchor generates a `std::collections::HashSet` of the keys of every mutable
  `Account`, `LazyAccount`, `InterfaceAccount` and `Migration` field, leaving out `dup` and init-only
  fields. Any nested composite field brings the set in, even when no field qualifies. The hash stays
  external, so the probe loop inlined into `try_accounts` runs over unconstrained bits, and no
  `--loop-iter` finishes it.
- **Recipe:** in the same patched copy, in `try_accounts.rs`, `generate_duplicate_mutable_checks`:
  replace the set with comparisons of each mutable key with every earlier one, failing on the first
  equal pair with the same error and the later field's name (a panic under fail-fast). Keys of a
  nested struct (`duplicate_mutable_account_keys()`) are checked by a scan over the keys seen so
  far. The comparisons are unrolled when the macro expands: no loop, no hash. Do not raise
  `--loop-iter` and do not summarize: the code is inlined into `try_accounts`.
- **Soundness:** exact: `insert` returns false exactly when an equal key was inserted before.
  Properties that rely on the check ("a destination is never the source vault") become checkable.
  Whole-struct rules over such a struct also need fail-fast to finish.

### Framework functions left external

- **Recognise:** the functions `wait` lists as treated as external include
  `CheckOwner::check_owner`, `AccountsExit::exit`, `AccountsClose::close`, `reload`, or the
  `Box<T>`/`Option<T>` impls of `try_accounts` (spelled
  `anchor_lang::accounts::boxed::<impl anchor_lang::Accounts<B> for alloc::boxed::Box<T>>::try_accounts`).
  The starting configuration now analyses `Interface<T>::try_from` with `CheckId::check_id`,
  `InterfaceAccount<T>::try_from_unchecked`, `SystemAccount::try_from`,
  `AccountLoader<T>::load_init` and `anchor_lang::common::close`; one of those still listed has a
  symbol the configuration's patterns miss, which is worth recording with the job.
- **Cause:** the starting configuration leaves most of `anchor_lang` unanalysed; these are outside
  its list of exceptions, and `prove` takes no inlining directives from you. An external function
  may write anything its pointer arguments reach: the check it makes is not analysed, the `Result`
  it returns through memory is arbitrary, and so is what it reaches (`exit` leaves the account data
  arbitrary).
- **Recipe:** none from the rule side. In the commentary of every rule whose external list names
  one, say which check was not analysed: an `InterfaceAccount` owner check, a close, a boxed
  field's constraints. For a whole-struct rule over a struct whose boxed `InterfaceAccount`
  fields are external, do not try to make the wrapper analysed (for example with `#[inline(always)]`
  on the fork's `Box<T>`/`Option<T>` impls in a patched copy). Measured: with it analysed, the
  struct had no accepted path, and every rule over it was vacuous. Skip the whole-struct rule, citing the job.
  Checking each account through its own `try_from` and asserting the struct's constraints on the
  fields is the route left; it is untested.

### The system-program instruction encoder

- **Recognise:** `Unwinding condition in a loop` inside `solana_system_interface::instruction::*` or
  `solana_program::system_instruction::*` → `Instruction::new_with_bincode`.
- **Cause:** bincode writes the 32-byte owner or address one byte at a time: a 32-iteration loop that
  no input bounds and `--loop-iter` 2 does not finish. The prover does not execute the CPI; only the
  encoding is in the way.
- **When the call path goes through `anchor_lang::system_program::{create_account, allocate, assign,
  transfer}`**, from an `#[account(init ...)]` or a call to the helper: the fork's model of these
  helpers is off. With it on, they change the accounts directly and encode nothing (recipe K13).
  Check that the `certora` feature of the program's `Cargo.toml` lists `anchor-lang/certora`. If it
  does not, follow *After an update of AutoProver* in `flow.md`, Phase 3.
- **Otherwise the program builds the instruction itself** (`system_instruction::transfer` passed to
  `invoke`), or uses a helper the fork does not model (the `*_with_seed` and nonce ones). Find the
  crate that encodes the instruction from the error's call path and `Cargo.lock`: it depends on the
  `solana-program` version, not on Anchor's. From `solana-program` 2.2 on,
  `solana_program::system_instruction` re-exports `solana-system-interface`, so patch that; before
  2.2, patch the `system_instruction` module of `solana-program` itself. In each function the
  program calls, build the instruction data as a byte array, the bytes bincode produces: the
  variant index as a little-endian `u32` (0 create, 1 assign, 2 transfer, 8 allocate), then the
  `u64` fields little-endian, then the address's 32 bytes. For any other instruction, follow the
  variant's index and field order in `SystemInstruction`; a seed is its length as a `u64`, then its
  bytes, so that data is not fixed-size. Build the instruction with
  `Instruction::new_with_bytes` and the same account metas. Compare it with bincode in a host test.
  No rule change, no `--loop-iter` change. A loop that remains is the handler's own (recipe K4, or
  *Loops in log lines* below).
- **Soundness of the patch:** exact: the same instruction data. The effect of a CPI the program
  issues itself is not modelled either way.

### "Cannot overflow" before the rule's own assertion

- **Recognise:** a rule stops on `Cannot overflow: inferred pointer`, `Cannot overflow: computing TAC
  map index` or `Cannot overflow: Flipped sign`, often in `try_from`, `try_deserialize`, a token
  unpack, or Anchor's `init`.
- **Cause:** a check the prover adds on pointer arithmetic. The operand is usually a stack word the
  path never wrote, which the encoding leaves without a 64-bit bound, so no bound on account values
  reaches it. That is why recipe K5's bound does not remove it when it comes back with the bound in
  place.
- **Recipe:** none that `prove` exposes. Do not add bounds on account values for this stop. Try K5's
  other move once, stating the property against a function below the handler (K7); otherwise record
  the property as a `prover limitation`, quoting the message and the job.

### Building without tail merging (recipe K11's `processArgument` error)

- **Recognise:** the job ends with no verdicts and an internal error `processArgument is accessing
  stack at a non-constant offset [a, b]` (two or more offsets), typically on rules that build
  `Account<T>` of a borsh account type with several `Option` or enum fields.
- **Cause:** a summarized callee (usually `alloc::fmt::format::format_inner`, which writes the
  `String` it returns through `r1`) is reached from one call instruction with two different stack
  destinations, because LLVM tail-merged two `format!` error paths. The analysis needs one constant
  stack offset for every summarized write.
- **Recipe:** K11 explains the error. Build without tail merging: add to the project's
  `.cargo/config.toml`, under the target triple your platform tools build for
  (`sbpf-solana-solana` on v1.53, `sbf-solana-solana` on tools up to 1.41):

  ```toml
  [target.sbpf-solana-solana]
  rustflags = ["-C", "llvm-args=-enable-tail-merge=false"]
  ```

  The flag has to reach both the build `prove` runs and the prover's rerun of it, which gets only
  the toolchain's environment, so `RUSTFLAGS` in your shell does not work, and `[build] rustflags`
  is ignored because `cargo certora-sbf` sets `CARGO_TARGET_<TRIPLE>_RUSTFLAGS` itself. The
  `[target.<triple>]` table above does reach `rustc`, beside `cargo certora-sbf`'s own flags, and
  the prover's rerun reads the same file. Check that it applies: `CARGO_TERM_VERBOSE=true cargo
  certora-sbf ...` prints the `rustc` command line, which should carry `-enable-tail-merge=false`.

  It applies to every SBF build of the workspace: make it at a barrier, record it in
  `certora/analysis/source_edits.json`, and say in the report that the verdicts are about that
  build. The code of the whole program changes, so re-run every
  component's full `prove`. `-simplifycfg-sink-common=false` alone does not remove it. Do not
  summarize the deserialiser: it returns a `Result`.
- **Soundness:** exact: an optimisation setting; distinct call sites stay distinct.

## Values the program cannot produce

These come back as VIOLATED with a counterexample, or worse as VERIFIED, rather than as an error.
Before you call a counterexample a finding, check that the program can produce its values.

### An `Err` that reads back as `Ok`

- **Recognise:** an `is_ok()` or "never returns `Err`" rule VERIFIED on inputs where the code returns
  `Err`, or a counterexample that goes on past an `unwrap()` with values that contradict the code.
- **Cause:** one of two. The `Err` path is pruned, because a narrow steering field is misread
  (*Values the program cannot produce* in `reference/cvlr.md`). Or an external conversion that should build the `Err` is not analysed, so the
  `Result`'s tag is arbitrary; the external functions then include a `From<..> for
  anchor_lang::error::Error` conversion. Error formatting alone (`Display::fmt`,
  `alloc::fmt::format`) does not cause it.
- **Recipe:**
  1. Add a reachability probe on an input where the code returns `Err`:
     `cvlr_satisfy!(r.is_err())`. If it is not reached, the `Err` path is pruned: make the steering
     fields per-rule constants and rerun.
  2. If the probe is reached but an `Err` input still comes back `Ok`, restrict the rule to the
     domain where the conversion succeeds (`cvlr_assume!(amount <= i64::MAX as u64)` before a
     `try_into::<i64>()`). That is exact for properties about the success case.
  3. If the `Err` condition is not an input bound, record the property as a `prover limitation`,
     quoting the counterexample's inputs.
- **Soundness:** probes and constants are exact; the domain restriction is exact for success-case
  properties.

### Calls through a trait object

- **Recognise:** the handler calls through a `Box<dyn Trait>` on the rule's path, and the rule is
  SANITY_FAILED, or what the callee computes is arbitrary, or a check behind the trait object never
  fails.
- **Cause:** AutoProver passes `-solanaSkipCallRegInst true`, so the prover skips indirect calls
  (its own default is error `[7001]`): the callee never runs and writes nothing, including a
  `Result` it returns through memory.
- **Recipe:** under `cfg(feature = "certora")`, replace the dynamic dispatch with static dispatch: the
  function that builds the `Box<dyn Trait>` from a mode or tag becomes a `match` on the same value
  that calls the concrete type's method directly. Re-run every rule whose path crosses it: a rule
  that verified only because the call was skipped can change its verdict or time out.
- **Soundness:** exact.

### A slice after a sort

- **Recognise:** a rule that reads a slice after the program sorts it (`sort`, `sort_unstable`,
  `sort_by_key`) fails with the slice's contents arbitrary, and the external functions include
  `driftsort_main` or `ipnsort`.
- **Cause:** the starting configuration inlines the insertion sort the standard library uses for a
  slice of up to 20 elements, a loop of about the slice's length under `--loop-iter`, and leaves
  the sorts of longer slices external, so they havoc the slice. Whether an inlined sort's order is
  checked depends on the key: it is for a `Pubkey`, and for a `[u8; N]` whose length is a multiple
  of 8 up to 32, but not for a `&[u8]` or a `[u8; N]` of another length (recipe K20). A rule that
  asserts the order the sort produced can time out even on two keys, so give it a rule of its own.
- **Recipe:** bound the slice's length to 20 or fewer where the property allows it, and raise
  `--loop-iter` to cover it; otherwise state the property against a function below the sort (K7),
  from a slice already sorted, or record on the property that its rules do not check the sort.
- **Soundness:** the length bound is a precondition on every verdict it reaches; the descent leaves
  the sort itself unchecked, and the commentary says so.

### Writable globals start arbitrary

- **Recognise:** a rule depends on a `static mut` (a stand-in switch "off by default", a counter), and
  a counterexample shows it in a state the code never sets.
- **Cause:** the prover starts a writable global at an arbitrary value, not at its initial value,
  unless the code reads it in a way the prover recognises.
- **Recipe:** a rule that needs the global in a given state writes it before the call. A stand-in
  switch is better gated at compile time (recipe K10).

## Memory and parsing limits

### Too many commands after a long loop

- **Recognise:** the rule is refused for having too many commands or basic blocks (the limits are
  1,000,000 commands and 100,000 blocks), and the property makes a loop run past a capacity or a long
  counter (a ring of events filled from empty, many elapsed epochs), at a `--loop-iter` in the tens.
  It can also follow a `[6001]` that `--heap-size` removed.
- **Cause:** a long trace from the initial state, unrolled.
- **Recipe:** state the rule from a pre-state already at the boundary, and take one step: for a ring,
  a counter at or above the capacity; for time, any last update and one period later; other loops at
  zero trip count where the property allows it. Add a `cvlr_satisfy!` that the boundary event (the
  eviction, the wrap) happens. If the claim needs reachable states only, assume the invariants that
  describe them.
- **Soundness:** the pre-state is wider than what instructions reach: exact for "for all" claims; a
  claim false only on unreachable states needs the invariants.

### Token-2022 mint parsing

- **Recognise:** `Unwinding condition in a loop` inside `InterfaceAccount<Mint>::try_from` or
  `StateWithExtensions::unpack` (`type_and_tlv_indices`); or, at `--loop-iter` 84 and above, a rule
  refused for too many basic blocks.
- **Cause:** the 83 bytes between a mint's 82 and a token account's 165 must be zero, and the check is
  a byte loop. `--loop-iter` is one bound for every loop of the rule, so the 84 it needs unrolls all
  of them 84 times.
- **Recipe:**
  1. Patch the crate that holds `type_and_tlv_indices` (`spl-token-2022-interface`, or
     `spl-token-2022` in older releases): replace the padding check (`iter().any(|&b| b != 0)`, or a
     compare with `vec![0; n]`) with straight-line one-byte `read_volatile` loads, each returning
     "non-zero" early, written out by a macro. Volatile, so LLVM neither re-rolls nor merges them.
  2. In the same copy, create the `Vec` that `get_tlv_data_info` pushes into with
     `Vec::with_capacity(<more than the number of extension types>)` (the `Vec`-growth shape of
     `[3308]` in recipe K10).
  3. Make the rule's own account builders loop-free: `d[a..b].fill(0)`, not a byte loop; nondet data
     written without a loop. An unwinding failure just after the account builder is the rule's own
     loop.
  4. `--loop-iter` to the number of extension entries plus 2 (3 for one extension).
- **Soundness:** exact: the same bytes, the same results.
- **Left open:** after the patch, a claim that a valid mint with extensions is admitted can still get
  a spurious `Err` from a later check. Refusal claims, and the decoded list of extensions, are
  decided. Give every admission claim a reachability probe; when it fails, record the property as a
  `prover limitation`, citing the probe.

### Loops in log lines

- **Recognise:** `Unwinding condition in a loop` whose loop is an iterator or `collect` feeding `msg!`
  or `format!` (a list of names, a `{:?}` of a computed `Vec`), often with a constant trip count
  above `--loop-iter` (an enum's variant count, a fixed array).
- **Cause:** `msg!` evaluates its arguments before it formats them; the formatting itself does not
  loop in the rule.
- **Recipe:** patch `solana-msg` (on older Solana, `solana-program`'s `msg!`): in the arm of `msg!`
  that formats its arguments, add a `#[cfg(feature = "certora")]` branch that only type-checks them
  inside a closure that is never called, and keep the original branch under `not`. A `cfg` inside a
  `macro_rules!` expansion is evaluated in the crate that invokes the macro, so the program's
  `certora` build gets the new form, and its deployed build and every dependency keep the original.
  A local `macro_rules! msg` in the program does not work: modules that glob-import
  `anchor_lang::prelude::*` then find `msg` ambiguous. Do not raise `--loop-iter`, and do not delete
  the line.
- **Soundness:** a panic or side effect inside a log argument is lost. That is sound for assertions;
  check the program's `msg!` arguments for calls with effects, and that no `satisfy` relies on one.

## Math libraries

### A decimal library (`rust_decimal`)

- **Recognise:** the `[3308]` "unknown statically" of its power-of-ten table in comparison,
  addition, subtraction, multiplication or division, or "Imprecision detected" on its flags words
  (multiples of 65536, values at or above `2^31`, `lo | mid << 32`).
- **Cause:** the table lookup at a runtime index, and flags packed and tested with masks and shifts
  that LLVM fuses further. `--precise-bitwise` removes the imprecision but not the `[3308]`, and the
  library's own loops then fail to unwind.
- **Recipe:** patch the locked version with a `certora` feature, enabled from the program's
  `certora` feature (`rust_decimal/certora`). Under it:
  - route the internal entry points of multiplication, division, addition and subtraction,
    comparison, `to_u64` and `trunc` to a `NativeInt` model of the value `±m / 10^s`: exact for
    comparison and `to_u64`, and for a product, sum or difference that fits 96 bits at its natural
    scale; otherwise a result rounded down or up at a nondet scale of at most 28, with at least 26
    significant digits unless exact; `Overflow` exactly when the integer part reaches `2^96`;
    division by zero exactly as the library;
  - write the flags accessors and constructors (`scale()`, `is_sign_negative()`, `is_zero()`,
    `mantissa()`, the `from_*` and `try_new` constructors) with `*`, `/` and `%`, and do every sign,
    scale and zero test inside the model through `NativeInt`: rewriting them with arithmetic in
    plain Rust is not enough, because LLVM turns them back into bit operations;
  - keep every intermediate below `2^256`; for a quotient, split off the integer part first.

  Check the model natively against the locked version on a large number of random operations, both
  signs and every scale, before you use it.
- **Soundness:** every value the library returns is admitted, and the model never fails where the
  library does not. Where the library rounds, the model admits both roundings: a property verified
  with it holds for the library, and a counterexample that depends on a rounding choice must be
  checked natively before it is called a bug. A result's representation (its scale) can differ from
  the library's while its value is equal; a rule that reads `scale()` or `mantissa()` of a result
  sees the model's. Reads of the library's `u32` words can still meet the narrow-field problem; no
  fix for that is validated.

## Timeouts

A rule that still times out after the steps of recipes K7 and K8 (its shape, then a bounded
stand-in for the function the statistics name, or a descent to the accounting core) is recorded as
a `prover limitation`, citing its timed-out jobs, and left. The budget is not spent on retries with
longer timeouts.
