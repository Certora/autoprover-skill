# CVL modeling: scene, summaries, harnesses and munges

Read this file when you build the scene for a Solidity rule, write its `methods` block, or replace code with a summary, mock, harness or munge. Every technique comes from past Certora audits. A model is an assumption until a rule checks it, so end every model with [Verify every model](#verify-every-model).

Related references: setup commands in [solidity.md](solidity.md#build-the-scene); rule, invariant, ghost, hook and storage recipes in [cvl-patterns.md](cvl-patterns.md); conf keys, flags and the [timeout playbook](cvl-config-and-timeouts.md#timeout-playbook) in [cvl-config-and-timeouts.md](cvl-config-and-timeouts.md); vacuity, mutation and the assumption ledger in [spec-validation.md](spec-validation.md#vacuity); property choice in [property-design.md](property-design.md).

Soundness labels used throughout:

| Label | Meaning | Consequence | Report |
|---|---|---|---|
| Under-approximation | The model allows fewer executions than the code | Can hide a bug; VERIFIED holds only under the model | As a limitation beside each affected rule |
| Over-approximation | The model allows more executions | Can produce spurious counterexamples; VERIFIED transfers to the code | As a modelling choice |
| Equivalent | A rule proves the model equal to the code | None, within the proof's own bounds | "Replaced by an equivalent CVL model" |

Tag every summary, mock, `require`, axiom and munge with its label and a reason (`require x, "reason";`, `// UNDER: ...`) and copy the tag into the assumption ledger.

## Build the scene

### Decide what stays real

- **Keep real the code the property is about**, including the code that moves the value the rule measures. One audit kept the lending pool and the flash-loan repayer real, because summarizing the pull would have corrupted the property.
- **Summarize only code the property does not observe, or code the Prover cannot analyse.** Never summarize the code under audit: a token's `_afterTokenTransfer` summarized as `CONSTANT` lost the hook logic behind a Critical and a Low finding in one audit.
- **Abstract per property family.** For solvency rules, keep pool accounting real and summarize per-user position bookkeeping. For health rules, do the reverse. This is sound only if the abstracted module cannot write the state the rule observes. State the abstraction per family in the report.
- **Trusted or empty hooks hide a bug class.** In one audit, a High-severity bug was a hook that ran before a guard. Another audit modelled hooks as NONDET with no storage effect and recommended a separate hook review. If hooks are in scope, give them a re-entering DISPATCH or a malicious mock ([callbacks](#callbacks-and-reentrancy-models)).
- **When you verify a periphery contract, a trusted simplified mock of the core** keeps the scene small. Label it under-approximate and name the core properties it assumes.

### Name every instance

Ghost keys, `using`, `link` and dispatch need a distinct contract name for every address. Add empty subclasses, used only for naming:

```solidity
// certora/harnesses/Instances.sol
contract TokenA is DummyERC20Impl {}
contract TokenB is DummyERC20Impl {}
contract Vault0 is VaultHarness { constructor(IFactory f) VaultHarness(f) {} }
contract Vault1 is VaultHarness { constructor(IFactory f) VaultHarness(f) {} }
```

- Take several contracts from one file with `"path/File.sol:TokenA"`. A verbatim copy of the file under a new contract name also works.
- Some contracts are their own share token (a lending pool or an ERC4626 vault). Keep each one in `parametric_contracts` so its token functions are instantiated.

### Link addresses

- `link` pins an address field or an immutable to a scene contract: `"Vault0:asset=TokenA"`, `"Config:_VAULT0=Vault0"`.
- `struct_link` pins address fields inside structs or namespaced storage: `"Vault0:config=Config"`. The docs warn that it may over-constrain structs that share a field name, which is an under-approximation. Check the call resolution.
- The `links` block does the same from the spec, including mapping entries:

```cvl
using Vault as vault; using Pool as pool; using Manager as manager;
using ModuleA as moduleA; using ModuleB as moduleB;
links {
    vault.POOL               => pool;
    manager.moduleById[_]    => [moduleA, moduleB];
}
```

- Where no link reaches the field, re-require the back-reference in the rule: `require vault0.config() == config, "deployment wiring";`. This is an under-approximation; report it.

Linking pitfalls:

- **A linked field cannot change.** One-time setters then always revert and their rules pass vacuously. Filter them out with a `noLinkingMethods(f)` definition, and check them in a second scene with the links removed.
- **A linked slot is never zero.** Do not express "fresh" through it. Use a quantifier instead: `require forall address t. balanceByToken[t][user] == 0;`.
- **Keep summary files in sync with the links.** A DISPATCHER whose callee is now linked is dead code. A missing `links` entry produced a spurious asset loss.
- **Wildcard summaries did not fire on calls that linking had resolved.** This left a mixed real and ghost model and a spurious counterexample. Fix it in one of three ways:
  - use an exact `Contract.f` entry or append `ALL`;
  - leave the callee unlinked;
  - summarize its getter: `function _.manager() external => managerCVL() expect address;`.
- **Pin a contract to a hard-coded address** with the `address` conf key when the code uses a constant address (Permit2, or a mock the code expects at a fixed address).

### Choose the parametric scope

- `parametric_contracts` limits what `method f` ranges over. Choose it per rule. In one governance audit, restricting `f` to the main contract hid donation front-running: the finding was caught only because the token mock was in scope. Rules about front-running and donations need the token mocks in scope.
- A filter that leaves no valid instantiation makes the whole spec fail. Put such rules in their own spec file.
- Exclude harness-only methods, and direct calls on linked peers, by name: `filtered { f -> f.contract == currentContract && !isHarnessOnly(f) }`.

### Organise spec files

- **Give each scene one `using` owner.** CVL rejects duplicate summaries across an import closure. `using` aliases do not always propagate through chained imports, so mirror the imports.
- **Split the summaries into three kinds of file:**
  - a base file with the safe, shared summaries;
  - a call-resolution file with the dispatch lists;
  - opt-in files with the risky abstractions.
- **Keep wildcards and summaries out of the shared setup.** One audit's base file carried a warning to keep risky summaries out of it. An imported wildcard cannot be overridden by a later `methods` block. Never import two alternative snippets together.
- **Express scenarios as swappable imports.** Audits used a `using X as target` header per variant, a `using-<Variant>.spec` file per implementation, or a configuration spec import.

### Shape the initial state and the peers

- **Parametric rules start from havoced storage, not from the constructor.** Prove an invariant and `requireInvariant` it, let a harness constructor call `setup` so the invariant base case is meaningful, or `require` the state with a reason.
- **Shape a peer contract with `Sload` hooks instead of writing a mock.** Interval bounds on addresses stay cheap for the solver:

```cvl
hook Sload uint256 len peer.modules.length { require len == 1, "scene has one module"; }
hook Sload address m peer.modules[INDEX uint256 i] { require m == currentContract, "the module under test"; }
hook Sload address t peer.token { require t == tokenA || t == 0, "zero or the scene token"; }
```

- **Give scene contracts distinct, fixed addresses** when ordering or `address(0)` causes noise: `require asset == 0x11; require currentContract == 0x12; require e.msg.sender == 0x13;`. This is an under-approximation; report it.
- **Do not assume tokens or users are distinct by default.** Aliasing found a Low-severity bug in one audit: a sell and a buy of the same asset. Write helpers that handle aliasing: `if (u1 == u2) { requireBalance(u1); return; }`. Add separations only as labelled reachable-state facts: `require maker != currentContract, "reachable-state fact";`.
- **Bound configuration ghosts by what the factory allows:** `ghost uint256 protocolFee { axiom protocolFee <= maxProtocolFee(); }`. Prove the bound on the factory.
- **Over-approximate a resolution helper rather than prune it:**

```cvl
function otherVaultCVL(address v) returns address {
    address any;
    if (v == vault0) { return vault1; } else if (v == vault1) { return vault0; } else { return any; }
}
```

  `require v == vault0 || v == vault1` would drop the third case, which is an under-approximation.
- **Replace a configuration contract with CVL** that reads its immutables directly (`config._PROTOCOL_FEE`), and prove one equivalence rule per replaced function.
- **Bound a hashed-key mapping to the live keys** with `Sload` hooks and persistent ghosts that name them. This is an under-approximation, and it requires filtering out the delete functions.
- **An optional dependency** stays in the scene with optimistic dispatch and a `!= 0` guard at every call. Prove the guard, and `satisfy` both branches.

### Delegatecall facets, clones and factories

- **Merge delegatecall facets into the host with `contract_extensions`.** Report every `exclude` entry ([conf keys](cvl-config-and-timeouts.md)).
- **Give code that only runs through `delegatecall` a host mock** with the caller's storage layout:

```solidity
contract HostMock is HostStorage {
    address impl; // conf: "link": ["HostMock:impl=Migration"]
    function migrate() external {
        (bool ok, ) = impl.delegatecall(abi.encodeWithSignature("migrate()"));
        require(ok);
    }
}
```

  Unroll a modifier that delegatecalls into a second implementation the same way, with the target address linked.
- **EIP-1167 clones:** use `prototype` with `dynamic_bound` ([conf keys](cvl-config-and-timeouts.md)). The clone appears as `X$Clone1` in the call resolution. This is an under-approximation: at most n creations, of the listed implementations only.
- **Or model the factory in CVL.** Make the address injective, revert on redeployment, and share the same ghost between `predict` and `deploy`:

```cvl
persistent ghost mapping(address => mapping(bytes32 => bool)) deployed;
ghost cloneAddress(address, bytes32) returns address {
    axiom forall address i1. forall address i2. forall bytes32 s1. forall bytes32 s2.
        cloneAddress(i1, s1) == cloneAddress(i2, s2) => (i1 == i2 && s1 == s2);
}
function deployCVL(address impl, bytes32 salt) returns address {
    if (deployed[impl][salt]) { revert(); }
    deployed[impl][salt] = true;
    return cloneAddress(impl, salt);
}
```

  Add `require cloneAddress(impl, salt) != 0` and require that it differs from the scene contracts, labelled. An external factory you do not model should either revert or return an arbitrary address.
- **A `CREATE2` hook can pin the created address:** `hook CREATE2(uint value, uint offset, uint length, bytes32 salt) address v { require v == expected; created = created + 1; }`.
- **Stop the default havoc of an internal deploy helper:** `function _.deploy(uint256, bytes32, bytes memory) internal => NONDET;`.
- **A NONDET keccak of a CREATE address is unsound for factory-authorization rules.**

## Write the methods block

```cvl
methods {
    function totalAssets() external returns (uint256) envfree;
    function _.onSlash(address, uint256) external optional => DISPATCHER(true);
    function Math.mulDiv(uint256 x, uint256 y, uint256 d) internal returns (uint256) => mulDivDownCVL(x, y, d);
    function _.balanceOf(address a) external => balanceOfCVL(calledContract, a) expect uint256;
    function _.transfer(address to, uint256 v) external with (env e)
        => transferCVL(calledContract, e.msg.sender, to, v) expect bool;
    function _.permit(address,address,uint256,uint256,uint8,bytes32,bytes32) external => NONDET ALL;
    function _.decimals() external => PER_CALLEE_CONSTANT;
    function _.upgradeToAndCall(address, bytes) external => HAVOC_ALL DELETE;
}
```

- **`envfree`** marks a function that reads no environment. The Prover checks each declaration and reports an error if the function uses the environment.
- **`optional`**, placed after `external`, lets one shared methods file list functions that are absent from some scenes. For selectors, keep the signature in a comment beside any literal number.
- **Internal and external entries differ:**
  - An internal entry names the defining contract, and its struct parameters need `memory` or `calldata`. An external entry names the deployed contract, and its struct parameters take no location.
  - For an inherited internal function, use the most-derived contract (`HarnessName.hasRole`). Another receiver was rejected or silently missed.
  - An internal summary on a `public` function intercepts only internal calls, and an external summary does not affect internal calls. In one audit, assertions inside a summary missed the external path. To summarize both, write both entries or munge `public` to `internal`.
  - Public functions of an external library run by DELEGATECALL. Summarize them as `Lib.f(...) external`. A whole-library catch-all, `function Lib._ external => NONDET;`, accepts only NONDET or HAVOC (docs). It was used where the sanity rule otherwise timed out.
- **Wildcards `_.f(...) => X expect T`** apply to any receiver. Forms seen:
  - `expect void`
  - `expect (bool, bytes memory)`
  - `expect address[]`
  - `expect (uint256) ALL`

  A wrong `expect` changes the ABI decoding: an `AccessManager`-style `canCall` returns `(bool, uint32)`. Keep one shared wildcard file.
- **Wildcards capture every function with that signature.** A token wildcard on `transfer` also hits any other contract's `transfer(address,uint256)`. Keep a real implementation where its semantics matter (WETH deposit and withdraw), and add a canary inside the model: `assert token == tokenA || token == tokenB, "outside scene";`.
- **Application policy.** `ALL` applies the summary at every call site, including resolved ones. `UNRESOLVED` applies it only when the callee is unknown.
  - Audits append `ALL` to external wildcards so they also fire on resolved calls.
  - The behaviour observed in one audit matches a default of `UNRESOLVED` for external wildcard entries. Check the methods-block docs for your Prover version rather than relying on the default.
- **`DELETE`** removes the method from the scene and from parametric rules, and keeps the summary for calls from code. Uses:
  - upgrades: `HAVOC_ALL DELETE`;
  - `extsload`, `multicall`, `eip712Domain`: `NONDET DELETE`;
  - `name()` with `PER_CALLEE_CONSTANT DELETE`, for memory-partitioning failures;
  - an unimplemented `getStorageAt`, which failed static analysis;
  - user entry points, removed to focus admin rules.

  It is an under-approximation for parametric rules; list every deleted method in the report.
- **`with (env e)`** passes the caller's environment to the summary. In an external summary, `e.msg.sender` is the calling contract. In an internal summary, it recovers `msg.sender` for assembly that reads `caller()` (Solady `_checkRoles`), and it carries `e.block.timestamp` into the summary.
  - `calledContract` is the callee.
  - `executingContract` is the contract running the code; use it as the holder in internal SafeERC20 summaries.
  - `require e.msg.sender == currentContract` inside a wildcard internal summary is wrong when another scene contract also runs that code. Use `executingContract`.
- **Spell user-defined value types (UDVTs) as `Contract.Type`** and expect the base type: `function _.mul(Lib.UD60x18 x, Lib.UD60x18 y) internal => mulCVL(x, y) expect uint256;`. A wildcard spelled with the base type (`uint256` for the id) silently matched nothing, so the real function ran. In `--method` signatures a UDVT lowers to its base type.
- **Constant summaries:**
  - `ALWAYS(c)` for a literal, e.g. `function M.moduleId() external returns (uint256) => ALWAYS(3);`.
  - `ALWAYS(true)` on a harness seam such as `_useModel()` switches a model on.
- **Confirm that every summary applies.** Set `assert_autofinder_success: true` so the run fails when an internal summary cannot be matched (in one audit, a `sqrt` summary did not apply until the library was munged to the OZ implementation). Add a `satisfy` that reaches the summary ([Verify every model](#verify-every-model)).

### Resolve unresolved calls with dispatch lists

```cvl
methods {
    unresolved external in Vault.execute(address, bytes) => DISPATCH [
        TokenA.transfer(address, uint256),
        _.onCallback(bytes)
    ] default NONDET;
    unresolved external in _._ => DISPATCH [ _.allocate(address, uint256) ] default HAVOC_ALL;
    unresolved external in Router._ => DISPATCH(use_fallback=true) [ handler._ ] default NONDET;
    unresolved external in Admin.emergencyCall(address, bytes) => DISPATCH [ Utilities.nop() ] default NONDET;
}
```

- **List, per entry point, exactly the functions it may reach.** Add an always-reverting implementation to each list, or robustness properties pass vacuously. The reverting mock's own initializer must not revert.
- **The `default` sets the soundness.** `HAVOC_ALL` over-approximates the unknown targets. `NONDET` and `HAVOC_ECF` assume they do not touch the caller, which is an under-approximation; report it.
- **`DISPATCH(optimistic=true)` prunes targets outside the list.** It is sound when only the address was lost and the selector is a compile-time constant.
- **`use_fallback=true` adds the fallbacks of scene contracts.** One audit used it in both directions.
- **`DISPATCH [ ] default NONDET`** neutralizes an arbitrary-call admin function. Report it as an excluded behaviour.
- **On path explosion, run one target per job**, or move to a typed CVL dispatch: `if (token == tokenA) return tokenA.balanceOf(e, a); ...`.

## Choose a summary

| Summary | Effect | Soundness | Use when | Audit use |
|---|---|---|---|---|
| `NONDET` | Arbitrary return value, no state change, fresh value on each call | Over for view and pure code. **Under** for state-changing code: drops writes and reentrancy | View or pure code the rule does not measure | 768 specs: oracles, emitters, heavy math |
| `HAVOC_ECF` | Arbitrary return value; havocs other contracts but not the caller | Under: assumes no reentrant change to the caller | Untrusted calls when reentrancy is covered elsewhere | Yield-distribution calls; a DISPATCH default |
| `HAVOC_ALL` | Havocs every contract, the caller included | Over, the most conservative; invariants on the caller usually break | Upgrades, arbitrary calls, the default for self-calls | `upgradeToAndCall`, `havocAll()` harness |
| `AUTO` | Default for unresolved calls: NONDET for view, havoc otherwise | Over; wipes non-persistent ghosts and counterparty storage | Only as the explicit default for a truly unknown callee | `_.isApproved(address) external => AUTO` |
| `ALWAYS(c)` | Returns `c` | Under: pins one value | Receiver magic values, off-chain-only branches, case splits verified on both sides | `ALWAYS(0x150b7a02)`, `ALWAYS(false)` for an RPC-only path |
| `CONSTANT` | One arbitrary value for every call in the rule | Under unless the real value is constant within the rule | Price within one rule; tick spacing with a single pool | 71 specs |
| `PER_CALLEE_CONSTANT` | One arbitrary value per callee | Under unless constant per callee | `decimals()`, `asset()` | 34 specs |
| `DISPATCHER(true)` | Inlines every scene implementation with the sighash; prunes others | Under: unknown implementations dropped. It can explode paths; the timeout docs then suggest AUTO | The callee is one of the scene contracts | 534 specs; it resolves the call rather than abstracting it |
| `DISPATCHER(false)` | Scene implementations plus a havoc case | Over | The callee may be outside the scene | Rare |
| `DISPATCH [...] default X` | Per call site list | As the default | A known set of targets per entry point | 94 specs |
| Ghost or CVL function | Deterministic uninterpreted function, or an exact CVL model | Over for a deterministic view function. Requires and axioms make it under unless proven | Consistency across calls, math, tokens, oracles | 574 specs |

Notes on the choices:

- **NONDET returns a fresh value on each call.** It breaks preconditions read twice, such as a frozen flag, an oracle read twice, or a preview and the actual amount that the code assumes equal. Use a ghost function keyed by the inputs instead: `function _.ownerOf(address h) external => ownerG[h] expect address;`.
- **NONDET on a state-changing function is unsound:**
  - It hides the authorization of `upgradeToAndCall`. One wallet audit routed it to a CVL function that ran the real factory check instead.
  - It hides money flow on ETH sends; one audit used it there and labelled it.
  - On an internal function, it drops the callee's writes.
- **NONDET on the validation function under test makes rules vacuous.** A NONDET signature check never reverts, which is fine only for rules about successful calls.
- **NONDET cannot return dynamic types.** Return a fresh local instead: `function nondetString() returns string { string s; return s; }`.
- **CONSTANT adds aliasing.** It made a per-slot monotonicity rule stricter, which is acceptable; it is unsound for rules that need distinct values.
- **The DISPATCHER options:**
  - DISPATCHER wildcards did not bind on parametric mapping getters, and contract-qualified DISPATCHERs were rejected.
  - `auto_dispatcher` applies `DISPATCHER(optimistic=true)` to every unresolved call with a known sighash ([conf keys](cvl-config-and-timeouts.md)).
- **Uninterpreted-return witness.** Record that a check ran and on which subject, and return an arbitrary verdict:

```cvl
methods { function Lib.isSolvent(address user) internal returns (bool) => isSolventCVL(user); }
ghost mapping(address => bool) solvencyChecked;
ghost mapping(address => bool) solventVerdict;
function isSolventCVL(address user) returns bool { solvencyChecked[user] = true; return solventVerdict[user]; }
rule borrowChecksSolvency(env e, uint256 amt, address user) {
    require !solvencyChecked[user];
    mathint debtBefore = debtOf(user);
    borrow(e, amt, user);
    assert debtOf(user) > debtBefore => solvencyChecked[user];
}
```

  It generalizes to "the access, health or signature check ran on the right subject". Verify the check itself in a separate rule.
- **`nondet_difficult_funcs` NONDETs difficult view and pure internal functions automatically** (docs). This is an over-approximation. One audit pasted the reported functions and their difficulty scores into the spec as explicit summaries.
- **`optimistic_fallback`** sends empty-calldata calls to the scene fallbacks, and an EOA receives the ETH. It is an under-approximation. A `CALL` hook `require argsLength == 0 => rc == 1;` that forces success of plain sends is the same assumption.

## Math summaries

**Use exact CVL models that keep the reverts.** Several audits did this:

```cvl
methods {
    function _.mulDiv(uint256 x, uint256 y, uint256 d) internal => mulDivDownCVL(x, y, d) expect uint256;
    function _.mulDiv(uint256 x, uint256 y, uint256 d, Math.Rounding r) internal => mulDivCVL(x, y, d, r) expect uint256;
    function _.sqrt(uint256 x) internal => sqrtCVL(x) expect uint256;
}
function mulDivDownCVL(uint256 x, uint256 y, uint256 d) returns uint256 {
    if (d == 0) { revert(); }
    mathint r = (x * y) / d;
    if (r > max_uint256) { revert(); }
    return assert_uint256(r);
}
function mulDivUpCVL(uint256 x, uint256 y, uint256 d) returns uint256 {
    if (d == 0) { revert(); }
    mathint r = (x * y + d - 1) / d;
    if (r > max_uint256) { revert(); }
    return assert_uint256(r);
}
function mulDivCVL(uint256 x, uint256 y, uint256 d, Math.Rounding r) returns uint256 {
    if (r == Math.Rounding.Floor) { return mulDivDownCVL(x, y, d); }
    if (r == Math.Rounding.Ceil)  { return mulDivUpCVL(x, y, d); }
    assert false, "rounding mode not modelled";
    return 0;
}
function sqrtCVL(uint256 x) returns uint256 {
    uint256 r;
    require r * r <= x && x < (r + 1) * (r + 1), "floor square root";
    return r;
}
```

- **The assume-style variant hides reverts:** `require d != 0; return require_uint256(x * y / d);`. Use it only for value rules, never for revert or liveness rules. One audit called `assert d != 0` the "pessimistic" form and `require d != 0` the "optimistic" form. A `// TODO revert` comment in a model is an open under-approximation.
- **Put `assert_uint256` after the revert guards.** It creates a cast-safety check.
- **Trap the unmodelled rounding modes with `assert false`.** Rules that call the code then carry `require r == Math.Rounding.Floor || r == Math.Rounding.Ceil, "summaries support only these";`.
  - OZ below v5 uses `Up`, v5 uses `Ceil`, and `Expand` also rounds up. One audit tested `uint8(r) % 2 == 1`.
  - A directional summary that maps only `Ceil` to rounding up makes `Expand` round down. Another audit's summary ignored the rounding argument entirely.
- **Write relational, division-free models for heavy ray math.** One switch selected the precise or the abstract model; it removed about 1285 bit-vector divisions:

```cvl
function rayMulCVL(uint256 x, uint256 y) returns uint256 {
    uint256 z;
    require z * RAY() <= x * y + RAY() / 2 && x * y + RAY() / 2 < (z + 1) * RAY(), "half-up";
    return z;
}
```

  It drops overflow reverts, which is an under-approximation for revert rules. Another audit's division-free variant used `require xy >= res * z && res * z + z > xy`.
- **Use uninterpreted functions with only the axioms the proof needs** for exp, ln, pow and release factors:

```cvl
ghost expCVL(uint256) returns uint256 {
    axiom expCVL(0) == 10^18;
    axiom forall uint256 a. forall uint256 b. a <= b => expCVL(a) <= expCVL(b);
}
methods { function Rates.releaseFactor(uint256 last) internal returns (uint256) with (env e) => releaseCVL(last, e.block.timestamp); }
ghost releaseG(uint256) returns uint256 { axiom forall uint256 dt. releaseG(dt) <= 10^18; }
function releaseCVL(uint256 last, uint256 nowTs) returns uint256 {
    if (nowTs <= last) { return 0; }
    return releaseG(assert_uint256(nowTs - last));
}
```

- **Check every axiom against the real function.**
  - In one audit, the real `exp2` was not monotone between adjacent inputs. Its axiom was scoped to the reachable inputs and labelled as falling short of a formal proof.
  - Prove the boundary case (`elapsed == 0`) with the real function.
  - One audit's pow model warned that some of its axioms might not hold once rounding is involved.
  - An exponent table `expTable(0) == 1 ... expTable(18) == 10^18` used with `assert base == 10, "unexpected use"` traps any other input.
- **Model accrual and index growth as ghosts keyed by time:** `function Logic.getIndex() internal returns (uint256) with (env e) => indexCVL(e.block.timestamp);`. Add axioms that the index is `>= RAY` and monotone, and that it equals `RAY` when no time passed or the rate is 0.
  - A monotone rate model of elapsed time, in a file labelled `_SAFE`, is arguable when the real rate depends on utilization. Say so.
- **Make epochs an axiomatized ghost:**

```cvl
ghost epochOf(uint48) returns uint256 {
    axiom forall uint48 t. (t >= START() && t - START() < DURATION()) => epochOf(t) == 0;
    axiom forall uint48 t1. forall uint48 t2. t2 - t1 == DURATION() => epochOf(t2) == epochOf(t1) + 1;
}
methods { function Vault.currentEpoch() internal returns (uint256) with (env e) => epochOf(require_uint48(e.block.timestamp)); }
```

- **Replace non-linear products with uninterpreted functions that carry axioms:** zero, commutativity, monotonicity, `>= a` when `b > 0`, distributivity and sign.
  - Help quantifier grounding by restating an instance as a `require` at the terms you need: `require mulG(c, w + d) == mulG(c, w) + mulG(c, d);`. This is sound only if the axiom is.
  - MSB, LSB and log2 work the same way, with bracketing axioms.
- **Share-conversion ghosts:** state that round-up equals round-down or round-down plus 1, plus symmetry, cancellation and monotonicity. Another audit used floor bracketing.
- **Tables and layers:**
  - A piecewise-exact table gives exact values at pinned ticks, a bounded range elsewhere, and a consistent inverse (a TickMath-style library).
  - A monotone bijection pair modelled TickMath; its axioms were checked by exhaustive offline computation. Its wrapper's `require isValidTick(tick)` drops revert paths. Use `assert` for inputs that "should never happen".
  - One audit layered its tick, price and swap math libraries: prove each layer's axioms with the layer below summarized. A deterministic twin without axioms is cheaper when the rule needs no math facts.
- **Replace bit operations:**
  - Use pack and unpack inverses: `require amount0(delta) == x && amount1(delta) == y;`, with the getters verified separately (a packed balance delta).
  - A weak XOR encoding gave one value two results. Use shift and add, `/` and `%` for bit fields (`roles / 4 % 2 != 0`), or a `precise_bitwise_ops` conf ([conf keys](cvl-config-and-timeouts.md)).
- **Summarize loops instead of unrolling them.**
  - Unroll a fixed window by hand inside a summary (a 24-bucket sum).
  - Summarize a search loop by a ghost index constrained to be `len` or a matching position. This is an over-approximation: it does not force "not found implies no match".
- **Never summarize the arithmetic a rounding rule is about.** Run rounding rules on the exact code or an equivalent model.
  - In one audit, time-decay fee axioms were proven, but they cannot express that the fee rounds to 0, which was a Low-severity finding.
  - Identity decimal summaries masked a decimal-truncation bug.
  - One audit summarized the very library under test.
  - Exact models keep 1-wei findings visible.
- **Reuse the CVL function as the expected value:** `assert bid == mulDivUpCVL(sell, price, 10^27);`.
- **Weak models are for bug finding or `satisfy` only.** Fixed ratios (2:1, 3:1), a constant-sum curve in place of the real one, a price fixed at 1, and a model its own authors flagged as heavily under-approximate all fall here. Report each one.
- **`-divideNoRemainder true` is internal and UNSOUND.** It assumes every division is exact and hides every rounding bug. Never use it for a reported verdict.

## Token models

**Dummy ERC20 contracts.** Use `TokenA is DummyERC20Impl` with `DISPATCHER(true)`; they are exact for a standard token.
- Mocks carry bugs: a `balances[to] - 1` and an inverted rate, or a permit with an inverted deadline. Give each mock sanity, round-trip and "mock works" rules.
- A checked harness can carry the sum fact: `require(balanceOf[from] + balanceOf[to] <= totalSupply)`.
- Replacing a rebasing token with a plain ERC20 needs a conservativeness argument, such as monotonicity.

**CVL ghost ERC20.** It is cheaper, and it keys every token by `calledContract`:

```cvl
methods {
    function _.balanceOf(address a) external => balanceByToken[calledContract][a] expect uint256;
    function _.transfer(address to, uint256 v) external with (env e)
        => transferCVL(calledContract, e.msg.sender, to, v) expect bool;
}
ghost mapping(address => mapping(address => uint256)) balanceByToken;
ghost bool revertsInsteadOfFalse;
function transferCVL(address token, address from, address to, uint256 v) returns bool {
    if (token == 0) { revert(); }
    if (balanceByToken[token][from] < v) {
        if (revertsInsteadOfFalse) { revert(); }
        return false;
    }
    balanceByToken[token][from] = assert_uint256(balanceByToken[token][from] - v);
    balanceByToken[token][to] = require_uint256(balanceByToken[token][to] + v); // UNDER: overflow neglected
    return true;
}
```

- **Never debit with `require_uint256(bal - v)`.** It prunes the insufficient-balance path, which makes revert and liveness rules over the model meaningless. Contest participants hit this in one audit, and another audit's ledger had it too. Branch with `if (bal < v) revert();` as above.
- **Supporting pieces:**
  - A `nondetSuccess` flag models tokens that return false.
  - `persistent ghost decimalsCVL(address) returns uint8` handles decimals.
  - A supply axiom bounds the totals (`supplyByToken[t] <= max_uint128`).
  - Summarizing the contract's own ERC20 internals into the same ghost lets the sum invariant be a `usum`. Recipes are in [cvl-patterns.md](cvl-patterns.md).
- **Mixed real and ghost models produce spurious counterexamples.** When a wildcard routes through CVL, keep one real token only where needed, branching on `if (token == weth) { return weth.transferFrom(e, from, to, v); }`.

**SafeERC20 routed to scene tokens:**

```cvl
methods {
    function _.safeTransfer(address token, address to, uint256 v) internal with (env e)
        => safeTransferCVL(e, executingContract, token, to, v) expect void;
}
function safeTransferCVL(env e, address holder, address token, address to, uint256 v) {
    env te;
    require te.msg.sender == holder && te.msg.value == 0, "token call from the holder";
    require te.block.timestamp == e.block.timestamp, "same block";
    bool ok;
    if (token == tokenA) { ok = tokenA.transfer(te, to, v); }
    else if (token == tokenB) { ok = tokenB.transfer(te, to, v); }
    else { assert false, "token outside the scene"; }
    if (!ok) { revert(); }
}
```

- **A contract call inside a CVL function, written without `@withrevert`, prunes the paths where that call reverts.** The same goes for `require ok`. Both weaken liveness rules; report it. It is uncertain whether `@withrevert` followed by `revert()` propagates the revert in every Prover version. Before you rely on it, `satisfy` that the summarized call can revert.
- **Some audits set the internal flag `-cvlFunctionRevert true` for `revert()` in CVL functions**; one set it to `false`. Use it only after a probe shows that reverts are not propagated.

**Token variants and aliasing:**
- Add an always-reverting token, a fee-on-transfer token and a hook token (ERC-777) through DISPATCH lists. Reports that assume a standard ERC20 (no fee, no rebasing, no reentrancy) must say so; in one audit, a Medium-severity ERC-777 issue was found manually.
- Do not assume distinct tokens. One audit proved an identical-asset and a separate-asset variant in one spec.
- Pinned decimals hide truncation bugs. Keep one job with symbolic or non-18 decimals (one audit ran 17 and 16).
- Front-running and donation rules need the mocks in `parametric_contracts`, and the pool's outgoing allowances set to zero: `require forall address a. token.allowance[currentContract][a] == 0;`.
- Bound an unchecked legacy token (WETH9 on solc 0.4) with an `Sload` hook that states physical plausibility (`require v < 2^128, "cannot own this much"`), not with a blanket `require` in rules.

**ERC1155 and ERC721:**
- Replace an assembly ERC1155 (Solady) with ghosts: `ghostBalance[owner][id]` as `mathint`, approvals and supply. Reproduce the full revert set: non-payable, authorization, `to == 0`, overflow, and per-element balance.
- Unroll batches for `ids.length <= 3`, with a `forall` balance precondition. Make the read summaries opt-in.
- Give the receiver a nondet revert: `bool rejects; if (rejects) { revert(); }`.
- `_.onERC721Received(...) external => ALWAYS(0x150b7a02);` and the ERC1155 magic values `0xf23a6e61` and `0xbc197c81` keep the single and batch paths consistent. Without them, the havoc causes spurious `safeMint` reverts.

**Native ETH:**
- Read `nativeBalances[currentContract]` directly.
- Route sends to a `FallbackCaller` mock with an env that carries `msg.sender == caller`, `msg.value == amount` and the same timestamp.
- A WETH deposit summary forwards `msg.value` and reverts for a non-WETH target.
- Rules about payable functions that must not revert need `require nativeBalances[e.msg.sender] >= e.msg.value;`.
- Do not assert that a contract holds no ETH. Self-destruct, beacon withdrawals and pre-deployment sends can fund it (one audit dropped that invariant).

## Oracles, rates, external protocols and time

- **Uninterpreted oracle with axioms.** Prices are implicitly constant within the rule:

```cvl
methods { function _.getQuote(uint256 amt, address base, address quote) external => quoteCVL(amt, base, quote) expect uint256; }
ghost quoteCVL(uint256, address, address) returns uint256 {
    axiom forall uint256 x. forall address b. forall address q. quoteCVL(x, b, q) < 2^230;
    axiom forall uint256 x1. forall uint256 x2. forall address b. forall address q.
        x1 > x2 => quoteCVL(x1, b, q) >= quoteCVL(x2, b, q);
}
```

  One audit used a strict `>`, which is too strong for an oracle that rounds; check each axiom against the real oracle. The upper bound is an under-approximation; report it.
- **Key the price by timestamp** so it is fixed within a block and free across blocks: `function _.getPrice(address t) external with (env e) => priceCVL(t, e.block.timestamp) expect uint256;`. Add `> 0` only as a labelled assumption.
- **Use one 0-ary ghost `rateCVL()` for both the live and the cached getter.** Do this only after proving them equal, as for a preview and the actual value.
- **Price variants, all under-approximations:**
  - a three-valued price (labelled UNSAFE);
  - a memoized non-zero price, which hides the assumption that the price is at least 1;
  - a depeg band;
  - stale-price variants through mock setters;
  - a settable oracle harness that the Prover havocs;
  - a rate with a lower bound.
- **Axiomatize a pluggable component** (an interest model, `rate < WAD`) at three levels: NONDET, an axiomatized ghost, or DISPATCHER to the real implementation. Pick the level per property.
- **Climb the external-protocol ladder only as far as the property needs:**
  1. NONDET;
  2. a simple swap that pays exactly the requested outputs;
  3. a full CVL pair with persistent ghost reserves and a dummy LP token.

  Show independence from external state with `havoc reserve0; havoc reserve1;`. Validate the model against the code, e.g. `maxDifference(real, model, 1)`: in one audit, hand-written models had `reserve0`/`reserve1` copy-paste bugs and a wrong `msg.sender`.
- **Other external models:**
  - Model static registries as CVL arrays: `function _.getTargets(address a) external => targetsCVL(a) expect address[];` with `return [targetA];`.
  - Key a fee ghost by exactly the inputs of the real fee function, so quote and send agree.
  - Track opt-ins with a ghost `optedIn[calledContract][who][where]` and CVL opt-in and opt-out functions.
  - A liquid-staking protocol became ghost totals with a nondet growth of at most 2x per epoch. That is an over-approximation argument; state it.
  - A message router summary records outbound messages as an indexed log: count, destination, and a hash of receiver and data.
- **Beacon and deposit contracts:**
  - `function _.deposit(bytes, bytes, bytes, bytes32) external => NONDET;`.
  - Merkle and SSZ proof checks are NONDET, so the report must say proof validity is assumed.
  - A factor ghost `<= WAD` assumed in one spec must be proven in another.
- **Use a fresh env inside summaries that call scene contracts.** Otherwise `msg.sender` is the wrong contract:

```cvl
function callPeerCVL(env e, address caller, uint256 v, uint256 amt) returns uint256 {
    env e2;
    require e2.msg.sender == caller && e2.msg.value == v, "the peer sees the calling contract";
    require e2.block.timestamp == e.block.timestamp, "same block";
    return peer.process(e2, amt);
}
```

  Pass `executingContract` as `caller` from the methods entry. Forgetting `msg.value` breaks ETH accounting.
- **Defer checks explicitly:** reroute the deferred status check through CVL, record the requested accounts in a ghost, call the check in the rule, and prove separately that the framework always runs it.
- **Meta-transactions:** `function Vault._msgSender() internal returns (address) with (env e) => msgSenderCVL(e);` returns `e.msg.sender` unless the sender is the forwarder, and a ghost otherwise. A NONDET `_msgSender` is sound only in views.
- **Access control models:**
  - Make `canCall` an unconstrained ghost mapping.
  - Have a `permitted(caller, target)` summary revert when not permitted, and assert "success implies permitted".
  - Use NONDET when access control is out of scope, and report the exclusion.
- **Hook permissions:** model them as an uninterpreted `hasPermissionCVL(hooks, flag)`, with an explicit, labelled `require !hasPermissionCVL(...)`.
- **Time:**
  - A `TIMESTAMP` hook keeps time monotone and bounded:

```cvl
ghost mathint lastTs { init_state axiom lastTs >= 86400; }
hook TIMESTAMP uint256 t {
    require to_mathint(t) >= lastTs, "time is monotone";
    require t < 2^32, "bounded timestamp";
    lastTs = t;
}
```

  - The bound is itself an assumption: in one audit, such a bound became an Informational finding.
  - `init_state axiom` applies only to invariants; a rule starts from a havoced ghost.
  - A `GASPRICE` hook pins the gas price within a transaction.
  - Timestamp-keyed summaries broke the built-in `viewReentrancy` rule, so run it in a separate setup.
  - Removing interest by requiring equal timestamps is an under-approximation.

## Callbacks and reentrancy models

- **Nondet callback mock:** the flash-loan callback loops `numIterations` times and calls a lender function chosen by storage variables, with nondet arguments. Set `contract_recursion_limit 2` and `summary_recursion_limit 2`.
- **Route a callback into the verified contract:** `function _.payOut(address a, address b, uint256 c) external with (env e) => currentContract.payOut(e, a, b, c) expect void;`. This needs `optimistic_summary_recursion` with a limit of 1 when it re-enters. Where routing recursed, one audit fell back to NONDET and disclosed it.
- **Recursion** ([conf keys](cvl-config-and-timeouts.md)):
  - Optimistic recursion ignores the recursive path, which is unsound.
  - A summary that calls back into the summarized function makes the Prover havoc that call. Use a Solidity harness override instead.
  - Factories must be NONDET or `auto_dispatcher` generates false recursion.
  - An interest-model dispatch recursed inside PRBMath, and limiting the recursion would have been unsound, so one audit used NONDET.
- **Callback summaries:**
  - `_.onFlashLoan => DISPATCHER(true)` runs the scene receivers.
  - NONDET assumes the callback touches nothing.
  - A summary that reproduces the callee's access check and records the forwarded sender.
  - Honest and dishonest bidder mocks with DISPATCHER.
- **Self-calls via `address(this).call`**, from most to least conservative:
  1. `DISPATCH [] default HAVOC_ALL`;
  2. `DISPATCH(optimistic=true) [every non-view method]` with `contract_recursion_limit 1` and `optimistic_contract_recursion`;
  3. the same list without the function itself.
- **Modular reentrancy with asserted preconditions:**
  - Each summary of a self-call asserts its preconditions.
  - It then havocs everything.
  - It re-requires the invariants and the lock state.
  - A separate rule proves each re-required fact.

```solidity
contract VaultHarness is Vault { function havocAll() external { this.havocAll(); } } // inner call summarized
```
```cvl
methods { function VaultHarness.havocAll() external => HAVOC_ALL; }   // filter it out of parametric rules
function reenterCVL(env e) {
    address lockBefore = lockHolder(); mathint inFlight = ethInFlight;
    havocAll(e);
    require lockHolder() == lockBefore, "lock restored, proven by lockRule";
    require ethInFlight == inFlight, "proven by inFlightRule";
    require nativeBalances[currentContract] >= sumDeposits() + ethInFlight, "invariant, proven separately";
}
function executeCVL(env e) { assert lockHolder() != 0, "precondition of execute"; reenterCVL(e); }
```

  `ethInFlight` is the ETH-in-flight ghost: add `msg.value` before the havoc and subtract it after.
- **Trusted-call accounting:** flag the summarized calls and treat every other `CALL` as untrusted.

```cvl
persistent ghost bool summarizedCall; persistent ghost bool untrustedCall;
function nondetUintCVL() returns uint256 { summarizedCall = true; uint256 v; return v; }
hook CALL(uint g, address addr, uint value, uint argsOffset, uint argsLength, uint retOffset, uint retLength) uint rc {
    if (summarizedCall) { summarizedCall = false; } else { untrustedCall = true; }
}
rule noUntrustedCalls(method f, env e, calldataarg args) {
    require !summarizedCall && !untrustedCall;
    f(e, args);
    assert !untrustedCall;
}
```

  This relies on the `CALL` hook firing at summarized call sites. One audit's spec comment says the opposite, that it fires only on calls that are not summarized, so the sources conflict. Confirm with a probe rule that `satisfy`s a summarized call reaching the hook. Transient guards, strong invariants and view-reentrancy hooks are in [cvl-patterns.md](cvl-patterns.md).
- **Recorder summaries with sticky flags:**
  - Set flags such as `if (pool != expectedPool) { foreignCall = true; }` and `if (user != expectedOwner) { wrongSubject = true; }`.
  - Then write one-line rules over all methods.
  - Correlate calls with `lastPullToken` and `lastPullAmount`.
- **Call-occurred ghosts:** `yieldDistributed`, `statusChecked` and `executeCalled` support `assert executeCalled => f.selector == sig:execute(bytes).selector`.
- **Snapshot state at call time inside an internal summary** and count the calls; reset the counters at rule start.
- **A pass-through recorder through an external `_orig` copy changes `msg.sender`** and adds a parametric method; filter it out.
- **Assertions inside summaries check every call site.** For example, `assert receiver == currentContract;`, or `requireInvariant` on the callee argument. Confirm that the summary is hit on both the internal and the external path.
- **Revert-capable nondet summaries** record the choice in a ghost:

```cvl
ghost bool innerReverted;
function maybeRevertCVL() returns uint256 {
    bool shouldRevert; innerReverted = shouldRevert;
    if (shouldRevert) { revert(); }
    uint256 r; return r;
}
rule revertPropagates(env e, uint256 x) { outer@withrevert(e, x); assert innerReverted => lastReverted; }
```

  Prove the inner function's revert conditions separately. To check error selectors, choose the error as a `bytes4` and expose the selectors in the harness.
- **Duplicate mocks for guards:** give `GuardMockA` and `GuardMockB` `DISPATCHER(true)`, reset both, configure mock 1, then assert that mock 1 recorded the pre- and post-checks and mock 2 did not.
- **Capture values from inside a loop** with a per-iteration internal summary: `_._processEntry(...) internal => sumEntryCVL(entry) expect bytes32`.
- **Logged summaries** of mulDiv, mint and burn count their calls; reset the counts with `require count == 0`. A logged summary must stay semantically identical to the unlogged one.
- **Persistent ghosts survive havoc but hide the effect of unresolved calls.** Pair them with a canary assert in the dispatch summary.

## Crypto, hashing and decoders

- **ecrecover axioms**, required at rule start. Uniqueness rules re-execute from the same storage with a different `r`, `s`, signer or nonce and assert a revert:

```cvl
function ecrecoverAxioms() {
    require forall uint8 v. forall bytes32 r. forall bytes32 s. ecrecover(to_bytes32(0), v, r, s) == 0;
    require forall uint8 v. forall bytes32 r. forall bytes32 s. forall bytes32 h1. forall bytes32 h2.
        h1 != h2 => (ecrecover(h1, v, r, s) != 0 => ecrecover(h2, v, r, s) == 0);
    require forall bytes32 h. forall uint8 v. forall bytes32 r1. forall bytes32 r2. forall bytes32 s.
        r1 != r2 => (ecrecover(h, v, r1, s) != 0 => ecrecover(h, v, r2, s) == 0);
}
```

- **P-256, WebAuthn and `getSigner` as ghosts with injectivity axioms:**

```cvl
ghost verifyG(bytes32, uint256, uint256, uint256, uint256) returns bool {
    axiom forall bytes32 m1. forall bytes32 m2. forall uint256 r. forall uint256 s. forall uint256 x. forall uint256 y.
        (verifyG(m1, r, s, x, y) && verifyG(m2, r, s, x, y)) => m1 == m2;
}
ghost signerOf(uint256, uint256) returns address {
    axiom forall uint256 x1. forall uint256 y1. forall uint256 x2. forall uint256 y2.
        signerOf(x1, y1) == signerOf(x2, y2) <=> (x1 == x2 && y1 == y2);
}
```

  The summary is correct only if a separate `uniqueSigner` rule proves injectivity on the real factory. That proof needed a `loop_iter` and a `hashing_length_bound` large enough for the whole creation code, a munge padding the creation code to 32-byte alignment with its own equivalence rule, and the side condition that the value before the cast is at most `max_uint160`.
- **Signature checks as recorded side effects:** the verifier summary may revert nondeterministically; on success it records that it ran and for which message type. Rules assert both. This checks *that* and *for what* signatures are verified; signature soundness is assumed and must be reported.
- **Other ECDSA models:**
  - a storage-mapping mock `recoverMock[hash][keccak256(sig)]` that reverts on 0;
  - `toEthSignedMessageHash` as a persistent ghost function;
  - for lifecycle rules only, `verifyOrderSignature => ALWAYS(true)` with `domainSeparator => ALWAYS(0)`, with signature validity covered separately.
- **EIP-712:**
  - Summarize the name to a constant CVL string, and `computeDomainSeparator` to NONDET.
  - Delete `eip712Domain`.
  - Model the order hash as a persistent ghost function of all fields, with a verdict ghost `sigOk[hash]` and an ERC-1271 verdict `isValid1271(wallet, hash)`.
  - Enums map to `uint8` keys; coerce UDVTs at the boundary.
  - A settlement hash can be an injective ghost without side effects.
- **keccak:**
  - `optimistic_hashing` with `hashing_length_bound` (default 224 bytes) is an under-approximation. Size the bound from the real preimage ([conf keys](cvl-config-and-timeouts.md)).
  - Comment out `creationCode` in a CREATE2 computation, or replace assembly keccak with `keccak256(abi.encode(key))` and prove the equivalence.
  - An id model that allows hash collisions drops injectivity, which is sound for safety rules.
  - A key ghost that ignored one input of the real hash was an under-approximation.
  - Inverse-hash ghosts tie a hash back to its fields at the call site (position keys).
- **A constant hash summary is a pitfall.** `hashItem(...) => ALWAYS(0x1234)`-style summaries make every hash equal, so rules about distinct items become wrong or vacuous. Use an injective ghost instead.
- **Decoders become deterministic ghosts keyed by the payload, with a reverts ghost and the shape facts from the code:**

```cvl
ghost decodeReverts(bytes) returns bool;
ghost decodedAmount(bytes) returns uint256;
ghost decodedRecipient(bytes) returns address;
function decodeCVL(bytes payload) returns Codec.Transfer {
    Codec.Transfer t;
    if (decodeReverts(payload)) { revert(); }
    require t.amount == decodedAmount(payload), "deterministic decoder";
    require t.recipient == decodedRecipient(payload), "deterministic decoder";
    return t;
}
```

  This is an over-approximation: the payload decodes to arbitrary but deterministic values. Call the same summarized decoder from the rule through a harness wrapper, so the spec and the code see the same values. Keying by `keccak256(data)` works too.
- **Decoder pitfalls:**
  - Bytes results need a fresh `bytes` with `require r.length == len` and `keccak256(r) == sliceG[keccak256(buf)][start]`. An uninterpreted summary that returns `bytes` fails ("hashblob cannot be converted"), so use an identity CVL function instead.
  - CVL `keccak256` over dynamic bytes passed across the boundary was content-blind; mutation testing found it. Decode on the Solidity side in a harness and compare scalars.
  - One persistent ghost for a calldata-parsing helper used at two call sites saw dirty high bits differently under bit-vector theory.
- **Heavy crypto:** summarize signature-copy loops (`length == sigs.length / 65`); use nondet curve points; model modular exponentiation as `(b ^ e) % m`.

## Assembly-heavy libraries

These assembly patterns broke the Prover's analyses or its assumptions in past audits:

| Assembly pattern | Failure | Fix |
|---|---|---|
| Free-memory-pointer rewinds | Spurious always-revert (SANITY_FAIL) | Munge, shim or harness bypass |
| Pointer bumps | Points-to failure, unresolved calls, unconstrained decoded values | CVL replacement, e.g. `_.partition() internal => partitionCVL() expect (uint256[] memory)` returning `[1, 2]` |
| Keccak slot seeds | Storage analysis failure | Ghost model |
| Non-memory-safe struct hashing | Selector recovery failure, so AUTO havoc | NONDET, munge, or drive the internal executors through `h_*` harness wrappers |
| Wrong `memory-safe` annotations | The analysis trusts the annotation (a Medium-severity finding in one audit) | Report "assembly is memory-safe" as an assumption |

- **Replace role bitmaps such as Solady OwnableRoles with ghosts keyed by contract and user:**
  - Intercept `hasAnyRole`, `hasAllRoles`, `_checkRoles` (with env), `_setRoles`, `_updateRoles` and `rolesOf`.
  - Exclude the ownership-handover functions that touch keccak-seeded slots, with a reason.

```cvl
methods {
    function _._checkRoles(uint256 role) internal with (env e) => checkRoleCVL(executingContract, e.msg.sender, role) expect void;
    function _._grantRoles(address u, uint256 role) internal => grantRoleCVL(executingContract, u, role) expect void;
}
ghost mapping(address => mapping(address => mapping(uint256 => bool))) hasRoleG; // single-bit roles
function checkRoleCVL(address c, address caller, uint256 role) {
    assert role == ROLE_A() || role == ROLE_B(), "model covers single-bit roles only";
    if (!hasRoleG[c][caller][role]) { revert(); }
}
```

- **Shim libraries:**
  - Shim EnumerableSetLib through a file-granular `packages` remapping placed before the general prefix: `"lib/utils/EnumerableSetLib.sol=certora/shims/EnumerableSetLib.sol"`. Prove the shim's ADT laws separately.
  - Summarize immutable-args reads (`id()`, `factory()`) at both internal and external call sites (LibClone).
  - Make event emitters and non-memory-safe hashing helpers NONDET.
- **More library fixes:**
  - Turn `unsafeMemoryAccess` into a CVL array lookup.
  - Build `_asSingletonArrays` results in CVL.
  - Route `toString` through a harness so that the points-to analysis succeeds.
  - Yul contracts need `yul_abi` and munged entry points.
- **CVL has no MSTORE or MLOAD hooks.** A memory handoff read from CVL sees a fresh frame and always reads 0. Bundle the write and the read in one harness function (wallet ERC-1271).
- **Check assembly against a Solidity twin** by storage comparison:

```cvl
rule flipMatchesSolidity(env e, int24 tick) {
    storage init = lastStorage;
    flipAsm@withrevert(e, tick) at init; bool revA = lastReverted; storage sA = lastStorage;
    flipSol@withrevert(e, tick) at init; bool revB = lastReverted; storage sB = lastStorage;
    assert revA <=> revB;
    assert !revA => sA[currentContract] == sB[currentContract];
}
```

  An assembly ERC20 helper can instead be checked against a recording mock and a `CALL` hook on the selector.
- **Prove every ghost replacement faithful** with the same reverts, the same effects, a frame on an arbitrary key, and a reachability check. See the template in [Verify every model](#verify-every-model).

## Harness contracts

- **Write `VaultHarness is Vault` with getters and wrappers:**
  - getters for private or nested state, constants and conversions;
  - wrappers over internal library functions;
  - error selectors exposed for `bytes4` comparisons;
  - a dummy external function that forces an external library into the scene.

  Prefer direct `contract.field` access in CVL ([storage access](cvl-patterns.md#storage-access)); once it was available, getters were marked "no longer needed". Library-caller harnesses with `external pure` wrappers and flattened struct parameters test libraries in isolation.
- **Override hooks to cut scope.** Overriding `_afterTokenTransfer` or `_claimRewards` with an empty body is a scope cut, such as trusted incentives. Report it. Adding `virtual` changes neither the behaviour nor the call stack.
- **Split a multiplexed entry point** into single-action wrappers. Prove them faithful by whole-storage equality against the original, then filter the original out.
- **Use twins and extracted formulas:**
  - Twins without normalization, or with rounding up, separate rounding from logic and test a fix.
  - Extracting a formula into the harness needs an equivalence lemma back to the real entry point.
- **Loop and harness-only helpers:**
  - Loop helpers mirror the code's skip filter.
  - Looping getters such as `isSorted` come with length-bounded invariants, which is an under-approximation.
  - Harness-only mutators must be filtered out (`isHarnessOnly(f)`). Harness methods leaked into parametric rules in one audit.
- **Base cases and history:**
  - Use constructor injection for invariant base cases (empty pools).
  - Call normalizers, such as a reward-accrual function, at rule start.
  - Use `deleteTraces()` to erase legitimately different history for additivity rules.
- **Initializers and upgrades:**
  - A harness constructor can initialize the upgradeable contract without `_disableInitializers`, so the constructor is a real invariant base case.
  - Exclude the real `initialize`, and require initialization through storage: `require currentContract.ext_openzeppelin_storage_Initializable._initialized > 0, "initialized";`.
  - Summarize the implementation getter to a ghost (UUPS).
- **Helper contracts:**
  - `FallbackCaller`;
  - `AlwaysRevertingAccount`;
  - a simple reentrant attacker;
  - `Utilities` with `nop()`, `havocAll()` and `justRevert()`;
  - a stub with an empty body whose behaviour is modelled in a CVL summary;
  - slot-exposure getters with `noStorageCollisions()` requires.
- **Storage extension for ERC-7201 or diamond storage:** `contract Ext { /** @custom:certoralink 0x...slot */ Vault.VaultStorage vs; }` with `"storage_extension_harnesses": ["Vault=Ext"]`, or `storage_extension_annotation` with `ext_<namespace>` names ([conf keys](cvl-config-and-timeouts.md)).
- **Add no-op `HOOK_*` functions** to capture values mid-call:

```diff
+        HOOK_beforeBurn(amount); // MUNGED: observation point, no behaviour change
         staked.burnShares(total, amount);
+    function HOOK_beforeBurn(uint256 a) internal {}
```
```cvl
methods { function Queue.HOOK_beforeBurn(uint256 a) internal with (env e) => beforeBurnCVL(e, a); }
function beforeBurnCVL(env e, uint256 a) { assert a <= mirrorBalance - vault.unvested(e), "burn within backing"; }
```

  The same seam can capture a prophecy value: `require FINAL_TICK == tick;` inside the hook, where the rule refers to `FINAL_TICK` before the call. It can also read pre-call storage into a mirror ghost, or set a flag proving "only f reaches the inner call".
- **Partial and renamed harnesses:**
  - Harnesses that copy part of an internal function are assumptions.
  - Key harness views by raw `bytes32` rather than a UDVT.
  - Rename harness entries so that resolution does not confuse them with library internals.
  - A harness mirror of a nested mapping needs an invariant that the mirror equals the real mapping.

## Munging

Munge only when a harness, summary or link cannot do the job. Two audits verified without any munge, and one contest's rules prohibited source changes.

**When to munge:**
- Assembly the Prover cannot analyse (see the table above), including unaligned `mload`. Proof-only padding to 32-byte alignment helps here.
- Packed `uint256` bitfields: replace them with typed structs plus decoded-field overloads marked `/// @dev CERTORA MUNGE`.
- Computation that must become summarizable: extract it into a function, or replace a Babylonian sqrt with OZ `sqrt` so the wildcard fires. Inlining a helper also falls here.
- Delegatecall unrolling and a unique clone prefix.
- Visibility changes: `private` to `internal`, `public` to `internal` to summarize, `external` to `public` for a harness constructor. Also `virtual` seams.
  - Scope a seam to the call site you need. A broader seam made the single-call case vacuous.
- Ghost bookkeeping state, such as a rank or a deletion time, marked `// HARNESS`. Give it its own consistency invariant: an off-by-one (`length + 1` after a push) slipped in.
- Struct-field reordering for a hook state machine, and `@custom:storage-location` NatSpec.
- Absolute imports instead of relative ones, which avoids duplicate compilation.
- Removing an unimplemented always-reverting body, agreed with the team.
- Commenting out a redundant `require` so you can prove it as an invariant.
- Applying the customer's pending fix. State it in the report.
- Vyper: add an interface and getters, and replace a heavy function.
- One audit made a DELEGATECALL branch `return true` and reported that the verification does not cover DELEGATECALL. Report every such cut the same way.

**How to munge:**
- Keep the changes as `certora/patches/*.patch`. Apply them with `munge.sh` (`git apply`) and revert them with `unmunge.sh` (`git apply -R`), guarded by `--check`. A Makefile with munge, record and revert targets also works.
- Head each patch with a "CERTORA VERIFICATION MUNGE" block that says:
  - why the change is needed;
  - why it is behaviourally equivalent;
  - which confs need it;
  - the apply and revert commands;
  - "never commit the applied state to src/".
- Mark every change with `MUNGED: <reason>`. The munged tree must be reproducible from the pristine source plus the patch. Munged code must not be used in production.
- Report every munge as a code change. Diff the submitted sources against the audited commit: in one audit, the sources carried an undisclosed `require(index < 10000)`.

**Back every munge with an equivalence check:**
- a `mungedEquivalence` rule over the original and the munged function. One audit's version had a bug: `rev2 = rev1 && lastReverted` should have used `||`;
- a bounded equivalence, for example up to 10 elements; report the bound;
- a controlled experiment and mutation testing (for a memory-reset munge; see [spec-validation.md](spec-validation.md)).

## Verify every model

A model is wrong more often than the code. Check every summary, mock, axiom, harness and munge before you trust a verdict that depends on it.

**Equivalence confs import only the definitions.** Run a standalone conf on a wrapper contract that exposes the real library. Import the CVL definitions but not the summary file: the summary would replace the function under test, and the proof would be circular or vacuous.

```cvl
import "../models/MathDefinitions.spec";   // CVL functions only, no methods summaries
rule rayMulMatchesCVL(uint256 a, uint256 b) {
    uint256 c = rayMulDownCVL@withrevert(a, b); bool cRev = lastReverted;
    uint256 s = rayMulDown@withrevert(a, b);    bool sRev = lastReverted;
    assert cRev == sRev, "revert mismatch";
    assert !cRev => c == s, "value mismatch";
}
rule rayConstantMatches() { assert RAY() == 10^27; }
```

- For a domain-restricted model, `require` the modelled domain, `assert !solReverted`, and add in-rule `satisfy` statements with `independent_satisfy`.
- Share one definitions file between the summary and the proof, so that the proof covers exactly the formulas the summary uses.
- Keep these equivalence and axiom specs in a `meta/` folder:
  - one equivalence rule per replaced function, plus `rule sanityWithSetup() { satisfy true; }`;
  - axiom tests that assert each axiom against exact CVL math (`mulDivAxiomsTest`);
  - proofs of assumptions on the real component, such as "the interest timestamp equals the block timestamp".

**Re-check axioms with `use rule`.** Run the axiom checks in the same job as the rules that need them: `use rule assetsToSharesAxiom; use rule mulDivAxiomsTest;`. One audit imported the symbolic library and the library's own spec together, then wrote `use rule <libraryRule>;` to re-run the library rules against the summary.

**Faithfulness template for a ghost replacement:** same reverts, same effect, frame on an arbitrary key, and a witness:

```cvl
rule mintModelFaithful(env e, address to, uint256 id, uint256 amount, address holder, uint256 q) {
    require ghostBalance[to][id] == to_mathint(balanceOf(to, id));
    require ghostBalance[holder][q] == to_mathint(balanceOf(holder, q));
    mathint supplyBefore = ghostSupply[id];
    storage init = lastStorage;
    mint@withrevert(e, to, id, amount) at init;   bool realRev = lastReverted;
    mintCVL@withrevert(e, to, id, amount);        bool modelRev = lastReverted;
    assert realRev == modelRev, "same reverts";
    assert !realRev => to_mathint(balanceOf(to, id)) == ghostBalance[to][id], "same effect";
    assert !realRev => to_mathint(balanceOf(holder, q)) == ghostBalance[holder][q], "frame";
    assert !realRev => ghostSupply[id] == supplyBefore + amount;
    satisfy !realRev;
}
```

- Bound batches with `require ids.length <= 3 && amounts.length <= 3;`. A length mismatch exercises the mismatch revert.
- Split large equivalences by case. A value family split by case and a revert family split by cause partition the inputs, and together imply `realRev <=> modelRev`.
- Alternatively, put a real and a model contract (`RealX`, `ModelX`) in one scene and compare them.
- Turn on bit-vector theory in the equivalence tier only ([conf keys](cvl-config-and-timeouts.md)).

**Label every model, and carry the label into the report.**
- Use `_SAFE` and `_UNSAFE` file suffixes.
- Classify each model as equivalent, over-approximate or under-approximate, and name the under-approximations per rule.
- Tag individual lines, for example `// sound: pure function`, `// TODO: UNSOUND` or `// UNSAFE summary`.
- Mark generated summaries `// AI GENERATED - CHECK THIS`. Keep them opt-in and labelled UNSOUND until verified.
- Annotate each modelling decision with the counterexample that motivated it.

**Self-test every model:**
- Write summary-test wrappers that `satisfy res != 0`, and one `satisfy` per summary branch. In one audit, a lower-bound summary had contradictory requires (`>` and `<=`), so every rule through it passed vacuously.
- Write a write-then-read probe for each ghost model.
- Write "mock works" rules, and test token mocks in isolation (one audit's permit mock had an inverted deadline).
- Write mirror witnesses: `satisfy` a change, then assert agreement. Mirror-correctness rules check the wiring only.
- Write a validation rule for each tracking assumption, plus helper meta-rules.

**Confirm that summaries apply.** Set `assert_autofinder_success: true`. Add a ghost flag set inside the summary and `satisfy` that flag. Check the call resolution for every summarized call site.

**Prove the assumptions that the models rely on, each in its own rule:**
- A frame lemma on the real `withdraw` justifies its summary in the hard health-factor rule.
- An ordering flag, set once accrual has run, justifies summarizing `getIndex` to the cached index.
- `noSelfCalls` justifies `require e.msg.sender != currentContract`.
- `onlyTrustedSender` justifies a filter.
- "preview equals actual" justifies a shared ghost.
- `uniqueSigner` justifies injectivity.
- Verified summaries carry their constraints, and a separate rule on the real function asserts them.
- Layer-by-layer proofs justify layered math models.
- Required invariants re-assumed inside a model must be proven elsewhere. An unproven CVL model of a callee is an open item (a `// FIXME` that asks for the equivalence proof).
- Axioms checked outside the Prover, by exhaustive computation, are acceptable (TickMath). Mark partial proofs as partial, e.g. proven only for `liquidity == 1`.

**One SAFE axiom that turned out too strong.**
- A share-conversion ghost in a file labelled `_SAFE` stated `convertG(x, y, z, false) <= y` unconditionally, while its comment said `x <= z =>`.
- Together with the symmetry axiom it implies `convertG <= min(x, y)`, which is false for `x > z`.
- The "safe" model therefore under-approximated and could hide bugs. Another audit had the same flaw in an inactive axiom.

Lessons:
- Test every axiom against exact CVL math.
- Parenthesize implications: `=>` is right-associative and binds looser than `&&`.
- Watch for copy-paste bugs between twin ghosts.
- Do not trust an unproven "ceiling" formula: `(x * y + 1) / z` is not a ceiling.

**Practice:**
- Use a summary everywhere except in the rounding-sensitive rules. Re-prove summarized properties in sibling specs without the summary, with one environment per summary choice.
- Report each model as "replaced by an equivalent CVL model", or list it as an assumption with its label.
- Mutation-test the models and munges as well as the code ([spec-validation.md](spec-validation.md)).
