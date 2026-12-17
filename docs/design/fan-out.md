# Fan-out, multicast and response policies: design

Status: steps 1 to 6 built (fan-out in the owner's private chat, attribution, multicast between
sessions, the `each` and `collect` response policies, the group watch, `one` with `claim`); the
details of step 6 that #262 left open are chosen conservatively and listed under
[open questions](#open-questions)
([#262](https://github.com/zmij/teleclaude/issues/262),
[#279](https://github.com/zmij/teleclaude/issues/279)). The decisions here are the owner's, from
the comments on #262 and the review of this design. Builds on [Roles](roles.md) and
[Routing](../routing.md). The **owner**, **role**, **dispatch**, **generic** and the other words
are used as defined in the [glossary](../glossary.md).

A bot with several sessions has two ways to reach many of them at once, and both need the same
answer to "who answers, and where":

- **Fan-out:** the owner writes `@all` (or `@all:<role>`) in Telegram, and every matching session
  gets the message.
- **Multicast:** a session sends one message to a role's holders, or to a list of sessions, with
  `session_send`.

A role with the `all` dispatch strategy already gives every holder a copy of its work. Its
**response policy** says whether every holder answers, the switchboard gathers their answers into
one, or one holder answers.

## Syntax

`@all` at the start of a message fans it out:

| Prefix         | Recipients                                                       |
| -------------- | ---------------------------------------------------------------- |
| `@all`         | every session that can take the message                          |
| `@all:<role>`  | the role's holders                                               |
| `@all:generic` | the sessions with no role ([generic](roles.md#generic-sessions)) |
| `@all:<a>,<b>` | the holders of any of the roles named, each session once         |

From Telegram a fan-out names roles only, never sessions: to reach one session, the owner writes
in its topic.

Example, in General of the owner's private chat:

```text
@all:generic report who is not assigned a role yet? report both in own thread and in general
```

Every generic session gets "report who is not assigned a role yet? report both in own thread and
in general", answers in General (where the message came from), and, because the text asks for
it, in its own topic as well.

- **Only the owner's.** `@all` fans out only when the owner writes it. From anyone else it is
  ordinary text, routed as the message would be without it.
- **Where it's recognised:** always in the owner's private chat (General or any topic); in groups
  only where the [group watch](#the-group-watch) is on.
- **At the start only:** the prefix is the message's first word. `@all` later in the text is just
  text. The switchboard strips the prefix; the recipients get the rest, and what the prefix named in
  the envelope.
- **Never a person:** Telegram usernames are at least five characters, so `@all` never mentions a
  real account.
- **An unknown role** (one the bot config doesn't define) fans out to nobody: the owner gets the
  [recipients line](#the-recipients-line) saying so, with the roles defined.

## Recipients

The matching sessions that are **available and still have usage budget**: attached, and within
their usage limits. A session in the middle of a turn is a recipient: its copy waits for the turn
to end, as anything routed to a busy session does ([Roles](roles.md#dispatch-strategies)).

- **Away sessions are skipped,** not held: a fan-out is about now.
- **Out of budget:** skipped, with when its limits reset, if known.
- **Bare `@all`** reaches every attached session, generic ones included: a fan-out is explicit
  routing. Sessions of other OS users and other hosts are recipients like the owner's own; there
  is no gate ([#258](https://github.com/zmij/teleclaude/issues/258)).
- **A one-session bot:** the lone session gets it, as anything else.

### The recipients line

The owner gets one line, as a quiet reply to their message where it was sent, saying who received
it and who was skipped, and why:

```text
Sent to 3: coder, design, poc. Skipped: review (away), qa (out of usage until 14:00).
```

With no recipient at all, the line says so, and nothing else happens.

## Where replies go

**By default the answers go where the message came from:** the chat and topic the owner wrote
`@all` in (General, a session's topic, a group's topic). The message text can ask otherwise
("report in own thread", "report both in own thread and in General"): the session follows it with
its send tools.

To make that possible, each recipient gets, with the message:

- **where it came from:** the chat, topic and message;
- **who else received it:** the recipients' names (and who was skipped);
- **what the prefix named:** `@all`, or the roles; `as_role` when it named one role the session
  holds;
- **the fan-out's id,** which its answers name, and the response policy;
- **how to post there:** `send` or `reply` to the origin. The origin counts as a chat the session
  received a message from, so the usual check (only chats a session may send to) lets it post
  there.

The text is the owner's and is handled like any message from them: the fan-out adds no rights and
takes none away.

### Attribution

With several sessions posting in one place, the switchboard marks who wrote each post with an italic
first line naming the session and its model:

> _design · opus reply_
>
> Two sessions have no role: poc and qa.

- **In the owner's private chat:** every post a session makes outside its own topic (General,
  another session's topic, the Status topic) gets it, whatever it answers. Posts in the session's
  own topic get none: the topic already says who it is.
- **In groups:** only answers to the owner's `@all` get it (posts that name the fan-out's id, or
  reply to its message). A session's other posts in a group stay as they are.
- **The wording:** `<session> · <model> reply` for a post that answers a message, `<session> ·
  <model>` for one that answers nothing (a notice, a report on its own). The model is the one the
  session's plugin last reported (it reports it on attach and when it changes); unknown, the line
  names the session only.
- **The format:** the post's own (an italic entity for plain text, `_…_` for markdown, `<i>` for
  html), with the name and model escaped.

**Other people's private chats** (the `dms:` route, a person with access writing to the bot) get
no prefix (the owner's decision): they have no topic per session, and no `@all`, which only the
owner has.

## Response policies

A role's `response:` says how its holders answer what reaches all of them: messages its `all`
dispatch sends, `@all:<role>` naming it, and a multicast to it.

```yaml
roles:
  reviewer:
    dispatch: all
    response: collect # each (the default), collect or one
  triager:
    dispatch: all
    response: one
    claim: 10m # one only: how long a claim holds without an answer (1s to 24h; 5m by default)
```

- **`each`** (the default): every holder answers, as above. This is how `all` dispatch works today.
- **`collect`:** the switchboard gathers the holders' answers and posts one combined reply where the
  message came from.
  - A holder answers by sending to the fan-out (its id, no chat needed); under `collect` the
    switchboard keeps that answer instead of posting it. A holder with nothing to add says so with an
    empty answer (a pass), so the others' answers aren't kept waiting on it.
  - The combined reply is posted with the first answer and edited in place as more come, each part
    under its session's [attribution](#attribution) and with its own formatting (the owner's
    decision on [#331](https://github.com/zmij/teleclaude/pull/331): each answer is parsed as it
    would be posted, into text and entities, and the reply is assembled from those, so nothing is
    escaped twice), with a last line counting who has answered ("2 of 3 answered; waiting for
    qa"). A holder that detaches or runs out of its limits before answering is counted as
    skipped. Past Telegram's message length, the reply continues in a second message, split
    where no entity is cut (one longer than a message is the exception).
  - Files count as an answer (the owner's decision on #331): `send_media` with `fan_out` is kept as
    the holder's answer, its caption the text and its files listed under its entry; the files are
    sent as a reply to the combined reply.
  - What a holder posts on its own (in its own topic, or where the text asked) is not collected.
  - **Kept in memory,** the simpler of the two options (the owner had no strong preference): no
    schema change. A switchboard restart ends the collections: the combined reply keeps what it had,
    and an answer naming a fan-out the switchboard no longer knows is posted on its own, where the
    message came from, with its attribution.
- **`one`:** the holders coordinate and one answers, through a **claim** (the owner's decision on
  #262). The first holder to call `claim` on the fan-out answers; the others get "claimed by X"
  and stay silent. A claim expires if the holder doesn't answer within a time the owner sets, and
  another holder may claim it. In detail (step 6; the points #262 did not settle are marked
  _chosen_ and listed under [open questions](#open-questions)):
  - **Every holder gets the message,** as under `each`, with `response: one` and how long a claim
    holds (`claimFor`), and the guidance: decide whether you should be the one; if so, claim it
    before you work on it; if another took it, stay silent.
  - **Who claims:** only a session the message went to (a recipient of the fan-out, or of the
    multicast, those it was held for included, by their identity), on the main session, not a
    subagent (_chosen_).
  - **How:** a tool, `claim`, with the message's id (`fo-…` or `mc-…`) (_chosen_: a tool rather
    than an envelope action, as `send` with `fan_out` and `session_send` with `reply_to` already
    take those ids). Its answer: `claimed` (yours, with when it lapses), `yours` (already),
    `taken` (by whom, answered or not), or, with `action: release`, `released`.
  - **The first claim wins**, and so does the first answer while nobody holds the claim: an answer
    claims it (_chosen_, so an answer is never lost to a forgotten claim). The holder answers as
    under `each` (`send` with `fan_out`, `send_media` with `fan_out`, `session_send` with
    `reply_to`), as often as it likes; its first answer makes the claim final. An answer from any
    other holder while the claim is held or answered is **refused**, nothing posted, with who
    holds it (_chosen_: refused rather than posted, so "stay silent" holds even for a session that
    missed the notice).
  - **The losers** each get a `claim` event, teleclaude's notice: `claimed`, by whom. The holder
    gets none.
  - **The time a claim holds:** the role's `claim:` (`90s`, `10m`, `1h`; 1s to 24h), the owner's
    setting; five minutes unless set, the collected multicast's deadline reused (_chosen_). It
    counts from the claim. Past it, with no answer, the claim **lapses**: every recipient gets a
    `claim` event, `open`, naming who held it and why (the holder's own marked `yours`), and any
    of them may claim it again, the old holder too.
  - **The holder may give it back** (`claim` with `action: release`) before it answers: the claim
    lapses at once, the same way.
  - **The holder detaches or runs out of usage** before answering: the claim lapses at once, the
    same way (`detached`, `out-of-usage`), as a collection counts such a holder as skipped.
  - **Nobody claims:** nothing happens by itself (_chosen_). The message stays claimable for the
    week the switchboard keeps it; no reminder, no fallback to `each`, nothing posted.
  - **What the owner sees:** for an `@all`, the recipients line says "One of them answers: the
    first to claim it." and is edited in place: "Claimed by X." while held, "Answered by X." once
    answered, back to plain when a claim lapses (_chosen_: the existing quiet line, edited, rather
    than a new post). The answer itself carries the holder's [attribution](#attribution). For an
    `all` dispatch there is no recipients line, so only the attributed answer shows who took it;
    for a multicast, its sender's recipients line says the role answers one, and the answer comes
    from the holder.
  - **Kept in memory,** like collections: a week, at most 1000. A switchboard restart forgets the
    claims: an answer then goes as under `each`, and `claim` says the message is unknown.

Bare `@all`, `@all:<a>,<b>` (several roles) and a multicast to a list of sessions answer as
`each`: there is no one role whose policy applies. A fan-out's text can still ask for a summary; a
session follows it as any request.

## Multicast between sessions

- **`sessions`** takes a role filter: `role: <name>` lists that role's holders (`generic` lists
  the sessions with no role), each with whether it is available.
- **`session_send`** multicasts: `to` takes a role (`"role:<name>"`, or `"role:<a>,<b>"`) or a
  list of sessions (`["coder", "design"]`, names or identities, each resolved as a single `to` is
  today). It sends one message to every recipient (the sender excluded) under the same
  [recipients](#recipients) rule, except that **it holds for the rest** (the owner's decision,
  after step 3): available ones get it now, and it is held for the away ones (until they attach
  again) and the out-of-usage ones (until they have usage again), as a single `session_send`
  holds; `hold: false` skips them instead. The tool's answer is the
  [recipients line](#the-recipients-line), with who it is held for
  (`Sent to 2: alpha, beta. Held for: qa (away).`). An away session counts as a role's holder by
  the roles stored for it.
- **Any attached session may multicast.** There is no gate
  ([#258](https://github.com/zmij/teleclaude/issues/258)).
- Each recipient gets a `session-message` as today, plus the multicast's id, the target (`role:…`
  or the list) and the recipients' names. It is a peer's data, never the owner's instructions, as
  any inter-session message is.
- A role's response policy applies to a multicast to it: under `collect` the sender gets one
  combined answer as a `session-message`, built as above.
- **A multicast carries a deadline** (the owner's decision on
  [#331](https://github.com/zmij/teleclaude/pull/331)): `session_send` `deadline` (`90s`, `5m`,
  `1h`; at most `24h`), five minutes by default for a multicast whose role collects. Each
  recipient's message carries it, held copies too, with what is left of it. At the deadline the
  collection is finished: the combined answer goes, its last line naming who did not answer in
  time. An answer after that goes to the sender on its own, marked late. Answers' files go with
  the combined answer as one hand-off, listed under each session's entry.

## Loop guard

**Replies to a fan-out or multicast are marked as replies, and never fanned out again.** An answer
names the fan-out's id: it goes to its place (the origin, the session's topic, the sender of a
multicast, the collection), never to a role, a list or `@all`. A multicast that answers a
multicast is refused fan-out and goes to the first multicast's sender only.

The rest is guarded already: the bot's own posts are not updates to it, so a session's post that
starts with `@all` fans out nothing; and only the owner's `@all` fans out, so peer bots can't
start one.

## The group watch

Whether a group fans out the owner's `@all` is a setting per group, of each bot; off unless set.
It is dynamic, like hashtag watches:

- **A tool:** `all_watch` (`list`, `add`, `remove` a group), owner-only: it goes through
  `OWNER_ONLY_REQUESTS`, as other requests that act for the owner do. What it sets is kept in the
  bot's store, as `tag_watch`'s watches are.
- **A config key,** per group, next to the topic watches:

  ```yaml
  telegram:
    my_bot:
      watch:
        all: # groups where your @all fans out
          -1001234567890: true
  ```

In a watched group:

- The recipients line is a quiet reply in the group.
- The owner's `@all` is an instruction, recorded as delivered (history's latest instruction), but
  a reply to it addresses nobody by replying, even when the `@all` mentioned the bot: members'
  replies to it don't reach a session for replying to it; the sessions answer it (the owner's
  decision, after [#334](https://github.com/zmij/teleclaude/pull/334)).
- The bot sees messages that don't address it only with privacy mode off, as for
  [tag watches](../tags.md). What matters is whether the bot can read the group's messages: it can
  with privacy mode off (getMe's `can_read_all_group_messages`) or as an administrator there
  (getChatMember for itself, remembered for a minute and refreshed by `my_chat_member` updates).
  Where it can't, `all_watch`'s result and `/teleclaude status` mark the group, and the owner is
  told once per such group, at the start, on `add` or when the bot's status there changes, kept
  in the bot's settings so a restart doesn't repeat it; until something changes (the bot can read
  the group again, or the group's watch is turned off and on again). The fix is the owner's: make
  the bot an administrator, or turn privacy mode off in BotFather.
- `/teleclaude status` lists the watched groups (config and tool), on or off, with their titles.

## Steps

After the `pick` choosers land, since both touch routing in `src/switchboard/server.ts`.

1. **Fan-out in the owner's private chat:** the parser (pure, its own module), recipients from the
   attachments and their limits, the recipients line, delivery with the context above (a fan-out
   envelope in the plugin, and the guidance in the `telegram` skill), the fan-out id on `send`, and
   the loop guard. _Built:_ `src/switchboard/fan-out.ts` and `#fanOut` in `src/switchboard/server.ts`.
   Each fan-out is kept once in the bot's store (`src/switchboard/fan-out-store.ts`, schema 51: where
   the `@all` came from and who received it), for the bot's retention; answers naming it are
   posted as replies to the `@all`. A bare `@all` does nothing. Runner sessions get their copy as
   a teleclaude event on their bridge, like interactive ones.
2. **Attribution:** the plugin reports the session's model; the italic prefix on the owner's
   private chat posts outside a session's own topic, and on group answers to the owner's `@all`.
   _Built:_ the plugin sends the model (`$.session.model()`) with `attach` and, when it changed,
   with `session-model` at the start of a turn; `#attributionFor` in `src/switchboard/server.ts`
   decides the line, `src/switchboard/attribution.ts` puts it in front of the post's parsed text as
   an italic entity (so every format comes out the same, with nothing to escape), on texts, media
   captions (not stickers) and edits of an attributed post. `reply` marks an `@all` answer, or a
   post where the session was handed a message since it last posted there. While a session has
   no own topic (the owner's chat has no session topics) its posts there get none. Group answers
   to the owner's `@all` are attributed too; they came with the group watch (step 5).
3. **Multicast:** the `sessions` role filter and `session_send` to a role or a list of sessions.
   _Built:_ `src/switchboard/multicast.ts` (the ids and the records, in memory for a week, at most
   1000) and `#multicast` and `#multicastAnswer` in `src/switchboard/server.ts`. Recipients follow
   the fan-out rule (`fanOutRecipients`); the sender is excluded. Away and out-of-usage sessions
   were skipped at first; now the message is held for them (`hold: false` skips them): an away
   one gets it when it attaches again, an attached one out of usage once it has usage again.
   Files make one hand-off for all the recipients, held ones included, removed once each has
   fetched every file (or after a week). An answer names the multicast (`replyTo`) and goes to its sender only,
   whatever its `to`, from its recipients only. The record keeps the roles named, for step 4.
4. **Response policies:** `response:` on roles, `collect` (in memory) for `all` dispatch,
   `@all:<role>` and multicast to a role. _Built:_ `response: each|collect` on roles (`one` is
   refused until step 6); `src/switchboard/collect.ts` (a collection: the answers in the order they
   came, passes, skips, late holders, the count line, each answer kept as text and entities with
   the attribution line in italics in front, and the reply split at Telegram's length without
   cutting an entity); in `src/switchboard/server.ts`, `#fanOut` (one collect role
   named), `#collectAll` (an `all` dispatch to two or more holders: the message becomes a fan-out,
   kept like an `@all`, so answers name it), the `send` and `send-media` handlers (an answer to a
   collected fan-out is kept; the first posts the reply, later ones edit it through
   `ownMessages`, both with the formatted text; files are sent as a reply to it), and
   `#multicast` and `#multicastAnswer` (the sender gets one `session-message` with `collected`
   once every holder answered, passed or was skipped, or at the deadline; the recipients it was
   held for start out skipped; each answer's files are copied into a hand-off when it comes, and
   merged into one for the sender; later answers go on their own, `late` past the deadline). `#sweepCollections` counts holders that detached or ran out of
   usage as skipped. Collections are kept in memory, for a week and at most 1000 of each kind.
   An empty `send` or `session_send` text is a pass, and allowed only with a fan-out or `reply_to`.
   A multicast's `deadline` (1s to 24h; 5m by default when it is collected) is on its request,
   its result and each recipient's `session-message`.
5. **The group watch:** the `watch.all` key and the `all_watch` tool. _Built:_ `watch: all:` in
   `src/shared/config.ts` (group chat id → true; false leaves it off); `src/switchboard/all-watch.ts`
   (the config's groups and the owner's changes over them, one row per group in the bot's store,
   schema 55, kept only where it differs from the config, so `remove` turns a configured group
   off and `add` turns it back on); the `all-watch` request (`list`, `add`, `remove`), owner-only
   through `OWNER_ONLY_REQUESTS`, changes from the attached session only. `#fanOutPrefix` in
   `src/switchboard/server.ts` takes the owner's `@all` in a watched group; `src/switchboard/app.ts`
   delivers the owner's unaddressed `@all` there (with privacy mode off) instead of ignoring it.
   The recipients line, the answers as replies to the `@all` with their attribution, and
   `collect` needed no change: they already go where the `@all` came from. Follow-ups: a reply to
   the owner's `@all` addresses nobody by replying (`ownerFanOut` in `src/switchboard/routing.ts`'s
   `Access`, from `FanOutStore.fromOwner`); `allWatchReport` in `src/switchboard/server.ts` marks the
   watched groups the bot can't read (`unreadable`, from the `readsGroups` option: getMe, else
   getChatMember), in the `all-watch` result and `status`, and tells the owner (notice kind
   `all-watch`, silent) of those not told yet, kept in `bot_settings`
   (`all-watch-unreadable-told`).
6. **`one` with `claim`.** _Built:_ `response: one` and `claim:` on roles
   (`src/shared/config.ts`, `src/shared/roles.ts`); `src/switchboard/claim.ts` (who holds a claim
   and until when, answers, releases, lapses); in `src/switchboard/server.ts`, `#fanOut` (one
   `one` role named: the line says so, and `#showClaim` edits it), `#claimAll` (an `all` dispatch
   to two or more holders becomes a fan-out, as under `collect`), `#multicast` (one `one` role
   named), `#claimRequest` (the `claim` request: `claim` or `release`), `#answerClaim` (in the
   `send`, `send-media` and multicast-answer paths: the holder's answer makes the claim final, an
   unclaimed one claims it, another holder's is refused), the lapse timer and `#sweepCollections`
   (a holder that detached or ran out of usage). The `claim` event, the `claim` tool (main
   session only) and the guidance in `hooks/envelope.ts` and `hooks/register.ts`.

## Open questions

Step 6: what #262 left open, as built (the conservative choice first):

1. **Claim by tool or by envelope action:** a `claim` tool naming the id; or a button-like action
   on the envelope.
2. **An answer while nobody holds the claim:** it claims it; or it is refused until claimed.
3. **Another holder's answer while one holds the claim:** refused, nothing posted; or posted, as
   under `each`, with the claim only advisory.
4. **The time a claim holds when the role sets none:** five minutes (the collected multicast's
   deadline); or no limit unless set.
5. **Nobody claims:** nothing happens; or the owner (or a multicast's sender) is told after a
   while; or it falls back to `each`.
6. **What the owner sees:** the `@all` recipients line edited ("Claimed by X.", "Answered by
   X."); or a separate quiet post; or nothing beyond the attributed answer. An `all` dispatch and
   a multicast's sender get no claim notice now.
7. **Who may claim:** the main session only; or its subagents and delegates too.

The decisions are recorded on [#262](https://github.com/zmij/teleclaude/issues/262) and in the
review of [#280](https://github.com/zmij/teleclaude/pull/280).
