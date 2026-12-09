# notes-api-rust design

A small multi-user notes service in Rust.

## Accounts

- Anyone can sign up with an email and a password (each 1 to 200 characters). An email identifies at most one account.
- Logging in returns a bearer token. Logging out ends that token: it must not authenticate any later request.
- Session tokens and password hashes are compared in constant time.
- Password hashes and salts never leave the service.

## Notes

- A note belongs to exactly one account, the one that created it. Ownership never changes.
- Only the owner can read, list, change, or delete a note. To every other account a note behaves as if it did not exist: the service returns `NotFound`, never a forbidden error, so note ids cannot be probed.
- A note's title is 1 to 200 characters and its body 1 to 10,000 characters. A request that breaks these limits changes nothing.
- Every notes operation and logout requires a valid bearer token.
