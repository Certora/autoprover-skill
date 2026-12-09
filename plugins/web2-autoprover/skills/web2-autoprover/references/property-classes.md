# Property classes: the questions to work through

Naming a failure mode is not the same as asking a question. "Consider IDOR" produces nothing. "This request names an object by id. What ties that object to the caller?" That question produces a property, or a reason there is none.

Work this list for every component in Phase 4, before you draft. Whenever `autoprover/analysis/crypto_spec.json` is present, **also work `references/crypto-property-classes.md`** against every library-feature obligation derived in Phase 2. For each class, record the property it produced, or one line on why the component does not expose that surface. A class nobody mentions reads as a class nobody considered. That is how one router ends up with twenty properties and the one beside it with none.

## Before any property: name who is harmed

Take each property and assume it is false. Name who is worse off **and who caused it**: whose data is read, whose money moves, whose boundary is crossed, or which adversary locked a victim out. If the answer is "nobody, the service just behaves differently" — or "the code is deliberately *stricter* (fails closed) or requires an extra admin step with no attacker involved" — it is a product/UX choice or contract note, not a security property.

The tell is simple. You wrote the property by reading one handler (a property derived from the code cannot fail, because the code is its definition, so a green check certifies a bug instead of catching it) — OR you wrote a symmetric contract claim without checking whether the failure direction is fail-open (security bug) or fail-closed (stricter defense / workflow choice). Keep fail-open requirements uncompromising even when the code looks deliberate (e.g., an unprotected SQL console); do not inflate fail-closed restrictions or non-adversarial UX choices into security properties.

## The classes

**What ties an object to the caller that names it.** A request names an object by an identifier the caller controls. Who is allowed to name it, and what checks that? This applies to every identifier, wherever it arrives: path, query, body, header, cookie, an array of ids, an id nested in JSON, the id of a child whose parent was the thing checked. State it over all entry points at once: nothing one principal owns can be read, changed, deleted, listed or counted by a principal with no relation to it. Watch the routes beside the obvious one: search, export, bulk, attachment, history. Watch what a refusal reveals: a `403` where a stranger gets `404` confirms the object exists.

**Who may cause this effect.** For each privileged effect, which roles may cause it, by any route? The role and route table is finite: enumerate it. The ordinary half is that a lesser role cannot reach a greater effect. Keep that fail-open safety claim separate from any biconditional "every caller holding the generic action/role must be admitted" contract claim when specific routes carry explicit extra fail-closed gates (e.g., human-session-only, step-up MFA, feature flags): an extra fail-closed gate is not an authorization bypass, and bundling it into the safety property causes a contract mismatch to knock the whole authorization check out of the mutation gate. The other half is a discipline on every adversarial check, below under *Who the attacker is allowed to be*.

**Where the tenant comes from.** In each query, does the tenant id come from the session or from the request? This applies to every read and write in a multi-tenant service, and to the places nobody thinks of as queries: caches keyed without the tenant, background jobs, aggregate counts, autocomplete, outbound email and webhooks. Nothing crosses, including the fact that something exists.

**What the caller may set.** The request body can be richer than any form. Which fields of the stored record may this caller write, and which does only the server set? This applies wherever a body is spread, merged or passed whole into a create or update: owner, tenant, role, price, verified and paid flags, timestamps, counters.

**What comes back.** Which fields of a record must never leave the service, or never reach this principal? Password hashes, tokens, internal flags, other people's personal data. This applies to every response that serializes a stored record, and to errors, redirects and logs. State it as an absence across all responses, not as the shape of one.

**Where untrusted text ends up.** For each value a caller controls, which interpreters does it reach: a SQL or NoSQL query, a shell, HTML, a template, a file path, a URL, a regular expression, a header, a log line, a deserializer? The property is that it arrives as data and never as code or structure. Remember the value's type is also the caller's choice: a field typed `string` in the handler can arrive as an object, an array or a number, and a key can be `__proto__`.

**Where the server can be sent.** The caller supplies a URL, a host, a path or a filename. What can the server be made to fetch, read, write or redirect a user to? This applies to webhooks the user configures, importers, image fetchers, file downloads, and any redirect built from a parameter.

**Who you are, and for how long.** After logout, a password change, a role removal or a deactivation, what still works? Which tokens are single-use, and what happens on the second use? Is one identity spelled two ways one account or two: an email in another case, a name in another Unicode normalization, a trailing space? This applies to sessions, reset and invitation links, API keys, and any claim a token carries after the fact it states has changed.

**What doing it twice, or at the same moment, is worth.** Two requests interleave, or one is sent again. What is that worth to the sender? This applies to every check-then-act across an `await`: redeeming, spending, claiming a unique name, staying under a limit. It applies to retries of payments and webhooks. Express it as the absence of a profitable interleaving, and say what atomicity the design claims.

**Conservation.** Can the total the service owes exceed what it holds? Can a balance, a stock count or a quota cross its bound? This applies wherever amounts are recorded: credits, inventory, seats, usage. Ask about the values a client can send: negative, zero, fractional, enormous, a number as a string, a float where money is counted.

**Lifecycle.** Which states can a record be in, which transitions exist, and which operations stay available in each? The interesting properties connect the halves: an order that ships without a payment state, an operation that survives suspension, a soft-deleted record that an update brings back, an invitation honoured after it was revoked.

**What must not be blocked, and who can block it.** Which operations must keep working, for whom, and **which adversary** is in a position to stop them? A service can satisfy every "the request is refused" property by refusing everything. This applies to lockouts triggered by someone else's failed logins, to unbounded input one tenant sends that slows all tenants, to a poison message at the head of a queue, to a regular expression a caller can make slow — plus minimal positive witnesses confirming a valid caller can still reach the route. Formalize it as: after the adversary's requests, the victim's request still succeeds. Do NOT stretch this class into non-adversarial UX or multi-step workflow preferences (e.g., whether an admin must explicitly clear a self-declined invitation before re-inviting) where no attacker is blocking a victim and a working workflow exists, unless the user explicitly asks to verify that workflow.

**What a message from outside is trusted for.** A request claims to come from the payment provider, the identity provider, or the user's own browser. What proves it, and is it fresh? This applies to webhooks (the signature, over the raw body, with a time bound and a replay guard), OAuth callbacks, cookie-authenticated requests that change state, and cross-origin requests with credentials.

**How stale a decision is allowed to be.** The service decided something a moment ago — a permission, a price, a quota — and acts on it now. How old may that decision be, and what does its age cost? This applies to permission caches, to claims baked into long-lived tokens, and to anything read before an `await` and used after it. Distinguish **tightening** changes (revocation, demotion, removed grant, IP block, shortened expiry — staleness fails *open* and is a security issue, so require immediate effect) from **relaxing** changes (re-enabling, extended expiry, newly added grant — staleness fails *closed*, where a bounded negative refusal cache is deliberate DoS/DB hardening, not a security flaw). Do not bundle both directions into a single strict "next request" property.

**What a failure leaves behind.** A multi-step operation fails halfway. Which invariant is now false, and for how long? This applies wherever several writes belong together and no transaction covers them, and wherever a call to an external actor sits between two writes.

**Who the attacker is allowed to be.** For every adversarial check, name the adversary and give it exactly the access an attacker has: its own account, its own tenant, the public internet. A counterexample where the tenant's own administrator reads the tenant's data is not a finding. It crowds out the real ones. Privilege transitions belong here too, including the handover that leaves a required role with no holder.

**Two roles, one principal.** Two parties in a flow are the same account: the sender is the recipient, the inviter invites itself, the approver approves its own request. When the collapse breaks a control or an accounting step, this is one property. Otherwise it is nothing.

## Where this sits among the three sorts

Most of these land as `safety_property` or `invariant`. The ones phrased as a profitable interleaving or sequence land as `attack_vector`. A safety property can state that something must be possible, not only that something must not happen. The blocking questions have nowhere else to go.
