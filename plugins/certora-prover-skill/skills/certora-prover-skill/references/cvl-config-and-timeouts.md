# CVL configuration and timeouts

Read this file when you write or review a Solidity `.conf`, when you consider adding a `prover_args` flag, and when a rule times out or a job fails before solving. It distils 2,548 distinct confs from 76 Certora audits and the Certora documentation. For CVLR confs and Solana tractability, read [solana-techniques.md](solana-techniques.md#configuration-patterns) instead.

Related references: rule, ghost and storage recipes in [cvl-patterns.md](cvl-patterns.md); summaries, harnesses and munging in [cvl-modeling.md](cvl-modeling.md); sanity, mutation, coverage and reporting in [spec-validation.md](spec-validation.md).

Soundness vocabulary used below:

- **Exact.** Changes how the prover works, not what it proves.
- **Under-approximation.** Drops executions. It can hide a bug. Report it beside every verdict it affects.
- **Over-approximation.** Adds executions the code cannot reach. It can produce a spurious counterexample but never hides a bug.

## Conf anatomy

A generic conf for one rule family. `certoraRun` accepts JSON5, so comments are allowed.

```json5
{
  // Every contract a rule can reach: harnesses, mocks, dependencies.
  // "path:Contract" picks one contract from a file that defines several.
  "files": [
    "certora/harnesses/VaultHarness.sol",
    "src/Escrow.sol",
    "certora/mocks/DummyERC20A.sol",
    "certora/mocks/DummyERC20B.sol"
  ],
  // Main contract and spec. `currentContract` in CVL is VaultHarness.
  "verify": "VaultHarness:certora/specs/Vault.spec",
  // Pin address-typed storage fields and immutables to scene contracts.
  // An unlinked field holds an arbitrary address and calls through it are unresolved.
  "link": ["VaultHarness:escrow=Escrow", "VaultHarness:asset=DummyERC20A"],
  // Import remappings, as in remappings.txt.
  "packages": ["@openzeppelin/contracts=lib/openzeppelin-contracts/contracts"],
  // Compilation: copy every value from the production build.
  "solc": "solc8.28",                  // compiler executable on PATH
  // "compiler_map": {"VaultHarness": "solc8.28", "WETH9": "solc4.24"},  // mixed versions
  "solc_optimize": "200",              // production optimizer runs
  "solc_via_ir": true,                 // production via-IR setting
  "solc_evm_version": "cancun",        // transient storage, mcopy
  // Loops: unroll 3 times and assume no execution needs more.
  // Under-approximation: report the bound.
  "optimistic_loop": true,
  "loop_iter": "3",
  // Vacuity and trivial-invariant checks on every rule.
  "rule_sanity": "basic",
  // `method f` ranges over these contracts' functions only.
  "parametric_contracts": ["VaultHarness"],
  // Job selection. Omit to run every rule of the spec.
  "rule": ["solvency"],
  // "method": "withdraw(uint256,address,address)",
  // Run label: property, case, non-default settings.
  "msg": "Vault solvency, 2 tokens, loop_iter 3",
  // Empty until a diagnosed problem needs a flag (see prover_args below).
  "prover_args": []
}
```

Apply these rules to every conf:

- **Match production compilation.** Take compiler, optimizer runs, via-IR and EVM version from the build that produced the deployed bytecode. When you change one for tractability (via-IR off, `disable_solc_optimizers`), the proof covers different bytecode. Report the deviation.
- **Comment each non-default key** with its reason (`"solc_via_ir": true, // stack too deep`). One audit grouped keys under `// Compilation`, `// Handling timeout` and `// Misc` headers. Plain JSON parsers reject these comments, so a script that reads confs must strip `//` comments without cutting URLs.
- **Override per job from the command line.** `--rule`, `--method`, `--msg`, `--prover_args`, `--smt_timeout` and `--exclude_rule` override the conf. Use them in scripts instead of copying a conf for one run.
- **Choose `parametric_contracts` per rule.** Restricting `method f` to the main contract keeps mock and harness functions out. It also hides donation and front-running through token mocks: one audit found a bug only because the token mock was parametric.
- **Filter harness-only methods** out of parametric rules, or they produce spurious violations.

### Layered confs

Put the shared scene and build in a base conf. Each child names it with `override_base_config` and adds only what differs.

```json5
// certora/confs/base.conf
{
  "files": ["certora/harnesses/VaultHarness.sol", "certora/mocks/DummyERC20A.sol"],
  "link": ["VaultHarness:asset=DummyERC20A"],
  "solc": "solc8.28", "solc_optimize": "200",
  "optimistic_loop": true, "loop_iter": "2",
  "assert_autofinder_success": true,
  "rule_sanity": "basic",
  "wait_for_results": "none"
}
```

```json5
// certora/confs/VaultSolvency.conf
{
  "override_base_config": "certora/confs/base.conf",
  "verify": "VaultHarness:certora/specs/VaultSolvency.spec",
  "rule": ["solvency"],
  "smt_timeout": "7200",
  "msg": "VaultSolvency"
}
```

- Inheritance is one level deep (docs). A base cannot name another base.
- The path is relative to the directory where `certoraRun` runs.
- Check the effective configuration after the first run. One CLI version used in one audit dropped base flags, so the engineers repeated `optimistic_loop`, `optimistic_hashing` and `auto_dispatcher` in every child. The CLI writes the effective conf under `.certora_internal/` (the audits copied it from `.certora_internal/latest/run.conf`).

### One conf per rule family, heavy rule or case

- One conf per spec file, plus a `<Spec>_hard_rules.conf` for rules that time out unless they run alone with their own flags.
- A heavy parametric instance gets its own conf with `rule` and `method`. The main conf drops it with `exclude_method`, so that one instance does not starve the shared budget of the job.
- Rules that need `precise_bitwise_ops` go in a sibling spec and conf, so the rest keeps the cheaper encoding.
- An expensive invariant runs alone, possibly with a lower `loop_iter`, and the main conf lists it in `exclude_rule`.
- A case split by scene parameter gets one conf per case, the case named in `msg` (for example tick spacing 1 or 2 in one job, maximum spacing in another).
- The same scene with a different `verify` and `parametric_contracts` partitions the coverage of one parametric rule between contracts.
- Keep one conf per setup stage (plain sanity, ERC20 as a CVL model, ERC20 dispatched, default summaries, builtin assertions) in `confs/historical_confs/`.
- A numbered convention keeps traceability mechanical: `specs/N-name.spec`, `confs/N-name.conf`, `scripts/N-run-name.sh`, plus `run-all.sh`.

### Run scripts

```bash
group_id=$(python3 -c 'import uuid; print(uuid.uuid4())')
certoraRun certora/confs/Vault.conf --compilation_steps_only   # typecheck first

# One rule per job.
for r in solvency noFreeShares sharePriceMonotone; do
  certoraRun certora/confs/Vault.conf --rule "$r" --msg "Vault $r" \
    --group_id "$group_id" --wait_for_results none
done

# One method per job, for a parametric rule that exhausts a single job.
for m in "Vault.deposit(uint256,address)" "Vault.withdraw(uint256,address,address)"; do
  certoraRun certora/confs/Vault.conf --rule solvency --method "$m" \
    --msg "solvency $m" --group_id "$group_id" --wait_for_results none
done
```

- Write method signatures in ABI form: structs as tuples (`swap((uint8,address,address,uint256))`), fixed arrays as `uint256[2]`, user-defined value types as their base type. Qualify with the contract when another scene contract has the same signature.
- Save each job link as the CLI accepts it, then follow the jobs as [solidity.md](solidity.md#follow-the-prover-jobs) describes.
- Keep a per-run preset menu in the script for timeouts (for example `SETUP1="-split false"`, `SETUP2="-splitParallel true -dontStopAtFirstSplitTimeout true"` and a legacy parallel preset), and record which preset closed which rule (`swap==>SPECIAL1`, `redeem==>SETUP7`).

## Conf keys seen in the audits

Counts are distinct confs / audits that set the key, out of 2,548 confs from 76 audits. Defaults and documented behaviour come from docs.certora.com. The "Audit use" column is observed practice, not documentation.

### Scene and build

| Key | Confs / audits | Effect | Soundness | Audit use |
|---|---|---|---|---|
| `files`, `verify` | 2401/47, 2464/47 | Scene; main contract and spec | — | Everywhere |
| `link` | 1371/41 | Pins an address field or immutable to a scene contract | Exact for the modelled wiring. A setter of a linked field becomes vacuous; a linked slot cannot be 0 | Multi-contract scenes |
| `struct_link` | 177/12 | Links address fields inside structs | May over-constrain structs that share a field name (docs): under | Addresses nested in config structs, such as a timelock's executor |
| `packages` | 1717/39 | Remappings | — | Everywhere |
| `solc`, `compiler_map`, `solc_map` | 1601/40, 150/4, 24/4 | Compiler, per contract when mixed | Must match production | WETH9 on 0.4 beside 0.8; Vyper beside Solidity |
| `solc_optimize`, `solc_optimize_map` | 1019/26, 26/3 | Optimizer runs | Must match production | — |
| `solc_via_ir`, `solc_via_ir_map` | 772/30, 81/4 | via-IR | Must match production | Needed for stack-too-deep; one audit kept it off except for Permit2 |
| `solc_evm_version` | 86/3 | EVM version | — | `cancun` for transient storage |
| `disable_solc_optimizers` | 173/4 | Turns off solc passes (`cse`, `peephole`, `inliner`, `deduplicate`) | Different bytecode: report | Keeps large contracts decompilable |
| `assert_autofinder_success` | 1277/30 | Fails the run when internal-function finders are lost | Strengthens: otherwise internal summaries silently do not apply | Every audit with internal summaries under via-IR |
| `function_finder_mode: "relaxed"`, `finder_friendly_optimizer: false` | 26/3, 12/1 | Finder behaviour for heavy via-IR or assembly | — | Assembly-heavy code |
| `storage_extension_annotation` | 274/9 | Named access to ERC-7201 namespaced storage (`ext_<namespace>`) | Exact | Contracts with namespaced storage |
| `storage_extension_harnesses` | 42/4 | Adds a harness struct at a slot (`@custom:certoralink`) | Exact | Diamond storage |
| `contract_extensions` | 82/4 | Merges delegatecall facets into the host for parametric rules | Exact; report every `exclude` entry | Extension and admin facets of a vault; a delegatecalled logic module |
| `yul_abi` | 5/2 | Verifies a `.yul` file with its ABI JSON | — | Contracts written in Yul |
| `use_relpaths_for_solc_json`, `solc_allow_path` | 269/3, 4/1 | Path handling | — | `certoraMutate` needed explicit `solc`, `packages` and `solc_allow_path` |

Storage-access techniques are in [cvl-patterns.md](cvl-patterns.md); linking and harness choices in [cvl-modeling.md](cvl-modeling.md).

### Loops, hashing, recursion, dispatch and creation

These keys decide which executions exist. Each one is an assumption: record its value beside the verdicts it affects.

| Key | Confs / audits | Default and effect (docs) | Soundness | Audit use |
|---|---|---|---|---|
| `optimistic_loop` | 2150/53 | Off. On: the unwinding check after `loop_iter` iterations becomes an assumption | Under; can make a rule vacuous | Almost every conf |
| `loop_iter` | 2032/53 | 1. Iterations unrolled; runtime grows exponentially; 2 or 3 is usually enough | Under with `optimistic_loop`. Without it, a longer loop fails the unwinding check (spurious) | 1 to 3 normally; 5 for library equivalence; 10, 20, 25 for specific arrays; 144 for one hashing proof |
| `optimistic_hashing` | 1088/30 | Off. On: excludes hashed data longer than `hashing_length_bound` | Under | Most audits |
| `hashing_length_bound` | 758/20 | 224 bytes | Under with `optimistic_hashing` | 1024 typical; 34 to 416 sized to the preimage; 4694 for CREATE2 creation code |
| `optimistic_fallback` | 528/28 | Off: an unresolved call with empty calldata havocs all external storage. On: it dispatches to the scene's fallbacks and an EOA receives the ETH | Under: drops reentrancy from unknown receivers | ETH sends to arbitrary addresses |
| `auto_dispatcher` | 219/11 | Off. On: an unresolved call with a known sighash becomes `DISPATCHER(optimistic=true)` over the scene; havoc if nothing matches | Under: only scene implementations run. Many matches cause path explosion | Scenes with many unresolved interface calls |
| `summary_recursion_limit`, `optimistic_summary_recursion` | 192/13 each | Limit 0. Optimistic: recursion past the limit is ignored | Under (paths dropped) | Summaries that call back into the contract (meta-transactions, routing summaries) |
| `contract_recursion_limit`, `optimistic_contract_recursion` | 122/14, 85/11 | Limit 0. Same for contract recursion | Under | Vault to market to vault; leverage module to market to `onFlashLoan`; `address(this).call` |
| `dynamic_bound`, `prototype` | 49/4, 24/2 | Model `create`/`create2` by cloning a prototype up to n times; `prototype` maps a bytecode prefix to a contract | Under: at most n creations, only the listed implementations | EIP-1167 clone factories. `dynamic_dispatch` appeared once beside them; check the docs before using it |

Clone factory example. Write the full hexadecimal EIP-1167 creation prefix where the placeholder stands:

```json5
"dynamic_bound": 1,
"prototype": ["<EIP-1167 creation prefix, 3d602d80...>=ShareTokenMock"],
```

When two implementations are cloned, munge a unique bytecode prefix into one of them so each prototype entry is distinct.

#### Choosing `loop_iter`

- **Derive it from the input the claim needs.** A batch rule needs at least two elements to reach "mismatch on a later element". One audit used 3 for that, and 4 where 3-leg batches needed one iteration of headroom. A two-market scene needs 2; a three-token basket needs 3.
- **Size it from real data when a loop walks bytes.** One proof hashed a contract's full creation code. It needed `loop_iter 144` and `hashing_length_bound 4694`, after a munge that padded the input to 32-byte alignment. Both numbers came from the bytecode length, not from a default.
- **Tie array assumptions to the bound** and say so in the reason: `require ids.length <= 3, "bounded proof: loop_iter is 3";`. An invariant such as `length < 25 && isSorted` run with `loop_iter 25` proves sortedness only for short arrays. Report it as an under-approximation.
- **A bound that is too low makes rules trivially true.** "Exactly one borrow" holds when the loop runs once; one audit raised the bound to 2 for those rules.
- **Do not unroll math loops.** Babylonian square roots and series under `optimistic_loop` silently drop real executions. Summarize the function instead, and verify the summary ([cvl-modeling.md](cvl-modeling.md#verify-every-model)).
- **Pessimistic loops are sound when an invariant bounds the length.** One audit ran `optimistic_loop: false` with `loop_iter 20`, justified by an invariant `atMostTwentyEntries`.
- **Byte-copy loops** (`bytes`, calldata, struct copies) are governed by the internal `-copyLoopUnroll N` and `-enableCopyLoopRewrites true` (see below), not by `loop_iter`.
- **Report bounds per property group.** `loop_iter 2` on a queue says nothing about length 3 or more; in one vault the maximum queue length was 30. One report stated that every loop was unrolled to two iterations.

#### Choosing `hashing_length_bound`

- Compute the largest real preimage in bytes. `keccak256(abi.encode(uint256[1]))` is 96 bytes, and one audit set 384 for headroom. Another audit's payload was 289 bytes, so it used 512 and 1024. CREATE2 over creation code needs thousands of bytes.
- Too low a bound is never neutral. Without `optimistic_hashing` the built-in hash-length check fails although the code is correct. With it, every longer preimage is dropped silently.
- Large bounds cost time. Raise the bound in the conf that needs it, not in the shared base. Alternatives: munge `type(C).creationCode` out of a CREATE2 address computation, or model the address with an injective ghost that a separate rule justifies.

### Precision and abstraction keys

| Key | Confs / audits | Effect (docs) | Soundness | Audit use |
|---|---|---|---|---|
| `precise_bitwise_ops` | 79/9 | Exact bitwise operations (the default encoding over-approximates them). Restricts `mathint` to the uint256 range; slower | Removes spurious bitwise counterexamples. The `mathint` restriction is an under-approximation of CVL arithmetic beyond 2^256 | Bitmaps and packed fields (bit libraries, tick bitmaps, role bitmaps). One audit noted that signed CVL arithmetic breaks in bit-vector mode |
| `nondet_difficult_funcs` (with `nondet_minimal_difficulty`) | 2/1, plus 74 confs spelling it `auto_nondet_difficult_internal_funcs` | Automatically NONDETs difficult internal view or pure functions that return value types | Over: spurious counterexamples on rules that depend on those functions | One audit's confs reserved it for very difficult timeouts. Use the spelling your CLI accepts |
| `assume_no_casting_overflow` | 10/1 | Assumes casts never overflow | **Under. It hides silent downcast bugs** | One audit enabled it in scenario confs while silent downcasts were a reported finding (found manually). Never use it for a reported verdict without a companion run that has it off |

One audit kept bit-vector reasoning out of its solvency scenes (models used `/` and `%` instead of shifts) and turned it on only in the equivalence confs that re-verified those models against the real `shr` and XOR. Another saw a weak XOR encoding give one value two different results; it moved those rules to a `precise_bitwise_ops` conf.

### Selection, splitting and budgets

| Key | Confs / audits | Effect (docs) | Soundness | Audit use |
|---|---|---|---|---|
| `rule`, `exclude_rule` | 801/49, 110/14 | Select rules; wildcards allowed (`"_35_*"`) | Exact. A rule not run is not verified | Batch runs exclude rules that run elsewhere |
| `method`, `exclude_method` | 90/9, 72/7 | Select parametric instances | Exact. Report each excluded method or where it is verified | Heavy instances run alone; harness wrappers and `permit` (ecrecover) excluded |
| `parametric_contracts` | 1600/39 | Contracts whose functions `method f` ranges over | Exact, but narrowing can hide cross-contract attacks | Main contract only for most rules; 16 contracts for one audit's system-wide invariants |
| `split_rules` | 112/5 | Each matching rule in its own job; the rest share one job | Exact | Heavy rules only; `["*"]` for all. On a single-rule conf it only hides the direct report link |
| `multi_assert_check` | 262/14 | One sub-rule per `assert`, each assuming the earlier ones; the rule passes if all pass | Exact | Partly helps with timeouts; stepping-stone lemmas |
| `independent_satisfy` | 96/4 | Each `satisfy` gets its own witness | Exact | Rules with several witnesses |
| `smt_timeout` | 1022/45 | Solver budget per rule or method instance; default 300 s | Neutral; a timeout is unresolved | 7200 for heavy rules |
| `global_timeout` | 983/28 | Budget of the whole job; maximum 7200 s | Neutral | 1200 for small sibling specs, 7200 for main specs. Some audit confs set larger values, partly on internal servers; do not rely on them |

### Validation and operations

| Key | Confs / audits | Effect | Audit use and rule |
|---|---|---|---|
| `rule_sanity` | 1467/46 | `none`, `basic` (docs default: vacuity and trivial invariants), `advanced` (adds tautology, assertion-structure and redundant-require checks) | Set `basic` explicitly in every conf. `none` (seen to speed up heavy jobs) loses vacuity detection: never on a reported run. See [spec-validation.md](spec-validation.md#vacuity) |
| `coverage_info` | 10/3 | `none`, `basic`, `advanced`: the minimal subset of Solidity and spec lines the proof used | After rules verify, to ask "do I need all these requires?" and to debug vacuity |
| `mutations` | 219/12 | `certoraMutate` configuration (Gambit and manual mutants) | See [spec-validation.md](spec-validation.md) |
| `msg` | 1973/55 | Run label | Encode property, case and settings. A label such as `"solvency LI2 S O1 d25,isd6"` records `loop_iter 2`, sanity, optimistic loops, `-depth 25` and initial split depth 6 |
| `group_id` | 115/9 | Groups related jobs | One group per task |
| `wait_for_results` | 565/17 | `all` or `none` | `none` for batch submission, then follow the jobs |
| `build_cache` | 1217/29 | Reuses compilation when sources did not change | Turn it off when the contract set or compiler settings change |
| `prover_version` | 502/38 | Selects the prover version | Pin it for reproducible results (see below) |
| `disable_local_typechecking` | 78/4 | Skips the local spec typecheck | Strongly discouraged (docs). One audit's confs got it from tooling that split jobs. Never set it in an authored conf |
| `server`, `java_args`, `process`, `fe_version`, `url_visibility`, `cache`, `commit_sha1`, `prover_resource_files`, `disable_auto_cache_key_gen` | — | Infrastructure and debugging | Leave unset unless a Certora engineer asks for them |

## prover_args

Leave `prover_args` empty until a diagnosed problem needs a flag. Write the reason next to each flag in the conf. Each flag is one string (`"-depth 0"`) or one space-separated string of several flags; both forms appear in the audits.

### Documented flags

| Flag | Docs semantics | Soundness | Audit use |
|---|---|---|---|
| `-depth N` | Maximum split depth; default 10. `0` disables splitting | Neutral | 346 confs: 0 with the nonlinear preset; 15 to 25 with short split timeouts |
| `-mediumTimeout N` | Timeout for a non-leaf split before it is split further | Neutral | 165 confs: 2 to split aggressively, 20 typical, up to 100 |
| `-smt_initialSplitDepth N` | Split eagerly into 2^N subproblems at the start | Neutral | 2 to 6 |
| `-splitParallel true` | Solve splits in parallel | Neutral | 77 confs |
| `-dontStopAtFirstSplitTimeout true` | Keep solving other splits after one times out. Useful only to find a counterexample | Neutral | 58 confs, with the parallel splitter |
| `-destructiveOptimizations enable` | Aggressive simplification; breaks call traces | Neutral; counterexamples become unreadable | Hard rules in one audit. The audits mostly used the internal value `twostage` (below) |
| `-enableStorageSplitting false` | Turns off storage splitting | Neutral; slower | Required for raw-slot `ALL_SSTORE`/`ALL_SLOAD` hooks, so slot numbers stay raw |
| `-smt_groundQuantifiers false` | Does not ground quantifiers | Neutral; may time out | Required for quantified reachability ghosts over linked lists and quantified array invariants |
| `-optimisticReturnsize true` | Assumes return data has the expected size | Under: hides short-returndata cases | One audit |
| `-superOptimisticReturnsize` | Stronger form of the above | Under (docs) | Not seen |
| `-summarizeExtLibraryCallsAsNonDetPreLinking true` | Summarizes external library calls as NONDET before linking | Unsound for libraries that write the caller's storage: NONDET drops those writes | Not seen |

### Internal flags seen only in audit confs

These are not documented. Their behaviour can change between prover versions. Use one only for a diagnosed problem it addresses, with a conf comment that names the problem, and drop it when it does not help.

| Flag(s) | Confs / audits | Observed purpose |
|---|---|---|
| `-smt_useNIA true -smt_useLIA false -backendStrategy singleRace` | 175/15 | Force nonlinear integer solving for mulDiv, rate, decimal and share-price goals. Usually with `-depth 0` |
| `-s [z3:def{randomSeed=1},...,z3:def{randomSeed=10}]` (also spelled `-solvers`) | 45/6 and more | Race ten seeded z3 instances; the first answer wins. Turned a swap monotonicity rule and a fill-price rule, in two audits, from timeout to verified |
| `-s [yices,z3:lia1]`, `-s [cvc4,yices]`, `cvc5:nonlin{randomSeed=N}` | — | Restrict the solver portfolio for specific hard rules |
| `-smt_nonLinearArithmetic true` or `false`, `-adaptiveSolverConfig false` | 38/7, 26/5 | Nonlinear support on or off. Off for rules with no products (an LIA-only conf) |
| `-destructiveOptimizations twostage` | 373 confs | The default tractability switch in many audits: simplify destructively, then rerun without destruction to produce a counterexample |
| `-lowTimeout N -tinyTimeout N` | 70/10 | With `-mediumTimeout 20 -depth 20`: deep splitting with short split timeouts |
| `-split false` | 46/15 | No splitting, when the split tree itself is the bottleneck or to get a counterexample |
| `-splitParallelInitialDepth N -splitParallelTimelimit S` | 25/8 | Tune the parallel splitter (4 and 7200 typical) |
| `-oldSplitParallel true -numOfParallelSplits 7` | 7/3 | Legacy persistent parallel splitting |
| `-maxDecompiledCommandCount N`, `-maxCommandCount N`, `-maxBlockCount N` | 191/7, 118/7, 33/10 | Raise size limits after "expanded to too many commands" or "too many blocks" |
| `-maxConcurrentRules 1`, `-maxConcurrentTransforms INLINED_HOOKS:1,OPTIMIZE_OVERFLOW:1` | 14/2, 53/4 | Lower memory pressure. The second loses the call trace |
| `-enableCopyLoopRewrites true`, `-copyLoopUnroll N` | 108/5, 70/7 | Memory-copy loops over `bytes`, calldata and structs (unroll 5 to 14) |
| `-summaryResolutionMode tiered`, `-enableEqualityReasoning true` | 27/2, 29/3 | Part of one audit's timeout bundle; semantics undocumented |
| `-recursionEntryLimit N -recursionErrorAsAssert false` | 46/4, 26/2 | Tolerate bounded recursion instead of failing. Treat paths past the limit as dropped (under-approximation) unless the docs of your version say otherwise |
| `-cvlFunctionRevert true` or `false` | 16/3 | How `revert()` inside CVL functions and summaries is treated. `true` for nondeterministically reverting summaries in one audit; `false` in another. It changes which paths count as reverting under `@withrevert` |
| `-useBitVectorTheory true` | 13/3 | Bit-precise solving for BitMath and XOR equivalence confs |
| `-globallyRelaxedPointerSemantics true`, `-optimizeAfterSplits 1` | 5/1 each | Pointer-analysis failures on huge via-IR memory code |
| `-assumeFPStrictlyMonotonic false` | 23/3 | Code whose free-memory pointer does not only grow |
| `-allowArrayLengthUpdates true` | 3/1 | The spec or harness writes `.length` |
| `-quiet`, `-prettifyCEX true` | 236/10, 2/2 | Output only |

One-off flags (`-smt_easy_LIA`, `-canonicalizeTAC false`, `-disabledTransformations`, `-enableSolidityBasedInlining`, `-smt_hashingScheme plaininjectivity`, `-mem0x0To0x40AsScalar false`, `-disableInputSizeValidation true`, `-enableMemoryOverlapsFixer false`, `-linearInvariantBound`) each served a single audit. Do not reach for them.

### Do not copy

- **Internal regression and CI checks:** `-testMode`, `-verifyCache`, `-verifyTACDumps`, `-checkRuleDigest`, `-callTraceHardFail on`, `-treeViewLiveStats false`. They appear in Certora templates in 13 to 14 audits and check the tool, not the contract. Remove them from copied confs.
- **`-divideNoRemainder true`.** It assumes every division is exact. **Unsound: it removes rounding, and rounding or truncation caused about 13 of 20 FV-found bugs in one DeFi batch.** One audit used it; another tried it while hunting a timeout. Use it only in a throwaway diagnostic run, never for a reported verdict.
- **`assume_no_casting_overflow`** (see above) and **`-underApproxStartDepth`** (an undocumented under-approximation).
- **Raw jar forms of conf keys** seen in job metadata: `-b`, `-assumeUnwindCond`, `-t`, `-userGlobalTimeout`, `-hashingLengthBound`, `-optimisticUnboundedHashing`, `-multiAssertCheck`, `-ruleSanityChecks`, `-optimisticFallback true`. Use the conf keys instead.

## Timeout playbook

Facts from the docs that frame every step:

- `smt_timeout` defaults to 300 s and `global_timeout` is capped at 7200 s.
- **A rule not solved in about 600 s will usually not be solved in 2,000 s.** Raising a timeout alone rarely helps. The audits often set 7200 s; pair a raised timeout with a preset or a restructuring.
- Splitting is exact. Changing the model or bounding the inputs changes the claim.

Order of work: diagnose (steps 1 to 3), then apply the exact changes (step 4, and the presets of step 9), then the claim-changing ones (steps 5 to 8), each recorded as an assumption, then report (step 10). The docs advise trying soundness-neutral settings first because they are the least invasive. A documented preset can run as a parallel job beside the split jobs, but do not spend more than a run or two on presets before restructuring.

Keep an experiment log in the spec: one change per run, with the job link, the outcome and the wall time. One audit's log listed each variation (`>=` instead of `==`, summary on or off, interest accrual on: TIMEOUT, swap on: TIMEOUT) and ended with the conclusion that a pair's mint caused the timeout and should be summarized in CVL. Another recorded per-rule wall times beside run links to spot regressions.

### 1. Classify the timeout

| Kind (docs) | Symptom | First moves |
|---|---|---|
| Pre-SMT | The job fails or stalls before solving: "expanded to too many commands", "too many blocks", out of memory, an entry in the Global Problems pane | Split per method; `NONDET DELETE` heavy methods the rule does not need; munge inline assembly; toggle via-IR or `disable_solc_optimizers` (report it); raise the size limits; `-maxConcurrentRules 1` |
| Global | Each part finishes but their sum exceeds `global_timeout` | Split into jobs: `split_rules`, `--rule`, `--method` |
| Single query | One rule or one method instance hits `smt_timeout` | Steps 2 to 9 |

Before restructuring, rerun the timed-out rule alone. In one vault audit, a deposit-redeem rule came back VIOLATED, TIMEOUT, then VIOLATED across runs, and another rule went from TIMEOUT to VIOLATED when run individually. A timeout inside a large job is not yet a property of the rule. "Too much data. Couldn't parse the tree view." is a report-UI limit, not a result: split the rule.

### 2. Read the statistics

- Watch the rule's Live Statistics while it runs. Read the TAC difficulty statistics (rated LOW, MEDIUM or HIGH) and the TAC graph to see which of the three documented causes dominates and which callee carries it:
  - nonlinear arithmetic (products and divisions of symbolic values);
  - path count (loops, branches, dispatch targets);
  - storage and memory complexity (large structs, dynamic arrays, inline assembly). The docs suggest munging out unused struct fields and inline assembly; record each munge ([cvl-modeling.md](cvl-modeling.md)).
- A `DISPATCHER` or `DISPATCH` list with many targets multiplies paths. The docs suggest `AUTO` (havoc, an over-approximation) for calls the property does not depend on. For calls it does depend on, run one dispatch option per job and report the union (one audit listed one result link per option).

### 3. Isolate code from spec

Run a trivial rule on the same conf. If it times out on a method, that method's code is the problem; summarize inside it before touching your rule. If it finishes quickly, the difficulty is in your rule's arithmetic or quantifiers.

```cvl
// Expected to fail fast. A timeout means the method body is too heavy.
rule timeoutChecker(method f) filtered { f -> !f.isView } {
    env e; calldataarg args;
    storage before = lastStorage;
    f(e, args);
    assert before == lastStorage, "expected to fail quickly";
}

// Reachability under the current summaries. Name the method certoraF:
// some contracts declare a function called f.
rule sanity(method certoraF) {
    env e; calldataarg args;
    certoraF(e, args);
    satisfy true;
}
```

- **Rank the hard functions.** A `nondet_difficult_funcs` run lists the hardest internal functions with difficulty scores. One audit pasted the output into a spec as ready-to-uncomment summaries:

  ```cvl
  // hard funcs according to nondet_difficult_funcs (enable per property):
  // function LendingLib.maxBorrow(address,bool) internal returns (uint256,uint256) => NONDET /* difficulty 186 */;
  // function SolvencyLib.getLtv(address) internal returns (uint256) => NONDET /* difficulty 69 */;
  ```

  NONDET the top offenders only for properties that do not depend on them, and keep the score as a comment.
- **Make the setup green before writing properties.** One audit NONDETed every heavy helper until sanity passed, then removed the summaries one at a time. Another promoted a conf only after sanity, builtin assertions and `timeoutChecker` passed. See [spec-validation.md](spec-validation.md#vacuity).

### 4. Split

Splitting is exact. Report split rules per method or per case.

- **Per method.** One job per (rule, method) through `--method` loops or `method` confs. Several audits did this because verifying every method in a single job exhausted the prover's resources. One heavy instance gets its own conf; the main conf uses `exclude_method`.
- **Per method class.** Ordinary methods, keeper methods and setters in separate rules; the expensive entry point gets its own rule and is filtered out of the parametric companion for performance.
- **One invariant body, several filtered copies.** Declare the same invariant with disjoint `filtered` method sets (`..._A` to `..._E`) so each runs in its own job.
- **Rule instead of invariant.** When an invariant times out on one method, prove the other methods by the invariant and that method by a dedicated rule that assumes the invariant before the call. Another audit moved one heavy method out of a transition rule into its own rule the same way.
- **Per case.** Split by input case or branch: operation kind times token kind (supply, withdraw, borrow, repay times ERC20 or ETH); control-flow cases with concrete branch ids (cases 1 and 2a to 2e of one function); actor cases (in a liquidation, the checked account is the liquidator, the violator, the contract itself, or none of them); batch shapes (length at most 1, same condition, distinct conditions).
- **Case split by summary, in wrapper specs.** Import the main spec, fix a branch predicate with `ALWAYS`, and re-run its rules. Cover the other value in a sibling wrapper.

  ```cvl
  // Vault_feeOff.spec. Vault_feeOn.spec is the same with ALWAYS(true).
  import "./Vault.spec";
  methods {
      function FeeLib.feeEnabled(uint32) internal returns (bool) => ALWAYS(false);
  }
  use invariant solvency;
  use rule noFreeShares;
  ```

  This is a sound split only if both sides verify and the predicate cannot return different values within one transaction. Otherwise mixed executions are covered by neither side.
- **Per token, configuration or direction.** Three rules for three tokens to avoid prover performance issues; one spec per configuration and entry point; Eq and Leq versions of one property to localise a violation.
- **One rule per job** (`--rule X --msg X`) for heavy specs, with `split_rules` for the heavy rules only and the rest grouped.
- **Strict versus tolerant.** A strict rule often fails fast while its tolerance-added retry times out. Report the strict violation, and prefer a rounding-direction formulation over a round trip with slack ([property-design.md](property-design.md#shapes-that-found-bugs)).

### 5. Abstract

Each abstraction changes the model. Label it, report it, and prove it where you can ([cvl-modeling.md](cvl-modeling.md#verify-every-model)).

- **NONDET what the property does not observe.** Validation gates and account-data computations in a "who is touched" rule, events, strings, signature helpers, domain separators, oracles and interest models outside the claim. NONDET on a view or pure function is an over-approximation. NONDET on a state-changing function drops its writes and its reentrancy: it is unsound and can hide a bug.
- **Drop whole subtrees.** `function SortedList._ external => NONDET;` catches every external function of one contract or library; the docs allow only a `NONDET` or `HAVOC` summary in such a catch-all (one audit needed it for sanity to finish). `NONDET DELETE` removes a method from the scene and from parametric rules: use it for entry points an admin-only property does not involve, and report it.
- **`CONSTANT` or `ALWAYS` for values that only scale numbers** (to help avoid timeouts). `ALWAYS(0)` for interest in an equivalence rule is an under-approximation that must be covered by other rules.
- **Exact CVL math instead of assembly.** An exact `mulDiv` in `mathint` removes 512-bit `fullMul` assembly at no soundness cost. Monotone or axiomatised ghosts for `ln`, `exp`, `rpow` and reward-accrual functions are faster but cannot see rounding: never use them in a rounding rule.
- **Choose the coarsest model per property.** One audit used three models of an AMM pair (NONDET, a simple deterministic swap, a full CVL pair with ghost state) and picked the coarsest that kept each property meaningful. Another replaced its share token by a mock except when verifying the token.
- **Smaller scenes.** Single-market specs when the property does not involve the other market; a contract dropped from the scene to reduce `auto_dispatcher` targets; a minimal scene per property that NONDETs token movements when balances never feed the authorization check.
- **CVL re-implementation of a heavy contract, proven equivalent** (a config contract). It speeds up every rule and costs no soundness once the equivalence rule passes.
- **Strip computation done only for events** (one audit replaced functions that recomputed health for events with copies that skip it; the rules refresh health explicitly).
- **Summarize a heavy view to a 0-ary ghost** that both the code and the rule read.
- **Automatic NONDET of difficult functions** with `nondet_difficult_funcs` (step 3). It is an over-approximation, so a rule that depends on one of those functions fails spuriously instead of passing.

### 6. Decompose

- **Lemma chain.** Prove the contract step and the arithmetic step in separate rules, then combine them with `require`s that name the rule proving each fact. The arithmetic lemma is call-free and runs in its own conf with the nonlinear preset.

  ```cvl
  // 1. Contract step: what deposit computes.
  rule depositMintsFloor(env e, uint256 x, address r) {
      mathint a = totalAssets(); mathint s = totalSupply();
      uint256 minted = deposit(e, x, r);
      assert minted * a <= x * s;
  }

  // 2. Arithmetic step: mathint only, no contract call.
  rule priceLemma(mathint a, mathint s, mathint x, mathint m) {
      require a > 0 && s > 0 && m * a <= x * s;
      assert (a + x) * s >= a * (s + m);
  }

  // 3. Composite: requires the proven facts and checks only the glue.
  rule depositKeepsSharePrice(env e, uint256 x, address r) {
      mathint a = totalAssets(); mathint s = totalSupply();
      require a > 0 && s > 0, "non-empty vault";
      uint256 minted = deposit(e, x, r);
      require minted * a <= x * s, "proven in depositMintsFloor";
      require (a + x) * s >= a * (s + minted), "proven in priceLemma";
      assert totalAssets() * s >= a * totalSupply();
  }
  ```

  Each `require` is sound only if the cited rule verifies under preconditions no stronger than the composite's. Keep the citation in the reason string so a reviewer can check it.
- **Stepping-stone asserts with `multi_assert_check`.** Each assert is checked with the earlier ones assumed, so a chain of small asserts guides the solver and stays sound because the stones are asserts, not requires (one audit's hardest equivalence used it; in another, a deposit rule went from VIOLATED to VERIFIED once the stones matched the code's ceiling rounding).

  ```cvl
  // Fragment of a rule body; conf: "multi_assert_check": true
  assert step1 == amount * f0, "first product exact";
  assert step2 * D == step1 * f1, "second product exact";
  assert realOut == modelOut, "final: follows from the two steps";
  ```

  Commented chains of per-step asserts also show which step is hard.
- **Extract the formula into a harness.** Prove the arithmetic on the harness function without state, and prove separately that the entry point uses that formula (one audit replaced a slow two-path rounding rule this way).
- **Frame lemma.** Use a summary inside a hard rule and justify it with a separate rule on the real callee.
- **Compositional solvency.** Per-position safety, an aggregate update bound and a call-free composition lemma imply global solvency.
- **Delta ghosts instead of sum invariants** when the invariant's preserved blocks get heavy: relate the change of the total to the change of the entries within one rule.
- **Two positions, then induction.** Prove a sum property for two positions and argue the general case by induction in the report.
- **Pure-math fallback.** When a contract-level rule keeps timing out, prove its arithmetic core as a CVL-only lemma and report the contract property as a timeout. Do not claim it.

### 7. Keep arithmetic linear and quantifiers simple

- **No division in asserts and requires.** Cross-multiply: one audit wrote its no-bad-debt precondition as `collateral * 10^18 >= debt * (10^18 + fee)`. Add the code's virtual offset to both sides of a share-price comparison.
- **Few multiplications of two symbolic values.** Fix oracle prices to one or three values; keep rates fixed per job; scale by a common denominator and use closed-form deltas; replace a product by an uninterpreted function with distributivity, monotonicity and sign axioms, pinned to real multiplication only at the terms the proof needs. Relational ray math removed about 1,285 divisions in one audit.
- **Inequality plus symmetry instead of equality** for two symmetric variables: a counterexample in either direction would still appear.
- **Avoid requires the solver must enumerate**, such as `precision == 10^(18 - decimals)`. Fix decimals per job instead.
- **Match the code's rounding.** A floor in the spec where the code rounds up produced spurious violations until it was fixed.
- **Decode bit fields with `/` and `%`** in arithmetic scenes; keep exact bitwise reasoning for the equivalence confs.
- **Use the LIA-only preset** (`-smt_nonLinearArithmetic false`) for rules with no products.
- **Quantifiers:** `exists` caused errors and timeouts; use a witness-index ghost instead. When a quantified axiom does not fire, restate it as a `require` at the exact arguments the assertion needs; this is sound only if the axiom is. Do not call contract functions under quantifiers: read storage directly. Reachability ghosts over linked lists need `-smt_groundQuantifiers false`.

### 8. Bound the world

Every bound below is an under-approximation. State each one in a `require` reason and in the report's assumptions, per rule.

- **Population.** Two or three tokens; at most three debt and three collateral reserves (health-factor rules); two pools, one or two users, at most three positions or tranches; arity 2 and at most 2 legs where the code allows 50.
- **Keys.** A fixed set of live ids or addresses: persistent ghosts that name the live keys, address pinning with interval constraints in `Sload` hooks, distinct address constants (they also fix address ordering and exclude `address(0)`, so say so).
- **Lengths.** `ids.length == 1` or `2`; fixed-length rule variants (`_len1` to `_len5`) instead of loops over arbitrary arrays; `loop_iter` matched to the bound.
- **Magnitudes, with a physical argument.** Amounts below 2^120 where the code accumulates in `unchecked` blocks; balances at most 2^100; timestamps below 2^40 or `max_uint64`; block numbers bounded by a date centuries ahead.
- **Parameters.** Fixed decimals per job (one audit chose 17 and 16 to exercise two conversions), fixed rates and prices. Pinning hides bugs: keep at least one job with symbolic decimals and prices, or one job per case.
- **Freshness and scope-outs.** Assume interest was accrued in this block, fees are off, or a swap amount is 0, and plan "first without X, then with X". Justify a freshness assumption with a rule where possible: one audit proved with a dedicated rule that accrual always runs first.
- **Limit cases.** When the general goal times out, prove extreme or specific values (one audit proved one axiom only at three liquidity values) and mark the result as partly proven.

```cvl
rule redeemKeepsSolvency(env e, uint256 shares, address receiver) {
    require e.block.timestamp < 2^40, "bounded proof: realistic timestamps";
    require shares < 2^120, "bounded proof: unchecked accumulators cannot wrap";
    require receiver != currentContract, "deployment: the vault never redeems to itself";
    // ...
}
```

Use reason categories that make the assumption audit greppable: `deployment:`, `honest config:`, `bounded proof:`, `fresh ghost:`, `unreachable state:`. The prover now warns about every `require` without a reason.

Bounding pitfalls:

- **A free variable is not a quantifier.** `require balanceOf(other) == 0 || other == alice || other == bob;` constrains one prover-chosen address, not every other address. Use `forall`, a sum ghost or a hook-based bound.
- **Undisclosed input sets are the worst case.** In one audit, the published redeem-solvency rules restricted `to` to one address and `amount` to five values, and neither restriction was in the report.
- **A bound must not exclude the bug region.** An audit that assumed positive supplies missed the zero-supply bug the next audit found. Check every writer of a field you bound.

### 9. Tune the solver

Presets that closed rules in the audits. "Documented" means from the docs' timeout page; the rest use internal flags (see the tables above). Set `smt_timeout` and `global_timeout` to 7200 with the heavy presets.

| Situation | Preset | Kind | Seen in |
|---|---|---|---|
| Many paths, splitting helps (eager) | `-smt_initialSplitDepth 5 -depth 15` | Documented | Variants such as `-smt_initialSplitDepth 2 -depth 15 -mediumTimeout 10 -dontStopAtFirstSplitTimeout true` |
| Splitting helps late (lazy) | `-mediumTimeout 30 -depth 5` | Documented | `-depth 5` in one audit |
| Independent splits | `-splitParallel true` | Documented | 17 audits; some with `-splitParallelInitialDepth 4 -splitParallelTimelimit 7200` |
| Expecting a violation | `-dontStopAtFirstSplitTimeout true -depth 15 -mediumTimeout 5` with a short `smt_timeout` (the docs use 10) | Documented | A `-split false` rerun produced a Low-severity counterexample in one audit; another used the parallel splitter to get one |
| Nonlinear arithmetic (mulDiv, rates, share prices) | `-destructiveOptimizations twostage -backendStrategy singleRace -smt_useLIA false -smt_useNIA true -depth 0` plus the ten-seed z3 portfolio | Internal | Six audits |
| Hard goal, no clear cause | `-depth 0` with the ten-seed z3 portfolio, `-smt_nonLinearArithmetic true -adaptiveSolverConfig false` | Internal | Two audits |
| Heaviest parametric rules, path explosion | `-depth 20 -mediumTimeout 20 -lowTimeout 20 -tinyTimeout 20` (one audit added the seed portfolio and `-depth 21`) | Internal | The heaviest rules of two audits, close to the two-hour limit; also fast sanity sweeps |
| Aggressive early splitting | `-depth 10 -mediumTimeout 2 -smt_initialSplitDepth 4` | Internal | Three audits |
| Split tree is the bottleneck | `-split false` | Internal | A solvency rule run per method; a mint-redeem rule verified in 76 minutes with NIA and no split |
| Stubborn rule after lemma asserts | `-oldSplitParallel true -dontStopAtFirstSplitTimeout true -splitParallelTimelimit 7000 -splitParallelInitialDepth 3 -numOfParallelSplits 7` | Internal | Two audits |
| Escalation for high-level properties | `-summaryResolutionMode tiered -enableEqualityReasoning true -depth 25 -mediumTimeout 5`, then `-smt_initialSplitDepth 6 -splitParallel true` | Internal | One audit |
| Huge via-IR function | `-destructiveOptimizations twostage`, a raised `-maxCommandCount` and `-maxBlockCount`, `-globallyRelaxedPointerSemantics true -splitParallel true`, `loop_iter 1` | Internal | One audit (one rule still timed out on the main entry point and was reported) |

Change one thing per run and log it in the experiment log. A preset that verifies a rule changes nothing in the claim, but record it in the conf so the result can be reproduced.

### 10. Report what remains

- **Report every remaining timeout as a timeout,** with the job link. Never drop it from the property table. Several audits omitted rules that stayed timeouts or were proven only on an unreleased prover; that hides the gap from the reader.
- **A timeout is not evidence.** A spec comment that reads a pass with the fix and a timeout or counterexample without it treats a timeout on the buggy code as a signal. It proves nothing in either direction.
- **When you prove a weaker statement instead,** report the weaker statement as what was proven and the original as unresolved: a `satisfy` in place of a liveness assert proves only that success is possible; a pure-math lemma is not the contract property; a limit case is a partial proof.
- **Use the status vocabulary of the audits:** Verified, Violated, Timeout, "Tested and Manually Audited" when fuzzing or manual review replaced the proof, "Verified on unreleased prover version" when a non-release `prover_version` was needed.
- **A rule whose vacuity check timed out is not verified.** Run the sanity check separately and link it.
- **Hosted help.** When the `certora-api-interface` skill is installed, it can hand one timed-out rule of a finished Prover run to the hosted Timeout Resolver. That is a billed service: ask the user before launching it, and report its outcome as that service's result.
- **List every split, abstraction and bound** beside the verdicts it affects. See [spec-validation.md](spec-validation.md) for the report format.

## Reproducibility

- **Typecheck first.** Run `certoraRun <conf> --compilation_steps_only` before every batch submission.
- **Pin `prover_version`** when results must be reproduced (fix reviews, client reruns), and record the CLI version used. A development version gives results the client cannot rerun; label them as such.
- **Keep confs, scripts and munge patches with the spec** (`certora/confs/`, `certora/scripts/`, `certora/patches/`). Give patches apply and revert instructions, and never commit the applied state of a munge.
- **Name every run.** `msg` carries the property, the case and any non-default setting; one `group_id` per task.
- **Record each verdict in the spec** next to the rule: status, job link, date or commit (`@status`, `@report`). Generate the report table from these, so the report cannot drift from the runs.
- **Rerun the same conf and spec on the fix commit,** and link both runs. Remove counterexample-pinning requires before re-verifying: one audit reported a fix as verified from a run that was actually SANITY_FAILED because the pins were still there.
- **Invalidate on change.** A change to source, spec, summaries, harness or conf voids earlier verdicts of the affected rules. Rerun them before reporting.
