# notes: commentary

## Checkers

- `note_isolation_between_accounts` → bounded and sampled. The property is about sequences of requests from several accounts, so it gets both checks over the same four commands (create, read, update, delete) and the same reference model. The reference model records what each account sent; the only thing it takes from the service is the id of a created note.
  - **Bounded:** every sequence of up to 5 requests over the alphabet: two accounts × (create while fewer than two notes exist; read, update and delete each live note), with one fixed payload per kind of write (`note-p<n>`, `edit-p<n>`). 13,798 sequences at depth 5 when the property holds, in about 8 seconds with the harness's `snapshot()`. Depth 6 is 142,954 sequences and 72 seconds, too slow for every run.
  - **Sampled:** fast-check stateful model, two accounts, up to 20 commands per sequence (`size: "max"`; 10 on average), 200 runs, seed 1, titles and bodies of 1 to 40 characters. It reaches what the bounded check cannot: longer sequences and other payloads.
- `password_material_never_leaves_the_service` → sampled: a listed set of 14 requests covering the success path and the refusals of every route, every response searched for every stored hash and salt. It is a chosen sample of the responses, so it is not exhaustive. The check reads the store directly, once, to learn the secrets; that is the only direct read in the suite.
- `every_route_requires_a_token` → exhaustive. The domain is the live route table minus the two public routes, crossed with five credential shapes. The check reads the table from the router and asserts that 30 cases ran.

## Expected failure: note_isolation_between_accounts — genuine issue

Both checks fail, with the same scenario. The bounded check prints a shortest sequence, found in under a second (every sequence of one step was then checked and passes):

```
1. Create(p0, "t")
2. Update(p1, #0, "edit-p1")
```

The sampled check found it on its first generated run and shrank it 9 times:

```
[Create(p1, " "), Update(p0, #0, " ")]
```

One account creates a note. The other account sends `PATCH /notes/<that id>` with a new body. The design says the answer is 404 and nothing changes; the service answers 200 and overwrites the note. `PATCH /notes/:id` in `src/app.ts` looks the note up and never compares its owner with the caller, which `GET` and `DELETE` on the same path both do.

Impact: any account that learns a note's id can replace its title and body. Ids are random, so the attacker needs the id from elsewhere. The same gap reads the note: a `PATCH` with an empty body by the other account changes nothing and answers 200 with the note's title and body (confirmed by a separate run).

Both replay, three times out of three:

```bash
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEQUENCE='Create(p0, "t") | Update(p1, #0, "edit-p1")' npx vitest run --config autoprover/vitest.config.ts autoprover/checks/notes.check.ts -t "note_isolation_between_accounts: bounded"
AUTOPROVER_SHOW_FINDINGS=1 AUTOPROVER_SEED=1 AUTOPROVER_PATH="0:5:1:2:2:2:2:2:2:2" AUTOPROVER_REPLAY_PATH="GDES:K" npx vitest run --config autoprover/vitest.config.ts autoprover/checks/notes.check.ts -t "note_isolation_between_accounts: no sequence"
```

An earlier version of this check left out `size: "max"`. Its sequences never exceeded 10 commands, although it said 20, and the counterexample took two runs to appear.

Not gated by mutation: both checks are skipped under `AUTOPROVER_MUTATION=1`. Run against a copy of the service with the ownership comparison added to `PATCH`, both pass, and each one alone gates `SANE`: 28 mutants on the three ownership comparisons, 24 killed and 4 timeouts, none surviving. The sampled check's gate is identical across two runs. The bounded check's gate ran at `AUTOPROVER_DEPTH=3`. Its 4 timeouts are mutants that empty a whole route handler, so the request never gets an answer.

## Vacuity control: password_material_never_leaves_the_service — PLANTED

No mutant of the service can make it send a hash it does not send: Stryker only changes code that is there, so the mutation gate cannot show this check is able to fail. The control is the test `password_material_never_leaves_the_service [control]`, which boots the service with one fault planted (`plantInJson` adds the first stored hash to every JSON object the app sends) and requires the same check to fail on it. It does, and the gate reads the entry as `PLANTED`.

## Mutation gate: every_route_requires_a_token — WEAK, dispositioned

Targets: the body of `requireUser`, `src/app.ts` lines 21 to 32. 16 mutants: 6 killed by this check, 3 timeouts, 3 killed only by other checks, 4 survived.

| Mutant | Disposition |
|---|---|
| line 22, `?? ""` → `?? "Stryker was here!"` | Equivalent. The fallback is used only when the header is absent, and neither string starts with `Bearer `, so the token is empty either way. |
| line 23, else-branch `""` → `"Stryker was here!"` | Equivalent for this property. The token becomes a string that is not a session token, the lookup fails, and the answer is still 401. |
| line 26, `{ error: "unauthenticated" }` → `{}` and → `{ error: "" }` | Outside the property. It states the status, not the body. |
| 3 killed only by the sanity witnesses | Only tighten. Each makes the middleware refuse valid tokens too; this check expects a refusal, so it cannot see them, and `sanity_every_route_can_succeed` does. |

An earlier version of the check left a fifth mutant alive: `header.startsWith("Bearer ")` → `header.startsWith("")`. Under it a live token behind any seven characters authenticates. The credential shape `"Basic  " + token` was added to kill it.
