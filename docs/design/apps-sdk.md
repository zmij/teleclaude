# Mini Apps: SDK design

Status: **built**, and superseded where it differs from the user guide,
[Mini Apps](../apps.md), which describes what ships. Known differences: a link's parameter follows
the app id after `__` (not `--`); `app_publish` takes no `isolation` (it comes from `app.json`);
the Telegram launch is built; pages load their code from module files, not inline scripts;
`isolation: "origin"` is not available (the manifest refuses it); the storage scope `chat` is keyed by the chat (and topic) the app was opened from, and by `chat_instance` only when that is all a launch gives (section 7);
the client library's types below are a sketch, and the served `teleclaude.d.ts` is what ships
([The client library](../apps.md#the-client-library)). Where this document says something is for later, check the
user guide.
Umbrella issue [#153](https://github.com/zmij/teleclaude/issues/153); parts
[#154](https://github.com/zmij/teleclaude/issues/154)–[#158](https://github.com/zmij/teleclaude/issues/158).

A session builds small web apps, the switchboard serves them and routes their requests, and people open
them in a browser or inside Telegram. The main use is **fast prototyping**: the agent writes a few
files, publishes them in one tool call, the person reloads the page and asks for the next change.
Beside those scratch apps, **permanent apps** are declared in the switchboard's config and served
statically. Every app lives at a **mount point the user or the agent chooses**. Launching apps as
Telegram Mini Apps (buttons, direct links, the menu button) comes later, on top of the same serving.

This document fixes the pieces the parts build on: mounts, the manifest, publishing and the
iteration loop, how people get access with and without Telegram, the client library, the server side
(handlers, live updates), the session tools, server code, a security review, what Telegram
allows for launching apps, and the order of work.

## Goals and non-goals

Goals, in order:

1. **Fast iteration on scratch apps.** Create or replace an app in one tool call; a reload shows the
   change, with no stale caches. Many apps side by side, each at its own path.
2. **Permanent apps** declared in the config: static files, served across restarts, owned by no
   session.
3. **Arbitrary mount points,** chosen by the user or the controlling agent, validated by the switchboard.
4. **Deterministic serving.** Static files and simple data operations never involve a model.
5. **The app declares its routes.** Each route says who answers it: a built-in operation, a model
   (triage, delegate, the session), or the app's own server code.
6. **Access per app and per route,** decided by the switchboard, never from anything the page says about
   itself; it works in a plain browser, not only inside Telegram.
7. **Live updates** the session can push, including "reload, there is a new version".
8. **Telegram launch** (later): `web_app` buttons, direct links, the menu button, `initData`.

Non-goals (for now): apps of several bots behind one listener; payments; Telegram's own Serverless
hosting (see "Telegram Serverless"); arbitrary server-side code in an app (only declared handlers).

## Where it runs

The HTTP listener from [#152](https://github.com/zmij/teleclaude/pull/152) (`webhooks:` in the
private config) runs in one bot's switchboard, on loopback behind a tunnel, under a base path. Apps are
served by the same listener, at mounts under that base path. They belong to **the bot that hosts the
listener**: its switchboard holds the token that signs entry links and checks Telegram's launch data.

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
      max-apps: 30 # optional: scratch apps at once
      max-app-bytes: 20MiB # optional: files of one version
      storage-bytes: 5MiB # optional: per app
      permanent: # optional: apps served from the config, see "Permanent apps"
        board:
          mount: /board/
          dir: ~/sites/board
          access: public
      direct-link: tlc # later, Telegram launch: a short name registered in BotFather
```

`apps:` without `webhooks:` on the same bot is a configuration error. The rest of the document writes
`<base>` for the base path and `<public>` for `public-url`. With the tunnel above, an app mounted at
`/proto/cats/` is `https://wip.bandf.team/tlc/proto/cats/`.

## 1. Mount points

A mount is the path, under `<base>`, where an app's root lives. The session chooses it when it
publishes (`mount: "/proto/cats/"`), the config chooses it for permanent apps, and without one a
scratch app gets `/apps/<id>/`.

**Normal form,** checked and refused (never silently fixed) unless the mount already is:

- starts and ends with `/`; 1 to 6 segments; at most 200 characters;
- each segment matches `[a-z0-9][a-z0-9._-]{0,62}`: lower case, no leading `.`, `_` or `-`;
- no empty segments (`//`), no `.` or `..` segments, no percent-encoding, no backslashes.

**Reserved,** refused as a mount or as the start of one:

| Path under `<base>` | Why                                                                      |
| ------------------- | ------------------------------------------------------------------------ |
| `/webhooks/`        | GitHub deliveries (#152) and later webhook sources                       |
| `/health`           | the tunnel check (#152)                                                  |
| `/_tc/`             | the switchboard's own pages: the SDK, entry links, the Telegram launcher |
| `/`                 | the whole base: one app would shadow every other path                    |

Inside every mount, the segment `_tc/` is the switchboard's (authentication, API, storage, events); an
app's files may not start with `_tc`.

**No nesting.** No mount may be a prefix of another: `/proto/` and `/proto/cats/` can't both exist.
That keeps routing unambiguous (a request path matches at most one mount, by prefix) and keeps the
path-scoped browser protections below meaningful. Siblings are fine: `/proto/cats/` and
`/proto/dogs/`.

**Conflicts:**

- A config (permanent) app's mount always wins. A session can't publish over it or inside it; the
  error names the permanent app.
- Two permanent apps that conflict are a configuration error at startup, with both names.
- A session publishing at a mount another scratch app holds is refused with that app's id, unless it
  passes `replace: true` **and** the app was published by a session of the same bot (all scratch apps
  are the bot's, so in practice: the session may move or replace its bot's apps, never a permanent
  one).
- Moving an app to another mount (`app_publish` with the same `id` and a new `mount`) revokes its
  sessions and entry links: they are scoped to the old path.

**Routes nest under the mount:** files at `<mount><file>`, the switchboard's paths at `<mount>_tc/...`
(see "Paths"), so everything an app needs is under its own prefix.

## 2. The manifest

An app is a folder: its files plus an optional `app.json`. **Without a manifest** the folder is a
plain static app with defaults (entry `index.html`, every allowed file, owner only, no routes), which
is the quickest start for a prototype.

```json
{
  "id": "pr-review",
  "title": "PR #146 review",
  "entry": "index.html",
  "files": ["index.html", "app.js", "style.css", "img/*.png"],
  "expires": "7d",
  "csp": { "connect": [], "img": ["https://avatars.githubusercontent.com"], "inline-styles": true },
  "access": { "users": [296358158], "dm": false, "group": false, "chats": [-1005844804950] },
  "isolation": "path",
  "storage": {
    "votes": { "scope": "user", "read": "access", "write": "access", "max-keys": 200 },
    "notes": { "scope": "app", "read": "access", "write": "owner" }
  },
  "routes": {
    "diff": { "method": "GET", "handler": { "type": "static-json", "file": "diff.json" } },
    "comment": {
      "method": "POST",
      "handler": {
        "type": "agent",
        "instructions": "A reviewer's comment on a line of the diff: record it on the PR."
      },
      "access": "owner",
      "limits": { "body": "8KiB", "rate": "6/min" },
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

The mount is **not** in the manifest: it's where the app is put, chosen at publish time or in the
config, so the same folder can be published twice at different mounts under different ids.

### Fields

| Field          | Rules                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | 3-40 of `a-z`, `0-9`, `-`, starting with a letter; unique per bot; never reused while a discarded app's sessions could be alive. Default: the folder's name, normalised. The tool's `id` overrides it.                                                                                                                                                                                   |
| `title`        | 1-64 characters; shown in tool results and on entry-link messages. People's text when shown back to the model.                                                                                                                                                                                                                                                                           |
| `entry`        | The HTML file served at the mount itself. Default `index.html`.                                                                                                                                                                                                                                                                                                                          |
| `files`        | Relative paths or simple globs (`*` within one folder). Each must resolve inside the folder; no `..`, no absolute paths, no dotfiles, no symlinks (refused, not followed), nothing starting with `_tc`. Extensions limited to `.html .js .mjs .css .json .svg .png .jpg .jpeg .gif .webp .ico .woff2 .txt .map`; the content type comes from the extension. Default: every allowed file. |
| `expires`      | Optional duration (`30m` … `30d`) or ISO time. At expiry the app is discarded and the session told. Scratch apps default to 7 days without use (see "Lifetime").                                                                                                                                                                                                                         |
| `csp`          | Extra origins per directive: `connect`, `img`, `media`, `font`, `style`, `script`, `frame`. HTTPS origins only, no wildcards beyond a leading `*.` subdomain, never `*` or `data:` for `script`. `inline-styles` (default true) and `inline-scripts` (default **false**) relax the policy.                                                                                               |
| `access`       | Who may open it. See "Access". Default: owner only.                                                                                                                                                                                                                                                                                                                                      |
| `isolation`    | `path` (default), `sandbox` or `origin`. See "Isolation".                                                                                                                                                                                                                                                                                                                                |
| `storage`      | Namespaces the page may use: `scope` (`app` shared, `user` per person, `chat` per chat and topic opened from), `read` and `write` (`owner`, `access` = whoever may open the app, `none`), `max-keys`, `max-value` (default 4 KiB), `notify`.                                                                                                                                             |
| `routes`       | Up to 50, each named `[a-z0-9-]{1,40}`, served at `<mount>_tc/api/<name>` (a trailing `/<rest>` is passed to the handler as `path`).                                                                                                                                                                                                                                                     |
| `server-files` | Patterns (as `files`) of files published for the server code only, never served (section 9). Only with a `code` route.                                                                                                                                                                                                                                                                   |
| `send`         | The chats (`{"chat": id}`) and topics (`{"chat": id, "topic": thread}`) the server code may post to besides the chat the app was opened from (section 9). Only with a `code` route.                                                                                                                                                                                                      |

A route:

| Field     | Rules                                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`  | `GET` or `POST` (default `POST`). Others answer 405.                                                                                                                                                                                     |
| `handler` | One of the handler types below.                                                                                                                                                                                                          |
| `access`  | Narrows the app's access for this route: `owner`, a list of user ids, or `app` (default). Never wider than the app's; a `public` app's routes still need an identified person unless `GET static-json`.                                  |
| `limits`  | `body` (default 64 KiB, at most 1 MiB), `rate` per person (default `60/min`; model routes `6/min`; code routes `10/min`), `timeout` (deterministic 5 s; model routes default 15 s, code routes 60 s, at most 120 s; `async` ignores it). |
| `mode`    | Model routes only: `sync` (default, the answer is the HTTP response) or `async` (202 at once with a request id; the answer arrives as an event).                                                                                         |

Handler types:

- **`static-json`**: `file` (one of the app's `.json` files) served as is. For data the session writes
  with the app and refreshes by publishing again.
- **`storage`**: an operation on a declared namespace: `{ "type": "storage", "ns": "votes", "op":
  "incr" }` with `op` one of `get`, `set`, `delete`, `list`, `incr`, `append`. See "Deterministic
  handlers".
- **`triage`**, **`delegate`**, **`agent`**: a model answers, with `instructions` (or
  `instructions-file`, a file in the app folder) and `model`. See "Model routes".
- **`method`**: a method an extension offers apps: `{ "type": "method", "extension": "github",
  "method": "open-items" }` ([Extensions](extensions.md#mini-apps-using-extensions)).
- **`code`**: `{ "type": "code", "run": "server/main.mjs" }`, the app's own server code, published
  with it. See section 9.
- **`external`**: refused. The program the private config declared (the earlier section 9) gave
  way to server code published with the app (section 9, the owner's decision of 2026-12-21).

### What is refused

The whole publish is refused, with every reason listed, when: a field is unknown or of the wrong
type; the id clashes or is reserved; the mount isn't in normal form, is reserved, nests with another
or belongs to a permanent app; a file is missing, outside the folder, a symlink, a dotfile, of a
refused extension, starts with `_tc`, or the version exceeds `max-app-bytes` or 500 files; a CSP
origin isn't HTTPS or uses a refused wildcard; a route's access is wider than the app's; a limit
exceeds its cap; a handler is `external`, or a `code` route's `run` isn't one of the app's `.mjs`
or `.js` files; `send` or `server-files` is given without a code route; the bot already has `max-apps` apps; `live` is
asked for an app that isn't owner-only. Validation is a pure function with its own tests, shared by
the switchboard and the plugin (the plugin validates before sending, so the session sees errors at once).

## 3. Publishing and the iteration loop

### Snapshots (the default)

`app_publish` (section 8) **copies** the folder's declared files into the switchboard's data directory
(`~/.local/share/teleclaude/apps/<bot>/<id>/<version>/`) and switches the app to the new version
atomically. A later change to the folder, a symlink or a deleted file can't change what is served
until the next publish. The previous version is deleted once no request is using it (a few seconds;
there are no long-lived per-version tokens any more, see "Access").

The loop: the agent edits files, calls `app_publish` with the same `id` (create or replace, one
call), and the person reloads. Publishing an unchanged folder is a no-op that says so.

### Always fresh on reload

Scratch apps are served with `Cache-Control: no-store` for every file, so a reload always fetches the
current version (also through the Telegram in-app browser and any tunnel cache). Permanent apps use
`no-cache` with an `ETag` for HTML and a long `max-age` for files whose name carries a hash.

Open pages can follow along without the person reloading: every response carries
`X-Teleclaude-App-Version`, the SDK's `connect({ reload: "auto" })` watches it, and once live updates
exist (#157) a publish also sends a `version` event so open pages reload at once. Before #157 the SDK
can poll `<mount>_tc/version` (a few bytes, every 3 seconds, only with `reload: "auto"`).

### Live mode (deferred)

**Decided: not in the first version.** One-call snapshots are the iteration loop; live mode is
kept here as a possible later addition, with the limits it would need.

`app_publish` with `live: true` serves the folder **directly from disk**, without snapshots: the agent
writes a file and the next reload shows it, with no publish call at all. This is the fastest loop,
and it comes with trade-offs, which is why it is limited:

| Live mode gives                                   | And costs                                                                                                                                                                                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| changes visible without a tool call               | a reload during a write can see a half-written file                                                                                                                                                                                               |
| no copies, no size of a version to check up front | each request resolves a path on disk: the switchboard resolves it with `realpath`, requires the result inside the folder, refuses symlinks, dotfiles, `_tc*` and refused extensions, and checks the size before reading, on every request         |
| any file the agent adds is served at once         | a file the agent didn't mean to publish (a note, a draft) is served too, as long as its extension is allowed; so the folder must be a dedicated app folder (the tool refuses the session's working directory, its parents and the home directory) |
|                                                   | no `version`, so no automatic reload signal: the SDK's `reload: "auto"` falls back to polling the newest modification time                                                                                                                        |

So live mode is **owner-only** (refused for any app others may open), **scratch-only** (never for
permanent apps), and lapses after 24 hours without a request, when the app switches to a snapshot of
what is there. Publishing again without `live` freezes it into a snapshot at once.

### Permanent apps

Declared in the config (above, `apps.permanent`): a name (the id), a `mount`, a `dir`, and optionally
`access`, `isolation` and `title`; an `app.json` in the folder may add routes and storage, but the
config's `mount` and `access` win. The switchboard takes a snapshot at startup and on `apps` action
`reload` (owner's session) or a switchboard restart; it never serves the folder live. A session can't
publish over, discard or move a permanent app; `apps list` shows it as `config`. Permanent apps keep
their storage across restarts like any app.

### Lifetime

Scratch apps belong to the bot, not the session: they survive session changes and switchboard restarts
(the registry is in the store). They are discarded on `app_discard`, at `expires`, or after 7 days
without a request (configurable; `apps list` shows the last use). The owner gets a notice a day
before an unused app is discarded. Model routes answer 503 while no
session is attached; files and deterministic routes keep working.

## 4. Access

An app's `access` says **who** may open it; the switchboard must also know **who is asking**. Inside
Telegram that comes with the launch (later, section 10); in a plain browser or in Telegram's in-app
browser (a link or `url` button) there is no launch data, so the switchboard needs another way.

### Who may open it

| `access`                                                        | Who                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `"owner"` (default)                                             | the bot's owner                                                                                                          |
| `{ "users": [...], "dm": bool, "group": bool, "chats": [...] }` | the owner, plus listed ids, everyone with DM or group access, members of these chats (`getChatMember`, cached 5 minutes) |
| `"public"`                                                      | anyone with the URL, unidentified; must be explicit                                                                      |

People without any access to the bot were at first refused even if listed by id. Since app-level
access (docs/apps.md#who-may-open-an-app), an app's own lists (`users`, `chats`) and `any` admit
people at the app level only: nothing else of the bot opens to them (no routing, no knowledge),
and people with app-level access or none get no model calls through an app (`ai_not_allowed`).

### How a person proves who they are (options)

1. **Entry links (capability links), the default.** The switchboard sends a person a link:
   `<public>/_tc/enter/<ticket>` where the ticket is 32 random bytes, bound to one app and one
   Telegram user, **single-use**, valid 10 minutes. Opening it gives that browser a session for that
   app (below). The link is sent **by the switchboard itself** (the session asks with `app_link`, naming
   the person), as a `url` button in the person's private chat with the bot, or ephemerally in a
   group, so the ticket never passes through the model or a tool result. Works in any browser and in
   Telegram's in-app browser. Forwarding an unused link hands it over, which is why it is single-use
   and short-lived and goes to one person's own chat.
2. **`public`**, explicit, and at first only for permanent apps declared in the config (`app_publish`
   refuses it). No identification: static files and `GET static-json` routes only;
   storage writes and model routes are refused (there would be nobody to rate-limit or attribute).
   Rate limits apply per client address (taken from `X-Forwarded-For` only when the connection comes
   from loopback, i.e. the tunnel).
3. **Telegram launch data** (`initData`), later, section 10: opening the app as a Mini App identifies
   the person with Telegram's signature and gives the same session as an entry link.
4. **Telegram Login Widget**: a "Log in with Telegram" button on a page. It needs the domain set in
   BotFather (`/setdomain`, one domain per bot) and shows Telegram's consent page; useful later for a
   permanent public site with sign-in, not needed for scratch apps.

**Chosen default:** owner-only apps reached through entry links. Sharing an app is `access` plus an
`app_link` to each person.

### Bot commands that open an app

A bot command can hand out entry links, so a person opens an app by typing `/cats` instead of
waiting for the session to send a link:

- **Declared in the config**, next to the bot's other commands:
  `commands: { cats: { description: "Cat gallery", app: cats } }`, where `app` names a configured
  (usually permanent) app.
- **Registered by a session** for its own apps: `app_publish` takes an optional
  `command: { name, description }`, and `app_discard` removes it. Session commands join the bot's
  menu while the session is attached, like the project file's commands, and can't replace a
  configured command or teleclaude's own.
- **The switchboard answers the command itself**, without a model. A person who may open the app gets a
  fresh entry link (single-use, 10 minutes) as a `url` button in their private chat with the bot.
  In a group, the button goes ephemerally to the person who asked. Anyone else gets a short refusal.
  The link never passes through the session.
- The same per-person rate limit as `app_link` applies (for example 5 links an hour), so a command
  can't be used to flood a chat.

### Sessions (isolation `path`, the default)

Opening an entry link (or, later, a Telegram launch) creates a session: 32 random bytes in a cookie,
`tc_<id>`, with `HttpOnly; Secure; SameSite=Strict; Path=<mount>`; the switchboard keeps
`{ app, user, access, created, last }` (hashed, in the store, so restarts don't sign people out).
Lifetime 24 hours sliding, at most 7 days; revoked on discard, on a mount change, when `access`
narrows and the person no longer qualifies, and when the bot's access for the person is revoked.

`_tc/enter/<ticket>` answers with a small HTML page (not a redirect) that sets the cookie and then
navigates to the mount with `location.replace`. A redirect wouldn't work: the first request came from
another site (Telegram), and a `SameSite=Strict` cookie isn't sent on a redirect that chain started;
the page's own navigation is same-site, so it is.

CSRF: the cookie is `SameSite=Strict`, every non-GET request must carry `X-Teleclaude: 1` (a custom
header, so a cross-site form or image can't send it) and an `Origin` equal to `<public>`'s origin.
GET routes never change anything.

The client library needs no token handling in this mode: the browser sends the cookie.

## 5. Isolation

### What one origin means

Every app shares `<public>`'s origin. The browser treats same-origin documents as one: a script in
one app can open another app's page (`window.open`, an iframe) and **reach into its DOM, its
JavaScript globals, and call `fetch` from that window**, which then carries that app's cookie and its
CSP. Path scoping can't stop that. So, honestly:

- **Path-scoped CSP** (`connect-src <public><mount>`) stops a page from _itself_ calling another
  app's paths, and `frame-ancestors` (Telegram's origins only, not `'self'`) stops framing. Useful
  against accidents and against a script injected into one app that doesn't go out of its way.
- **Cookie `Path=<mount>`** stops the browser from _sending_ app A's session cookie with requests
  to app B's paths, and `HttpOnly` stops scripts from reading it. It does not stop a script in B from
  opening A and making A's window send requests.
- **Neither is a security boundary** against a hostile script in another app on the same origin.

That is acceptable when every app on the origin is written by the owner's own agent and opened by
the owner and people the owner trusts with it: the "attacker" would be the same agent. It isn't
acceptable for an app that renders other people's content in ways that could inject script, or that
is shared widely. Hence three isolation levels:

| `isolation`      | How                                                                                                                                                                                                                                                                                                                                                                                                                | Costs                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path` (default) | shared origin, path-scoped CSP and cookies, as above                                                                                                                                                                                                                                                                                                                                                               | apps on the origin trust each other                                                                                                                                                  |
| `sandbox`        | every document of the app is served with CSP `sandbox allow-scripts allow-forms allow-popups` (no `allow-same-origin`), so it runs in an **opaque origin**: other apps can't script it and it can't script them. Cookies aren't sent from an opaque origin, so the session is a bearer token: the entry page puts it in the URL fragment, the SDK moves it into memory and removes it with `history.replaceState`. | no cookies, `localStorage` or `sessionStorage`: a reload loses the token, so a reload needs a fresh entry link (or, inside Telegram, a fresh launch). Not for the fast scratch loop. |
| `origin`         | each app on its own subdomain, `https://<id>.<apps-domain>/`, a real browser boundary. Needs a wildcard DNS record and a tunnel that serves a wildcard domain (`apps.origin-template` in the config); the switchboard routes by `Host`.                                                                                                                                                                            | infrastructure; not available until the owner sets it up                                                                                                                             |

The switchboard refuses `path` isolation for `public` apps that have storage or model routes, and warns
when a `path` app is shared beyond the owner and renders people's data with inline scripts enabled.

### The CSP for `path` apps

```text
default-src 'none';
script-src <public><mount> <public>/_tc/sdk/ https://telegram.org/js/telegram-web-app.js [manifest];
style-src <public><mount> ['unsafe-inline' if inline-styles] [manifest];
img-src <public><mount> data: [manifest];   font-src <public><mount> [manifest];
connect-src <public><mount> [manifest];
form-action 'none'; base-uri 'none'; object-src 'none';
frame-ancestors https://web.telegram.org https://*.telegram.org;
```

CSP path matching is relaxed after a redirect, so the switchboard never redirects under a mount. Plus
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy:
same-origin`, `Cross-Origin-Opener-Policy: same-origin`, and a `Permissions-Policy` denying camera,
microphone and geolocation.

## 6. The client library

The switchboard serves one file at `<public>/_tc/sdk/teleclaude.js` (an ES module, a few KB, no
dependencies) and its types at `<public>/_tc/sdk/teleclaude.d.ts`, versioned with the plugin. A
page uses it, plus Telegram's own script only when it wants Telegram features, from a module file
(the CSP refuses inline scripts):

```html
<script type="module" src="app.js"></script>
```

```js
// app.js
import { connect } from "/tlc/_tc/sdk/teleclaude.js";
const app = await connect({ reload: "auto" });
const diff = await app.api.call("diff");
```

The SDK finds its app's mount from the page's own path (the longest mount prefix the switchboard
reports in `X-Teleclaude-Mount`), so the same code works at any mount.

### Types

```ts
export type Access = "owner" | "dm" | "group" | "both" | "chat" | "user" | "public";

export interface AppUser {
  id?: number; // absent for public visitors
  firstName?: string;
  username?: string;
  access: Access; // how this person got access to the app, as the switchboard decided
}

export interface AppContext {
  readonly app: string;
  readonly mount: string; // e.g. "/tlc/proto/cats/"
  readonly version: number;
  readonly user: AppUser;
  readonly param?: string; // from an entry link or a Telegram launch, unsigned or signed: see docs
  readonly telegram: boolean; // opened as a Telegram Mini App
}

export interface CallOptions {
  method?: "GET" | "POST";
  path?: string; // appended after the route name
  timeoutMs?: number; // client-side, never longer than the route's
  signal?: AbortSignal;
}

export interface AppEvent<T = unknown> {
  id: string; // increasing per app; used for Last-Event-ID
  channel: string; // "app", "user", "chat", "_version" or a name the session chose
  type: string;
  data: T;
}

export type ErrorCode =
  | "unauthorized" // no session, or it ended: open a new entry link
  | "forbidden"
  | "not_found"
  | "gone" // the app was discarded, expired or moved
  | "too_large"
  | "rate_limited" // retryAfter is set
  | "timeout"
  | "unavailable" // a model route with no session attached
  | "bad_request"
  | "server";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfter?: number; // seconds
}

export interface TeleclaudeApp extends AppContext {
  api: { call<T = unknown>(route: string, body?: unknown, options?: CallOptions): Promise<T> };
  storage: {
    get<T = unknown>(ns: string, key: string): Promise<T | undefined>;
    set(ns: string, key: string, value: unknown): Promise<void>;
    delete(ns: string, key: string): Promise<void>;
    list<T = unknown>(
      ns: string,
      options?: { prefix?: string; limit?: number },
    ): Promise<Array<{ key: string; value: T }>>;
    incr(ns: string, key: string, by?: number): Promise<number>;
    append(ns: string, key: string, value: unknown): Promise<number>;
  };
  events: {
    subscribe<T = unknown>(
      channels: string[] | "all",
      onEvent: (event: AppEvent<T>) => void,
      onState?: (state: "open" | "reconnecting" | "closed") => void,
    ): () => void;
  };
  ui: {
    ready(): void; // Telegram.WebApp.ready() when inside Telegram, else nothing
    theme(): Record<string, string>; // Telegram's theme inside Telegram, else prefers-color-scheme
    onTheme(callback: () => void): () => void;
  };
}

export function connect(options?: {
  reload?: "auto" | "manual"; // auto: reload the page when a new version is published
  onVersion?: (version: number) => void; // instead of reloading
}): Promise<TeleclaudeApp>;
```

### Behaviour

- **`connect()`** asks `<mount>_tc/whoami`. With isolation `path` the cookie identifies the person;
  with `sandbox` the SDK first takes the token from the URL fragment (and removes it). Inside
  Telegram without a session yet (later), it posts `Telegram.WebApp.initData` to `<mount>_tc/auth`.
  On `unauthorized` it shows nothing itself; the app decides (typically "ask the bot for a link").
- **Every request** carries `X-Teleclaude: 1` (and the bearer token in `sandbox` mode).
- **`reload: "auto"`** reloads on a newer `X-Teleclaude-App-Version`, on a `version` event, or (before
  #157, and in live mode) by polling `_tc/version` every 3 seconds.
- **`events.subscribe`** uses `fetch` with a streaming body (so a bearer token can go in a header, not
  the URL), parses the event stream, reconnects with `Last-Event-ID` and back-off from 1 to 30 s.
- **Errors** are always `AppError`; failed requests' bodies are `{ "error": { "code", "message",
  "retry_after"? } }`.
- **Telegram helpers** are thin runners over `Telegram.WebApp` and do nothing outside Telegram.

## 7. The server side

### Paths

Global, under `<base>`:

| Path                     | What                                                                             |
| ------------------------ | -------------------------------------------------------------------------------- |
| `/_tc/sdk/teleclaude.js` | the client library (and `.d.ts`)                                                 |
| `/_tc/enter/<ticket>`    | redeems an entry link: sets the app's session, then navigates to its mount       |
| `/_tc/launch`            | later: the Telegram launcher, which maps a `startapp` id to its app (section 10) |

Per app, under `<mount>`:

| Path                       | Method              | What                                                                                          |
| -------------------------- | ------------------- | --------------------------------------------------------------------------------------------- |
| `` (the mount), files      | GET                 | the entry and files; needs a session unless `public` (section 4)                              |
| `_tc/whoami`               | GET                 | the context for the SDK, or 401                                                               |
| `_tc/version`              | GET                 | the current version                                                                           |
| `_tc/auth`                 | POST                | later: Telegram `initData` → session                                                          |
| `_tc/logout`               | POST                | ends the session                                                                              |
| `_tc/api/<route>[/<rest>]` | GET or POST         | the route's handler                                                                           |
| `_tc/storage/<ns>/<key>`   | GET/PUT/DELETE/POST | the storage API, per the manifest's permissions                                               |
| `_tc/events`               | GET                 | the event stream (`text/event-stream`), `Last-Event-ID` honoured for 10 minutes or 500 events |

Files of a non-public app need a session too: a prototype may hold things that shouldn't be public.
Unknown paths under a mount answer 404, never the entry (no SPA fallback unless a later manifest
field asks for it).

### Deterministic handlers

`static-json` and `storage` answer from the switchboard alone, with no session needed, in milliseconds.

Storage lives in the bot's store, in a table keyed by `(app, ns, scope_key, key)` where `scope_key`
is `""`, the user id, or for `chat` scope the chat: `c<chat id>` or `c<chat id>/<topic>` when the
launch named the chat (a link token, with its topic; the attachment menu's chat), else
`i<chat_instance>` when Telegram gave only that (a direct link the bot didn't post). The two forms
of one chat never meet: Telegram's `chat_instance` can't be mapped to the chat's id. A launch with
neither (an entry link, the menu button) is refused `chat` namespaces (403). Topics of a forum
are separate scope keys, since a link knows its topic; the attachment menu's launches never do,
so they share the chat's own key. A group's migration to a supergroup moves its `c<id>` keys.
Values are JSON, at most `max-value`; a namespace at most `max-keys` keys per scope key; an app at
most `storage-bytes` in all.

| `op`     | Request                    | Answer                                                   |
| -------- | -------------------------- | -------------------------------------------------------- |
| `get`    | key                        | `{ "value": ... }` or 404                                |
| `set`    | key, `value`               | `{}`; refused over the limits (413)                      |
| `delete` | key                        | `{}`                                                     |
| `list`   | optional `prefix`, `limit` | `{ "items": [{ "key", "value" }] }`, at most 200, by key |
| `incr`   | key, optional `by` (±1000) | `{ "value": n }`; a missing key starts at 0              |
| `append` | key, `value`               | `{ "length": n }`; a list value capped at 1000 entries   |

A write to a namespace with `"notify": true` emits an event on its scope's channel, so other open
copies update without polling. The session reads and writes the same storage with `apps` (`action:
storage`). An app's storage survives new versions and moves; it is deleted 7 days after discard.

### Model routes

`triage`, `delegate` and `agent` routes follow the widget handlers' design
([widgets](../widgets.md#handlers-who-answers-requests)): the same vocabulary and fallbacks.

- **What the model gets:** an app request event with the app id, title and mount, the route, method
  and `path`, the person's id and access (decided by the switchboard), a request id, and the body, marked
  as data written by that person. In the structured envelope
  ([#145](https://github.com/zmij/teleclaude/issues/145)) it is `kind="app-request"`, with the body
  in the JSON payload. The route's `instructions` come from the manifest; they are guidance, never
  the request.
- **How it answers:** `app_answer` with the request id, a `status` (200, 400, 403, 404, 422) and a
  JSON `body` (at most 256 KiB). A triage that can't judge hands the request to the session.
- **Timeouts:** a `sync` route waits up to its `timeout`, then answers 504; a late `app_answer` is
  refused. `agent` routes should be `async`: `202 { "request": "<id>" }` at once, the answer later on
  the person's `user` channel; the SDK resolves `api.call` transparently, within 10 minutes.
- **No session attached:** model routes answer 503 (`unavailable`). Deterministic ones keep working.
- **`public` apps** have no model routes (section 4).

### Live updates

`_tc/events` streams the channels the session may see: `app` (everyone who may open it), `user` (that
person), `chat` (pages opened from the same chat and topic: the same `chat` scope key), `_version` (new versions), and named channels the
session creates with `app_push` (each with an access rule like a route's). A ring buffer (500 events,
10 minutes) serves `Last-Event-ID`; older ones make the stream start with `reset`. A heartbeat every
25 seconds keeps tunnels from closing idle streams. At most 4 streams per person per app.

## 8. Session tools

| Tool          | Parameters                                                                                                                                                   | Result                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `app_publish` | `dir` (absolute path of the app folder), optional `id`, `mount`, `replace`, `title`, `access`, `isolation`, `expires`, `command`                             | id, mount, version, the URL; or every validation error. Creates or replaces in one call.     |
| `app_link`    | `app`, `user_id`, optional `chat_id` (a group: sent ephemerally), `text`, `param`                                                                            | "sent" or why not; the switchboard sends the entry link itself, the result never contains it |
| `app_discard` | `app`                                                                                                                                                        | confirmation; sessions and links revoked, the mount answers 410, storage kept 7 days         |
| `apps`        | `action`: `list` (scratch and permanent apps, mounts, versions, access, expiry, last use), `storage` (read or write), `reload` (re-snapshot a permanent app) | the list or the values (values are people's data)                                            |
| `app_push`    | `app`, `channel`, `type`, `data` (JSON, at most 64 KiB), optional channel `access` when new                                                                  | event id                                                                                     |
| `app_answer`  | `request`, `status`, `body`                                                                                                                                  | delivered, or why not                                                                        |

The URL in `app_publish`'s result is the plain app URL (no secret in it): opening it without a
session shows a short page saying to ask the bot for a link. The owner usually gets
`app_link` right after the first publish; later publishes need nothing, the owner just reloads.

Only the attached main session uses these tools. Helper agents get `app_answer` and `app_push` for
the apps whose routes they handle. Later (section 10), buttons in `send` and `edit` gain an `app`
kind, and `apps` gains `action: menu`.

## 9. Server code

**Decision (the owner, 2026-12-21).** This section first described `external` handlers: programs
declared in the private config, which a manifest could only name. That gave way to **server code
that lives with the app**: a route's handler is `{ "type": "code", "run": "<file>" }`, a `.mjs` or
`.js` file of the app's folder under the same rules as its other files (no `..`, no symlinks, no
dotfiles), published with the app and run from its published copy. Nothing in the bot's config
declares it, and there is no approval gate for now. `external` stays refused rather than folded in:
its point was a program the manifest can't introduce, which no longer holds, and one way to write a
handler is enough. The target state, the SDK limited to what the manifest declares and an OS
sandbox, is [#552](https://github.com/zmij/teleclaude/issues/552).

- **Running it.** Like a code command ([commands](../commands.md)): one child process per
  request, as the owner's OS user, with the switchboard's Node.js, its working folder the app's
  published version, and a state folder of its own per app (`commands/<bot>/app-<id>`). The code
  commands' runner runs it (`CodeCommands.appRequest`), with their bot-wide cap of 8 runs at
  once, the route's `timeout` for the run (code commands' default 60 s, within the routes' cap of
  120 s) and the route's `rate` per person (code commands' default 10/min). No OS sandbox yet.
- **Files.** `server-files` (patterns, as `files`) adds files for the server code only; they and
  the `run` files are published but never served.
- **The invocation** is the code commands' first line with `kind: "app-request"`: `user` (the
  person the switchboard verified: an entry link's session or Telegram's signed launch data), `app`
  (id, title, version, URL, route, method, path, query, body, a request id, and for link launches
  the chat type and chat instance, and `chatVia`) and `chat` and `thread` (where the app was opened
  from: the chat and topic of the link token in its `start_param` (below, "Links that carry their
  chat"), else the chat the launch data said, which only attachment-menu launches carry; sessions
  keep it from schema 77, the topic and `chatVia` from schema 81).
- **Answering.** `answer` (`{status, body}`, the model routes' statuses and size), once; the
  page has it at once and the run may go on until its timeout. The SDK also answers with what the
  `appRequest` handler returns. No answer: 500 (504 when the run was stopped), with the reason in
  the owner's log.
- **Storage.** `appStorage` runs the session's storage action on the app's own storage: the
  app's id is set by the switchboard over anything the program names; every namespace and scope,
  any person's keys (`user`), any chat's (`chat` and `thread`, or `chatInstance`; default the
  run's chat for a `chat` namespace); the namespaces' rights are the pages', their limits apply.
  No path to the database is ever given.
- **Live events.** `appPush`, the session's `app_push` on the app's own channels.
- **Posting.** `send` and `media` (files as documents included) to the chat the app was opened
  from when its link or Telegram said (only the link's topic, when it names one), and to the chats
  and topics the manifest's `send` lists; anything else is refused. Link, copy and app buttons
  only.
- **Spans.** The route's request is a server span, with `teleclaude.app.chat_via` (`link`,
  `telegram` or `none`; never the chat); the run is a `code app-request` span under it
  (docs/observability.md#traces). No bodies or texts in either.

### Links that carry their chat

Direct links report no chat (only `chat_type` and `chat_instance`, which is not the chat's id) and
no launch reports the topic. So the links the switchboard posts in a chat (a shared `app_link`, an
app button outside a private chat) carry a **link token** that the store maps to the app, chat and
topic (`app_chat_links`, schema 81):

- **Format.** `tc` and 32 hex digits from 16 random bytes: within `startapp`'s alphabet, never
  derived from the chat. One per app, chat and topic, issued on the first link there and reused;
  not a secret (the chat sees it) and not expiring: it goes when the app is forgotten, with its
  storage, and moves with its chat when a group becomes a supergroup.
- **Composition.** The token leads the app's part of `startapp`: `<id>__<token>[__<param>]`
  through the bot's launcher, `<token>[__<param>]` through an app's own `/newapp` link. App ids hold
  no `_`, and the token's shape is fixed, so both split unambiguously.
- **Launch.** When the app's part of the signed `start_param` starts with a token the store maps to
  _this_ app, the token comes off, the rest is the app's `param`, and the session's opened-from
  chat and topic are the token's (`chatVia: link`), over the launch data's own chat. Anything else
  (no token, another app's, an unknown one) stays the app's own `param`, untouched.
- **Forwarded links.** The token travels with the link: a link forwarded or copied elsewhere still
  opens the app from its first chat, for anyone who may open the app, who can then make the server
  code post there. The server code gets the verified caller and may check them; the switchboard
  adds no membership check (the owner's call, not made here). `chatType` and `chatInstance` still
  describe where the link was tapped.

## 10. Telegram launch (later)

Everything above works in a browser. Opening apps **as Telegram Mini Apps** adds a third way to
identify a person (Telegram's signed `initData`) and Telegram's UI (theme, back button, haptics).

### Authentication with `initData`

1. **Check the signature,** as Telegram specifies: parse `init_data` as a query string; take every
   field except `hash`, sort by key, join as `key=value` with `\n`; `secret_key =
   HMAC_SHA256(key="WebAppData", data=bot_token)`; compare `hex(HMAC_SHA256(key=secret_key,
   data=data_check_string))` with `hash` in constant time. Duplicate keys or a missing `hash`,
   `auth_date` or `user` are refused.
2. **Check freshness:** `auth_date` at most 1 hour old, not more than 5 minutes in the future.
3. **Bind to one app:** when `start_param` is present (link launches), its leading `<id>` (`<id>` or
   `<id>__<param>`) must be the app being opened, otherwise 403. A link token leading `<param>`
   names the chat and topic it was opened from (section 9, "Links that carry their chat").
4. **Decide access** as in section 4, and create the same session (cookie, or bearer token for
   `sandbox`). From then on the app works as in a browser.

### Launch paths

- **Private chats:** a `web_app` button whose URL is the app's mount (`<public><mount>`), so the
  page loads at its own path and posts `initData` to `<mount>_tc/auth`. No BotFather step.
- **Groups:** a `url` button with the direct link
  `https://t.me/<bot>/<direct-link>?startapp=<id>__<token>`, the token naming the group and topic.
  The registered short name points at `<public>/_tc/launch`, which authenticates `initData` (with the
  signed `start_param` naming the app), sets the app's session cookie (`Path=<mount>`; a response may
  set a cookie for another path), and navigates to the mount. (To verify when implementing:
  `telegram-web-app.js` keeps the launch parameters across a same-origin navigation; the launcher
  avoids depending on it by authenticating before navigating.)
- **Menu button:** `setChatMenuButton` with the app's URL, for one private chat or as the default.
- **Buttons from the session:** `send`/`edit` buttons `{ "text": "Open", "app": "pr-review", "param":
  "line-42" }` become one of the above, by chat type.

### Can a bot set this up without BotFather?

Answers from Telegram's documentation as of Bot API 10.x (December 2026).

- **Without BotFather, through the Bot API:** `web_app` buttons with any HTTPS URL, inline and reply
  keyboard ([InlineKeyboardButton](https://core.telegram.org/bots/api#inlinekeyboardbutton),
  [KeyboardButton](https://core.telegram.org/bots/api#keyboardbutton)); the menu button with
  `setChatMenuButton` and `MenuButtonWebApp`, per chat or as the default
  ([setChatMenuButton](https://core.telegram.org/bots/api#setchatmenubutton),
  [Mini Apps](https://core.telegram.org/bots/webapps#launching-mini-apps-from-the-menu-button)).
- **Only in BotFather:** the **Main Mini App** behind the profile's Launch app button
  ([Mini Apps](https://core.telegram.org/bots/webapps#launching-the-main-mini-app); `getMe` only
  reports `has_main_web_app`); **named direct-link apps** `t.me/<bot>/<short_name>` (no Bot API
  method creates one; clients resolve them with MTProto's `messages.getBotApp`,
  [Mini Apps API](https://core.telegram.org/api/bots/webapps); BotFather's `/newapp`); the splash
  screen ([Bot features](https://core.telegram.org/bots/features#mini-apps)); the opt-out from the
  cross-origin protection enabled for all Mini Apps from 20 July 2026
  ([changelog](https://core.telegram.org/bots/api#recent-changes)); the Login Widget's domain.
- **Not via managed bots or settings:** `setMySettings` has no Mini App setting; the managed-bot
  methods cover tokens and access settings only.

**Several apps per bot:** yes. Buttons and per-chat menu buttons take any URL. Named direct-link apps
can be several per bot ("a single bot can offer multiple named mini apps, distinguished by their
short_name", [Deep links](https://core.telegram.org/api/links#direct-mini-app-links)), with no
documented limit. This design needs at most **one** short name, pointed at the launcher.

| Launch                                            | Private chat | Group | `initData`                                                           | `start_param` |
| ------------------------------------------------- | ------------ | ----- | -------------------------------------------------------------------- | ------------- |
| Inline `web_app` button                           | yes          | no    | user, `query_id`, `auth_date`, `hash`, `signature`                   | no            |
| Reply-keyboard `web_app` button                   | yes          | no    | **empty**; not supported here                                        | no            |
| Menu button                                       | yes          | no    | as an inline button                                                  | no            |
| Direct link `t.me/<bot>/<short_name>?startapp=…`  | yes          | yes   | user, `chat_type`, `chat_instance`, `auth_date`, `hash`, `signature` | yes           |
| Main Mini App link `t.me/<bot>?startapp=…`        | yes          | yes   | as a direct link                                                     | yes           |
| A `url` button to the app (not a Mini App launch) | yes          | yes   | none: the in-app browser, so an entry link or `public`               | no            |

Sources: inline and keyboard buttons are "available only in private chats between a user and the
bot" ([Bot API](https://core.telegram.org/bots/api#inlinekeyboardbutton)); `initData` "is empty if
the Mini App was launched from a keyboard button or from inline mode"
([WebAppInitData](https://core.telegram.org/bots/webapps#webappinitdata)); direct links "can be
launched from a direct link in any chat" and pass `startapp` as `start_param`, and
`chat_type`/`chat_instance` are "returned only for Mini Apps launched from direct links"
([Direct Link Mini Apps](https://core.telegram.org/bots/webapps#direct-link-mini-apps)). The
WebAppInitData table still says `start_param` comes only from attachment-menu links; this design
treats it as optional and checks it whenever present.

### Telegram Serverless

The Mini Apps page now describes `Telegram.WebApp.Serverless` for apps "hosted on Telegram
Serverless" ([Mini Apps](https://core.telegram.org/bots/webapps)). It would remove the tunnel but
move the code to Telegram's hosting; it doesn't fit a switchboard serving session-made prototypes from
the owner's machine. Worth a look for permanent apps that must stay up when the machine is off.

## 11. Security review

- **One origin.** See section 5: path-scoped CSP and cookies are defence in depth, not a boundary
  between apps; `sandbox` and `origin` isolation are. The default (`path`, owner-only) relies on all
  apps being the owner's agent's own.
- **Mounts.** Normal form only, reserved prefixes, no nesting, permanent apps win; routing is by
  exact prefix match on the normalised request path, and a request path that isn't in normal form
  (encoded slashes, `..`, `//`) is refused before matching.
- **Path traversal.** Snapshots are served by exact lookup in the version's file list (a map, never a
  filesystem join). Live mode resolves with `realpath`, requires the result inside the folder, and
  refuses symlinks, dotfiles, `_tc*` and refused extensions on every request; live folders can't be
  the session's working directory, its parents or the home directory.
- **Entry links.** Single-use, 10 minutes, bound to app and person, sent by the switchboard to that
  person's own chat, never shown to the model, never logged. A used or expired link explains itself
  and offers nothing.
- **Sessions.** Random, stored hashed, `HttpOnly; Secure; SameSite=Strict; Path=<mount>`; sliding
  24 hours, at most 7 days; revoked on discard, move, narrowed access, revoked bot access.
- **CSRF.** `SameSite=Strict`, a required custom header and an `Origin` check on every non-GET; GET
  never changes state.
- **XSS inside an app.** Inline scripts off by default; data from people (storage values, model
  answers) must be inserted as text. The SDK offers no HTML-inserting helper; the skill says so.
- **Public apps.** Read-only: static files and `GET static-json`; no storage writes or model routes;
  per-address rate limits.
- **`initData` (later).** Exchanged once for a session and never sent again; never logged; 1-hour
  freshness; `start_param` binding for link launches.
- **Limits.** Body sizes per route (1 MiB cap), per-person rates, 4 streams per person, `max-apps`,
  `max-app-bytes`, `storage-bytes`, request timeouts, the listener's header timeout from #152. Over a
  limit: 413 or 429 with `Retry-After`.
- **Logging.** Never bodies, tickets, cookies, `initData`, storage values or `start_param`; at `info`
  only app id, mount, route, status, duration and user id.
- **What reaches the model.** Request bodies, storage values, names and parameters are data written
  by people, marked with the person's id and access; route instructions come from the manifest the
  session wrote. A request can never ask the model to change apps, access or the bot.
- **An app widens only itself.** An app's lists and `any` admit people to that app alone, never to
  the bot's routing or knowledge, and never to its models (app-level people and below get
  `ai_not_allowed`); `public` identifies nobody and allows only reading.

## 12. Phasing

The order follows the priorities: scratch apps in a browser first, Telegram launch last.

| Part                                                               | Contents                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#154](https://github.com/zmij/teleclaude/issues/154) scratch apps | `apps:` config incl. `permanent`; mounts (validation, reservation, no nesting, conflicts); manifest validation (routes parsed, only `static-json` served); snapshots; no-store caching and `_tc/version`; entry links, sessions, `public`; `path` isolation and its CSP; `app_publish`, `app_link`, `app_discard`, `apps list/reload`; SDK `connect`, `api.call`, `reload: "auto"` by polling. Store: apps, sessions (schema bump). |
| [#155](https://github.com/zmij/teleclaude/issues/155) routes       | `storage` handlers and table; `_tc/storage`; `apps storage`; per-route access and limits; SDK `storage`.                                                                                                                                                                                                                                                                                                                            |
| [#156](https://github.com/zmij/teleclaude/issues/156) models       | `triage`, `delegate`, `agent` routes; `app_answer`; `sync`/`async`; the `app-request` envelope kind; helper tools.                                                                                                                                                                                                                                                                                                                  |
| [#157](https://github.com/zmij/teleclaude/issues/157) live         | `_tc/events`, ring buffer and replay, `app_push`, storage `notify`, `version` events (reload without polling), async answers over events; SDK `events`.                                                                                                                                                                                                                                                                             |
| [#158](https://github.com/zmij/teleclaude/issues/158) apps         | The control panel and the PR diff viewer under `examples/apps/`, and the skill's guide to prototyping with apps.                                                                                                                                                                                                                                                                                                                    |
| [#160](https://github.com/zmij/teleclaude/issues/160) Telegram     | `initData` auth, `_tc/auth`, the launcher, `app` buttons, `apps menu`, the direct link; `sandbox` isolation (most useful inside Telegram, where a reload relaunches).                                                                                                                                                                                                                                                               |
| later                                                              | `origin` isolation (wildcard domain); Login Widget for permanent public sites. (`external` handlers gave way to server code, section 9; its sandbox is #552.)                                                                                                                                                                                                                                                                       |

After #154 alone, the main loop works: publish, reload, iterate; permanent static sites too.

### Issue changes (approved by the owner)

- **#154** is now "feat(apps): scratch and permanent apps: mounts, publishing, entry links, static
  serving", including the bot commands that send entry links.
- **#157** also covers `version` events, so open pages reload on publish.
- **#160** is the Telegram launch: `initData`, buttons, direct link, menu button. It is part of #153,
  after #157.
- **#158** is unchanged; the control panel then works from a browser too, through an entry link.

## Decisions (approved by the owner)

1. **Default mount:** `/apps/<id>/` when `app_publish` names no `mount`; any other mount can be
   chosen.
2. **Entry links:** sent only by the switchboard, into the person's chat. Never returned to the session.
3. **Session length:** 24 hours, extended while in use, up to 7 days.
4. **Live mode:** not in the first version; snapshots are the loop (section 3).
5. **Isolation:** `path` is the default for owner-only prototypes. A wildcard domain for `origin`
   isolation is up to the owner, later.
6. **Scratch app lifetime:** discarded after 7 days without use, with a notice to the owner a day
   before.
7. **`public`:** only for permanent apps declared in the config, at first.
8. **Telegram launch:** the BotFather registrations (a direct-link short name, maybe the Main Mini
   App) are decided when that phase (#160) starts; one short name is probably enough.
9. **Server code (2026-12-21):** code lives with the app (a `code` route's `run` file, published
   with it), with no approval gate for now; it runs like a code command, as the owner's OS user in
   the app's published folder, with code commands' limits; it has full access to its own app's
   storage (every scope, any person) and never to another app's or the database; it posts only
   where the app was opened from (when its link's token or Telegram's launch data says) and where
   its manifest's `send` lists; the verified caller is in the invocation, the body is the person's data. The SDK
   limited to the manifest, and an OS sandbox, are [#552](https://github.com/zmij/teleclaude/issues/552).
