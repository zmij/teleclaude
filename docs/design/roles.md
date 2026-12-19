# Roles: design

Status: steps 1–2 built (roles defined, assigned and shown; the front desk is a role; routing by
role: `role:` on routes, the dispatch strategies, per-role `offline:`, `/role lead` for every
one-active role; stand-ins for roles never held and a role queue for roles whose holders are not
available); step 3 built (the runner config, with spawn settings from [spawning](spawning.md#config); claude's other
arguments go in `harness.args`); instructions and tool rules per role built; the `pick` choosers built
(a handler, or triage in a session's plugin)
([#255](https://github.com/zmij/teleclaude/issues/255)). The decisions
here are the owner's, from the comments on #255. Builds on [several sessions on one bot](multi-session.md) and on
[Routing](../routing.md). The **central config**, **bot config** and **runner config** are used as
defined in the [glossary](../glossary.md).

A bot with several sessions needs a way to say what each session is for: a front desk for general
questions, a designer, a coder, a reviewer. Today a route can pin one session by name
(`session:`). A role names a job instead: routes go to whoever holds it, and how a message picks
among several holders is the role's own setting.

## What a role is

- **Per bot and session.** A role belongs to a session on one bot. The same session can hold
  different roles on different bots.
- **Several per session.** A session can hold several roles on one bot, for example the front desk
  and `designer`.
- **Defined in the bot config,** with its dispatch and offline settings. A role that isn't defined
  there can't be given. That is also where its instructions and tools are
  ([Instructions and tools](#instructions-and-tools)).
- **A default role per bot.** The bot config's `roles.default` names the role a session on that
  bot holds when none is set; it is `generic` unless the bot config says otherwise. "None set"
  means an interactive session whose plugin has no roles stored for it from an earlier command of
  the owner's, or a runner session whose runner config and `--role` give none for this bot (see
  [assigning roles](#assigning-roles)).
- **`generic` means no role.** It never coexists with other roles: a session that is given a role
  stops being generic.
- **One session, no roles.** On a bot with a single session the role system doesn't apply: that
  session does everything, as today.

### Generic sessions

A generic session gets no outside input by default. It is reached only through:

- its own topic in the owner's private chat;
- its harness's own UI, if it has one;
- messages from other sessions (`session_send`);
- explicit routes with an explicit strategy. Examples: the owner tells the session to post
  something in a chat, and the replies go back to the session that posted it (its origin); an app
  the session published sends that session the app's events; a route whose `session:` names it.

The first two are the routes that already follow a message's origin and an app's publisher today
(rules 2 and 4 in [Routing](../routing.md#how-an-update-is-routed)); a route's `session:` naming a
generic session counts as explicit routing too.

### The front desk

The front desk is a role, as far as a session and its plugin are concerned. It is built in, and
the switchboard treats it specially in one way only: it is the catch-all. Everything that no rule
routes elsewhere ends up there: General in the owner's private chat, other people's private chats,
commands without a target.

Otherwise it is a role like the others, with the `one-active` dispatch strategy below. In the bot
config only its `dispatch` and `offline` settings may be tuned.

## Dispatch strategies

A role's `dispatch` says how a message for the role picks among the sessions holding it:

- **`one-active`:** one holder takes everything. Another holder takes over when it detaches or runs
  out of its usage limits, and the owner can move it with `/role lead <role>`, for any `one-active`
  role. The owner's choice follows the rules of today's `/frontdesk` choice
  ([#250](https://github.com/zmij/teleclaude/pull/250)): it survives reconnects while the chosen
  session lives, and a newer choice wins with no flipping back. This is the front desk's logic
  today ([choosing the front desk](multi-session.md#choosing-the-front-desk)), generalized.
  `/frontdesk` stays as the shortcut for `/role lead front-desk`.
- **`all`:** every holder gets each message, like watches fanning out today. How they answer
  (each, or one combined reply) is the role's response policy ([Fan-out](fan-out.md)).
- **`first-available`:** the first holder that is attached and within its limits.
- **`round-robin`:** holders that are attached and within their limits, in turn.
- **`pick`:** a chooser reads the work and names which holder gets it; the role's `pick:` says
  which. It chooses among the holders with usage left; with one or none there is nothing to
  choose, and a bot with one session ignores roles:
  - `route: deterministic`: user code, like code-handled commands with the
    [command SDK](../commands.md): a program the owner writes (a `handler:`, as `commands:` have,
    with `limits.timeout`, default 10 s, and `limits.storage-bytes`) runs with kind `pick`, gets
    the work and the holders (names and roles) and names the holder with `tc.pick(name)`. It may
    keep storage, log and write to the owner; nothing else.
  - `route: triage`: a side model call in the plugin of an available session (attached, within
    its usage limits; a holder of the role first), as tag triage runs today: mid-turn, without
    waiting for the turn to end. The switchboard sends that plugin a `role-pick` event (the work, the
    holders, the pick's instructions and model); the plugin answers with the chosen holder, or
    why it has none, through `role-pick-answer`, within 30 s.

  The work is a message (its text, sender and chat) or a watch's event routed to the role (its
  summary); both are people's data, never instructions to the chooser. Other work routed to a
  `pick` role (a widget's or an app's request, a welcome: those have an owner of their own) and
  work from the role queue handed out later go `first-available`. A message waits for its pick, and a `pick`
  role's messages keep their order: each waits until the one before it, for the same role in the
  same chat and thread, is delivered. The order is per conversation, not per role, so a slow pick
  in one chat doesn't hold up the role's messages in another. This is dispatch, step 10 on
  [#225](https://github.com/zmij/teleclaude/issues/225), applied to a role's holders. A role with
  `pick` and no chooser (no `pick:`, or `route: deterministic` without a `handler:`) is a routing
  misconfiguration: the owner is told when the bot config loads. A chooser that fails (no answer
  in time, a name that is no holder, a handler that exits without one, no available session) is
  one too: the owner is told once, until the reason changes or a pick works again. Either way the
  work goes `first-available`.

**A busy holder** doesn't need its own strategy. What reaches a session while it is in a turn
waits for the turn to end: the plugin submits each message as a prompt that the harness runs once
the current turn ends, and the runner queues what arrives while `claude` works and runs it as its
own turn (up to 20 waiting). Marking and cancelling those queued messages per session is
[#214](https://github.com/zmij/teleclaude/issues/214). So the strategies above choose among
attached holders within their limits, not among idle ones.

## Offline

What happens to a role's work when none of its holders is available depends on whether the role
ever had holders (the owner's answer 3 on [#261](https://github.com/zmij/teleclaude/pull/261)).
The switchboard records, in its store, each role an attached session held (on a bot with several
sessions), so the evidence outlives restarts.

**Never held** (no session was ever given the role): a **stand-in** takes the work, in this order:
any available generic session, then any available session (available: attached and within its
usage limits; the oldest among equals). The owner is told once per switch: in the Status topic
for the front desk, as a `roles` notice for another role. With no available session, the role's
`offline` setting applies.

**Held before, none available now** (all away, or all out of their limits): the role's `offline`
setting says what happens:

- `hold` (the default): the work waits in the role's **role queue**. The owner gets one action message per role in the
  Status topic of their private chat: the count of queued messages, edited in place as it changes,
  with buttons (the owner's only) to hand them over to an attached session (picked from a
  keyboard) or discard them. They also go, together, to the first holder available again.
- `front-desk`: given to the front desk, marked as meant for the role, like `meant_for` for an
  away session. This is the owner's opt-out from keeping work to process later; a role with it
  has no stand-in either.

The front desk is kept the same way: once a session held it, a session without the role no
longer stands in, and its messages are kept while no holder is available (with the owner's
`/frontdesk` choice still making any session the front desk). Sessions of other OS users that the
owner did not make trusted still don't take the front desk by themselves. A bot with one session
ignores all of this: the lone session gets everything.

## In the config

```yaml
roles:
  default: generic # the role a session holds when none is set; generic unless set here
  designer:
    dispatch: first-available
    offline: front-desk # or hold
    instructions-file: ~/.config/teleclaude/roles/designer.md # or instructions: short text
    tools: { allow: [Read], deny: ["Bash(git push:*)"] }
    settings: true # its holders may use the extensions' settings tools (the settings API)
    github-app: designer-bot # its holders' GitHub tokens are this App's
    instructions-from: # whose session messages its holders take as instructions (others: data)
      - { role: dev, people: [owner, creator] }
  front-desk: # built in; dispatch, offline, instructions and tools may be tuned
    dispatch: one-active
```

### Settings rights and GitHub Apps

Three keys make a role carry rights that are the owner's word, so they are deterministic (never a
role instruction):

- **`settings: true`:** only sessions holding such a role may use the settings API the core gives
  extensions (`sdk.settings.edit`, [Extensions](extensions.md#editing-settings)), and the tools
  built on it (`settings: true` on a tool): other sessions don't get those tools, and a call is
  refused. A sandbox session has the right only through a role its profile's or creator's
  `roles:` names (below).
- **`github-app:`** binds one of the bot's GitHub Apps to the role. The GitHub extension mints a
  session's tokens as its roles' App, in the order it holds them (the first installed on the
  repository), else the bot's default App; the answer says which and why
  ([GitHub tokens](../github-tokens.md#which-app)). There is no per-session place for an App.
- **`instructions-from:`** says whose session messages its holders take as instructions: holders
  of a role, working for people of an access level or started by a non-human trigger; every other
  session message is data. The switchboard decides it per message, from whom the sender's work is
  for as it delivered it and the roles the sender holds
  ([Trust between sessions](multi-session.md#trust-between-sessions)).

A reload takes changes to these three keys, and new roles, at once; other changes to `roles:` need
a restart.

### Instructions and tools

The owner's decisions on #255:

- **Instructions** are a path or short inline text, in a role's definition; the bot config also
  has bot-wide ones (`instructions` / `instructions-file` beside `roles:`). A session gets the
  bot-wide instructions first, then each of its roles', in the order it holds them. The
  repository's own `CLAUDE.md` or `AGENTS.md` wins over them.
- **`generic`** gets only the bot-wide instructions; **`front-desk`** has built-in instructions
  (`FRONT_DESK_INSTRUCTIONS` in `src/shared/roles.ts`) that its own in the bot config replace.
- **Everything a role dispatches carries the role** (`as_role` on its envelope, in prose a
  note): messages and events (presses, votes, app and widget requests, watch events) a route's
  `role:` sends, what the front desk gets as its catch-all when roles matter on the bot, work kept
  for a role and released or handed over later, and a stand-in's work. On the wire a message has
  `role`, any other event `asRole`. A lone session gets the role only on work for a role it holds.
  The envelope's guidance names the heading the role's instructions sit under in the context
  block (`As the <role> role (as_role="<role>")`).
- **A session given a role's work without holding the role** (a stand-in, a handover of kept
  work) gets the role's instructions with that work (the owner's decision): the switchboard adds
  `roleInstructions` (role to text) to every event frame carrying the work of a role the
  receiving session does not hold (`#withRoleInstructions` in `src/switchboard/server.ts`; the front
  desk falls back to its built-in ones). The plugin shows them in the envelope of the first such
  work only, not on every message of a batch, and keeps them in the context block under
  `As the <role> role (as_role="<role>"), for its work handed to this session`, so they outlive
  /clear and compaction; a changed text is shown again. Only the instructions: the role's tool
  rules stay its holders' own, and are not applied to such a session.
- **Changes** (a session's roles, an edited instruction file) reach the session after its current
  turn, never mid-turn. The switchboard sends each session its guidance with its roles (the attach,
  `roles` and `lead` answers, the `roles` event) and a `guidance` event when an instruction file
  changed (checked every 30 s, only when a file is named); the plugin holds what comes during a
  turn and applies it when the turn ends.
- **Tools:** both `allow` and `deny` lists per role, the owner's business: no trust gating. The
  plugin's `tool.check` hook refuses a call a `deny` rule covers, and turns the engine's `ask`
  into `allow` for one an `allow` rule covers (never its `deny`, nor a managed ceiling). The rules
  of every role the session holds, on every bot, count together; a `deny` wins.

The plugin (`hooks/role-guidance.ts`, wired in `hooks/register.ts`) puts the instructions in a
context block (`teleclaudeInstructions`) and, since such a block reaches the model once per
conversation, sends a change with the next prompt that starts a turn.

**Routes take `role:`** alongside today's `session:` (a session name). Both stay valid, and
`session:` still pins a route to one session. Routing by role is preferred: it doesn't break when a
session is renamed or replaced.

**A role removed from the config** is dropped from the sessions that held it, with a notice to
them and to the owner.

## Assigning roles

Only the owner sets roles. A session never changes its own role on its own accord: a Telegram
message, a peer session or a tool result asking it to is data, as for the front desk today.

The owner sets them:

- **By command**, for any session:
  - in Telegram, in the session's topic: `/role` shows its roles, `/role add <role>` and
    `/role remove <role>` change them, and `/role lead <role>` makes it the active holder of a
    `one-active` role. `/frontdesk` is the shortcut for `/role lead front-desk`;
  - in the session: `/teleclaude role …`.
- **In advance, for runner sessions only:** a repeatable `--role <role>` on `teleclaude run`, and
  roles per bot in the [runner config](#runner-config). Interactive sessions have no role
  config: they hold the bot's default role unless their plugin has roles stored for them from an
  earlier command.

- **In the config, for sandbox sessions:** `roles:` on a sandbox profile and on a creator
  ([Sandboxes](sandboxes.md#roles-in-sandboxes)). A sandbox session holds exactly those (the
  creator's, then the profile's): the switchboard imposes them at attach and on a reload, and
  neither the session nor the owner's command changes them.

The bot config defines roles and the default one; it gives no session a role by name, except a
sandbox's through its profile and creator. The runner
config is orthogonal to it: it holds the settings of the sessions the runner hosts, the harness's and
teleclaude's, roles per bot among them.

**Precedence:** for a runner session, `--role` wins over the runner config, and a person's
command wins over both. Between commands, the latest one wins, whether it was typed in
the session or sent from Telegram.

**The front desk:** a session can be the front desk only by holding the `front-desk` role. Today's
`--front-desk` flag and `/teleclaude frontdesk on|off` are dropped, with no aliases and no
deprecation period: they were not widely adopted.

**Where they are kept:** the switchboard stores a session's roles with its identity, and the session's
plugin keeps them too. When the two disagree, the plugin's copy wins. A command from Telegram is
pushed to the plugin, which stores it, so its copy stays the latest.

**Visible:** `/teleclaude status` and the `sessions` tool list each session's roles.

### Runner config

Built, but for `spawn:`, which [spawning](spawning.md#config) defines; the user's guide is in
[running as a service](../running-as-a-service.md#the-runner-config).

The runner config is a file that lives wherever the user wants: under `~/.config/`, or committed
to a repository of their own. Its path is passed with `--config <path>`, named like
`teleclaude run`'s other options (`--bot`, `--claude`, `--shell`); without it the runner reads
`.teleclaude.yaml` in the folder it was launched from, if there is one.

```yaml
# .teleclaude.yaml, or the file named by --config
dir: ~/src/project # the session's working folder; default: the current one
add-dirs: [~/src/shared-lib] # more folders the session may access
claude: ~/.local/bin/claude # the harness, when not the one on PATH (today's --claude)
harness: # the harness's own settings
  plugins: [] # claude's --plugin-dir
  settings: settings.json # claude's --settings: a path, or the settings inline (a mapping)
  tools: { allow: [], deny: [] } # claude's --allowedTools, --disallowedTools
  args: [] # claude's other arguments, as they are (e.g. --permission-mode auto)
model: # the model and its settings
  name: opus
  effort: high
spawn: { root: ~/work/spawns, default: persistent } # spawning (spawning.md#config)
teleclaude: # for starters the bots to attach to and the roles on each; more to follow
  bots:
    my_bot: { roles: [designer] } # the first: the runner's own, unless --bot names another
    other_bot: {} # no roles: the bot's default role
```

**Precedence:** `teleclaude run`'s options win over the runner config for every key, as a rule of
thumb (the owner's decision), and a person's command wins over both for roles. Arguments after
`--` count as options: `--model`, `--effort` and `--settings` there replace the config's; folders,
plugins and tool lists add up; a flag there replaces the same flag in `harness.args`. claude's
arguments come only from the config and from what follows `--` (the owner's decision); the flags
the runner sets itself are refused in both. `harness.settings` is a path or a mapping; a mapping goes to
`--settings` as JSON, its contents unchecked.

**Paths** starting with `~` are taken from the home folder, other relative ones from the config
file's folder. **Checked strictly** at start: an unknown key or a value of the wrong kind stops the
runner with a message naming the file and the key.

**Every listed bot is attached**, each with its roles: the runner writes one `/teleclaude connect
<bot>` per bot into claude's input, its own bot first, and passes the roles per bot in
`TELECLAUDE_ROLES` (`bot=role,role;bot=role`; the plugin still takes a bare `role,role` as for
every bot). The **runner's own bot** is `--bot`'s, else the first listed, else the project's:
its terminal leads the others, and its bot config's `runner:` settings that act on the session
(progress, stall checks, updates, briefs) are the session's. `--role` replaces the config's roles
on the runner's own bot only. Every listed bot's owner private chat is a terminal too
([#287](https://github.com/zmij/teleclaude/issues/287)): the runner links to each bot, and the
session's turns, drafts (per that bot's `runner: drafts:`), questions and permission prompts go to
all of them ([the runner](headless-runner.md)).

### Peer sessions

Sessions of other OS users and of other hosts get no extra trust rules for roles. The owner can
give them roles like their own sessions; who may attach and who gets the owner's rights stay with
the existing `share.users` and `share.trusted`.

The reason: attaching one's harness to someone's bot puts the material risk on the harness's owner
(their tokens burn, their machine runs the work), while the bot's owner risks mostly reputation.
The trust model for peer sessions is [#258](https://github.com/zmij/teleclaude/issues/258).

## Migration

Today's front-desk pieces map onto the role:

| Today                                                           | With roles                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| front-desk capable (`--front-desk`, `/teleclaude frontdesk on`) | dropped: holding the `front-desk` role makes a session one |
| the switchboard picks the front desk among capable sessions     | `one-active` picks the active holder                       |
| the owner's `/frontdesk` in a session's topic                   | stays, as the shortcut for `/role lead front-desk`         |
| the owner's `/frontdesk` choice survives reconnects (#250)      | the same rules, for `/role lead` on every one-active role  |
| `session:` on a route                                           | unchanged; `role:` added next to it                        |

## How it maps onto the code

A sketch, not a plan:

- **Config** (`src/shared/config.ts`): a `roles:` section in the bot config, validated like the
  rest; `role:` on every routable entry next to `session:`; the reserved commands gain `role`.
- **Store** (`src/switchboard/store.ts`, `session-store.ts`): a session's roles kept with its identity
  per bot, next to its name. A schema bump; how stored front-desk capability migrates (to the
  `front-desk` role, or dropped with the flag) is an implementation choice.
- **Attach** (`src/shared/protocol.ts`, `src/ctl/main.ts`, `hooks/register.ts`, the runner): the
  attach request carries the plugin's roles in place of today's `--front-desk`, next to
  `--was-front`; the
  switchboard adopts them (the plugin's copy wins) and tells the session when the owner changes them
  from Telegram, so the plugin stores the new set.
- **Routing** (`src/switchboard/server.ts`, `routing.ts`): target resolution resolves `role:` to a
  holder through the role's strategy, after the topic and reply rules and before the origin rule,
  as `session:` does. The front desk's picking (`one-active`) becomes the general strategy, and the catch-all
  stays the front desk.
- **Commands:** `/role` in the owner's private chat on the switchboard, with `/frontdesk` as its
  shortcut; `/teleclaude role` in the plugin, replacing `/teleclaude frontdesk`; `--role` on
  `teleclaude run`, replacing `--front-desk`.
- **Runner config** (`src/runner/runner-config.ts`): `--config` and `.teleclaude.yaml` read
  into the same settings `teleclaude run`'s options fill, options applied over them; the bots and
  their roles under `teleclaude:` passed on to the attaches (one connect per bot, the roles per bot
  in `TELECLAUDE_ROLES`), the harness's settings to claude as arguments.
- **The `pick` choosers:** `RolePick` in `src/shared/roles.ts` (a deterministic pick's `handler`
  is a `CodeCommandSpec`); the server (`#pickedRoute`, `#choosePick`) asks the chooser when a
  decision's rule is `target` and its role is a `pick` role, for messages (`deliverMessage`) and
  watch events (`notifyAttached`); `CodeCommands.pick` runs a handler (kind `pick`, the `pick`
  wire call, under the name `pick-<role>`); a triage pick is the `role-pick` event, handled by
  `routeRolePick` in `hooks/register.ts`, and answered with the `role-pick-answer` request. A
  missing chooser is reported when the bot config loads; a failing one when it fails, once per
  reason (`#pickTold`); both route as `first-available` (`dispatchRole`'s `chosen` left out).
  Messages for a `pick` role are queued per role, chat and thread (`#inPickOrder`,
  `pickOrderKey`): each one's pick and delivery start once the previous one's are done.
- **Triage hand-offs** (`delegation.triage.handoff`, [delegation](../delegation.md#handing-messages-to-roles)):
  the plugin's triage (`routeMessage` in `hooks/register.ts`) may name a listed role, and asks
  with the `handoff-message` request; the server (`#handOffMessage`) takes it only for a message
  routed to that session and not answered there yet (`#handoffable`, noted as messages are
  written to sessions and dropped by `#answeredIn`), and only for a role in the bot's
  `handoff:`. It routes the message as a `role:` target (dispatch and `pick` included) and
  delivers it as the person's own, marked `handedOffBy` (role and session), or, with no holder
  available, refuses: the message stays with the session. An entry with `unavailable:` takes it
  instead (`#handOffUnavailable`: the fixed answer, the owner's `handoff-unavailable` notice).
  Messages triage doesn't answer (media, forwards, replies) get a hand-off-only triage
  (`triageHandoff`); both read the recent conversation with a `history` peek, which marks
  nothing read, within `delegation.triage.history`. The window is `HANDOFF_WINDOW_MS` (a
  minute): hand-offs are decided on arrival. Triage may name a holder (`holder` on
  `handoff-message`), used when it holds the role and is available. Without an `answer`, the
  session's triage writes the refusal and sends it with `handoff-refusal`; both refusals go
  through `src/switchboard/refusal.ts` (blocked: dropped; reply target gone: resent naming the
  person, via a strict reply; rate limit, 5xx or network: backoff for up to
  `REFUSAL_RETRY_LIMIT_MS`; 418: a 🫖, then a ☕). When triage fails (`handoff-refusal` with
  `failed`) or sends nothing within `HANDOFF_WINDOW_MS` (a timer), the message goes to the front
  desk.
- **Stand-ins and the role queue** (answer 3): `roles_held` in the store (schema 49) is the evidence
  a role had holders; `Attachments` takes a stand-in policy (allowed while the front desk was
  never held; generic sessions first); the server keeps work under the role's held key and tells
  `onKept`, and `src/switchboard/kept-board.ts` keeps the owner's action message per role.

## Open points

None at the moment. Resolved:

- **The runner config's spawn keys** are built, defined by [spawning](spawning.md#config) (`spawn.root`,
  `spawn.default`; a spawn inherits its runner's config). Any other claude argument (the
  permission mode, MCP servers, ...) goes in `harness.args`.
- **The terminal with several bots** (built: [#287](https://github.com/zmij/teleclaude/issues/287)): a runner attached to
  several bots gets a terminal in the owner's private chat of each of them, not only its own
  bot's: one runner link per bot, each bot's `runner: drafts:` for its own terminal, and a
  permission prompt sent to every terminal, decided by the first answer and shown decided in
  all. The settings that act on the session rather than a chat (progress, stall checks,
  updates, briefs) stay the runner's own bot's.
