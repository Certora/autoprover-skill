# Hash collisions: which to assume away and which to report

A hash collision is two different inputs with the same hash value. The feasibility of finding such a collision determines whether you can assume the collision cannot happen. Feasibility depends on two facts: how many bits of the hash the code keeps, and who chooses the inputs.

## What the prover assumes

The prover treats the full 256-bit `keccak256` as injective (distinct inputs give distinct outputs). A rule over full hashes of fixed-size values gets no collision counterexample, and needs no `require` against one. A hash over a `bytes` or `string` value whose length is not a multiple of 32 is the exception: see *Hashes over variable-length bytes* below.

When the code keeps only part of a hash, that part is not injective. Examples are a cast to `uint128`, `bytes20` or `address`, a mask, a shift, and a `%`. The prover can then pick two inputs whose kept bits are equal. A counterexample that demonstrates such a pair is not spurious by default. It is a collision, and this file decides whether an attacker can find it.

An encoding ambiguity is not a hash collision. Examples are `abi.encodePacked` over two dynamic values, or a key that leaves out a field that tells two records apart. The two inputs to the hash are then already the same bytes, so the collision costs nothing. Never assume it away.

## Hashes over variable-length bytes

The prover hashes memory word by word. When a `bytes` or `string` value has a length that is not a multiple of 32, its last word is only partly data. The prover then models the bits that the hash keeps from that word imprecisely. So the prover can report two different inputs with the same full `keccak256`. This is a modeling artifact, not a collision an attacker can find. It typically appears where code copies or masks calldata word by word and then hashes the result: Merkle leaves over call data, signed payloads and permission masks. A constraint such as `data.length % 32 == 0` makes such a rule pass, and so do the lengths 32 and 64. That only confirms the cause: it does not cover the calls that matter, because ABI calls with arguments are 4 + 32k bytes long.

Do not try to fix this with conf options. `precise_bitwise_ops`, bitvector encoding and a different `hashing_length_bound` do not remove the cause. Do not close the property with proofs at a few chosen lengths either.

Summarize the hashing and prove the parts separately:

1. **Summarize the hash.** Replace the function that computes the hash with a CVL summary that returns a ghost, an uninterpreted function of fixed-size values: the fields, and the hash of each `bytes` part that the code hashes whole. Summarize at the point where the inputs are fixed-size values, not inside the byte handling.
2. **State injectivity as a trust assumption.** Equal ghost outputs imply equal inputs. This is the 2^128 collision bound for a full `keccak256`, so it is safe under *The rule* below. List it under trust assumptions in the report.
3. **Prove the byte handling without hashing, for every length.** Prove how the code builds the bytes that it hashes. For example, prove that each word of the masked data equals `data & ~mask` for that word. This rule has no hash in it, so the prover handles any length.
4. **Prove the property on the summary.** For example: equal leaves imply equal target, value class and mask, and equal masked data. With step 3, equal masked data implies that the two inputs agree on every fixed bit.

Write in the commentary how the three parts compose into the property. A rule with a counterexample from this artifact is not a "prover limitation" until this split is done.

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
