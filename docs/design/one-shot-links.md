# One-shot links and the listener's routes

Issues [#449](https://github.com/zmij/teleclaude/issues/449) (uploads) and
[#450](https://github.com/zmij/teleclaude/issues/450) (secrets). The user guide is
[one-shot-links.md](../one-shot-links.md).

## Routes on the listener

The bot's listener (`webhooks:`, `src/switchboard/webhook-server.ts`) answers, under its base path:
`/health`, the core's **routes**, the extensions' **endpoints**, then the Mini Apps.

The core's routes are kept in a registry, `HttpRoutes` (`src/switchboard/http-routes.ts`). A
route is either an extension-style endpoint (`EndpointDefinition`: a path, methods, a body cap, a
handler that gets the whole body; [extensions.md](extensions.md#endpoints)), or a **streamed
route**: its handler reads the body itself, as a stream, with a cap it sets per request
(`request.body(cap)`). For a streamed route the listener checks:

- the method;
- `Content-Length` against the route's `maxBodyBytes` (413 before the handler runs), and that a
  body with content declares its length when the route asks (`requireLength`, else 411);
- while the handler reads, that the body stays within its cap and within the declared length
  (`limitBody`; a longer body fails with `BodyTooLarge`);
- that the body doesn't stall (`idleMs`, default 60 s): the server's 30 s request timeout is per
  request now, lifted for streamed routes, so a long upload is held to a stall timeout instead.
  A Mini App's routes (its JSON bodies, read whole) are held to the same stall timeout; an
  extension's endpoints and the core's other routes keep the 30 s deadline.

A body the handler leaves unread closes the connection after the answer.

**Reserved paths.** `routeProblem` refuses `/health`, `/_tc` and anything under `/_tc/` to anyone
but the core; extensions' endpoints go through the same check when they register. Apps' mounts
come and go, so they are checked when a request comes: where an app's mount holds a path, an
extension's endpoint is not served (the app is). Apps can't mount at `/_tc/`, `/webhooks/` or
`/health` already.

### Opening routes to extensions and apps (not built)

The shape is ready for it; what it would take:

- **Extensions:** an `EndpointDefinition` with `body: "stream"` and a `handle` that takes the
  stream request, registered through `sdk.endpoints.register` as today. `HttpRoutes.register`
  refuses streamed routes from anyone but the core so far; lifting that, and moving the
  extensions' endpoint map (`extensions.ts`) into the one registry, is the change. The
  extension's `maxBodyBytes` would need an upper bound of the owner's (a config key), since a
  streamed body can be large.
- **Mini Apps:** an app's manifest would declare a route with a handler that is a program of the
  owner's or an extension's method, given the stream; apps' requests already carry the person
  (their app session), so the access check is the app's own. Today an app's routes take their
  `limits.body` (at most the bot's upload limit), read whole.
- Either way: a per-route rate limit and a per-request byte budget, and the listener's logs never
  showing a path (it may hold a token), as now.

## Single-use links

`OneShotLinkStore` (`src/switchboard/one-shot-links.ts`, the store's table `one_shot_links`, schema
65, with the button's message added at 66): a token's SHA-256, its kind, the person it is for,
where it was sent, the identity of the session that asked, a label, the kind's own settings as
JSON, when it was made and when it expires, the message that carries its button, and its state:

- `open`: it can be used;
- `busy`: a use is under way (`claim` is one `UPDATE ... WHERE state = 'open' AND expires_at > now`,
  so two uses at once can't both win); a second use meanwhile answers 409;
- `used`: done; the page and any use answer 409.

A failed use puts it back to `open`; at start-up, `busy` links (a restart cut them off) are open
again. Records stay 7 days after they end, so a reused link answers 409 and an expired one 410
rather than 404, then go.

The token is 32 random bytes (base64url, 43 characters), the last segment of the path, never in a
query string. Only the hash is stored; logs carry its first 8 hex digits.

### Access: as Mini Apps

A link is bound to one person, the way an entry link's ticket is: it is sent only to them (their
private chat, or ephemerally in a group, through the same `sendAppLink` as entry links), and when
the page opens and when the body comes, the person must still pass `openerAccess` for an app whose
access lists only them. That is: the owner, or anyone with access to the bot; never someone the
bot doesn't know. As with an entry link, the token itself is the credential: whoever holds the URL
acts as that person, which is why it is only ever sent to them.

`return_url` is the exception: the session gets the URL, and the event then says the sender is
unknown (`handedBack`).

### The button once useless

Sending a link records which message carries its button (`placed`: the chat and message id, or
the group and ephemeral id; with a long text, the last part, which is where the button goes). The
rule is that the button goes when the link becomes useless: used, or expired unused.

Once a use succeeds, after the link is marked used and the session told, `Drops` calls `markEnded`
without waiting for it: `editMessageText`, or `editEphemeralMessageText` for an ephemeral, with
the new text ("<label> — uploaded: <name> (<size>)." or "<label> — received.") and an empty
keyboard; the edit is recorded in the message's history, by `switchboard`. A failure is a warning
(`links.unmark_failed`, with the link's short hash), never a failed use. A failed use leaves the
button, since the link is open again.

Expired links: `Drops.prune`, on the hourly prune timer, first sweeps links that expired unused and
still have a message (`expiredPlaced`: `state = 'open' AND expires_at <= now` with `sent_chat_id`
set, the oldest first, 50 a sweep) and makes the same edit with "<label> — expired.". A link
pressed after it expired still answers 410, and its edit is made then, without waiting for the
sweep. Each message is edited once: after an attempt the link's `sent_*` columns are cleared
(`unplace`), so no store step was needed. The exception is a passing failure of an expired link's
edit (a network error, Telegram's 429 or a 5xx, as `classifySendFailure` in `refusal.ts` tells
them): it is tried again by the next sweeps, three attempts in all (counted in memory, so a restart
may give it three more), then forgotten. A refusal (a 400 such as a deleted message, or an
ephemeral Telegram no longer lets the bot edit) ends it at the first attempt. A used link's edit is
tried once. A sweep and a press at the same moment edit once (an in-memory set of links being
edited). An edit that changes nothing ("message is not modified") counts as done.

Links are minted at most 10 per person an hour (the owner 30), counted in the table.

## Uploads

`Drops` (`src/switchboard/drops.ts`) registers the streamed route `/_tc/drop` (with `under`, so
`/_tc/drop/<token>`):

- `GET`/`HEAD`: the page (`drop-pages.ts`), or a short page saying why not (404, 409, 410, 403).
  Opening it uses nothing up: link checkers and previews are harmless.
- `POST`: the file, as the raw body (`XMLHttpRequest.send(file)`, for upload progress), its name
  in `X-Filename` (URI-encoded), with `X-Teleclaude: 1` and the public URL's `Origin`. The link is
  claimed, the body streams to `<uploads>/<date>-<hash8>/<name>.part` (`0600`, in a `0700`
  folder), then is renamed; the session's identity gets an `upload-received` event, delivered now
  or held until it comes back (`deliverToIdentity`, as timers are).

The name is sanitised (`sanitizeFileName`): last path segment only, Unicode letters and digits,
space and `._()+,@-`, others `_`, no leading dots, at most 200 bytes keeping the extension.

Requests from sessions of other OS users and from sandboxes are refused: the files are written
into the owner's folders, which they can't read, and the switchboard never writes into theirs.

## Secrets

The same route serves `secret` links (`secret_link`). The page has a masked field (with a Show
box) and a small file input; it posts with `fetch` (`credentials: "omit"`), `X-Kind: text|file`.
The body is at most 64 KiB, read into a buffer that is zeroed afterwards; it is never logged,
stored, put in an event, an IPC reply or a Telegram message. The link's record holds the target
path, not the value.

The target is fixed when the link is minted and checked again when the value comes:

- by default `<secrets>/<label-slug>-<hash8>` in the bot's secrets folder (`0700`);
- a plain name: that file in the secrets folder;
- an absolute path: its parent's real path must be inside the secrets folder or one of the
  configured `links: secret-folders`, with no `.`/`..` segments; an existing target must be a
  regular file (not a link).

It is written once: a `0600` temporary file opened exclusively in the same folder, synced, then
renamed over the target. The session gets `secret-received` with the path (and `replaced` when a
file was there), never the value.

**A secret for the switchboard itself.** `Drops.mint` takes a handler (`SecretReceived`): the
link's secret then goes to that handler as the file's path, and no session hears of it unless
one asked. Extensions use it through `sdk.links.secret` (the GitHub App's key), and the core's
`/telegram_login` dialogue (`src/switchboard/telegram-login-form.ts`) for the client secret of Log
In with Telegram: it mints the link with `returnUrl`, so its URL goes into the dialogue's own
button rather than a message of its own, and with a one-off target name in the secrets folder.
The handler checks the value (one word, never repeated in an answer), renames the file over
`telegram-login-client-secret` beside it (`0600`), writes `apps.telegram-login.client-secret-file`
through the settings editor and reloads the config, where that key alone applies live (the
`apps` reload part: `onlyTelegramLoginChanged`). A refused value's file is deleted. The link
expires and is used up as any secret link; while the dialogue is open its message changes when
the secret comes, and once it is gone the owner gets a message instead.

**Why not credential custody.** The custodian (`docs/design/credential-custody.md`) holds LLM
provider plans in its own process so that their secrets never pass through the switchboard. A
secret entered on a web page on the bot's listener passes through the switchboard's memory by
nature, so putting it in custody would not keep that promise, and custody's plans are not general
secrets. A later step could add a secret link whose value the switchboard hands straight to the
custodian (a plan's setup token, say), not written to a file.

Expiry 1 h (5 min to 7 d), upload cap 2 GiB (config up to 20 GiB), uploads kept 14 d, 10 links a
person an hour (owner 30), records kept 7 d after they end, stall timeout 60 s. Secrets: expiry 30 min (at most 1 d), at
most 64 KiB, no allowed folders beyond the bot's own unless configured.
