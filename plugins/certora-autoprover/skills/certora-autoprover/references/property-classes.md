# Property classes: the questions to work through

Naming a failure mode is not the same as asking a question. "Consider front-running" produces nothing. "An actor sees this call before it lands. What is that worth to them?" That question produces a property, or a reason there is none.

Work this list for every component in Phase 4, before you draft: the classes all targets share, then the section for your target. For each class, record the property it produced, or one line on why the component does not expose that surface. A class nobody mentions reads as a class nobody considered. That is how half a system ends up with no properties and the other half with twenty.

## Before any property: name who is harmed

Take each property and assume it is false. Name who is worse off. If the answer is "nobody, the system just behaves differently", the text describes the implementation. It is not a property.

The tell is simple. You wrote the property by reading one function body. A property derived from the code cannot fail, because the code is its definition. When the code is wrong, a green rule then certifies the bug instead of catching it.

## The classes

**Value conservation.** Can the total of everything the system owes exceed what it holds? Who can make that happen? This applies wherever claims are recorded against a pool: shares, debt, queued payouts, escrow, accrued rewards. Watch for claims outside the obvious accumulator, such as a pending queue or an uncollected fee.

**Who absorbs a change in value over time.** A flow captures an amount or rate at one moment, then acts on it later. In between, the backing moves through yield, loss, fee or a rate update. Someone absorbs that movement. This applies to every two-step flow: request then settle, queue then finalize, deposit then redeem, quote then execute. State the intended attribution. Do not state that the settled amount equals the amount recorded earlier. That form restates the implementation. When the attribution is wrong, that form is exactly the bug, and a green rule certifies it as correct.

**What going first is worth.** An actor sees a pending call. What is it worth to transact immediately before or after it? This applies wherever observable state feeds a price, rate, share count or fee, and some function updates that state. Express it as the absence of a profitable sequence. A call that commits value at a rate the caller cannot bound is exposed by construction. The missing bound is itself a finding.

**Which way each division rounds, and who gains.** Every division favors one side. This applies to any conversion between units, any truncation to a coarser precision, and any pair of functions that convert in opposite directions. State it this way: a round trip never returns more than it consumed, and a truncated remainder is refunded or accounted rather than dropped.

**The empty state and the first participant.** The component holds nothing, or one unit. What happens then? Can someone move its holdings directly and bypass the accounting meant to track them? This applies wherever a price or share is a ratio of two quantities, and either quantity changes from outside.

**Who the attacker is allowed to be.** For each privileged action, who performs it, and does your rule's adversary respect that? The ordinary half is that an unprivileged caller cannot reach a privileged effect. The other half is a discipline on every adversarial rule. Constrain the adversary so that it does not hold the privileges the source grants to trusted parties. A counterexample where a trusted administrator attacks the system it administers is not a finding. It crowds out the real ones. Privilege transitions belong here, including a handover that leaves a required role with no holder.

**Fees, splits and intermediaries.** Does the sum of what every party receives equal what was paid? Can a share be taken twice, skipped through another path, or applied to a quantity it was not meant for?

**Lifecycle.** Which states can the component be in? Which transitions exist? Which operations stay available in each state? The interesting properties connect the halves: an operation that survives a pause, a transition that strands no value, a state nothing leaves.

## Classes for a Solidity contract

**What must not be blocked, and who can block it.** Which operations must succeed, for whom, and who is in a position to stop them? A system satisfies every property of the form "if the call succeeds, the effects are correct" and is still unusable. This applies to a loop over participants. It applies to control handed to an address a participant chose. It applies to an operation gated behind a threshold or a queue position, and to a dependency on an external system that fails. Formalize it with a reverting call and an assertion that it did not revert. Model the untrusted callee as free to revert. There are two traps. A reachability or `satisfy` rule shows that one execution succeeds, which is a weaker claim. A minimum meant as a guard rail leaves a small position with no way out.

**Whether two inputs can share a key.** A key, an id or an address comes from part of a hash. Can two different inputs get the same key, and who gains if they do? This applies wherever the code casts, masks or shifts a hash before it uses the result as a key. `references/solidity/hash-collisions.md` gives the cost of each width and says when that cost is in reach.

**How stale a value from elsewhere is allowed to be.** The component reads values from an oracle, another contract, another chain, or a cache. The component acts on such a value. How old is it allowed to be at that moment? What does its age cost? This applies to any read whose source updates independently of the call that reads it.

**What a re-entering actor can do.** The component hands control to an address someone else controls. At that moment, which of its own invariants are temporarily false? Ask about state, not about code shape. "The transfer happens before the write" observes the implementation. The property is different: the invariant holds at the moment control leaves, or no re-entrant path exploits the gap.

**Two roles, one address.** Two parties in a flow are the same address. What happens then, and at the extremes of an amount? When the collapse breaks an accounting step, this is one property. Otherwise it is nothing.

## Classes for a Solana program

`reference/` below is the directory `certora-cvlr setup` writes (`references/solana/flow.md`, Phase 3).

**What going first is worth, on Solana.** `reference/properties.md` excludes front-running as an off-chain event: no rule can say who lands first, since the leader and bundles decide that. The profit is on-chain, and a rule can state it: run the first actor's handler, then the victim's, and assert that the victim gets what it would have got alone, or that the first actor ends with no more than it started with.

**What must not be blocked, and who can block it.** Which operations must succeed, for whom, and who is in a position to stop them? A system satisfies every property of the form "if the call succeeds, the effects are correct" and is still unusable. This applies to a loop over participants. It applies to a CPI into a program a participant chose. It applies to an operation gated behind a threshold or a queue position, and to a dependency on an external program that fails. Model the untrusted callee as free to fail.

For each instruction that lets a party take value out or end something it started (withdraw, redeem, claim, repay, unstake, cancel, close, execute, settle, liquidate), ask what state someone else, or an earlier step of the same flow, can leave behind that the entitled party cannot get past: lamports or tokens donated to an account the program expects to be empty, an emptied or a full collection, an account sized for fewer entries than it now holds, an authority, member or mint changed or removed in between, an index that moved on, a zero amount, the largest amount. State each as a claim from that one state, naming who acts, the state and the inputs: "after an outsider sends tokens to the vault's token account, a depositor can still withdraw their whole balance". A rule shows it by finding a successful call from that state. "Always succeeds, for every input" has no rule, because a call that fails by panicking is pruned rather than reported; state the states and inputs that matter instead, one property each. A minimum meant as a guard rail that leaves a small position with no way out is found this way.

For an instruction other flows depend on and anyone can call (a price or interest refresh before a liquidation, a crank that advances a queue), state that it returns no error when called with inputs the program accepts, on any state the program can reach, naming the inputs. That is checkable for the errors a handler returns, on a program that does not use Anchor. On an Anchor program the prover cannot follow the path that returns an error, so state what a successful call must change instead.

**How stale a value from elsewhere is allowed to be.** The component reads values from an oracle, another program's account, a sysvar, or a cache. The component acts on such a value. How old is it allowed to be at that moment? What does its age cost? This applies to any read whose source updates independently of the call that reads it.

**What a callee can do with the accounts it is given.** The component makes a CPI into a program someone else controls, passing accounts it then reads again. At that moment, which of its own invariants are temporarily false, and which of the passed accounts can the callee change? Ask about state, not about code shape. Solana forbids reentry into the caller, but not a callee writing an account the caller passed as writable, nor the caller trusting data it read before the call.

**Two roles, one account.** Two accounts in an instruction are the same account, or two parties are the same signer. What happens then, and at the extremes of an amount? When the collapse breaks an accounting step, this is one property. Otherwise it is nothing.

An instruction's accounts are inputs the caller chooses. Most Solana exploits are an account the program trusted without checking it, so ask each of these of every handler that reads or writes an account.

**Who signed.** Which accounts must have signed for this instruction to do what it does? A property states that the handler fails when that signer is missing, or is not the key the state names (an owner, an authority, an admin). Check the key against the state, not only the `is_signer` flag.

**Who owns the account.** Every account the handler deserializes and trusts must be owned by the program that defines its type: this program for its own state, the token program for a token account. A property states that an account owned by another program is rejected. In Anchor, `Account<T>` checks this and `AccountInfo` / `UncheckedAccount` do not.

**Which account it is.** An account of the right type and owner can still be the wrong one: another user's position, another pool's vault, a mint the pool does not use. A property ties each account to the state that names it (`has_one`, a stored key), and states that a substitute is rejected. Where only a PDA ties them, see the next paragraph.

**Where a PDA comes from.** A PDA's seeds decide who can make one and which state it belongs to. Check in the source that each handler derives the address from the seeds and the canonical bump, and that two different states cannot derive the same one. None of that is a property here: the prover gives each derivation an unconstrained address, so no rule can show that a wrong PDA, seed or bump is refused, or that a right one is accepted (recipe K13). Tell the user about a fault you find there, as something read in the source and not checked by the prover. What a property can state is what the handler then does with the account, and that the account's other constraints hold.

**Which program a CPI calls.** A CPI into a program id taken from an account is a call into whatever program the caller passed. A property states that the handler invokes only the program it means to (the token program, the system program, a known oracle).

**Closing and resizing an account.** Closing must move every lamport out, and leave nothing a later instruction can mistake for a live account in the same transaction. Resizing must keep the account rent-exempt and initialize what it adds. A property states each of those, and that a closed account cannot be used again.

**Arithmetic a release build does not check.** A Solana release build may wrap an integer operation that overflows instead of failing. Check `overflow-checks` under `[profile.release]` in the workspace `Cargo.toml` first: Anchor's workspace template sets it to `true`, and then an overflow fails the transaction. Where the program uses unchecked arithmetic, a property states that the result is in range, or that the handler rejects inputs that would leave it. Saying that a handler "cannot panic" is not a property: a panic only fails the transaction.

**Narrowing conversions.** `as` keeps the low bits of a value too large for the target type and says nothing, so the program goes on with a different value from the one it computed or was given. List the conversions to an integer of 32 bits or fewer in the program's source, leaving out tests: `grep -rnE '\bas (u8|u16|u32|i8|i16|i32)\b' <package>/src`. Literals, constants, enum discriminants and a type's `MAX` or `MIN` cannot lose a value; nor can a value that always fits. For each other site this component's instructions reach, ask whether some input the program accepts makes the value exceed the target: an argument, an account field, a length, a slot or a timestamp, or a value computed from them. Where one can, state the property the conversion puts at risk, in the protocol's terms: the price, spread, expiry, count or offset the program records or uses is the one the caller asked for or the one it computed, or the instruction rejects the input. A site only other components' instructions reach is theirs. Check it on the value before the cast (`cvlr_assert!(n <= u16::MAX as u64)` where the program stores `n as u16`), not on the narrow field it is stored in: the prover reads a narrow field stored from a computed value back whole (*Values the program cannot produce* in `reference/cvlr.md`), so an assertion on the stored field proves nothing about the truncation.

**The accounts the instruction does not declare.** `remaining_accounts`, and accounts a handler indexes by position, carry no constraint unless the code checks them. A property states what the handler must check before trusting one.

## Classes for a Soroban contract

`reference/` below is the directory `certora-cvlr setup` writes (`references/soroban/flow.md`, Phase 3).

**What going first is worth, on Soroban.** `reference/properties.md` excludes front-running as an off-chain event: no rule can say who lands first, since transaction ordering decides that. The profit is on-chain, and a rule can state it: run the first actor's function, then the victim's, and assert that the victim gets what it would have got alone, or that the first actor ends with no more than it started with.

**What must not be blocked, and who can block it.** Which operations must succeed, for whom, and who is in a position to stop them? A system satisfies every property of the form "if the call succeeds, the effects are correct" and is still unusable. This applies to a loop over participants. It applies to a call into a contract a participant chose. It applies to an operation gated behind a threshold or a queue position, and to a dependency on an external contract that fails. Formalize it as a function call that must succeed under the stated conditions. There are two traps. A reachability or `cvlr_satisfy!` rule shows that one execution succeeds, which is a weaker claim. A minimum meant as a guard rail leaves a small position with no way out.

**How stale a value from elsewhere is allowed to be.** The component reads values from an oracle, another contract, the ledger (timestamp, sequence), or a cached entry in its own storage. The component acts on such a value. How old is it allowed to be at that moment? What does its age cost? This applies to any read whose source updates independently of the call that reads it.

**What a callee leaves behind.** The component calls another contract and then goes on reading its own storage. At that moment, which of its own invariants are temporarily false? Soroban's host forbids reentering a contract that is already on the call stack, so the callee cannot call back in — but the caller can still trust a value it read before the call that the call was supposed to change, and a `try_` call that failed changed nothing while the caller may proceed as if it had. Ask about state, not about code shape.

**Two roles, one address.** Two address arguments of a function are the same address, or two parties are the same signer. What happens then, and at the extremes of an amount? When the collapse breaks an accounting step, this is one property. Otherwise it is nothing.

A Soroban contract's inputs are its arguments and its storage, and its gate is `require_auth`. Most Soroban exploits are an authorization the contract never asked for, an address it trusted without tying it to state, or an initialization it left open — so ask each of these of every function that reads or writes storage.

**Who must authorize.** Which address must have authorized this call for it to do what it does? A property states that the function succeeds only when that address authorized it — and that the address is the one the *state* names (the stored admin, the position's owner, the `from` of a transfer), not merely whichever address an argument happened to carry. The contract asking `require_auth` of an attacker-supplied address is the bug this class exists to catch. Formalize with `is_auth` as `reference/author.md`'s authorization section shows: record the condition, call, assert it held.

**Initialization, and what runs before it.** Who can run the constructor or `initialize`, can it run twice, and what does each function do on a contract where it has not run? A re-runnable initializer that overwrites the admin is a takeover. A function that works on uninitialized storage works on default values nobody chose. In a contract with an `initialize` function, these are properties; in one with a `__constructor` (soroban-sdk 22 and later), the host runs it once at deploy, so what remains checkable is what it establishes.

**Which entry, under which key.** Storage is key-value: an entry read under a key spelled differently from the one the writer used is a different entry, and the same logical key stored in two durabilities (instance, persistent, temporary) is two entries. A property ties each read to the entry the writer wrote: the balance read is the balance written, the admin checked is the admin stored. Rules cannot observe TTL or archival — that is host economics, excluded in `reference/properties.md` — but a value's round trip through the right key is the contract's own code.

**Which contract is called.** A cross-contract call to an address taken from an argument is a call into whatever contract the caller named. A property states that the function invokes only the contract the state names (the stored token address, the configured oracle) — that is this contract's code, checkable without following the call.

**Token movements.** When the contract moves SEP-41 tokens, does what it records match what the transfer moved, for exactly the parties involved? With `setup --token-model` on, balances are readable in rules and conservation is stated directly; the verdict then assumes a standard token (no fee on transfer, no hook), and the commentary must say so. Without the model, state the property over the contract's own storage, or skip it naming the unfollowed call.

**Arithmetic a release build does not check.** A release build may wrap an integer operation that overflows instead of failing. Check `overflow-checks` under `[profile.release]` in the workspace `Cargo.toml` first: with it set, an overflow fails the invocation and the host rolls the call back. Where the build wraps, a property states that the result is in range, or that the function rejects inputs that would leave it. Saying that a function "cannot panic" is not a property: a panic only fails the invocation. Amounts are `i128`, so ask separately about the negative range: a function that accepts a negative amount walks every balance check backwards.

## Where this sits among the three sorts

Most of these land as `safety_property` or `invariant`. The ones phrased as a profitable sequence land as `attack_vector`. A safety property can state that something must be possible, not only that something must not happen. "A holder with a sufficient balance can always exit" and "no participant can make another participant's withdrawal revert" are safety properties. They are the only place the blocking questions go. For a Solana program, state each from a named state and its inputs, as *What must not be blocked* in its section says: "can always exit" names neither and has no rule there.
