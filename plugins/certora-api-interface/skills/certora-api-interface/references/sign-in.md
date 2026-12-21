# Signing in to Certora

The agent signs in through the browser, the way a CLI signs in to a cloud account (OAuth 2.0 device authorization, RFC 8628). It shows the user a link and a code. The user opens the link on app.certora.com, checks the code, picks the organization and approves. The agent then receives an organization API key that acts as that user. The user never copies a key, and the key never appears in the conversation.

The key lasts 30 days unless the user picks 7 or 90 on the approval page. When it expires or is revoked, sign in again: the user sees a new link and code. Never ask for a key in the conversation instead.

## Where the key lives

The sign-in stores the key outside every project, readable by the user only:

- `${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key`: the key, mode 0600. Only the sign-in writes it.
- `${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key.json`: what the key is for, without the key: `key_id`, `expires_at`, `organization` (`id`, `slug`, `name`), `user.email`, `scope`.
- `${XDG_CONFIG_HOME:-$HOME/.config}/certora/sign-in.json`: a sign-in in progress, mode 0600. The wait deletes it when the sign-in ends.

Never copy the key anywhere else: not into the project, a command line, a log, a saved request or the conversation. Read it in the same command that sends it. If the directory cannot be written, as in a sandbox that only allows the workspace, ask the user to allow the write to that directory; never move the key into the workspace.

## Which key to use

For the Runs API, the first that applies:

1. `CERTORA_API_KEY`, when the user set it.
2. `CERTORAKEY`, when it is set and is not an earlier Prover key (32 or 40 hexadecimal characters). An earlier Prover key never goes to the Runs API.
3. The stored key, while its `expires_at` is in the future.
4. None: [sign in](#sign-in).

The Prover (`certoraRun`, `certora-autosetup`, `certora-cvlr`, `prover-cli`) reads only `CERTORAKEY`. The other skills run each of its commands after `export CERTORAKEY="${CERTORAKEY:-$(cat "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key" 2>/dev/null)}"`, in the same command, because an agent's shell may not keep variables from one command to the next.

Check the keys without printing them:

```bash
python3 - <<'PY'
import datetime, json, os, re
d = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "certora")
for var in ("CERTORA_API_KEY", "CERTORAKEY"):
    value = os.environ.get(var, "")
    if value:
        legacy = re.fullmatch(r"[0-9a-fA-F]{32}|[0-9a-fA-F]{40}", value)
        print(var, "earlier-prover-key" if legacy else "set")
try:
    meta = json.load(open(os.path.join(d, "api-key.json")))
    assert os.path.getsize(os.path.join(d, "api-key")) > 0
    expires = datetime.datetime.fromisoformat(meta["expires_at"].replace("Z", "+00:00"))
except (OSError, ValueError, KeyError, AssertionError):
    print("stored none")
else:
    state = "expired" if expires <= datetime.datetime.now(datetime.timezone.utc) else "valid"
    print("stored", state, "until", meta["expires_at"], "org", meta["organization"].get("slug"),
          "user", meta["user"].get("email"), "key_id", meta.get("key_id"))
PY
```

Send the stored key without putting it on a command line, for example `curl -sS -A "certora-skills" -H @<(printf 'Authorization: Bearer %s\n' "$(cat "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key")") https://app.certora.com/v2/access`.

## When to sign in

- No key applies to the call, or the stored key's `expires_at` has passed. Sign in before the call, not after it fails.
- The Runs API answers `401 invalid_api_key` to the key in use. Nothing started: a `401` comes before any work. Sign in, then make the call again with the new key. A launch with a new key starts from a fresh estimate, under the usual [price approval](runs-api.md#price-approval): never replay an `Idempotency-Key` or a quote with a key other than the one that made it.
- Another Certora skill asks you to sign in: it has no key for the Prover, or the Prover refused the key.

When the refused key came from `CERTORA_API_KEY` or `CERTORAKEY`, tell the user which variable holds a key that no longer works, sign in, and use the stored key for the rest of the task. The variables still take precedence in a new session, so ask the user to remove or replace the variable.

Only the agent the user talks to signs in. A sub-agent that has no working key stops and reports it to the agent that started it, because the user never sees a sub-agent's link.

## Sign in

1. **Start.** Run this once. It sends the machine's host name, which the approval page shows the user, and prints the link and the code.

   ```bash
   python3 - <<'PY'
   import json, os, re, socket, sys, time, urllib.error, urllib.parse, urllib.request
   os.umask(0o077)
   d = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "certora")
   os.makedirs(d, exist_ok=True)
   name = re.sub(r"[^A-Za-z0-9._-]", "-", socket.gethostname().split(".")[0])[:63].strip("-._")
   fields = {"client_id": "certora-skills"}
   if name:
       fields["device_name"] = name
   request = urllib.request.Request(
       "https://app.certora.com/v2/device/code",
       data=urllib.parse.urlencode(fields).encode(),
       headers={"Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json", "User-Agent": "certora-skills"})
   try:
       with urllib.request.urlopen(request, timeout=30) as response:
           answer = json.load(response)
   except urllib.error.HTTPError as error:
       print("failed", error.code, error.read()[:300].decode("utf-8", "replace"))
       sys.exit(1)
   link = answer["verification_uri_complete"]
   assert link.startswith("https://app.certora.com/"), link
   path = os.path.join(d, "sign-in.json")
   with open(path + ".tmp", "w") as f:
       json.dump({"device_code": answer["device_code"], "interval": answer["interval"],
                  "next_poll_at": time.time() + answer["interval"],
                  "expires_at": time.time() + answer["expires_in"]}, f)
   os.chmod(path + ".tmp", 0o600)
   os.replace(path + ".tmp", path)
   print("link", link)
   print("code", answer["user_code"])
   print("minutes", answer["expires_in"] // 60)
   PY
   ```

   Tell the user, in one message: "To sign in to Certora, open `<link>` and check that the page shows the code `<code>`. Choose the organization I should use, and approve. The link works for `<minutes>` minutes." Then wait, without asking the user to reply.

2. **Wait.** Run this in the foreground. It returns within two minutes, and its last line says where the sign-in stands. While it prints `waiting`, run it again. Never start a second sign-in while one is waiting.

   ```bash
   python3 - <<'PY'
   import datetime, json, os, sys, time, urllib.error, urllib.parse, urllib.request
   os.umask(0o077)
   d = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "certora")
   path = os.path.join(d, "sign-in.json")
   def end(*words):
       if os.path.exists(path):
           os.remove(path)
       print(*words)
       sys.exit(0)
   def write(name, text):
       tmp = os.path.join(d, name + ".tmp")
       with open(tmp, "w") as f:
           f.write(text)
       os.chmod(tmp, 0o600)
       os.replace(tmp, os.path.join(d, name))
   try:
       state = json.load(open(path))
   except (OSError, ValueError):
       end("none")
   deadline = time.time() + 75
   while True:
       if time.time() >= state["expires_at"]:
           end("expired")
       if state["next_poll_at"] > deadline:
           write("sign-in.json", json.dumps(state))
           print("waiting")
           sys.exit(0)
       time.sleep(max(0.0, state["next_poll_at"] - time.time()))
       state["next_poll_at"] = time.time() + state["interval"]
       request = urllib.request.Request(
           "https://app.certora.com/v2/device/token",
           data=urllib.parse.urlencode({
               "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
               "device_code": state["device_code"], "client_id": "certora-skills"}).encode(),
           headers={"Content-Type": "application/x-www-form-urlencoded",
                    "Accept": "application/json", "User-Agent": "certora-skills"})
       try:
           with urllib.request.urlopen(request, timeout=30) as response:
               answer = json.load(response)
           break
       except urllib.error.HTTPError as error:
           try:
               body = json.load(error)
           except ValueError:
               body = {}
           code = body.get("error")
           if error.code == 429:
               state["next_poll_at"] = time.time() + int(error.headers.get("Retry-After") or 60)
           elif code == "slow_down":
               state["interval"] += 5
               state["next_poll_at"] = time.time() + state["interval"]
           elif code == "authorization_pending" or (error.code >= 500 and code is None):
               pass
           elif code == "expired_token":
               end("expired")
           else:
               end("failed", code or error.code, body.get("error_description", ""))
       except (urllib.error.URLError, OSError, ValueError):
           pass
   write("api-key", answer["access_token"])
   write("api-key.json", json.dumps({
       "key_id": answer["key_id"], "expires_at": answer["expires_at"], "scope": answer["scope"],
       "organization": answer["organization"], "user": answer["user"],
       "signed_in_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}, indent=2))
   end("signed-in", "org", answer["organization"]["name"], "slug", answer["organization"]["slug"],
       "user", answer["user"]["email"], "until", answer["expires_at"])
   PY
   ```

   - `waiting`: run it again. Say nothing new to the user, except a short note every few runs that you are still waiting for the approval.
   - `signed-in`: tell the user: "Signed in to Certora: organization `<name>` (`<slug>`), as `<email>`, until `<date>`. When the key expires, I will ask you to sign in again." Ask them to say so if that is not their account or organization, and if they do, [sign out](#sign-out). Then make the call that needed the key.
   - `failed access_denied`: the user denied it, or the key could not be created; the text after the code says which. Tell the user, and do not sign in again unless they ask.
   - `expired`: nobody approved within the time. Start one new sign-in and show the new link and code. If that one expires too, stop and say what is blocked until the user signs in.
   - `failed` with another code, or `none`: start a new sign-in once. If it fails again, report the code and text.

   When the start prints `failed`, report its status and text: a `429` means too many sign-ins from this address, so wait before trying again. The start or the wait can fail on the network, or on a `403` from the site's edge (Cloudflare error 1010) if your Python sends no `User-Agent`. Report the error; never fall back to asking for a key in the conversation.

## Sign out

Delete the stored key, then tell the user to revoke it on the API page of the organization (`https://app.certora.com/orgs/<slug>/api`), where it is named "Agent sign-in: `<machine>`". Deleting the file alone leaves the key valid until it expires.

```bash
rm -f "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key" "${XDG_CONFIG_HOME:-$HOME/.config}/certora/api-key.json"
```
