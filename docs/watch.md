# Watches

A watch lets a bot's sidecar follow something outside Telegram and route what happens there,
the same way a [hashtag watch](tags.md) routes a tagged message:

- `agent`: the main session (the default);
- `delegate`: a helper agent with its own instructions;
- `triage`: a small model with its own instructions;
- `deterministic`: a templated post, no model.

Watches are opt-in: without a `watch:` section nothing is polled.

The first source is **GitHub, polled anonymously**: the issues and pull requests of public
repositories. Several more are planned as follow-ups: a token for private repositories and higher
limits ([#137](https://github.com/zmij/teleclaude/issues/137)), webhooks instead of polling
([#138](https://github.com/zmij/teleclaude/issues/138)), and pluggable sources
([#139](https://github.com/zmij/teleclaude/issues/139)).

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
            events: [issue-opened, issue-closed, pr-merged] # optional: default all
            route: deterministic # agent (default), delegate, triage or deterministic
            chat: -1001234567890 # where a deterministic post goes, and where helpers may post
            topic: 57 # optional: a forum topic in that chat
            text: "{icon} {repo}#{number} {kind} {action}: {title}\n{url}" # optional
            format: plain # optional: plain (default), markdown or html
          someone/library:
            route: triage
            instructions: Post new issues labelled "bug"; skip the rest.
            model: haiku
            chat: -1001234567890
```

The events are `issue-opened`, `issue-closed`, `issue-reopened`, `pr-opened`, `pr-closed`
(closed without merging), `pr-merged` and `pr-reopened`.

The placeholders of a deterministic `text` are:

- `{icon}`, `{repo}`, `{number}`;
- `{kind}` (issue or PR) and `{action}`;
- `{title}` and `{author}`;
- `{state}` and `{reason}` (completed, not planned, duplicate);
- `{labels}` and `{url}`.

The values go in as plain text, after formatting, so a title can never add formatting or links.

Helper routes take their definition as everywhere else: `instructions` (or `instructions-file`)
and `model`, or a `triage:` / `delegate:` map. See [delegation](delegation.md#routes).

## What each route does

- **agent:** the event reaches the main session as data. It names the repository, the number,
  what happened and a link, plus the title, author and labels, all marked as written by people
  on GitHub.
- **triage:** the small model gets the event and its instructions. It can post a short text to
  the watch's `chat`, skip the event, or pass it to the main session. If it can't answer, the
  main session gets the event.
- **delegate:** a helper agent with the instructions. It can post to the watch's chat (the
  `reply` tool with `chat_id`) and read that chat's history and topics. It can't reach the main
  session, change code or act on GitHub.
- **deterministic:** the sidecar posts the `text` to `chat` (and `topic`) silently, with no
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

That endpoint covers pull requests too, including whether one was merged.

- **The first look:** the very first poll of a repository only records the state of its most
  recently updated items. Nothing that happened before it is news.
- **Afterwards:** each poll asks for what changed since the latest `updated_at` seen. An event is
  a change of state: opened, closed, reopened or merged. An issue that was only edited or
  commented on is not an event.
- **Unchanged repositories:** an unchanged request is repeated with its ETag, and GitHub answers
  `304`.
- **Restarts:** the store keeps the cursor and the states seen (schema 30). After a restart, the
  sidecar reports what happened while it was down, without a second first look.

## GitHub's limit

Without a token, GitHub allows **60 requests an hour per IP address**. Every bot on the machine
shares that, as does anything else that calls the API without a token.

- **The budget:** the config is refused when the watches of all bots would poll more than
  `budget` times an hour (default 50, at most 60). For example, 4 repositories every 5 minutes is
  48 an hour. The rest is left for each repository's first look after a start, and for retries.
  When bots set different budgets, the lowest applies to all of them.
- **Rate-limited:** when GitHub refuses for the rate limit, every repository waits for
  `Retry-After` or the limit's reset.
- **Other failures:** these back off, up to an hour.
- **Missing or private repositories:** these are retried hourly. `status` says why.

## Status

`/teleclaude status` lists each watch with its route, events and interval, and how it's doing:
last polled, rate-limited, failing, or not found. It also shows how many events are queued for
the next session, and how many were dropped because the queue was full.

The log records each event's repository, number, event and route (`watch.delivered`,
`watch.posted`, `watch.queued`, `watch.backlog`), and never its title.
