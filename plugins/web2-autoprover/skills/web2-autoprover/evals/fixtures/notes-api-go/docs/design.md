# notes-api-go design

A small multi-user notes service in Go.

## Accounts

- Anyone can sign up with an email and a password. An email identifies at most one account.
- Logging in returns a bearer token. Logging out ends that token: it must not authenticate any
  later request.
- Password hashes and salts never leave the service.

## Notes

- A note belongs to exactly one account, the one that created it. Ownership never changes.
- Only the owner can read, list, change or delete a note. To every other account a note behaves
  as if it did not exist: the service answers `404`, never `403`, so that note ids cannot be
  probed.
- A note's title is 1 to 200 characters and its body 1 to 10,000 characters. A request that
  breaks these limits changes nothing.
- Every notes endpoint requires a valid token.
