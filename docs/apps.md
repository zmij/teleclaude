# Mini Apps

A session can build small web apps and have the bot serve them: the agent writes a few files,
publishes them in one tool call, and the person opens the app in a browser (or Telegram's in-app
browser). After the first visit a reload shows each new version, so prototyping is a loop of
"publish, reload, ask for the next change". Beside these **scratch apps**, **permanent apps** are
declared in the config and served from folders.

This is the first part of [#153](https://github.com/zmij/teleclaude/issues/153): static files and
`static-json` routes. Storage, model routes, live events and launching apps as Telegram Mini Apps
come in later parts. The design is on [#159](https://github.com/zmij/teleclaude/pull/159).

- [Setting it up](#setting-it-up)
- [Publishing](#publishing)
- [Opening an app: entry links](#opening-an-app-entry-links)
- [Who may open an app](#who-may-open-an-app)
- [The manifest](#the-manifest)
- [Bot commands that open an app](#bot-commands-that-open-an-app)
- [Permanent apps](#permanent-apps)
- [Lifetime](#lifetime)
- [The client library](#the-client-library)
- [Security](#security)

## Setting it up

Apps are served by the [webhook listener](watch.md#webhooks) of one bot, behind a tunnel that
gives it a public HTTPS address. Add `apps:` next to that bot's `webhooks:`:

```yaml
telegram:
  my_bot:
    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
    apps:
      public-url: https://example.com/tlc # what the tunnel serves base-path as
```

`public-url` must be HTTPS (session cookies are `Secure`). With the setup above an app mounted at
`/proto/cats/` is at `https://example.com/tlc/proto/cats/`. `apps:` may also be in the bot's
settings file; `webhooks:` stays in `config.yaml`. Restart the sidecar after changing either.

Optional limits: `max-apps` (scratch apps at once, default 30), `max-app-bytes` (the files of one
version, default 20MiB) and `unused-after` (see [Lifetime](#lifetime)).

## Publishing

`app_publish` takes the absolute path of a folder and copies its files into a new version, served
at the app's **mount**:

- the same `id` again replaces the app (create or replace in one call); an unchanged folder is a
  no-op that says so;
- `mount` is any path you choose, such as `/proto/cats/` (lower case, starting and ending with `/`,
  up to 6 segments); without one the app gets `/apps/<id>/`. Mounts can't nest (`/proto/` and
  `/proto/cats/` can't both exist), and `/webhooks/`, `/health` and `/_tc/` are teleclaude's.
  Publishing at a mount another scratch app holds needs `replace: true`, which discards that app;
  a permanent app's mount can't be taken. Moving an app ends its sessions and links;
- the files are a **snapshot**: changing or deleting files in the folder afterwards changes nothing
  until the next publish. Every file is served with `Cache-Control: no-store`, so a reload always
  shows the current version.

Without a manifest every allowed file is published: `.html .js .mjs .css .json .svg .png .jpg .jpeg
.gif .webp .ico .woff2 .txt .map`. Dotfiles, dot folders, `node_modules`, symlinks and other
extensions are left out (the result lists them); `app.json` itself is never served. Names may use
letters, digits, `.`, `_` and `-`. At most 500 files.

`apps` lists the apps (mounts, URLs, versions, access, last use, when an unused one goes);
`app_discard` discards a scratch app: its URL answers 410, its links and sessions end, and its
command goes.

## Opening an app: entry links

An app's URL alone opens nothing but a short page saying to ask for a link. People get in through
an **entry link** the bot sends them:

- the session asks with `app_link` (`user_id` defaults to the owner); the sidecar sends a button to
  the person's private chat, or ephemerally in a group when `chat_id` names one. The link **never
  reaches the session**, a tool result or the logs;
- a link works **once**, for **10 minutes**, for that person and that app only;
- opening it signs that browser in to that app: a session cookie scoped to the app's path,
  `HttpOnly; Secure; SameSite=Strict`, valid 24 hours since last use and at most 7 days. Restarts
  don't sign people out.

So the loop is: publish, `app_link` once, then publish again and reload as often as you like.
A person gets at most 5 links an hour (the owner 30).

## Who may open an app

`access` (in the manifest or on `app_publish`; the tool's value wins):

| `access`                                                        | Who                                                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `"owner"` (default)                                             | the bot's owner                                                                                  |
| `{ "users": [...], "dm": bool, "group": bool, "chats": [...] }` | the owner, plus the listed ids, everyone with DM or group access, members of these groups        |
| `"public"`                                                      | anyone with the URL, without a link; **permanent apps only**; files and `GET` static-json routes |

People without any access to the bot are refused even when listed by id: an app never widens the
bot's allowlist. Access is checked on every request, so revoking someone's access (or narrowing
the app's) ends their session.

## The manifest

An optional `app.json` in the folder:

```json
{
  "id": "pr-review",
  "title": "PR #146 review",
  "entry": "index.html",
  "files": ["index.html", "app.js", "style.css", "img/*.png", "diff.json"],
  "expires": "2d",
  "csp": { "img": ["https://avatars.githubusercontent.com"], "inline-styles": true },
  "access": { "users": [123456789] },
  "routes": {
    "diff": { "method": "GET", "handler": { "type": "static-json", "file": "diff.json" } }
  }
}
```

- `id`: 3-40 of `a-z`, `0-9`, `-`, starting with a letter; default the folder's name.
- `title`: 1-64 characters.
- `entry`: the page served at the mount itself; default `index.html`. Other paths that aren't
  files answer 404 (no single-page fallback).
- `files`: paths or simple globs (`*` within one folder); every match must be a plain, allowed file.
- `expires`: discard the app after `30m` … `30d`, or at an ISO time.
- `csp`: extra HTTPS origins per directive (`connect`, `img`, `media`, `font`, `style`, `script`,
  `frame`; a leading `*.` is the only wildcard), `inline-styles` (default true) and
  `inline-scripts` (default false).
- `isolation`: only `path` (the default) for now.
- `routes`: named routes at `<mount>_tc/api/<name>`. `static-json` serves one of the app's `.json`
  files; `storage`, `triage`, `delegate` and `agent` routes are accepted but answer 501 until their
  parts land.

A publish is refused with every reason listed: unknown fields, a bad id or mount, a missing entry,
a file outside the folder or a symlink it lists, a refused CSP origin, too many files or bytes.

## Bot commands that open an app

A command can hand out entry links, so a person opens an app by typing `/board`:

- in the config, next to the bot's other commands: `commands: { board: { description: "Open the
board", app: board } }`;
- from a session: `app_publish` with `command: { name, description }`; `app_discard` removes it.
  It can't take a configured command, teleclaude's own, or one of the session's project.

The sidecar answers the command itself, with no session involved: someone who may open the app
gets a fresh entry link in their private chat (ephemerally in a group, when Telegram allows it;
otherwise in their private chat); anyone else gets a short refusal.

## Permanent apps

```yaml
apps:
  public-url: https://example.com/tlc
  permanent:
    board:
      mount: /board/
      dir: ~/sites/board
      title: Board
      access: public # owner (default), public, or {users, dm, group, chats}
```

The sidecar takes a snapshot of each folder at start-up and on `apps` with `action: reload`; it
never serves the folder live. An `app.json` in the folder may add routes and a CSP, but the
config's mount and access win. Sessions can't publish over, move or discard a permanent app, and a
scratch app in a permanent app's way is discarded. Permanent apps are served with `no-cache` and an
`ETag`.

## Lifetime

Scratch apps belong to the bot, not the session: they survive session changes and sidecar
restarts. They are discarded at their `expires`, or after `unused-after` (default 7 days) with no
visit and no publish; the owner is told a day before and when it goes. A discarded app's URL
answers 410 for a week.

## The client library

Pages can load `<base-path>/_tc/sdk/teleclaude.js` (types at `teleclaude.d.ts`):

```html
<script type="module">
  import { connect } from "/tlc/_tc/sdk/teleclaude.js";
  const app = await connect({ reload: "auto" });
  document.querySelector("#who").textContent = `Hello, ${app.user.access}`;
  const diff = await app.api.call("diff");
</script>
```

- `connect()` finds the app's mount, asks `<mount>_tc/whoami`, and returns the app, its version,
  the person (`user.id`, `user.access`) and the link's `param`, if any.
- `api.call(route, body?, options?)` calls a route; errors are `AppError` with a `code`
  (`unauthorized`, `forbidden`, `not_found`, `gone`, `rate_limited`, `unavailable`, …).
- `reload: "auto"` reloads the page when a new version is published (it checks `_tc/version`
  every 3 seconds while the page is visible); `onVersion` instead of reloading.
- `storage` and `events` answer `unavailable` for now; `ui.theme()` follows Telegram's theme
  inside Telegram, else the system's.

Every request carries `X-Teleclaude: 1`; requests other than `GET` without it, or from another
origin, are refused.

## Security

- **One origin.** All apps share the tunnel's origin. Path-scoped cookies and a path-scoped CSP
  keep apps from using each other by accident, but a hostile script in one app could still open
  another app's page. That is fine while the apps are your own agent's; don't put pages that
  render other people's content with inline scripts in an app shared widely.
- **The CSP** of every app allows only its own mount, the SDK and Telegram's script, plus what its
  manifest adds; no inline scripts unless `inline-scripts`; framing only by Telegram.
- **Paths** are checked before matching (no `..`, encoded characters or `//`), and files are looked
  up in the version's file list, never built from the request.
- **Entry links and session cookies** are stored hashed and never logged; at `info` the log has
  the app id and the person's id.
- **Data the app shows** (route answers, later storage) is people's data: insert it as text, never
  as HTML.
