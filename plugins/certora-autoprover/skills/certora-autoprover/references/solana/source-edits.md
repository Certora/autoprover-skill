# Editing the program's source for one component

`reference/author.md`, `reference/judge.md` and the recipes name the edits AutoProver's own
editor makes to a program's source: `mock_fn`, `mock_method`, `redirect_module`, `exact_fixed`,
`narrow_fixed`, `native_math`, `native_muldiv`, `narrow_wide_int` and others. That editor's instructions are not
in `reference/`, and in this skill you make the edit yourself, at the barrier. This file gives the
shape of each edit the recipes send you to for a timeout, and what each one costs a verdict.

## What every such edit has in common

- **It is gated on the component's own feature**, `certora_unit_<module>`, which `setup` declares
  and which compiles only that component's build. The original stays byte for byte under
  `#[cfg(not(feature = "certora_unit_<module>"))]`, and the replacement goes under
  `#[cfg(feature = "certora_unit_<module>")]`. Gate on `certora` only an edit every component
  needs. A narrowed type under `certora` would change what every component's rules prove.
- **An edit inside a local library crate is the exception.** The unit features exist only in the
  program's own manifest, and `setup` forwards only `certora` to the libraries, so a
  `certora_unit_<module>` gate in a library compiles and never turns on. Gate such an edit on
  `certora`: it then applies to every component, and its cost is every component's.
- **It is made at the barrier**, like any change to the program's source. A generator names the
  edit, the item and the rules whose statistics call for it in a request. It writes any stand-in
  the edit calls into its own module, and hands back. An edit gated on one component's feature
  changes only that component's build, so the barrier re-runs the full `prove` of that component
  alone. An edit gated on `certora` re-runs every component.
- **It is recorded** in `certora/analysis/source_edits.json`: the file, the kind, the component,
  the reason, and the cost below. The judge weighs that cost, and the report repeats it next to
  the verdicts.
- **It compiles.** Run `certora-cvlr check` on the component after the edit. When `rustc` names
  errors spread across many files, the program uses the item in a way the edit does not cover.
  Take the edit back rather than chase them.

## `mock_fn`: a stand-in for one free function

The attribute replaces the function with a stand-in that has its signature, written in the
component's module:

```rust
#[cfg_attr(feature = "certora_unit_<module>", cvlr::mock_fn(with = crate::certora::specs::<module>::accrue))]
pub fn accrue(reserve: &mut Reserve, slot: u64) -> Result<()> { /* untouched */ }
```

Cost: the same as `mock_method`, below.

## `mock_method`: a stand-in for one method

`mock_fn` aliases a free function, and no alias reaches a method in an `impl` block. For one
method, duplicate it. The original stays as it is under `not(feature)`. The copy under the
feature has the same signature, and its body only calls the generator's stand-in, with the
receiver first and the method's arguments after it, in order:

```rust
impl Reserve {
    #[cfg(not(feature = "certora_unit_<module>"))]
    pub fn queued_liquidity_amount(&self) -> u64 { /* the original, byte for byte */ }
    #[cfg(feature = "certora_unit_<module>")]
    pub fn queued_liquidity_amount(&self) -> u64 {
        crate::certora::specs::<module>::queued_liquidity_amount(self)
    }
}
```

The stand-in is a free function in the component's module that takes the receiver as written
(`&Self`, `&mut Self` or `Self`), then the method's parameters. The copy's body is that one call,
with nothing the stand-in could have done itself. The same shape works for a method in a trait
impl. It does not work for a trait method the impl inherits from the trait's default body, since
the impl has no item to duplicate. When several methods need stand-ins that have to agree, or the
module's own state does, redirect the module instead.

## `redirect_module`: a stand-in for a whole module

Put one `cfg_attr` on the `mod` declaration, and write the stand-in as a new file under the
crate's `src/certora/mocks/`, mirroring the module's place in the tree. The `path` is relative to
the directory of the file that holds the declaration:

```rust
#[cfg_attr(feature = "certora_unit_<module>", path = "../certora/mocks/invokes/liquidity_layer.rs")]
pub mod liquidity_layer;
```

A module defined inline (`mod uint_types { construct_uint! { ... } }`) has no file to redirect.
Put `#[cfg(not(feature = "certora_unit_<module>"))]` on it, and declare
`#[cfg(feature = "certora_unit_<module>")] #[path = "..."] mod uint_types;` beside it, with the
same name.

Cost: every rule that reaches the module is a rule about the stand-in. It returns `nondet()` where
the real code returns what a caller cannot predict, and it keeps every effect the caller depends
on. The record names what the real module did that the stand-in does not. A wide integer type
(recipe K16) is the exception: its stand-in computes the same values, with the same panics, as
straight-line code over `u128` halves, so it costs nothing.

Cost: every caller of the method in the crate computes with the stand-in under the feature. The
record lists those callers. A property about what any of them computes is now a property over the
stand-in, so a mock is for a property that only consumes the method's result (recipe K8).

## `exact_fixed`: the `fixed` crate's 128-bit type, exactly (recipe K15)

The program keeps fractions in `fixed`'s `FixedU128<Frac>`, usually behind an alias, and the
timed-out rules' statistics put the time in `fixed`'s own `mul` or `div`. Replace the alias with
`cvlr_fixed::exact::ExactFixedU128<Frac>`. This is the program's own type, with fixed-point `*`
and `/` in every form computed as one native-integer muldiv:

```rust
#[cfg(not(feature = "certora_unit_<module>"))]
pub use fixed::types::U68F60 as Fraction;
#[cfg(feature = "certora_unit_<module>")]
pub type Fraction = cvlr_fixed::exact::ExactFixedU128<fixed::types::extra::U60>;
```

`Frac` is copied from the original type (`U68F60` has 60 fractional bits). `setup` declares
`cvlr-fixed`, with its `fixed` feature, behind `certora` on a program that links `fixed`, so the
edit adds no dependency. A literal macro (`fixed_macro`'s `U68F60!`, often imported as
`fraction`) is the only other piece. Replace its import, gated the same way, with a macro of the
same name:

```rust
#[cfg(not(feature = "certora_unit_<module>"))]
pub use fixed_macro::types::U68F60 as fraction;
#[cfg(feature = "certora_unit_<module>")]
macro_rules! fraction {
    ($v:literal) => { cvlr_fixed::exact_lit!($crate::utils::fraction::Fraction, $v) };
}
#[cfg(feature = "certora_unit_<module>")]
pub(crate) use fraction;
```

The path in the macro is wherever the program declares the alias. Constants built with
`from_bits` or `const_from_int` compile unchanged. The type does not provide `sqrt`, `recip`,
`mul_add`, `%`, shifts, bitwise operators or comparisons with a float. A program that uses one
cannot take this edit.

Cost: none. Every value, constant, encoding and failure is the original's, so no verdict changes
meaning. One fact belongs in the record: `fixed`'s `*` and `/` panic on overflow when `fixed` is
built with debug assertions and wrap otherwise, and this type does what the program's build of
`fixed` does. Read which it is from the workspace manifest (`[profile.release.package.fixed]`).
Prefer this edit to `narrow_fixed`.

## `narrow_fixed`: the same type at 64 bits, when `exact_fixed` still times out (recipe K15)

Replace the alias with `cvlr_fixed::narrow::NarrowFixedU128<Frac, NFrac>`. It has the wide type's
API and its `to_bits()` and `from_bits()` encoding, and computes at 64 bits with `NFrac`
fractional bits:

```rust
#[cfg(feature = "certora_unit_<module>")]
pub type Fraction =
    cvlr_fixed::narrow::NarrowFixedU128<fixed::types::extra::U60, fixed::types::extra::U14>;
```

`Frac` is copied, never chosen. `NFrac` is the generator's choice, below 64, at most `Frac` and no
more than 64 below it, and its request
names it and says why. The literal macro becomes the `exact_fixed` one with
`cvlr_fixed::narrow_lit!` in place of `exact_lit!`. `from_bits` is not a `const fn` on this type,
so duplicate each constant built with it under the gates, with `const_from_bits` and the same
argument in the gated copy. The type lacks the same operations as the exact one.

Before the edit, list every constant and configured value the component's properties compare
against. A value below `2^-NFrac` reads as zero, and a literal above `2^(64 - NFrac)` fails the
build wherever it is, even in a module no rule reaches. When no `NFrac` fits both the smallest and
the largest, skip the properties the narrowing was for and cite both constants. Recipe K15 has
the measured case.

Cost, all of which goes in the record:
- Every result is the wide result rounded down to `2^-NFrac`, so no property about rounding,
  precision or dust can be proved under it.
- A value below `2^-NFrac` is zero. A rule about a small rate, fee or factor needs a
  `cvlr_satisfy!` witness that the factor is non-zero on the paths it covers.
- A result above `2^(64 - NFrac)` is assumed away by checked, wrapping and operator forms, and
  clamped to the narrow maximum by `saturating_*` and `from_bits`. Every verdict in the
  component holds only below it. A rule that passes raw encodings in (a `_sf` field, a
  `from_bits` argument) assumes each of them below `2^(64 - NFrac + Frac)` before the call, or two
  different values clamp to the same maximum and the counterexample is about the clamp.

It re-scales every value in the component, so it cannot be slipped under rules already written.
Once it is in, re-check every rule of the component against it, and rewrite those that build
values by hand. Rules build values through the program's type and constants (`Fraction::ONE`,
`from_num`, the program's scale constants), never raw encodings computed by hand.

## `native_math`: the standard library's checked and saturating arithmetic, exactly

A helper routes the program's arithmetic through the standard library's checked or saturating
operations (a `SafeMath` trait whose `safe_mul` is `self.checked_mul(v).ok_or(..)`), and a rule
through it times out with the statistics in the helper. To the prover each call is a bit-vector
operation with an overflow test, and for `i128` a call into compiler-rt.
`cvlr::mathint::native_math` has a namesake for each of these, which returns exactly what the
standard library returns, `None` and the saturated value included, and panics where it panics,
computed on the prover's mathematical integers:

| types | operations |
|---|---|
| `i64`, `i128` | `checked_` and `saturating_` `add`, `sub`, `mul`, `div`, `abs`; `saturating_neg`, `wrapping_sub`, `unsigned_abs`, `is_positive`, `is_negative` |
| `u64`, `u128` | `checked_` and `saturating_` `add`, `sub`, `mul`, `div` |

Duplicate the function holding the calls, and in the gated copy replace each such call with its
namesake in the module for the operand's type (`i64_ops`, `i128_ops`, `u64_ops`, `u128_ops`), the
receiver first:

```rust
impl SafeMath for i128 {
    #[cfg(not(feature = "certora_unit_<module>"))]
    fn safe_mul(self, v: Self) -> Result<Self> {
        self.checked_mul(v).ok_or(ErrorCode::MathOverflow.into())
    }
    #[cfg(feature = "certora_unit_<module>")]
    fn safe_mul(self, v: Self) -> Result<Self> {
        cvlr::mathint::native_math::i128_ops::checked_mul(self, v).ok_or(ErrorCode::MathOverflow.into())
    }
}
```

Where the body is generic over the type, typically an impl written once in a `macro_rules!` for
several types, call the trait method instead, the same function with an `n_` prefix:
`cvlr::mathint::native_math::NativeSignedMath::n_checked_mul(self, v)` for `i64` and `i128`,
`NativeUnsignedMath` for `u64` and `u128`. A macro whose types are not all signed or all unsigned
has no shared body one trait method compiles in, and a function whose calls are all on other
widths (`u32`, `usize`) has nothing in the table to replace: neither takes this edit. Replace only
the calls in the table; every other operation (`checked_neg`, `checked_rem`, `checked_pow`,
`overflowing_`, the plain operators) and the error mapping stay as written. Prefer the innermost
function the calls are in, the helper rather than its callers.

The program reaches `cvlr` behind `certora`. A local library crate holding the helper needs an
optional `cvlr` dependency written the way the program's entry is, and its `certora` feature to
enable it (`certora = ["dep:cvlr"]`); that dependency line is the one ungated edit.

Ask for it only after a timeout, before any `redirect_module` of the helper: it is not cheaper
across the board. On one program it turned two timeouts into proofs, and three violations the
standard library's operations found in under 70 minutes into timeouts. If the rules still do not
finish, a `redirect_module` that assumes the failures away goes further, at the cost of every
overflow property.

Cost: none. Every result and every failure is the original's, so a property that something cannot
overflow is still proved. The record names the functions duplicated and the operations replaced in
each.

## `native_muldiv`: one multiply-then-divide through a wide intermediate (recipe K17)

A function scales a value by a ratio through the program's own wide integer
(`U256::from(x) * num / den`, often a helper such as `full_mul_int_ratio` or `mul_div`), and the
statistics put the time in it. Duplicate the function, and give the gated copy a body that
computes the same value as one operation on `cvlr::mathint::NativeInt`, the Prover's
mathematical integers:

```rust
#[cfg(not(feature = "certora_unit_<module>"))]
fn full_mul_int_ratio(&self, numerator: impl Into<U256>, denominator: impl Into<U256>) -> Self {
    /* the original, byte for byte */
}
#[cfg(feature = "certora_unit_<module>")]
fn full_mul_int_ratio(&self, numerator: impl Into<U256>, denominator: impl Into<U256>) -> Self {
    use cvlr::mathint::NativeInt;
    let (n, d): (U256, U256) = (numerator.into(), denominator.into());
    let (x, n, d) = (NativeInt::from(self.to_bits()), NativeInt::from(&n.0), NativeInt::from(&d.0));
    assert!(d != NativeInt::from(0u64), "division by zero");
    assert!(x == NativeInt::from(0u64) || n <= NativeInt::u256_max() / x, "arithmetic operation overflow");
    let q = x.muldiv(n, d);
    assert!(q.is_u128(), "overflow");
    Self::from_bits(q.into_u128())
}
```

The copy reproduces each of the original's failures in the same condition: a zero divisor, a
product its wide type would overflow, a result that does not fit the return type. A `NativeInt`
holds at most 256 bits, and `+`, `-`, `*` and `muldiv` wrap modulo `2^256` without failing, so
check an overflow before the operation, as the example does. `is_u256()` is always `true`, and
checking it after a product checks nothing. A failure the
original returns as an `Err` or a `None` is returned the same way, never turned into a panic. The
rounding is the original's: `muldiv` is the floor, `muldiv_ceil` the ceiling. A function that does
anything besides the one multiply and divide (a fee, a branch on the operands) cannot take this
edit, and neither can arithmetic written inline in a larger function.

Cost: none, when the copy reproduces every failure. The record names the function and each
failure reproduced, and how.

## `narrow_wide_int`: the wide type's multiplication and division in 128 bits (recipe K17)

For the wide integer's multiplying and dividing operators that remain after `native_muldiv`,
redirect the type's module (recipe K16 has the exact straight-line stand-in to start from) and
change only those operators (`*`, `/`, `%`, `div_mod`, `full_mul`, and their `checked_`,
`overflowing_` and `saturating_` forms). Each assumes both operands' high halves are zero and the
product fits in 128 bits, then computes on the low halves:

```rust
fn overflowing_mul(self, other: U256) -> (U256, bool) {
    cvlr::cvlr_assume!(self.hi() == 0 && other.hi() == 0);
    let p = self.lo().checked_mul(other.lo());
    cvlr::cvlr_assume!(p.is_some());
    (U256::from_halves(0, p.unwrap()), false)
}
```

The `uint` crate's types have no `hi`, `lo` or `from_halves`. The K16 stand-in defines them, or
the operator reads the limbs. The assumptions are `cvlr_assume!`, never panics: they exclude values, and a panic would report a
failure the program does not have. A division by zero still panics. Every other operator and the
module's public surface stay exactly as they were.

Cost: the generator's request states the bound the component's values fit within, and why. Every
verdict in the component holds only below `2^128` in that type, and no property about its overflow
can be proved. Every rule that reaches a narrowed operator carries a `cvlr_satisfy!` witness that
it still does. Under `narrow_fixed` in the same component the encodings stay below `2^64`, so what
the assumption still excludes is a product with a large integer (a raw token amount, a
`10^decimals` scale). Check the rules' inputs for those.
