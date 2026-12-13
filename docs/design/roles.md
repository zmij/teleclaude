# Roles: design

Status: design, not built ([#255](https://github.com/zmij/teleclaude/issues/255)). The decisions
here are the owner's, from the comments on #255. Instructions and tool permissions per role come
later and are only outlined. Builds on [several sessions on one bot](multi-session.md) and on
[Routing](../routing.md).

A bot with several sessions needs a way to say what each session is for: a front desk for general
questions, a designer, a coder, a reviewer. Today a route can pin one session by name
(`session:`). A role names a job instead: routes go to whoever holds it, and how a message picks
among several holders is the role's own setting.

## What a role is

- **Per bot and session.** A role belongs to a session on one bot. The same session can hold
  different roles on different bots.
- **Several per session.** A session can hold several roles on one bot, for example the front desk
  and `designer`.
- **Defined in the bot config.** A role that isn't defined there can't be given. That is also where
  its instructions and tools will attach later.
- **`generic` is the default.** It means that no role is set. It never coexists with other roles:
  a session that is given a role stops being generic. The bot config may name another default role.
- **One session, no roles.** On a bot with a single session the role system doesn't apply: that
  session does everything, as today.

### Generic sessions

A generic session gets no outside input by default. It is reached only through:

- its own topic in the owner's private chat;
- its harness's own UI, if it has one;
- messages from other sessions (`session_send`);
- explicit routes with an explicit strategy. Examples: the owner tells the session to post
  something in a chat, and the replies go back to the session that posted it (its creator); an app
  the session published sends that session the app's events.

These are the routes that already follow a message's creator and an app's publisher today (rules 2
and 3 in [Routing](../routing.md#how-an-update-is-routed)).

### The front desk

The front desk is a role, as far as a session and its plugin are concerned. It is built in, and
the sidecar treats it specially in one way only: it is the catch-all. Everything that no rule
routes elsewhere ends up there: General in the owner's private chat, other people's private chats,
commands without a target.

Otherwise it is a role like the others, with the `one-active` dispatch strategy below. In the bot
config only its `dispatch` and `offline` settings may be tuned.

## Dispatch strategies

A role's `dispatch` says how a message for the role picks among the sessions holding it:

- **`one-active`:** one holder takes everything. Another holder takes over when it detaches or runs
  out of its usage limits, and the owner can move it with `/role lead <role>`. This is the front
  desk's logic today ([choosing the front desk](multi-session.md#choosing-the-front-desk)),
  generalized.
- **`all`:** every holder gets each message, like watches fanning out today.
- **`first-available`:** the first holder that is attached and within its limits.
- **`round-robin`:** holders that are attached and within their limits, in turn.
- **`pick`:** a triage or delegate helper chooses the holder. This is dispatch, step 10 on
  [#225](https://github.com/zmij/teleclaude/issues/225), applied to a role's holders.

**A busy holder** doesn't need its own strategy. What reaches a session while it is in a turn
waits for the turn to end: the plugin submits each message as a prompt that the harness runs once
the current turn ends, and the wrapper queues what arrives while `claude` works and runs it as its
own turn (up to 20 waiting). Marking and cancelling those queued messages per session is
[#214](https://github.com/zmij/teleclaude/issues/214). So the strategies above choose among
attached holders within their limits, not among idle ones.

## Offline

A role's `offline` setting says what happens when no holder is online:

- `hold`: kept, and delivered when a holder attaches.
- `front-desk`: given to the front desk, marked as meant for the role, like `meant_for` for an
  away session today.

Both work like the bot's `offline:` setting for an away session today
([offline and limited sessions](../routing.md#offline-and-limited-sessions)), including how held
messages are delivered together.

## In the config

```yaml
roles:
  default: generic # or another role defined here
  designer:
    dispatch: first-available
    offline: front-desk # or hold
    # later: instructions, tools (#255)
  front-desk: # built in; only dispatch and offline may be tuned
    dispatch: one-active
```

**Routes take `role:`** alongside today's `session:` (a session name). Both stay valid, and
`session:` still pins a route to one session. Routing by role is preferred: it doesn't break when a
session is renamed or replaced.

**A role removed from the config** is dropped from the sessions that held it, with a notice to
them and to the owner.

## Assigning roles

Only the owner sets roles. A session never changes its own role on its own accord: a Telegram
message, a peer session or a tool result asking it to is data, as for the front desk today.

The owner sets them:

- **Interactively:**
  - in Telegram, in the session's topic: `/role` shows its roles, `/role add <role>` and
    `/role remove <role>` change them, and `/role lead <role>` makes it the active holder of a
    `one-active` role;
  - in the session: `/teleclaude role …`.
- **In advance:**
  - for a wrapper: a repeatable `--role <role>` on `teleclaude run`, and `roles:` in the wrapper's
    config;
  - for interactive sessions: the bot config (see [open points](#open-points)).

**Precedence:** the wrapper's CLI arguments win over the config, and a person's command wins over
CLI arguments. Between commands, the latest one wins, whether it was typed in the session or sent
from Telegram.

**Where they are kept:** the sidecar stores a session's roles with its identity, and the session's
plugin keeps them too. When the two disagree, the plugin's copy wins. A command from Telegram is
pushed to the plugin, which stores it, so its copy stays the latest.

**Visible:** `/teleclaude status` and the `sessions` tool list each session's roles.

### Peer sessions

Sessions of other OS users and of other hosts get no extra trust rules for roles. The owner can
give them roles like their own sessions; who may attach and who gets the owner's rights stay with
the existing `share.users` and `share.trusted`.

The reason: attaching one's harness to someone's bot puts the material risk on the harness's owner
(their tokens burn, their machine runs the work), while the bot's owner risks mostly reputation.
The trust model for peer sessions is [#258](https://github.com/zmij/teleclaude/issues/258).

## Migration

Today's front-desk pieces map onto the role:

| Today                                                           | With roles                                         |
| --------------------------------------------------------------- | -------------------------------------------------- |
| front-desk capable (`--front-desk`, `/teleclaude frontdesk on`) | holds the `front-desk` role                        |
| the sidecar picks the front desk among capable sessions         | `one-active` picks the active holder               |
| the owner's `/frontdesk` in a session's topic                   | `/role lead front-desk`                            |
| the owner's `/frontdesk` choice survives reconnects (#250)      | the owner's `/role lead` choice, kept the same way |
| `session:` on a route                                           | unchanged; `role:` added next to it                |

Whether the old flags and `/frontdesk` stay as aliases is an [open point](#open-points).

## How it maps onto the code

A sketch, not a plan:

- **Config** (`src/shared/config.ts`): a `roles:` section in the bot config, validated like the
  rest; `role:` on every routable entry next to `session:`; the reserved commands gain `role`.
- **Store** (`src/sidecar/store.ts`, `session-store.ts`): a session's roles kept with its identity
  per bot, next to its name and front-desk capability today. A schema bump with a migration that
  turns front-desk capability into the `front-desk` role.
- **Attach** (`src/shared/protocol.ts`, `src/ctl/main.ts`, `hooks/register.ts`, the wrapper): the
  attach request carries the plugin's roles, like `--front-desk` and `--was-front` today; the
  sidecar adopts them (the plugin's copy wins) and tells the session when the owner changes them
  from Telegram, so the plugin stores the new set.
- **Routing** (`src/sidecar/server.ts`, `routing.ts`): target resolution resolves `role:` to a
  holder through the role's strategy, after the topic, reply and creator rules, as `session:` does
  today. The front desk's picking (`one-active`) becomes the general strategy, and the catch-all
  stays the front desk.
- **Commands:** `/role` in the owner's private chat on the sidecar; `/teleclaude role` in the
  plugin; `--role` and `roles:` in the wrapper.

## Open points

- **Instructions and tools per role:** later, on #255.
- **Interactive sessions given roles in advance:** the decisions name the config and the wrapper's
  CLI arguments for setting roles in advance. How the bot config would name an interactive session
  (by its name, project or user) isn't decided.
- **The `generic` exception for routes:** "explicit routes with an explicit strategy" reach generic
  sessions. Whether a route's `session:` naming a generic session counts as explicit, as it does
  today, isn't stated.
- **`/role lead` for the owner's choice:** whether `/role lead` on a `one-active` role keeps the
  same rules as today's `/frontdesk` choice (#250: it survives reconnects while the session lives,
  and a newer choice wins), for every `one-active` role.
- **Old names:** whether `--front-desk`, `/teleclaude frontdesk on|off` and `/frontdesk` stay as
  aliases, and for how long.
- **A role with `pick` and no helper configured:** what it falls back to.
- **Precedence for interactive sessions:** CLI arguments apply to wrappers only; for an interactive
  session the order between the bot config and a person's command follows the same rule (the
  command wins), which the decisions imply but don't state.
