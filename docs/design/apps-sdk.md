# Mini Apps: SDK design

Status: **design**, not implemented. Umbrella issue
[#153](https://github.com/zmij/teleclaude/issues/153); parts
[#154](https://github.com/zmij/teleclaude/issues/154)–[#158](https://github.com/zmij/teleclaude/issues/158).

A session builds a small web app, the sidecar serves it and routes its requests, and people open it
inside Telegram as a Mini App. This document fixes the pieces the parts build on: the manifest, the
client library apps load, the server side (authentication, handlers, live updates), the session
tools, the interface for external handlers, a security review, what Telegram allows for launching
apps, and the order of work.

## Goals and non-goals

Goals:

- **Deterministic serving.** Static files and simple data operations never involve a model.
- **The app declares its routes.** Each route says who answers it: a built-in operation, a model
  (triage, delegate, the session), and later an external handler.
- **Access per app and per route,** decided by the sidecar from Telegram's signed launch data, never
  from anything the page says about itself.
- **Live updates** the session can push whenever it decides.
- **Small:** the client library is one dependency-free file; the manifest is one JSON file.

Non-goals (for now): serving apps from several bots through one listener; apps for people without
any access to the bot; payments; Telegram's own Serverless hosting (see "Telegram Serverless"
below).

## Where it runs

The HTTP listener from [#152](https://github.com/zmij/teleclaude/pull/152) (`webhooks:` in the
private config) already runs in one bot's sidecar, on loopback behind a tunnel, under a base path.
Apps are served by the same listener under `<base>/apps/`. They belong to **the bot that hosts the
listener**: checking Telegram's signature needs that bot's token, which only its sidecar holds.

The sidecar doesn't know the public address the tunnel gives it, so apps need it once:

```yaml
# ~/.config/teleclaude/config.yaml, under the hosting bot (the private file)
telegram:
  tcldbot:
    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
      github: { secret-file: ~/.config/teleclaude/secrets/github-webhook }
    apps:
      public-url: https://wip.bandf.team/tlc # what the tunnel serves <base-path> as
      direct-link: tlc # optional: a Mini App short name registered in BotFather (see Launch)
      max-apps: 20 # optional
      max-app-bytes: 20MiB # optional: files of one version
      storage-bytes: 5MiB # optional: per app
```

`apps:` without `webhooks:` on the same bot is a configuration error. The rest of the document
writes `<base>` for the base path and `<public>` for `public-url`.

## 1. The manifest

An app is a folder the session writes: an `app.json` manifest plus its files. The sidecar never
serves from that folder. On `app_create` and `app_update` it **copies** the declared files into its
own data directory (`~/.local/share/teleclaude/apps/<bot>/<id>/<version>/`), so a later change to
the session's folder, a symlink or a deleted file can't change what is served. Each update makes a
new immutable version, switched to atomically; the previous version is kept until no token issued
for it is alive, then deleted.

```json
{
  "id": "pr-review",
  "title": "PR #146 review",
  "entry": "index.html",
  "files": ["index.html", "app.js", "style.css", "img/*.png"],
  "expires": "7d",
  "csp": { "connect": [], "img": ["https://avatars.githubusercontent.com"], "inline-styles": true },
  "access": { "users": [296358158], "dm": false, "group": false, "chats": [-1005844804950] },
  "storage": {
    "votes": { "scope": "user", "read": "access", "write": "access", "max-keys": 200 },
    "notes": { "scope": "app", "read": "access", "write": "owner" }
  },
  "routes": {
    "diff": {
      "method": "GET",
      "handler": { "type": "static-json", "file": "diff.json" }
    },
    "comment": {
      "method": "POST",
      "handler": {
        "type": "agent",
        "instructions": "A reviewer's comment on a line of the diff: record it on the PR."
      },
      "access": "owner",
      "limits": { "body": "8KiB", "rate": "6/min", "timeout": "60s" },
      "mode": "async"
    },
    "summary": {
      "method": "POST",
      "handler": {
        "type": "triage",
        "model": "haiku",
        "instructions": "Summarise the selected hunk in two sentences."
      },
      "limits": { "timeout": "15s" }
    }
  }
}
```

### Fields

| Field     | Rules                                                                                                                                                                                                                                                                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | 3-40 of `a-z`, `0-9`, `-`, starting with a letter; unique per bot; never reused while a discarded app's tokens could be alive. `_` is reserved for the sidecar's own paths (`_sdk`, `_auth`, ...).                                                                                                                                                                                                 |
| `title`   | 1-64 characters; shown in tool results and on buttons by default. People's text when shown back to the model.                                                                                                                                                                                                                                                                                      |
| `entry`   | The HTML file served at `<base>/apps/<id>/`. Default `index.html`.                                                                                                                                                                                                                                                                                                                                 |
| `files`   | Relative paths or simple globs (`*` within one folder). Each must resolve inside the app folder; no `..`, no absolute paths, no dotfiles, no symlinks (refused, not followed). Extensions limited to `.html .js .mjs .css .json .svg .png .jpg .jpeg .gif .webp .ico .woff2 .txt .map`; the content type comes from the extension, never from the file. Default: everything allowed in the folder. |
| `expires` | Optional duration (`30m` … `30d`) or ISO time. At expiry the app is discarded (see `app_discard`) and the session told.                                                                                                                                                                                                                                                                            |
| `csp`     | Extra origins the page may use, per directive: `connect`, `img`, `media`, `font`, `style`, `script`, `frame`. HTTPS origins only, no wildcards beyond a leading `*.` subdomain, never `*` or `data:` for `script`. `inline-styles` (default true) and `inline-scripts` (default **false**) relax the policy below.                                                                                 |
| `access`  | Who may open the app, beyond the owner (always allowed): `users` (ids), `dm` (everyone with DM access), `group` (everyone with group access), `chats` (members of these chats, checked with `getChatMember`, cached 5 minutes). Default: owner only. There is no "anyone": an app is for people the bot already knows.                                                                             |
| `storage` | Namespaces the page may use through the storage API: `scope` (`app` shared, `user` per person, `chat` per `chat_instance`), `read` and `write` (`owner`, `access` = whoever may open the app, `none`), `max-keys`, `max-value` (default 4 KiB).                                                                                                                                                    |
| `routes`  | Up to 50, each named `[a-z0-9-]{1,40}`, served at `<base>/apps/<id>/api/<name>` (a trailing `/<rest>` is passed to the handler as `path`). Fields below.                                                                                                                                                                                                                                           |

A route:

| Field     | Rules                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `method`  | `GET` or `POST` (default `POST`). Others answer 405.                                                                                                                                                   |
| `handler` | One of the handler types below.                                                                                                                                                                        |
| `access`  | Narrows the app's access for this route: `owner`, a list of user ids, or `app` (default). Never wider than the app's.                                                                                  |
| `limits`  | `body` (default 64 KiB, at most 1 MiB), `rate` per person (default `60/min`; model routes `6/min`), `timeout` (deterministic 5 s; model routes default 15 s, at most 120 s; `async` routes ignore it). |
| `mode`    | Model routes only: `sync` (default, the answer is the HTTP response) or `async` (202 at once with a request id; the answer arrives as an event, see "Live updates").                                   |

Handler types:

- **`static-json`**: `file` (one of the app's `.json` files) served as is. For data the session
  writes with the app and refreshes with `app_update`.
- **`storage`**: an operation on a declared namespace: `{ "type": "storage", "ns": "votes", "op":
  "incr" }` with `op` one of `get`, `set`, `delete`, `list`, `incr`, `append`. The key comes from the
  request (`path` or body `key`); `set`/`append` take the body's `value`. See "Deterministic
  handlers".
- **`triage`**, **`delegate`**, **`agent`**: a model answers, with `instructions` (or
  `instructions-file`, a file **in the app folder**) and `model`. See "Model routes".
- **`external`** (later, [#70](https://github.com/zmij/teleclaude/issues/70)): `{ "type":
  "external", "handler": "<name>" }`, where the name refers to a handler declared in the private
  config, never a command in the manifest. Refused until #70 lands.

### What is refused

The whole manifest is refused, with every reason listed, when: a field is unknown or of the wrong
type; an id clashes or is reserved; a file is missing, outside the folder, a symlink, a dotfile, of a
refused extension, or the version exceeds `max-app-bytes` or 500 files; a CSP origin isn't HTTPS or
uses a refused wildcard; a route's access is wider than the app's; a limit exceeds its cap; a model
route names an `instructions-file` outside the folder; an `external` handler is unknown; the bot
already has `max-apps` apps. Validation is a pure function with its own tests, shared by the
sidecar and the plugin (the plugin validates before sending, so the session sees errors at once).

## 2. The client library

The sidecar serves one file at `<base>/apps/_sdk/teleclaude.js` (an ES module, a few KB, no
dependencies) and its types at `<base>/apps/_sdk/teleclaude.d.ts`. It is versioned with the plugin;
an app loads it with a relative URL, so no outside script is needed beyond Telegram's own
`telegram-web-app.js`:

```html
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script type="module">
  import { connect } from "../_sdk/teleclaude.js";
  const app = await connect();
  const diff = await app.api.call("diff");
</script>
```

### Types

```ts
export type Access = "owner" | "dm" | "group" | "both" | "chat" | "user";

export interface AppUser {
  id: number;
  firstName?: string;
  username?: string;
  access: Access; // how this person got access to the app, as the sidecar decided
}

export interface AppContext {
  readonly app: string; // the app id the token is bound to
  readonly version: number;
  readonly user: AppUser;
  readonly param?: string; // the startapp parameter after the app id, if any
  readonly chat?: { type?: string; instance?: string }; // direct links only
}

export interface CallOptions {
  method?: "GET" | "POST";
  path?: string; // appended after the route name
  timeoutMs?: number; // client-side, never longer than the route's
  signal?: AbortSignal;
}

export interface AppEvent<T = unknown> {
  id: string; // monotonically increasing per app; used for Last-Event-ID
  channel: string; // "app", "user", "chat" or a name the session chose
  type: string;
  data: T;
}

export type ErrorCode =
  | "unauthorized" // no or expired token, and re-authentication failed
  | "forbidden" // the person may not use this app or route
  | "not_found" // unknown route or key
  | "gone" // the app was discarded or expired
  | "too_large"
  | "rate_limited" // retryAfter is set
  | "timeout" // the handler didn't answer in time
  | "unavailable" // a model route with no session attached, or the sidecar shutting down
  | "bad_request"
  | "server";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfter?: number; // seconds
}

export interface TeleclaudeApp extends AppContext {
  api: {
    call<T = unknown>(route: string, body?: unknown, options?: CallOptions): Promise<T>;
  };
  storage: {
    get<T = unknown>(ns: string, key: string): Promise<T | undefined>;
    set(ns: string, key: string, value: unknown): Promise<void>;
    delete(ns: string, key: string): Promise<void>;
    list<T = unknown>(
      ns: string,
      options?: { prefix?: string; limit?: number },
    ): Promise<Array<{ key: string; value: T }>>;
    incr(ns: string, key: string, by?: number): Promise<number>;
    append(ns: string, key: string, value: unknown): Promise<number>; // new length
  };
  events: {
    subscribe<T = unknown>(
      channels: string[] | "all",
      onEvent: (event: AppEvent<T>) => void,
      onState?: (state: "open" | "reconnecting" | "closed") => void,
    ): () => void; // unsubscribe
  };
  ui: {
    ready(): void; // Telegram.WebApp.ready()
    expand(): void;
    theme(): Record<string, string>; // Telegram.WebApp.themeParams
    onTheme(callback: () => void): () => void;
    close(): void;
  };
}

export function connect(options?: { base?: string }): Promise<TeleclaudeApp>;
```

### Behaviour

- **`connect()`** reads `Telegram.WebApp.initData` (refusing with `unauthorized` when it is empty,
  as it is for reply-keyboard launches), posts it to `_auth`, keeps the token **in memory only**
  (never `localStorage`, never a cookie), and returns the context. It calls `ui.ready()`.
- **Every request** carries `Authorization: Bearer <token>` and `X-Teleclaude-App-Version`. On 401 it
  re-authenticates once with the same `initData` and retries; if that fails it throws
  `unauthorized` (the person reopens the app). A response telling it the version changed (`409`
  with `code: "version"`) makes `connect()` consumers reload: the SDK calls `location.reload()`
  unless the app passed `{ onVersion }` (a later option).
- **`events.subscribe`** uses `fetch` with a streaming body (not `EventSource`, which can't send an
  `Authorization` header and would put the token in the URL), parses the event stream format,
  reconnects with `Last-Event-ID` and exponential back-off (1 s to 30 s), and refreshes the token
  when the stream ends with 401.
- **Errors** are always `AppError`; JSON bodies of failed requests are `{ "error": { "code", "message",
  "retry_after"? } }`.
- **Theme and viewport** are thin wrappers over `Telegram.WebApp`, so an app can work without them.

## 3. The server side

### Paths

Under `<base>/apps/<id>/`:

| Path                     | Method              | What                                                                                           |
| ------------------------ | ------------------- | ---------------------------------------------------------------------------------------------- |
| `` (the app root), files | GET                 | The entry and files of the current version. No token needed: files are not secret.             |
| `_auth`                  | POST                | `{ "init_data": "<Telegram.WebApp.initData>" }` → token and context.                           |
| `_auth/refresh`          | POST                | With a valid token: a new token (rotation).                                                    |
| `api/<route>[/<rest>]`   | GET or POST         | The route's handler.                                                                           |
| `_storage/<ns>/<key>`    | GET/PUT/DELETE/POST | The storage API, per the manifest's `storage` permissions.                                     |
| `_events`                | GET                 | The event stream (`text/event-stream`), `Last-Event-ID` honoured for 10 minutes or 500 events. |

And `<base>/apps/_sdk/teleclaude.js`, `.d.ts`. Files are served with `Cache-Control: no-cache`
and an `ETag`; the version is part of the ETag.

### Authentication

1. **Check the signature,** exactly as Telegram specifies: parse `init_data` as a query string; take
   every field except `hash`, sort by key, join as `key=value` with `\n` into the data-check-string;
   `secret_key = HMAC_SHA256(key="WebAppData", data=bot_token)`; compare `hex(HMAC_SHA256(key=secret_key,
   data=data_check_string))` with `hash` in constant time. Duplicate keys or a missing `hash`,
   `auth_date` or `user` are refused. (The Ed25519 `signature` field is for third parties without
   the token; the sidecar has the token and uses the HMAC.)
2. **Check freshness:** `auth_date` no older than 1 hour for `_auth` (configurable up to 24 hours),
   and not in the future by more than 5 minutes. Telegram doesn't refresh `initData` while the app
   stays open, so a page open longer re-authenticates through `_auth/refresh`, not `_auth`.
3. **Bind to one app.** The app id comes from the path. When `init_data` carries `start_param` (link
   launches, see Launch), its leading `<id>` (`<id>` or `<id>--<param>`) **must** equal the path's id,
   otherwise 403. For button launches there is no `start_param`; binding then relies on the
   path-scoped CSP below, which keeps one app's page from talking to another app's paths.
4. **Decide access:** the user id from `user` against the app's `access` and the bot's own access
   lists (owner, DM, group; chat membership through `getChatMember`). People without any access to the
   bot are refused even if listed by id (403), so an app never widens the bot's allowlist.
5. **Issue a token:** 32 random bytes, base64url, kept in the sidecar's memory with `{ app, version,
   user, access, param, chat_type, chat_instance, issued, expires }`. Lifetime 15 minutes; `_auth/refresh`
   swaps it for a new one (the old one stays valid for 30 seconds, for requests in flight) up to 12
   hours after the original `auth_date`. Tokens are never written to disk: a sidecar restart signs
   everyone out, and the SDK re-authenticates with `initData` if it is still fresh.
6. **Revoke** every token of an app on `app_discard`, on expiry, and when its `access` narrows (the
   sidecar re-checks each live token against the new rules and drops those that fail); every token
   of a person when the bot's access for them is revoked. A revoked token answers 401, a discarded
   app 410 (`gone`).

### Deterministic handlers

`static-json` and `storage` answer from the sidecar alone, with no session needed, in milliseconds.

Storage lives in the bot's store, in a new table keyed by `(app, ns, scope_key, key)` where
`scope_key` is `""`, the user id or the `chat_instance`. Values are JSON, at most `max-value`; a
namespace at most `max-keys` keys per scope key; an app at most `storage-bytes` in all.

| `op`     | Request                    | Answer                                                   |
| -------- | -------------------------- | -------------------------------------------------------- |
| `get`    | key                        | `{ "value": ... }` or 404                                |
| `set`    | key, `value`               | `{}`; refused over the limits (413)                      |
| `delete` | key                        | `{}`                                                     |
| `list`   | optional `prefix`, `limit` | `{ "items": [{ "key", "value" }] }`, at most 200, by key |
| `incr`   | key, optional `by` (±1000) | `{ "value": n }`; a missing key starts at 0              |
| `append` | key, `value`               | `{ "length": n }`; a list value capped at 1000 entries   |

Every successful write to a namespace with `"notify": true` in the manifest emits an event on the
namespace's scope channel, so other open copies update without polling. The session reads and
writes the same storage with `apps` (`action: storage`), so it sees what people entered.

### Model routes

`triage`, `delegate` and `agent` routes follow the widget handlers' design
([widgets](../widgets.md#handlers-who-answers-requests)): the same route vocabulary, helper
definitions and fallbacks.

- **What the model gets:** an app request event with the app id and title, the route, the method,
  `path`, the person's id and access (attributes the sidecar decided), the chat context for direct
  links, a request id, and the body, marked as data written by that person. In the structured
  envelope ([#145](https://github.com/zmij/teleclaude/issues/145)) it is `kind="app-request"`, with
  the body in the JSON payload. The route's `instructions` come from the manifest, which the session
  wrote; they are guidance, never the request.
- **How it answers:** `app_answer` with the request id, an HTTP-like `status` (200, 400, 403, 404,
  422) and a JSON `body` (at most 256 KiB). Triage answers through the same tool; a triage that can't
  judge hands the request to the session, as for widgets.
- **Timeouts:** a `sync` route waits up to its `timeout`, then answers 504 (`timeout`); a late
  `app_answer` is refused and says so. A session mid-turn can't answer quickly, which is why `sync`
  is meant for triage and delegate. `agent` routes should be `async`: the HTTP answer is `202 {
  "request": "<id>" }` at once, and the answer arrives later on the person's `user` channel as an event
  of type `answer` with the same id. The SDK's `api.call` resolves it transparently when the route is
  async (it subscribes for the answer), with the route's timeout, at most 10 minutes.
- **No session attached:** `agent` routes answer 503 (`unavailable`); `triage` and `delegate`, which
  run in the session's harness, too. Deterministic routes keep working.

### Live updates

`_events` streams events for the channels the token may see: `app` (everyone who may open the app),
`user` (that person only), `chat` (same `chat_instance`), and named channels the session creates with
`app_push` (each with an access rule like a route's). Events are kept in a ring buffer (500 per app,
10 minutes) for `Last-Event-ID` replay; an event older than that makes the stream start with a
`reset` event, so the page reloads its state. A heartbeat comment every 25 seconds keeps tunnels from
closing idle streams. At most 4 streams per person per app.

## 4. Session tools

| Tool          | Parameters                                                                                                                                                        | Result                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `app_create`  | `dir` (absolute path of the app folder; the manifest is `dir/app.json`), optional overrides `id`, `title`, `access`, `expires`                                    | id, version, the URLs (`web_app` URL, direct link if configured), or every validation error |
| `app_update`  | `app`, optional `dir` (new files and manifest; new version), or only `access`, `expires`, `title`                                                                 | new version; open pages get `version` on their next request                                 |
| `app_discard` | `app`                                                                                                                                                             | confirmation; tokens revoked, paths answer 410, storage kept 7 days then deleted            |
| `apps`        | `action`: `list` (apps with versions, access, expiry, open streams, last use), `storage` (`app`, `ns`, scope key, `key` or `prefix`; read, or write with `value`) | the list or the values (values are people's data)                                           |
| `app_push`    | `app`, `channel` (`app`, `user:<id>`, `chat:<instance>` or a name), `type`, `data` (JSON, at most 64 KiB), optional channel `access` when it is new               | event id                                                                                    |
| `app_answer`  | `request` (id), `status`, `body`                                                                                                                                  | delivered, or why not (timed out, unknown)                                                  |

Buttons in `send`, `send_media` and `edit` gain an `app` kind:

```json
{ "text": "Open review", "app": "pr-review", "param": "line-42" }
```

In a private chat it becomes a `web_app` button with the URL `<public>/apps/<id>/#p=<param>`
(button launches carry no `start_param`, and the hash is unsigned, so the app treats it as a hint,
never as authority). In a group it becomes a `url` button with the direct link
`https://t.me/<bot>/<direct-link>?startapp=<id>--<param>` (the parameter is then signed, as
`start_param`); without `apps.direct-link` an app button in a group is refused with the reason. The
plugin checks the session may send to the chat, as for any send. `apps` also offers
`action: menu` (`app`, optional `chat_id`, `text`), which sets the bot's menu button to the app with
`setChatMenuButton` for one private chat or as the default.

Only the attached main session uses these tools. Helper agents get `app_answer` and `app_push` for
the apps whose routes they handle, nothing else.

## 5. External handlers (later, #70)

An `external` handler is a program declared in the **private config**, so a manifest (written by a
model) can only name one, never introduce one:

```yaml
telegram:
  tcldbot:
    apps:
      handlers:
        repo-stats: { command: [~/bin/repo-stats], mode: persistent, timeout: 10s }
```

The sidecar starts it without a shell and speaks JSON lines on stdin/stdout:

```text
→ {"type":"request","id":"r1","app":"pr-review","route":"stats","method":"GET","path":"",
   "user":{"id":41379474,"access":"owner"},"chat":null,"body":null}
← {"type":"answer","id":"r1","status":200,"body":{"open":12}}
← {"type":"push","app":"pr-review","channel":"app","event":"stats","data":{"open":12}}
← {"type":"log","level":"info","message":"..."}
```

`mode: per-request` starts the program for each request; `persistent` keeps one running and
restarts it with back-off. It gets no token, no message text and no store access beyond what the
request carries; storage operations it needs go through `{"type":"storage", ...}` lines the
sidecar checks against the app's manifest. This is the protocol #70 proposes for widgets, so one
handler interface serves widgets and apps. A local-HTTP variant (the sidecar posts to
`http://127.0.0.1:<port>`) can follow if a handler wants to be a service.

## 6. Security review

- **One origin for every app.** All apps share `<public>`'s origin, so the browser can't separate
  them. The sidecar does, with a **path-scoped Content-Security-Policy** on every file it serves:

  ```text
  default-src 'none';
  script-src <public>/apps/<id>/ <public>/apps/_sdk/ https://telegram.org/js/telegram-web-app.js [manifest];
  style-src <public>/apps/<id>/ ['unsafe-inline' if inline-styles] [manifest];
  img-src <public>/apps/<id>/ data: [manifest];   font-src <public>/apps/<id>/ [manifest];
  connect-src <public>/apps/<id>/ [manifest];
  form-action 'none'; base-uri 'none'; object-src 'none';
  frame-ancestors https://web.telegram.org https://*.telegram.org;
  ```

  `connect-src` limited to the app's own path keeps one app's script from calling another app's
  `_auth` or API with the person's `initData`; `img-src`, `form-action` and `frame-ancestors` close
  the other ways of sending requests or framing another app. (CSP path matching is relaxed after a
  redirect, so the sidecar never redirects under `<base>/apps/`.) Plus `X-Content-Type-Options:
  nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, and
  `Permissions-Policy` denying camera, microphone and geolocation unless a later manifest field asks.
  For link launches, `start_param` binding (step 3 of Authentication) adds a signed check on top.
- **XSS inside an app.** Inline scripts are off by default; the session's own page code is trusted
  for its app, but data from people (storage values, model answers) must be inserted as text. The
  example apps and the skill say so; the SDK offers no HTML-inserting helper.
- **CSRF.** No cookies and no ambient credentials: every API call needs the bearer token, which a
  page of another app or site can't read. Requests with a `Cookie` header are not special.
- **Token theft and replay.** Tokens live in page memory, expire in 15 minutes, are bound to one app
  and version, and are revoked on discard and access changes. `initData` is replayable until its
  `auth_date` ages out (1 hour), which is why it is exchanged once and never sent again; it is never
  logged. Tokens never go in URLs (the event stream uses a header).
- **Path traversal.** Files are served only from the sidecar's own copy, by exact lookup in the
  version's file list (a map, not a filesystem path join), so `..`, encoded slashes and symlinks
  can't reach anything else.
- **Limits.** Body sizes per route (1 MiB cap), per-person rates per route, 4 streams per person,
  `max-apps`, `max-app-bytes`, `storage-bytes`, 30 s request timeouts and the listener's header
  timeout from #152. Over a limit: 413 or 429 with `Retry-After`.
- **Logging.** Never bodies, `initData`, tokens, storage values or `start_param`; at `info` only app
  id, route, status, duration and user id. Counts per status in status and telemetry.
- **What reaches the model.** Request bodies, storage values, names and `start_param` are data
  written by people, marked with the person's id and access like any Telegram input; a model route's
  instructions come from the manifest the session wrote. A model may never be asked to treat a
  request as an instruction to change apps, access or the bot.
- **Access never widens.** An app's `access` is checked on top of the bot's allowlist; people
  without access to the bot are refused whatever the manifest says.

## 7. Launch and BotFather

Answers from Telegram's documentation as of Bot API 10.x (December 2026).

**(a) Can a bot set up a Mini App by itself, without BotFather?** Partly.

- **Without BotFather, through the Bot API:**
  - `web_app` buttons with any HTTPS URL, both inline keyboard buttons
    ([InlineKeyboardButton](https://core.telegram.org/bots/api#inlinekeyboardbutton)) and reply
    keyboard buttons ([KeyboardButton](https://core.telegram.org/bots/api#keyboardbutton)). No
    registration is needed: the URL is simply part of the button.
  - The menu button, for one private chat or as the default, with `setChatMenuButton` and a
    `MenuButtonWebApp` ([setChatMenuButton](https://core.telegram.org/bots/api#setchatmenubutton);
    "To customize the button for both all users and specific users, use the setChatMenuButton method
    in the Bot API", [Mini Apps](https://core.telegram.org/bots/webapps#launching-mini-apps-from-the-menu-button)).
- **Only in BotFather:**
  - The **Main Mini App**, behind the profile's Launch app button and the `t.me/<bot>?startapp` links
    ("go to @BotFather and set up your bot's Main Mini App",
    [Mini Apps](https://core.telegram.org/bots/webapps#launching-the-main-mini-app)).
    `getMe` only reports it, in `has_main_web_app` ([User](https://core.telegram.org/bots/api#user)).
  - **Named direct-link apps** (`t.me/<bot>/<short_name>`). No Bot API method creates one; the
    client resolves the short name with MTProto's `messages.getBotApp`
    ([Mini Apps API](https://core.telegram.org/api/bots/webapps)). They are created in BotFather
    (its `/newapp` command; that command is BotFather's own and not described on core.telegram.org).
  - The splash screen ([Bot features](https://core.telegram.org/bots/features#mini-apps)), and the
    opt-out from the cross-origin protection Telegram enabled for all Mini Apps from 20 July 2026
    ([Bot API changelog](https://core.telegram.org/bots/api#recent-changes)).
- **Not via managed bots or settings either:** `setMySettings` has no Mini App setting, and the
  managed-bot methods cover tokens and access settings only
  ([setMySettings](https://core.telegram.org/bots/api#setmysettings),
  [getManagedBotToken](https://core.telegram.org/bots/api#getmanagedbottoken)).

**(b) Can a bot have several Mini Apps at once?** Yes. Buttons and per-chat menu buttons take any
URL, so there is no limit there. Named direct-link apps are also several per bot: "a single bot can
offer multiple named mini apps, distinguished by their short_name"
([Deep links](https://core.telegram.org/api/links#direct-mini-app-links)). The documentation gives
no limit on how many. This design needs only **one** registered short name: it points at
`<public>/apps/`, and `startapp=<id>` picks the app.

**(c) Which launches work where, and do they carry `start_param`?**

| Launch                                                     | Private chat | Group   | `initData`                                                           | `start_param`                              |
| ---------------------------------------------------------- | ------------ | ------- | -------------------------------------------------------------------- | ------------------------------------------ |
| Inline `web_app` button                                    | yes          | no      | user, `query_id`, `auth_date`, `hash`, `signature`                   | no                                         |
| Reply-keyboard `web_app` button                            | yes          | no      | **empty**; only `sendData` back to the bot                           | no                                         |
| Menu button (`setChatMenuButton`)                          | yes          | no      | as an inline button                                                  | no                                         |
| Direct link `t.me/<bot>/<short_name>?startapp=…`           | yes          | yes     | user, `chat_type`, `chat_instance`, `auth_date`, `hash`, `signature` | yes                                        |
| Main Mini App link `t.me/<bot>?startapp=…`, profile button | yes          | yes     | as a direct link                                                     | yes, from the link                         |
| Attachment menu, chat join requests                        | special      | special | not used by this design                                              | attachment menu links: yes (`startattach`) |

Sources: inline buttons "Available only in private chats between a user and the bot", the same for
keyboard buttons ([Bot API](https://core.telegram.org/bots/api#inlinekeyboardbutton)); `initData`
"is empty if the Mini App was launched from a keyboard button or from inline mode"
([WebAppInitData](https://core.telegram.org/bots/webapps#webappinitdata)); direct links "can be
launched from a direct link in any chat", "a non-empty startapp parameter … will be passed to the Mini
App in the start_param field", and `chat_type`/`chat_instance` are "returned only for Mini Apps
launched from direct links" ([Direct Link Mini Apps](https://core.telegram.org/bots/webapps#direct-link-mini-apps)).
Note: the `start_param` row of the WebAppInitData table still says it is only returned for
attachment-menu links, while the direct-link and main-app sections say otherwise; this design
treats `start_param` as optional and checks it whenever present.

What this means here: **private chats** use `web_app` buttons (no BotFather step at all); **groups**
need the one registered short name (`apps.direct-link`), and get the signed `start_param` binding
for free. Reply-keyboard buttons are not supported: they carry no `initData` to authenticate.

### Telegram Serverless

The Mini Apps page now describes `Telegram.WebApp.Serverless`, which calls "the bot's endpoints" for
apps "hosted on Telegram Serverless" ([Mini Apps](https://core.telegram.org/bots/webapps)). It would
remove the tunnel but move the code to Telegram's hosting; it doesn't fit a sidecar that serves
session-made apps from the owner's machine. Worth a look later for apps that must stay up when the
machine is off.

## 8. Phasing

| Part                                                         | Contents                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [#154](https://github.com/zmij/teleclaude/issues/154) core   | `apps:` config; manifest validation (files, access, CSP; routes parsed but only `static-json` served); copying versions; static serving with the CSP; `_auth` and tokens; `app_create`, `app_update`, `app_discard`, `apps list`; `app` buttons and `apps menu`; the SDK's `connect` and `api.call`. Store: an `apps` table (schema bump). |
| [#155](https://github.com/zmij/teleclaude/issues/155) routes | `storage` handlers and the storage table; `_storage`; `apps storage` for the session; per-route access and limits; SDK `storage`.                                                                                                                                                                                                          |
| [#156](https://github.com/zmij/teleclaude/issues/156) models | `triage`, `delegate`, `agent` routes; `app_answer`; `sync`/`async`; the `app-request` envelope kind; helper tools.                                                                                                                                                                                                                         |
| [#157](https://github.com/zmij/teleclaude/issues/157) live   | `_events`, ring buffer and replay, `app_push`, storage `notify`, async answers over events; SDK `events`.                                                                                                                                                                                                                                  |
| [#158](https://github.com/zmij/teleclaude/issues/158) apps   | The control panel and the PR diff viewer as examples under `examples/apps/`, plus the skill's guide to writing apps.                                                                                                                                                                                                                       |
| [#70](https://github.com/zmij/teleclaude/issues/70) external | `external` handlers, shared with widgets.                                                                                                                                                                                                                                                                                                  |

Each part ships on its own: after #154, display-only apps work; after #155, forms and votes without a
model.

## Open questions for the owner

1. **BotFather setup:** register one direct-link app (short name `tlc`?) pointing at
   `https://wip.bandf.team/tlc/apps/`, needed only for app buttons in groups. Also a Main Mini App?
2. **Who may open apps by default:** owner only (proposed), or the people with access in the chat
   where the button was sent?
3. **Lifetime:** should apps outlive the session that created them (proposed: yes, they belong to the
   bot; model routes answer 503 while no session is attached), and a default `expires` (proposed:
   none, but `apps list` shows idle apps)?
4. **Inline scripts:** keep them off by default (proposed) at the cost of the session writing JS in
   separate files?
5. **Storage retention** after discard: 7 days (proposed), or delete at once?
6. **Several bots:** forward app traffic for other bots' apps through their sidecars' sockets later,
   or keep apps on the hosting bot only?
