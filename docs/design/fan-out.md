# Fan-out, multicast and response policies: design

Status: designed, not built ([#262](https://github.com/zmij/teleclaude/issues/262),
[#279](https://github.com/zmij/teleclaude/issues/279)). The decisions here are the owner's, from
the comments on #262. Builds on [Roles](roles.md) and [Routing](../routing.md). The **owner**,
**role**, **dispatch**, **generic** and the other words are used as defined in the
[glossary](../glossary.md).

A bot with several sessions has two ways to reach many of them at once, and both need the same
answer to "who answers, and where":

- **Fan-out:** the owner writes `@all` (or `@all:<role>`) in Telegram, and every matching session
  gets the message.
- **Multicast:** a session sends one message to a role's holders with `session_send`.

A role with the `all` dispatch strategy already gives every holder a copy of its work. Its
**response policy** says whether every holder answers, or the sidecar gathers their answers into
one.

## Syntax

`@all` at the start of a message fans it out:

| Prefix         | Recipients                                                       |
| -------------- | ---------------------------------------------------------------- |
| `@all`         | every session that can take the message                          |
| `@all:<role>`  | the role's holders                                               |
| `@all:generic` | the sessions with no role ([generic](roles.md#generic-sessions)) |
| `@all:<a>,<b>` | the holders of any of the roles named, each session once         |

Example, in the owner's private chat:

```text
@all:generic report who is not assigned a role yet? report both in own thread and in general
```

Every generic session gets "report who is not assigned a role yet? report both in own thread and
in general", answers in its own topic, and, because the text asks for it, in General as well.

- **Where it's recognised:** always in the owner's private chat (General or any topic); in groups
  only through the [group watch](#the-group-watch). Not in other people's private chats.
- **At the start only:** the prefix is the message's first word. `@all` later in the text is just
  text. The sidecar strips the prefix; the recipients get the rest, and what the prefix named in
  the envelope.
- **Never a person:** Telegram usernames are at least five characters, so `@all` never mentions a
  real account.
- **An unknown role** (one the bot config doesn't define) fans out to nobody: the sender gets the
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

The sender gets one line, as a quiet reply to their message where it was sent, saying who received
it and who was skipped, and why:

```text
Sent to 3: coder, design, poc. Skipped: review (away), qa (out of usage until 14:00).
```

With no recipient at all, the line says so, and nothing else happens.

## Where replies go

**By default each session answers in its own topic** in the owner's private chat. The message
text can ask for more ("report both in own thread and in General", "answer here"): the session
follows it with its send tools.

To make that possible, each recipient gets, with the message:

- **where it came from:** the chat, topic and message, and who wrote it;
- **who else received it:** the recipients' names (and who was skipped);
- **what the prefix named:** `@all`, or the roles; `as_role` when it named one role the session
  holds;
- **the fan-out's id,** which its answers name, and the response policy;
- **how to post there:** `send` or `reply` to the origin. The origin counts as a chat the session
  received a message from, so the usual check (only chats a session may send to) lets it post
  there.

The text is the owner's (or, in a group, a person's with access) and is handled like any message
from them: the fan-out adds no rights and takes none away.

### Attribution

A reply a session posts **outside its own topic** (General, another topic, a group) is prefixed by
the sidecar with the session's identity, an italic first line:

> _design reply_
>
> Two sessions have no role: poc and qa.

So several answers in one place stay readable. The sidecar adds it to every post that answers a
fan-out (one that names the fan-out's id, or replies to its message) outside the sender's own
topic, in the post's own format (an italic entity for plain text, `_…_` for markdown, `<i>` for
html), with the session's name escaped. Posts in the session's own topic get no prefix: the topic
already says who it is.

## Response policies

A role's `response:` says how its holders answer what reaches all of them: messages its `all`
dispatch sends, and `@all:<role>` naming it.

```yaml
roles:
  reviewer:
    dispatch: all
    response: collect # each (the default) or collect; one later
```

- **`each`** (the default): every holder answers, as above. This is how `all` dispatch works today.
- **`collect`:** the sidecar gathers the holders' answers and posts one combined reply where the
  message came from (for `@all`, where the sender wrote it).
  - A holder answers by sending to the fan-out (its id, no chat needed); under `collect` the
    sidecar keeps that answer instead of posting it. A holder with nothing to add says so with an
    empty answer (a pass), so the others' answers aren't kept waiting on it.
  - The combined reply is posted with the first answer and edited in place as more come, each part
    under its session's [attribution](#attribution), with a last line counting who has answered
    ("2 of 3 answered; waiting for qa"). A holder that detaches or runs out of its limits before
    answering is counted as skipped. Past Telegram's message length, the reply continues in a
    second message.
  - What a holder posts on its own (in its own topic, or where the text asked) is not collected.
- **`one`** (later): the holders coordinate and one answers, through a **claim**. The first holder
  to call `claim` on the fan-out answers; the others get "claimed by X" and stay silent. A claim
  expires if the holder doesn't answer within a time the owner sets, and another holder may claim
  it.

Bare `@all` and `@all:<a>,<b>` (several roles) answer as `each`: there is no one role whose
policy applies. A fan-out's text can still ask for a summary; a session follows it as any request.

## Multicast between sessions

- **`sessions`** takes a role filter: `role: <name>` lists that role's holders (`generic` lists
  the sessions with no role), each with whether it is available.
- **`session_send`** takes `to: "role:<name>"`, or `"role:<a>,<b>"`, and sends one message to every
  holder (the sender excluded) under the same [recipients](#recipients) rule: available holders get
  it, the rest are skipped, and the tool's answer is the [recipients line](#the-recipients-line).
- **Any attached session may multicast.** There is no gate
  ([#258](https://github.com/zmij/teleclaude/issues/258)).
- Each recipient gets a `session-message` as today, plus the multicast's id, the target (`role:…`)
  and the recipients' names. It is a peer's data, never the owner's instructions, as any
  inter-session message is.
- The role's response policy applies: under `collect` the sender gets one combined answer
  as a `session-message`, built as above.

## Loop guard

**Replies to a fan-out or multicast are marked as replies, and never fanned out again.** An answer
names the fan-out's id: it goes to its place (the session's topic, the origin, the sender of a
multicast, the collection), never to a role or to `@all`. A `session_send` to `role:…` that
answers a multicast is refused fan-out and goes to the multicast's sender only.

The rest is guarded already: the bot's own posts are not updates to it, so a session's post that
starts with `@all` fans out nothing; peer bots in groups pass the
[peer loop guards](../peers.md#loop-guards).

## The group watch

`@all` in a group fans out only where the bot config turns it on; off unless configured.

```yaml
telegram:
  my_bot:
    fan-out:
      groups: [-1001234567890] # @all here fans out, as in the owner's private chat
```

- The senders are those who may reach sessions in that group today; others are ignored, as now.
- The recipients line is a quiet reply in the group.
- The bot sees messages that don't address it only with privacy mode off, as for
  [tag watches](../tags.md).

## Steps

After the `pick` choosers land, since both touch routing in `src/sidecar/server.ts`.

1. **Fan-out in the owner's private chat:** the parser (pure, its own module), recipients from the
   attachments and their limits, the recipients line, delivery with the context above (a fan-out
   envelope in the plugin, and the guidance in the `telegram` skill), the fan-out id on `send`, and
   the loop guard.
2. **Attribution:** the italic prefix on posts answering a fan-out outside the session's own topic.
3. **Multicast:** the `sessions` role filter and `session_send` to `role:…`.
4. **Response policies:** `response:` on roles, `collect` for `all` dispatch, `@all:<role>` and
   multicast.
5. **The group watch.**
6. **Later:** `one` with `claim`.

## Open questions

- **A group's `@all`:** answers go to each session's own topic by default, as in the owner's chat,
  out of sight of the group. Should a fan-out from a group default to answering in the group?
- **The inter-session rate window** (20 sends in 10 minutes per session): does a multicast count
  once, or once per recipient? Proposed: once.
- **Attribution beyond fan-outs:** prefix every post a session makes outside its own topic while
  the bot has several sessions, not only fan-out answers?
- **Multicast to a list of sessions** (`to: ["coder", "design"]`) and to all (`to: "all"`), which
  #262's scope mentions: add with step 3?
- **`collect` state across a restart:** keep the collection in the store (a schema bump) or in
  memory (a restart posts what it has)?
- **The group watch key:** `fan-out:` per bot, as above, or per group under the group's own
  settings, and a session tool to turn it on, as `tag_watch` does for tags?
