# Hash collisions: which to assume away and which to report

A hash collision is two different inputs with the same hash value. The feasibility of finding such a collision determines whether you can assume the collision cannot happen. Feasibility depends on two facts: how many bits of the hash the code keeps, and who chooses the inputs.

## What the prover assumes

The prover treats the full 256-bit `keccak256` as injective (distinct inputs give distinct outputs). A rule over full hashes of fixed-size values gets no collision counterexample, and needs no `require` against one. This holds for `bytes` and `string` values of any length too. A counterexample that looks like a collision of a full `keccak256` over bytes usually comes from how the bytes are read: see *Reads that do not match the last write* below.

When the code keeps only part of a hash, that part is not injective. Examples are a cast to `uint128`, `bytes20` or `address`, a mask, a shift, and a `%`. The prover can then pick two inputs whose kept bits are equal. A counterexample that demonstrates such a pair is not spurious by default. It is a collision, and this file decides whether an attacker can find it.

An encoding ambiguity is not a hash collision. Examples are `abi.encodePacked` over two dynamic values, or a key that leaves out a field that tells two records apart. The two inputs to the hash are then already the same bytes, so the collision costs nothing. Never assume it away.

## Reads that do not match the last write

The prover is imprecise when code reads memory or calldata at an offset that does not match the last write to that region. It models the read exactly only when the read starts where the last write started. Examples of reads that do not match:

- a single byte `a[i]` with `i` not a multiple of 32, or a slice such as `a[4:36]`, of bytes that were written as whole words, for example ABI-encoded calldata;
- `mload(p + k)` after `mstore(p, v)`, for any `k` other than 0;
- a word read inside a buffer that a copy or `abi.encodePacked` wrote at another offset;
- a word read that spans two earlier writes.

Such a read can return a value that the written bytes do not allow. The alignment to 32 bytes does not matter: a read at `p + 1` after a write at `p + 1` is exact, and a read at `p` after a write at `p + 1` is not.

The full `keccak256` over bytes is still injective. But two inputs can look different in the misaligned reads while the hashed bytes are the same, so the counterexample looks like a hash collision. It typically appears where code copies or masks calldata word by word and then hashes it: Merkle leaves over call data, signed payloads and permission masks. Byte-copy code that writes a word and then reads it at another offset, such as a plan that copies a range of bytes after an `mstore`, has the same problem without a hash.

Do not try to fix this with conf options: `precise_bitwise_ops`, bitvector encoding and `hashing_length_bound` do not change how the read is modeled. Do not close the property with proofs at a few chosen lengths either.

What to do, by case:

- **The rule or a harness helper makes the misaligned read.** Rewrite it to read whole words at the offsets where they were written. For calldata `bytes a`, these are the words at `a.offset + 32k`. Compare words, not single bytes or slices. To state a property about a byte, extract it from the word at a constant position, for example `(w >> 248) % 256` for byte 0 of the word. Do not shift by a symbolic amount: the prover over-approximates that.
- **The code under verification makes the misaligned read, and the result is hashed.** Summarize the hashing and prove the parts separately (below).
- **The code under verification makes the misaligned read, and no hash is involved.** Summarize the function that does the byte handling, with a ghost of the fixed-size values it returns. Prove what the summary claims in separate rules over the cases where every read matches its write, such as a copy that starts at the offset of the source write. List the other cases as a coverage gap.
- **None of the above applies, or the rewrite still fails.** Mark the rule expected-to-fail with the reason "prover limitation: read that does not match the last write". This is a coverage gap in the report, not a finding.

Summarize the hashing and prove the parts separately:

1. **Summarize the hash.** Replace the function that computes the hash with a CVL summary that returns a ghost, an uninterpreted function of fixed-size values. A ghost cannot take `bytes`. Pass the length and the words of each `bytes` part instead, with a bound on the length, for example 4 words for at most 128 bytes. Every rule must require each length to be at most the bound. Set the bytes past the length to zero in the words that the ghost takes, so that equal byte strings always give equal words. Summarize only functions that exist in the code: never add, move or copy code to make a function to summarize. If the hash is inline, summarize the smallest existing function that contains it. If that function also does the byte handling, the summary hides the byte handling: record it as a coverage gap.
2. **State injectivity as a trust assumption.** Equal ghost outputs imply equal inputs. First read the summarized code, and make sure that it hashes every input that the ghost takes and encodes them without ambiguity: no `abi.encodePacked` over two dynamic values, and no field left out (see *What the prover assumes* above). Only then is injectivity the 2^128 collision bound for a full `keccak256`, which is safe under *The rule* below. List it under trust assumptions in the report.
3. **Prove the byte handling without hashing, for every length up to the bound.** Prove how the code builds the words that it hashes. For example, prove that each word of the masked data equals `data & ~mask` for that word. Read each word where it was written. This rule has no hash in it. It covers every length up to the bound only when each read in the byte handling matches its write, as in a loop that reads and writes whole words at the same offsets. Otherwise, prove the cases where the reads match, and record the rest as a coverage gap.
4. **Prove the property on the summary.** For example: equal leaves imply equal target, value class and mask, and equal masked data. With step 3, equal masked data implies that the two inputs agree on every fixed bit.

Write in the commentary how the injectivity assumption, the byte-handling rule and the property rule compose into the property, and state the length bound as a coverage gap for longer inputs. A rule with a counterexample from a misaligned read is not a "prover limitation" until the case list above is worked through.

An example is a spec for an order exchange. It replaces the internal order-hash function with a ghost of the signed order fields. It replaces the signature verifier with an arbitrary but fixed verdict per hash. Then it proves that no fill path gets around the verdict for the hash.

## The different types of collisions and their feasibility

For a hash that keeps `n` bits:

- Collision (birthday bound): about 2^(n/2) hashes. If the attacker chooses both inputs, this bound applies.
- Second preimage: about 2^n hashes. If the attacker must match an input that someone else chose and fixed first, this bound applies. If the attacker can match any one of 2^k, k<n such inputs, the work drops to about 2^(n-k).
- Preimage (an input for a given hash value): about 2^n hashes.

| Bits kept | Typical source | Collision | Second preimage |
|---|---|---|---|
| 256 | `keccak256`, `bytes32` key | 2^128 | 2^256 |
| 160 | `address` from `CREATE2`, `bytes20(keccak256(...))` | 2^80 | 2^160 |
| 128 | `uint128`, `bytes16`, a 128-bit mask | 2^64 | 2^128 |
| 64 | `uint64`, an 8-byte tag | 2^32 | 2^64 |
| 32 | `bytes4` function selector | 2^16 | 2^32 |

The rule: if the attack costs at least 2^128 hashes, assume the collision away. Report every cheaper one. For scale, the Bitcoin network computes about 2^94 hashes a year, so 2^80 is in reach of a funded attacker and 2^64 is cheap.

## Which bound applies

Read who controls each input to the hash, and when.

- If one actor can supply both inputs, use the collision bound. A permissionless registry, where anyone can store data under a key derived from that data, is the usual case. The attacker hashes many candidates of two kinds, finds a pair that matches, and stores the harmful one first. If the attacker proposes the input that a victim later uses, use it too.
- If the other input was fixed before the attacker acted, and the attacker cannot change it, use the second-preimage bound. Use it only then. An existing honest user's id is an example.
- When you cannot tell, use the collision bound.

So a full `keccak256` key is safe either way. A 160-bit or 128-bit key is safe against second preimages, but not against collisions. A key of 64 bits or fewer is never safe.

## Properties (Phase 4)

If a key, an id or an address comes from part of a hash, ask two questions. Can two different inputs get the same key? Who gains if they do? State the answer as a property of the protocol. The data stored under a key is the data its own input describes. A second input with the same key cannot overwrite that data, be read as it, or take its place. Do not restate the cast. Look for three patterns:

- a store that silently keeps the first writer's data,
- a lookup by key that trusts the stored data,
- a check that compares keys but not the inputs behind them.

## Counterexamples (Phase 6)

When a counterexample rests on two different inputs whose kept hash bits are equal, read the code that computes the key. Find how many bits it keeps, and which bound applies under *Which bound applies*.

- At least 2^128: the collision is out of reach. Add a narrowly scoped `require` that the two specific inputs in the rule have different keys. Comment it with the bits kept, the bound, and the work. List it as a trust assumption.
- Less than 2^128: this is a finding. Mark the rule expected-to-fail with the reason "reachable hash collision", and keep it without a no-collision `require`. You can add a companion rule that requires distinct keys. If it is VERIFIED, it shows that the collision is the only path to the violation.

Never put a no-collision `require` in a shared helper or a `preserved` block where it covers rules you did not check against this file.

## Report (Phase 7)

A reachable collision is a finding like any other. Give the bits kept, the bound that applies, the work in hashes, and what the colliding input gets the attacker. Grade its severity by that impact, then lower it only when the work is near the 2^128 limit. A no-collision `require` at 2^128 or more goes under trust assumptions, with the bits kept and the bound.
