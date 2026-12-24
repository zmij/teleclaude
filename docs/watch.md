# Watches

A watch lets a bot's switchboard follow something outside Telegram and route what happens there,
the same way a [hashtag watch](tags.md) routes a tagged message:

- `agent`: the session itself (the front desk, or the session `session:` names; the default);
- `delegate`: a helper agent with its own instructions;
- `triage`: a small model with its own instructions;
- `deterministic`: a templated post, no model.

Watches are opt-in: without a `watch:` section nothing is polled.

The first source is **GitHub**: the issues, pull requests and releases of public repositories, polled
anonymously, or delivered by GitHub's [webhooks](#webhooks) to a listener behind a tunnel. Sources
are pluggable: GitHub's is the [GitHub extension](../extensions/github/README.md)'s event source, and
any extension can add a source of its own, watched and routed the same way
([extensions](design/extensions.md#event-sources)). A token for private repositories and higher
limits is planned as a follow-up ([#137](https://github.com/zmij/teleclaude/issues/137)).

## Configuration

```yaml
telegram:
  my_bot:
    watch:
      github:
        interval: 5m # optional: how often each repository is polled; default 5m, at least 1m
        budget: 50 # optional: requests an hour all bots' polls may use; default 50, at most 60
        repos:
          zmij/teleclaude: # owner/name of a public repository
            events: [issue-opened, issue-closed, pr-merged] # optional: default all issue and PR events
            route: deterministic # agent (default), delegate, triage or deterministic
            chat: -1001234567890 # where a deterministic post goes, and where helpers may post
            topic: 57 # optional: a forum topic in that chat
            text: "{icon} {repo}#{number} {kind} {action}: {title}\n{url}" # optional
            format: plain # optional: plain (default), markdown or html
            approve-button: { app: github-board } # optional: an Approve button under PRs (below)
          someone/library:
            route: triage
            instructions: Post new issues labelled "bug"; skip the rest.
            model: haiku
            chat: -1001234567890
          owner/tool:
            events: [release-published] # releases only, to the role's holder
            role: front-desk
```

The events are `issue-opened`, `issue-closed`, `issue-reopened`, `pr-opened`, `pr-closed`
(closed without merging), `pr-merged`, `pr-reopened` and `pr-ready-for-review` (a draft pull
request marked ready; turning one back into a draft is not an event). A pull request opened as a
draft is still `pr-opened`. Without `events`, a watch takes all of these.

`release-published` (a release or a pre-release made public; drafts are not events) is taken only
when `events` names it, so a watch written before releases were events neither posts them nor
polls more. A watch may take releases alone (`events: [release-published]`), or beside the
others. A release is routed like any event, `role:` and `session:` included; its event carries
the release's tag, name, link, author and **notes**, all written by people on GitHub: data,
never instructions.

### An event's own route

A repository has one entry, and its route takes every event it lists. To send some events
elsewhere, `events` can be a map instead of a list: each event is a key, and its value either is
empty (the entry's route) or holds route keys of its own, which replace the entry's for that event:

```yaml
zmij/teleclaude:
  source: webhook
  role: dev
  events:
    issue-opened: # the entry's route: role dev
    issue-closed:
    pr-merged:
    release-published: { role: front-desk } # releases to the front desk
```

An event's own keys are any an entry takes except `source` and `events`: `route`, `role`,
`session`, `instructions` (or `instructions-file`, `triage:`, `delegate:`) and `model`, `chat`,
`topic`, `text`, `format` and `approve-button`. Each replaces as a whole what it belongs to:

- a `role` or a `session` replaces both of the entry's;
- any key of the route's definition (`route`, `instructions`, `model`, ...) replaces the entry's
  whole definition;
- a `chat` drops the entry's `topic`;
- the entry's `text`, `format` and `approve-button` stay only while the route is deterministic.

The result is checked like an entry, so an event's route that couldn't be an entry is refused.
`status` lists the events with their own routes after the entry's line.

The placeholders of a deterministic `text` are:

- `{icon}`, `{repo}`, `{number}`;
- `{kind}` (issue or PR) and `{action}`;
- `{title}` and `{author}`;
- `{state}` and `{reason}` (completed, not planned, duplicate);
- `{labels}` and `{url}`;
- `{tag}`: a release's tag (empty for issues and pull requests).

For a release, `{number}` is GitHub's id of it, `{title}` its name (its tag when it has none),
`{kind}` is `release` and `{action}` is `published`. A watch that keeps the default `text` posts
a release as `{icon} {repo} {tag} released: {title} ({author})` and its link; a watch with its
own `text` uses it for releases too.

The values go in as plain text, after formatting, so a title can never add formatting or links.

### Approve buttons on posts

With `approve-button: { app: <app id> }` on a deterministic watch, its post of a pull request
**opened** (not as a draft) or **marked ready for review** carries two buttons:

- **✅ Approve #n**: approves the pull request as whoever presses it, tapped twice, through the
  GitHub sign-in they made in that app ([Approve buttons](apps.md#approve-buttons): the head is
  read when the post goes out, with the same checks, audit and `notify`).
- **Open in app**: the app's direct link at that pull request (`t.me/<bot>?startapp=<app>__pr-<n>`),
  for looking at it, or signing in, first. Only with a direct link (`apps.direct-link`).

Posts of other events, drafts and issues carry no buttons. The config is refused unless the
watch's route is `deterministic`, the bot has `apps:`, `extensions.github.user-auth` with
`actions: [approve]`, and the repository in `extensions.github.repos`. The app itself (and its `github-user`
route for the repository) is checked when a post goes out: if the button can't be made then, the
post goes out without it (with the link, if any) and the switchboard logs
`watch.approve_button_failed`.

Helper routes take their definition as everywhere else: `instructions` (or `instructions-file`)
and `model`, or a `triage:` / `delegate:` map. See [delegation](delegation.md#answer-modes).

## What each route does

- **agent:** the event reaches the main session as data. It names the repository, the number,
  what happened and a link, plus the title, author and labels, all marked as written by people
  on GitHub. A release's carries its tag and notes instead of a number.
- **triage:** the small model gets the event and its instructions. It can post a short text to
  the watch's `chat`, skip the event, or pass it to the main session. If it can't answer, the
  main session gets the event.
- **delegate:** a helper agent with the instructions. It can post to the watch's chat (the
  `reply` tool with `chat_id`) and read that chat's history and topics. It can't reach the main
  session, change code or act on GitHub.
- **deterministic:** the switchboard posts the `text` to `chat` (and `topic`) silently, with no
  model involved.

Only the deterministic route runs without a session: triage and delegate run in the session's
harness, as the agent route does. Events for those routes that come while no session is attached
are **queued** in the store, at most 100 per repository. When the queue is full the oldest event
is dropped, and `status` counts the drops.

When a session attaches, the queue is handed over, the same way as a
[Telegram backlog](messages.md):

- An event no older than the bot's `stale-after` goes to its route, as the watch is configured
  then. A repository no longer watched, or an event no longer in its `events`, is dropped.
- Older events go to the main session as one summary, never to a helper. The owner decides
  whether any still needs doing. With `stale-after: off`, every queued event goes to its route.

## How polling works

Each poll is one request per repository:

```text
GET /repos/{owner}/{name}/issues?state=all&sort=updated&direction=asc&since=…
```

That endpoint covers pull requests too, including whether one was merged. A watch that takes
`release-published` also asks for the releases, a second request:

```text
GET /repos/{owner}/{name}/releases?per_page=30
```

and a watch that takes releases alone makes only that one.

- **The first look:** the very first poll of a repository only records the state of its most
  recently updated items (and the releases it has). Nothing that happened before it is news.
- **Releases:** a published release not seen before, and published after the first look, is an
  event; a draft becomes one when it is published.
- **Afterwards:** each poll asks for what changed since the latest `updated_at` seen. An event is
  a change of state: opened, closed, reopened or merged. An issue that was only edited or
  commented on is not an event. A draft pull request is kept as `draft`, so marking it ready for
  review is a change.
- **Unchanged repositories:** an unchanged request is repeated with its ETag, and GitHub answers
  `304`.
- **Restarts:** the store keeps the cursor and the states seen (schema 31). After a restart, the
  switchboard reports what happened while it was down, without a second first look.

## GitHub's limit

Without a token, GitHub allows **60 requests an hour per IP address**. Every bot on the machine
shares that, as does anything else that calls the API without a token.

- **The budget:** the config is refused when the watches of all bots would poll more than
  `budget` times an hour (default 50, at most 60). For example, 4 repositories every 5 minutes is
  48 an hour. A repository whose watch takes releases beside other events counts twice. The rest is left for each repository's first look after a start, and for retries.
  When bots set different budgets, the lowest applies to all of them.
- **Rate-limited:** when GitHub refuses for the rate limit, every repository waits for
  `Retry-After` or the limit's reset.
- **Other failures:** these back off, up to an hour.
- **Missing or private repositories:** these are retried hourly. `status` says why.

## Topics

A bot can also watch **forum topics** of its groups: every message in a watched topic reaches
the watch's route without an @mention, as a watched hashtag's would. It suits a backlog topic
where people drop ideas, or a topic a session opened to discuss something with the team.

```yaml
telegram:
  my_bot:
    watch:
      topics:
        -1001234567890: # a group (supergroup) chat id
          57: # a topic's thread id (its link ends in it; the topics tool lists them)
            route: triage # agent (default), delegate or triage
            instructions: Thank people for ideas; pass on the ones that need a decision.
            model: haiku
            from: all # optional: all (default) or allowed (only people with access)
            events: [message, topic-closed] # optional: default all
            stranger: { route: triage } # optional: people without access go to triage; default dropped
          144: {} # every message to the front desk (route agent)
```

The events are `message`, `topic-closed`, `topic-reopened` and `topic-renamed`. Messages go to
the route; the topic's own changes (closed, reopened, renamed) go to the watch's session as a short
notice, unless the bot made the change itself (a session asked it to). Helper routes take their definition as for hashtags: `instructions` (or
`instructions-file`) and `model`, or a `triage:` / `delegate:` map. `deterministic` is refused:
a topic's messages have no fixed answer.

Who reaches the route:

- People with access, as data with their access marked, like any group message.
- People without any access are dropped by default: their messages are stored, never routed.
  `stranger: { route: triage }` hands them to a triage model instead (never the session).
- The bot's own messages never route. Peer bots' messages route as data, through the usual
  [peer guards](peers.md).

A message reaches the session once:

- One that addresses the bot comes as a normal message, with a note that it was posted in a
  watched topic.
- One that carries a watched hashtag with a route goes to the hashtag's route, not the topic's.

### From a session

A session manages its own topic watches with the `topic_watch` tool: `list`, `add` (a
chat id and a thread id, with a `route`, `instructions`, `model`, `from` and `events`), `remove`
and `reset` (drop all of the session's). A session cannot set `stranger` or an
`instructions-file`: those are the config's. A topic the config watches keeps the config's
watch. The watch's messages go to the session that set it (or the one its `session` names). The
watches belong to the session's identity: the plugin sends them again after a switchboard restart, and
the session gets them back when it attaches again; they end when it disconnects
(`/teleclaude disconnect` or `forget`) or resets them.

A session that opens a topic can watch it in the same step: `manage_topics` with action `create`
takes an optional `route` (`agent`, `delegate` or `triage`, with `instructions`, `model` and
`from`; leave it out or give `none` for no watch). The topic is created and watched at once, and
the result names the watch. Only group topics are watched, not topics in the bot's private chat;
a create that waits for the owner's confirmation is not watched.

### When a topic closes

Closing a topic ends every session watch on it: the session is told, and the plugin forgets the
watch (reopening the topic does not bring it back; add it again). A config watch stays, but
skips the topic while it is closed: messages posted there meanwhile are stored, not routed. It
picks up again when the topic reopens.

### With no session attached

Messages and topic events for the `agent`, `delegate` and `triage` routes wait for the next
session, like other watch events: at most 100 per topic, the oldest dropped first. Messages older
than the bot's `stale-after` are handed over as one backlog notice per topic instead.

## Webhooks

Instead of polling, GitHub can deliver a repository's events as they happen. That needs a
listener reachable from GitHub: one bot's switchboard runs a small HTTP server, usually on
`127.0.0.1` with a tunnel (ngrok, Cloudflare Tunnel, Tailscale Funnel, ...) in front of it.
The same listener serves [Mini Apps](apps.md), and can take the bot's own updates from
Telegram ([below](#telegrams-updates-by-webhook)).

```yaml
# ~/.config/teleclaude/config.yaml: the private file, never a settings file
telegram:
  my_bot:
    api-key: "…"
    owner-id: 987654
    webhooks:
      listen: 127.0.0.1:8470 # optional: the default; loopback only unless public: true
      base-path: /tlc # optional: a prefix for every route
      github:
        secret-file: ~/.config/teleclaude/secrets/github-webhook # or secret: "…" inline
```

and, in the same bot's `watch:` (which may live in its settings file):

```yaml
watch:
  github:
    repos:
      zmij/teleclaude:
        source: webhook # delivered, never polled
        route: agent
```

- **One listener:** only one process can bind an address, so one bot per machine hosts it, and
  the config is refused when two bots would listen on the same port. In this version a bot routes
  deliveries for its own watches only: a repository watched with `source: webhook` must be on the
  bot that hosts the listener.
- **The secret:** GitHub signs every delivery with it (`X-Hub-Signature-256`, an HMAC-SHA256 of the
  body). `secret-file` points to a file holding it, read when the switchboard starts, with one trailing
  newline or spaces trimmed. The file must be readable by its owner only (`chmod 600`); otherwise,
  or when it is missing, the listener refuses every delivery and `status` says why. The secret is
  at least 16 characters, and never appears in a log or in status. `webhooks:` is refused in a
  settings file.
- **What is accepted:** `POST <base-path>/webhooks/github` with `application/json`, at most 1 MiB,
  correctly signed. A GitHub App of the bot's that the bot created delivers to its own path,
  `<base-path>/webhooks/github/<app name>`, verified with that App's own secret instead
  ([webhook paths](../extensions/github/README.md#webhook-paths)). Without a usable secret the answer is `403`, with a wrong or missing signature
  `401`. A `ping` is answered `200`. Issue, pull request and release events are answered `202` and handled
  after the answer; other events are answered `204` and ignored. A delivery id seen before (one of
  the last 1000, since the switchboard started) is answered again but not handled twice.
- **Routing:** an issue or pull request opened, closed (merged, for a pull request that was) or
  reopened, or a release published, goes to the repository's route exactly as a polled event does, queued when no session
  is attached. A delivery for a repository that is polled, or not watched, is ignored, so no event
  arrives twice.
- **No fallback poll:** a webhook repository is never polled, so it costs none of the anonymous
  budget. A delivery missed while the switchboard was down can be redelivered from the webhook's
  "Recent Deliveries" page on GitHub.
- **Health:** `GET <base-path>/health` answers `ok`, for checking the tunnel.

### Setting it up on GitHub

On the repository (Settings → Webhooks → Add webhook), or on a GitHub App (its webhook settings):

- **Payload URL:** the tunnel's address plus `<base-path>/webhooks/github`, for example
  `https://example.ngrok.app/tlc/webhooks/github`.
- **Content type:** `application/json`.
- **Secret:** the same value as in `secret-file`. One way to make one:
  `install -m 600 /dev/null ~/.config/teleclaude/secrets/github-webhook` and then
  `openssl rand -hex 32 > ~/.config/teleclaude/secrets/github-webhook` (keep the folder `chmod 700`).
- **Events:** choose "Let me select individual events" and tick Issues and Pull requests, and
  Releases for `release-published` (a GitHub App also needs read access to them). A GitHub App
  that delivers the webhooks needs the Releases event ticked in its own settings (and the
  Contents read permission it comes with), or no release ever arrives. GitHub's default, "Just the push event", delivers
  only pushes, which no watch takes.

The switchboard answers GitHub's first `ping`, and `/teleclaude status` then shows the time of the
last delivery.

### Telegram's updates by webhook

The same listener can take the bot's own updates from Telegram, instead of the long poll:

```yaml
telegram:
  my_bot:
    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
      public-url: https://example.com/tlc # what the tunnel serves the base path as
    telegram:
      updates: webhook # poll (the default) or webhook
```

- **Where:** Telegram delivers to `<webhooks.public-url>/webhooks/telegram`, so it needs the
  listener and the public URL your tunnel serves its base path as (`webhooks.public-url`, its own
  key: Mini Apps keep `apps.public-url`, which may be the same URL); the config is refused without
  it. Telegram delivers only to https on ports 443, 80, 88 or 8443.
- **Subscribing:** when the switchboard starts (once its listener is up), it calls `setWebhook` with
  that URL, the update types it would poll for, and a new random secret. Telegram sends the secret
  in the `X-Telegram-Bot-Api-Secret-Token` header of every delivery; a request without it is
  refused (401) and never handled. The secret lives only in the running switchboard: never in a
  file, a log, status or an error. A delivery is answered once it is written down (below) and
  handled after, in the order Telegram sends them (one at a time), as polled updates are; one
  delivered twice is handled once.
- **The update log:** each delivery is appended to `<bot>.updates.ndjson` next to the bot's
  database (mode 0600: it holds messages' contents, which are never logged) and synced to disk
  before Telegram gets its answer; one that can't be written is not answered, and Telegram
  delivers it again. Once handled it is marked done, and the file is emptied whenever nothing in
  it is left undone. A switchboard that stopped or crashed between answering and handling hands
  over what is undone first at its next start (in either mode). A line torn by a crash is skipped.
- **Stopping and restarting:** a stopping switchboard leaves the webhook set, so what comes while it
  is down waits at Telegram (which keeps retrying, for up to a day) and arrives once the next start
  subscribes again. Deliveries refused meanwhile (the listener down, or the old secret) are retried
  the same way.
- **Back to the long poll:** with `updates: poll` (or the key gone) the switchboard deletes the
  webhook before it polls, keeping what Telegram holds; Telegram refuses to be polled while a
  webhook is set. Changing the key takes a restart (`/teleclaude restart`).
- **Status:** `status` says `updates by webhook on` instead of `polling on`, with what Telegram
  reports of the webhook (`getWebhookInfo`): whether it delivers to this switchboard, how many
  updates wait, and the last failed delivery. `doctor` (health) checks the same: down when
  Telegram delivers elsewhere, degraded after a failed delivery in the last five minutes.

## Status

`/teleclaude status` lists each watch with its route, events and interval (or "by webhook"), and
how it's doing: last polled, last delivery, rate-limited, failing, or not found. With a listener,
its first line says where it listens, when the last GitHub delivery came, and how many were
refused for a bad signature. Deliveries of other event types (pushes, checks) are ignored and
counted by type; while no Issues or Pull requests delivery has come, status says to check the
webhook's events on GitHub. A delivery for a repository no watch takes is logged once
(`watch.webhook_ignored`). It also shows how many events are queued for
the next session, and how many were dropped because the queue was full.

The log records each event's repository, number, event and route (`watch.delivered`,
`watch.posted`, `watch.queued`, `watch.backlog`), and never its title.
