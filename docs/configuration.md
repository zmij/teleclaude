# Configuration reference

Every setting teleclaude reads, by topic. The [README](../README.md) has the quick start; the
guides in this folder explain each feature in depth. Commands are listed in the
[command reference](command-reference.md); how routing settings combine is in
[Routing](routing.md).

- [The config file](#the-config-file)
- [Bots](#bots): names, the test server, projects, settings files, managed bots, shared bots
- [Messages and storage](#messages-and-storage)
- [Sessions](#sessions): topics, offline sessions, drafts, the status board, the runner, the
  permission relay
- [The switchboard](#the-switchboard): how it starts, sharing it with other OS users, alerts, telemetry
- [People without access](#people-without-access)
- [Target sessions](#target-sessions): `session:`, the session a route goes to; `dms:`; handing
  a session queue over
- [Groups](#groups): welcome messages, boosts, the guard
- [Watches, webhooks and Mini Apps](#watches-webhooks-and-mini-apps)
- [Inline mode](#inline-mode)
- [Peer bots, tags and widgets](#peer-bots-tags-and-widgets)
- [Telegram commands](#telegram-commands)
- [Scheduled jobs](#scheduled-jobs): programs run by the clock
- [Delegation](#delegation)
- [Voice transcription](#voice-transcription)
- [Plugin options](#plugin-options)
- [Claude Code's commands in the menu](#claude-codes-commands-in-the-menu): the `/h_` entries a
  runner session offers, `commands:`
- [Credential custody](#credential-custody): plans for runner sessions, `custody.yaml`
- [The envoy](#the-envoy): a Telegram user login for your bots, `envoy.yaml`, a bot's `envoy:`

## The config file

Three words name where settings live (see the [glossary](glossary.md)): the **central config** is
the file below, the **bot config** is one bot's section of it plus its settings file, and the
**runner config** is a runner session's own settings: a file of its own and `teleclaude run`'s
options ([the runner config](running-as-a-service.md#the-runner-config)). A runner config has an
`extensions:` key of its own, for the extensions' runner parts (the GitHub extension's worktrees
for spawned sessions: [runner extensions](running-as-a-service.md#runner-extensions)); it is not
the bot config's `extensions:`, and neither reads the other.

teleclaude reads `~/.config/teleclaude/config.yaml` (or `$XDG_CONFIG_HOME/teleclaude/config.yaml`,
or the path in `$TELECLAUDE_CONFIG`). It must be readable by you alone; teleclaude refuses to start
otherwise. Unknown keys (in the config, a bot's settings file, `managed-bots.yaml` and the project
file's frontmatter) are ignored with a warning, so a config written for a newer teleclaude still
works on an older one. The warning names the key, and a likely one for a typo; it shows in
`/teleclaude status`, `/teleclaude doctor` and the switchboard's log. A bad value for a known key is
still an error.

An error in one bot's own section sets only that bot aside: the other bots load and run, their
switchboards note it in their log and `/teleclaude status`, `/teleclaude doctor` and
`/teleclaude bots` name it, and using the bot itself fails with its error. An error in the shared,
top-level keys (or in a check across bots, such as two bots' webhook listeners) still refuses the
whole file, and so does a file whose every bot is invalid.

The examples below show each key in place: per-bot keys under `telegram:` and the bot's name,
top-level keys at the top of the file.

## Bots

```yaml
telegram: # one entry per bot; the name: letters, digits, _ and -
  my_bot:
    api-key: "123456789:AA..." # required: the bot token (a tenant's key for a tenant; see "A tenant of a router" below)
    owner-id: 123456789 # your numeric Telegram user ID; left out: setup mode (tells people their id)
    settings: ~/src/bot-settings/my_bot.yaml # optional: the bot's other settings in a file of their own (e.g. in a git repository); no api-key there; see "Settings files" below
```

- **Bot names:** a production bot is named as in its section (`my_bot`); a test-server bot is
  `test:my_bot` everywhere (commands, tools, `projects`, `default-bot`, `TELECLAUDE_BOT`). A plain
  name always means production.
- **Setup mode:** a bot without `owner-id` only answers private messages with the sender's own id;
  sessions can't attach until you set `owner-id` and restart its switchboard.
- Each bot gets its own switchboard, so several bots can run side by side.

### Test-server bots, projects and the default bot

```yaml
telegram-test: # optional: bots on Telegram's test server, named test:<name>; see docs/test-server.md
  my_bot: { api-key: "…", owner-id: 987654 } # may share a name with a production bot

projects: # optional: which bot a project uses (a folder covers everything below it)
  ~/src/side-project: my_bot
  ~/src/experiments: test:my_bot

default-bot: my_bot # optional: the bot for projects not listed (not needed with one bot)
```

- **Which bot a session uses:** the `TELECLAUDE_BOT` environment variable, then the most specific
  entry under `projects`, then `default-bot`, then the only bot when just one is configured.

### Settings files

- **Settings files:** `settings:` points a bot to a YAML file with any of the bot's keys except
  `api-key`, `webhooks`, `extensions.github` and `telegram.api-root` (and `settings`), so they can live in a git repository while the token stays in
  `config.yaml`. A relative `settings:` path resolves against `config.yaml`'s folder, and relative
  paths inside the file (`delegate.instructions`, a tag's `instructions-file`, a command's
  `photo` and `handler.dir`, `transcribe.venv`) against the settings file's own folder. A key may be set in
  `config.yaml` or in the settings file, not both; `extensions` is the exception, split per
  extension: one extension's section in `config.yaml` (the github extension, with its keys), another's
  (such as `knowledge`) in the settings file, but not the same extension in both. The file needs no `chmod 600`, as it holds no
  secrets; it is read when the switchboard starts, so restart the switchboard after changing it. See
  [Delegating](delegation.md#keeping-settings-in-a-repository).

### Saving runtime settings

Some of a bot's settings can be changed while it runs, by a tool or a Telegram command; the
change is kept in the bot's store and wins over the config, so a restart keeps it. They are:

| Setting                      | Changed by                                                                 | Kept in the store's |
| ---------------------------- | -------------------------------------------------------------------------- | ------------------- |
| `watch: all:` (group watch)  | the `all_watch` tool                                                       | `all_watches`       |
| `budget-alert`               | `/budget_alert on\|off`                                                    | `bot_settings`      |
| `secretary: chats:`          | `/secretary route\|reply <chat>`, the `secretary` tool's `set`             | `bot_settings`      |
| `secretary: default:`        | `/secretary route\|reply *`, the `secretary` tool's `set` with `chat: "*"` | `bot_settings`      |
| `secretary: exclude: chats:` | a chat's [Manage bot](secretary.md#manage-bot) card (Excluded)             | `bot_settings`      |

A change that matches the config is dropped at once, so the config decides again. What a session
sets for itself and sends again when it attaches (watched hashtags and topics, delegation, widget
handlers) is the session's, not the bot's, and stays out of this.

`/settings` in your private chat with the bot (or `teleclaude settings --bot=<bot>` in a
terminal) lists the runtime settings next to what the config says. `/settings save` (or
`teleclaude settings save --bot=<bot>`) shows the same and asks: on your Save (`--yes`, or `y` at
the terminal's question), the switchboard writes them into the bot's section of `config.yaml`, or
into its settings file for a key kept there, keeping the files' comments and layout: only the lines
of the keys it sets change, the rest stays as you wrote it (as for every write of teleclaude's to
`config.yaml`, a settings file or `envoy.yaml`: `/plans`, `/envoy`, an account's rename). It writes a
backup first (`config.yaml.bak-<time>`, readable by you only), reads the file back, and puts the
backup back when it doesn't load or doesn't say what was saved. Then it drops the runtime
settings from the store and takes the written values as the config in force: the config alone
decides, and nothing changes in what the bot does. Only the config of the OS user the switchboard
runs as is written; sessions of other OS users can't ask for it unless they are trusted
(`share.trusted`). A bot from `managed-bots.yaml` has no section to write to; move its entry into
`config.yaml` first. When the runtime settings change between the list and your Save, nothing is
written: look again.

### Managed bots

- **Managed bots:** bots the owner created through a manager bot are written by teleclaude to
  `managed-bots.yaml` next to `config.yaml` (also readable by you only), with `api-key`, `owner-id`
  and `managed-by` per bot, in the same `telegram` / `telegram-test` sections. They work like bots
  in `config.yaml`; a bot of the same name in `config.yaml` wins. To change one's settings beyond
  that, move its entry into `config.yaml`. See [Managed bots](managed-bots.md).

### Shared bots and sessions over SSH

A bot entry with `remote:` names a switchboard that isn't yours to run.

- **A shared bot**, whose switchboard another OS user runs, has only `remote:` (and optionally `runner:`) in
  your config, no `api-key`: `my_bot: { remote: { socket: /srv/teleclaude/my_bot.sock } }`.
  `teleclaude join my_bot --socket <path>` writes it (into a config that exists, with a backup); instead of a config, `TELECLAUDE_SOCKET` with
  `TELECLAUDE_BOT` name one. See [Sharing a switchboard](multi-user-and-hosts.md).
- **A bot whose switchboard runs on another host** names it for ssh instead of a socket, and its
  sessions are **sessions over SSH**, dialling in through the relay:
  `my_bot: { remote: { ssh: you@your-host } }`. `ssh` is ssh's destination (`[user@]host`, or a
  `Host` alias from `~/.ssh/config`); `command` is how to run teleclaude there (default
  `~/.local/bin/teleclaude`, what `/teleclaude install-cli` writes), to which `relay <bot>` is
  added. `socket` and `ssh` don't go together. `teleclaude join my_bot --ssh you@your-host
  [--command <path>]` writes it. See [Other hosts](multi-user-and-hosts.md#other-hosts).

## Messages and storage

```yaml
telegram:
  my_bot:
    retention: 2w # optional: overrides the top-level retention for this bot
    stale-after: 30m # optional: overrides the top-level stale-after for this bot
    confirm: never # optional: overrides the top-level confirm for this bot
    pinned-retention: forever # optional: how long pinned messages are kept (a duration or forever); default forever
    usage-retention: 1y # optional: how long daily token roll-ups are kept (a duration or forever); default 1y; see docs/metering.md
    pins-from: allowed # optional: whose pins count: owner, allowed (people with access) or anyone; default allowed
    keep-reaction: off # optional: a reaction emoji (or true for ✍) that keeps a message for ever; default off
    quiet-notices: true # optional: attached/detached/disconnected/restarting/offline notes without a sound; default true
    deliver-edits: false # optional: pass people's edits of their messages on to the session: true, or { debounce: 30s, model: haiku }; default false; see docs/messages.md#edited-messages
```

```yaml
retention: 1w # optional: how long messages are kept: h, d, w, m (months) or y; default 1w

stale-after: 10m # optional: older messages arriving (a backlog) are kept, not acted on: s, m, h; 0 or off; default 10m
confirm: destructive # optional: admin actions that wait for your OK in Telegram: destructive (default), always, never; see docs/admin.md
```

- **Storage:** one SQLite database per bot, `~/.local/share/teleclaude/<bot>.sqlite` (or under
  `$XDG_DATA_HOME`), readable by you only: messages (received and sent), the messages between
  sessions, reactions, poll votes, transcripts, and the access you granted. Everything but access is deleted after `retention`,
  except messages kept longer or pinned ([keeping messages and pins](messages.md#keeping-messages-and-pins)).

## Sessions

```yaml
telegram:
  my_bot:
    dm-topics: true # optional: in private chats with topics, a General topic for everyone with DM access and a Status topic for you (the status board's home); default true; `false` turns it off, and `{ status: false }` keeps General but no Status topic (the board and notices go to General); see docs/messages.md#topics
    offline: hold # optional: with several sessions attached, what happens to a message for a session that is away: hold (keep it until it attaches again) or front-desk (give it to the front desk, marked); a session's /teleclaude offline wins; presses and votes are always held; default hold
    stream-drafts: false # optional: show the session's working text as a live draft in the private chat it answers; default false; see docs/messages.md#live-drafts
    status-message: true # optional: one status board in your chat, a message edited in place, instead of a message per lifecycle event; false, or { pin, disconnected-after }; pinned by default (pin: false to leave it unpinned); default true; see docs/messages.md#the-status-board
    runner: {
        progress: line,
        progress-interval: 15s,
        typing: true,
        drafts: true,
        updates: true,
        brief: false,
        stall: { model: 2m, tool: 10m },
      } # optional: for sessions under teleclaude run, how much tool activity your chat shows (none, line, throttled, summary or each; default line; `/progress` in a session's topic switches it until the runner restarts), how often a throttled progress line is edited at most (progress-interval; default 15s), whether the chat shows "typing…" while a turn runs (typing; default true), whether answers stream as drafts with a Stop button (default true), whether the runner restarts itself on a newly installed plugin version between turns (updates; default true; a runner installed on its own also takes manual, ask or auto for how new releases come, see docs/running-as-a-service.md), whether each session's /recap comes to its topic when it goes idle after work (brief; default false; `/brief on|off` in a session's topic wins for that session), and when it tells you a turn may be stuck, with buttons to kill the command or stop the turn (stall: model, tool, quick, background; false turns it off; `tool` also watches the session's image calls, docs/images.md#when-a-call-hangs); a runner attached to several bots takes each bot's drafts for that bot's chat, and the rest from its own bot; see docs/running-as-a-service.md#the-teleclaude-runner
    permission-relay: false # optional: put the session's permission prompts to you in Telegram too; default false; see docs/permission-relay.md
    permission-relay-timeout: 10m # optional: how long such a prompt waits for you in Telegram: s, m, h; default 10m
    budget-alert: false # optional: tell you when a session's usage window reaches warning and critical; /budget_alert wins over it until /settings save writes it here; default false; see docs/routing.md#session-facts
    facts: { every: 5m, dir-size-every: 30m, dir-size-budget: 1m, budget-every: 15m } # optional: how often each session measures its periodic facts (the load and the free disk: every; the size of its directory: dir-size-every; its account's subscription budget, read from its CLI once per account and machine: budget-every) and how long one count of the directory may take before it stops at a lower bound (dir-size-budget): s, m, h; the defaults shown; also for shared bots and sessions over SSH; see docs/routing.md#session-facts
```

### Roles

What each session is for on the bot ([Routing: roles](routing.md#roles),
[design](design/roles.md)). Roles are defined here; you give them to sessions with `/role` in a
session's topic, `/teleclaude role` in the session, or `teleclaude run --role`.

```yaml
telegram:
  my_bot:
    instructions: Answer in English. # optional: what every session on the bot is told, roles or none (instructions-file: a path instead; not both)
    roles: # optional
      default: generic # the role a session holds when none is set: generic (no role) or a role defined here; default generic
      designer: # a role's name: lowercase letters, digits and dashes, starting with a letter
        dispatch: first-available # required: how a message for the role picks among its holders: one-active, all, first-available, round-robin or pick
        offline: front-desk # optional: when no holder is online: hold, or front-desk
        instructions-file: ~/.config/teleclaude/roles/designer.md # optional: what its holders are told to do as this role (instructions: short text instead; not both)
        tools: # optional: its holders' tool rules, in Claude Code's permission rule syntax
          allow: [Read, "Bash(git status:*)"] # called without asking (where the session would ask)
          deny: [WebFetch, "Bash(git push:*)"] # never called
        require: os=darwin # optional: what its holders must have: conditions on their facts and capabilities (a holder without them: you are told)
        prefer: [capability=xcode, "mode=headless|interactive"] # optional: what they should have (shown in status, not told)
        settings: true # optional: its holders may edit the bot's settings through the extensions' settings tools (github_app_bind and so on); default false
        github-app: designer-bot # optional: one of extensions.github.apps: its holders' GitHub tokens are this App's
      artist:
        dispatch: first-available
        instructions-from: # optional: whose session messages its holders take as instructions (all others are data)
          - { role: designer, people: [owner, creator] } # holders of designer, working for the owner or a creator
          - { role: front-desk } # holders of the front desk, working for any person
          - { role: designer, people: [owner], triggered-by: [github-webhook] } # the owner, and GitHub webhook deliveries (triggers only when listed)
      critic:
        dispatch: all
        response: collect # optional: how its holders answer what reaches all of them (its all dispatch, @all:critic, a multicast to it): each (every holder answers), collect (one combined reply) or one (the holder that claims it answers); default each
      oncall:
        dispatch: all
        response: one
        claim-expiry: 10m # response: one only, optional: a claim not answered in this time (90s, 10m, 1h) is released for another holder; unset: it holds until its holder answers
      reviewer:
        dispatch: pick
        pick: # dispatch: pick only: where the holder is chosen: deterministic (a program you write) or triage (a model: instructions, and model, as a triage route)
          route: deterministic
          handler: { type: code, dir: ~/bots/pick-reviewer, run: pick.mjs } # as a code command's (docs/commands.md#choosing-a-roles-holder)
          limits: { timeout: 5s } # optional: timeout (default 10s)
      triager:
        dispatch: pick
        pick: { route: triage, instructions: "Bugs go to the session holding coder.", model: haiku }
      front-desk: # built in, always defined; dispatch (default one-active), offline, instructions (built-in ones unless set) and tools may be tuned
        dispatch: one-active
```

Holding `front-desk` makes a session eligible for the front desk; any role can be named by a
route's `role:` ([target sessions](#target-sessions)), and its `dispatch` picks the holder that
gets the work. `offline` says what happens when no holder is attached: `hold` keeps it for the
role until one attaches, `front-desk` gives it to the front desk, marked; unset, the bot's
`offline:` applies. A `pick` role says where its holder is chosen with `pick: { route: ... }`:
`deterministic` (a program you write, a `handler:` run as a
[code command's](commands.md#choosing-a-roles-holder) is) or `triage` (a model with
`instructions` and an optional `model`, as a triage route, run in an available session's plugin).
Without `pick:`, or with `deterministic` and no `handler:`, you are told when the switchboard starts,
and it routes as `first-available`; a chooser that fails tells you once and routes the same way.

`response:` says how a role's holders answer what reaches all of them: a message its `all`
dispatch gives every holder, your `@all:<role>` naming it alone, and a multicast to it alone.
`each` (the default): every holder answers on its own. `collect`: the switchboard keeps their answers
and posts one combined reply where the message came from (for a multicast, the sender gets one
message, by the multicast's deadline: five minutes unless its sender gives one), each answer
under its session's name, with a last line counting who answered
([Routing: collected answers](routing.md#collected-answers)). `one`: the holders coordinate
through a claim, and only the holder that claims it first answers; the others are told who
claimed it, and their answers are refused. `claim-expiry:` (`90s`, `10m`, `1h`; `one` only) releases
a claim whose holder has not answered in that time, for another holder to claim; unset, a claim
holds until its holder answers ([Routing: one holder answers](routing.md#one-holder-answers)).

`require:` and `prefer:` say what a role's holders must, or should, have: conditions on their
[facts](routing.md#session-facts) and capabilities, `key=value` with `key` one of `os`, `arch`,
`harness` (its name, `claude-code`, or with its version), `mode`, `service`, `model` and
`capability`; alternatives separated by `|` (`os=linux|darwin`), several conditions in a list or
separated by commas (all of them count). The switchboard checks each holder whenever its roles, facts
or model change, without a model. One that doesn't meet a `require:` is a warning to you in
Telegram, once per session, role and condition, kept in the bot's store so a switchboard restart
doesn't repeat it: you are told again only when something changes (it met the condition in
between, the `require:` changed, or its facts leave another condition unmet). An unmet `prefer:`
is never sent to Telegram. Both show as a `⚠` line under the session in `sessions` and
`/teleclaude status`. Who gets the role's work doesn't change: give the role to another session, or change the
conditions.
A route names a session or a role, never both. The details are in
[Routing: roles](routing.md#roles). A role you remove from here is dropped from the sessions
holding it, and they and you are told when they attach; a route naming a role this section does
not define makes the bot's config invalid.

**Trust between sessions.** A message from another session (`session_send`) is data to its
recipient, unless one of the recipient's roles takes it as instructions: `instructions-from` lists
`{ role, people, triggered-by }` entries
([design](design/multi-session.md#trust-between-sessions)). The switchboard stamps each session
message with whom the sender's current work is for (its attribution: the person whose message,
press or request started it, with their access to the bot, or the non-human trigger that did) and
the roles the sender holds, from what it delivered, never from what the sender says. An entry
matches when the sender holds `role` (`generic`: a sender with no role) and the attribution
matches: a person whose access is in `people` (`owner`, `creator`, `dm`, `group`, `stranger`;
someone with DM and group access matches `dm` and `group`), any person when the entry has no
`people` (with `triggered-by` or not), or a trigger whose kind is in `triggered-by`: `github-webhook`,
`github-poll`, `event-source`, `watch-backlog`, `poll-closed`, `peer-bot` or `telegram-event`. A
non-human trigger matches only an entry that lists it, and work nothing delivered started
(`unknown`) matches nothing. A spawned session starts out working for whom its spawn is for: the
asking session's current work, or the owner for `/spawn` and the spawn form. The recipient is told the attribution, the sender's roles and how it
takes the message; as instructions, it follows the message as that person's request, within its
role's instructions. Roles, access levels and trigger kinds are checked when the config loads, and
an unknown key in an entry is always an error. This is the only gate between sessions: nothing
else adds or removes trust.

**Settings and GitHub Apps.** `settings: true` lets the sessions holding the role edit the bot's
settings through the tools extensions build on the core's settings API (the GitHub extension's
`github_app_bind`, `github_app_unbind`, `github_repos` and `github_app_bindings`): each edit is
written to the file that holds the key (`config.yaml` or the bot's settings file), comments kept,
a backup first, checked by the config's parser before anything is written, then the config is
reloaded. Sessions without such a role don't get those tools. There is no confirmation from you
yet: giving a role `settings: true` is your word. `github-app:` binds one of the bot's GitHub Apps
to the role: `github_token`, `teleclaude git-credential` and `teleclaude github-token` give its
holders that App's tokens, the first of their roles' Apps installed on the repository, else the
bot's default App ([GitHub tokens](github-tokens.md#which-app)). A reload takes changes to
`settings`, `github-app` and `instructions-from`, and added roles, at once; other changes to roles
need a restart.

**Instructions and tools** ([#255](https://github.com/zmij/teleclaude/issues/255)). A session on
the bot is told the bot-wide `instructions` (a key of the bot, beside `roles:`), then each of its
roles' `instructions`, in the order it holds them; a `generic` session gets only the bot-wide
ones, and `front-desk` has built-in instructions unless you give it your own. Each is short text
(`instructions`) or a file (`instructions-file`: absolute or `~/` in this file, relative to a
settings file's folder there), never both; a file must be readable when the switchboard starts, and
is read again each time it is sent. The repository's own `CLAUDE.md` or `AGENTS.md` wins where
they disagree. Whatever a role routes to a session (messages, events, watch events, work from the role's queue
released later, the front desk's catch-all) says so (`as_role` on its envelope), and points at the
heading its instructions are under. A session that gets a role's work without holding the role (a
stand-in, or work you handed over to it) gets the role's instructions with it, once, and keeps
them; not the role's `tools:` rules, which apply only to its holders.
When you change a session's roles, or edit an instruction file (the switchboard looks every 30
seconds), the session gets the new instructions once its current turn ends, never in the middle
of one. `tools:` rules use Claude Code's permission rule syntax (`Read`, `mcp__teleclaude__*`,
`Bash(git push:*)`, `Edit(/src/*)`): a `deny` rule refuses the call; an `allow` rule lets it run
where the session would ask (it never overrides a refusal by the session's own settings or
managed policy). The rules of all the roles a session holds count together, on every bot it is
attached to, and a `deny` wins over an `allow`. A shell command line is split on `&&`, `||`, `;`,
`|` and newlines: one denied part refuses it, and an allow covers it only when every part matches.

## The switchboard

```yaml
telegram:
  my_bot:
    switchboard: { scope: true } # optional: overrides the top-level switchboard section for this bot
    share: { socket: /srv/teleclaude/my_bot.sock, group: teleclaude, users: [alice] } # optional: let sessions of other OS users on this host use this bot's switchboard, through a socket in a folder of the group's (users: only these, besides you); off by default; set up with teleclaude share my_bot; see docs/multi-user-and-hosts.md
```

- `share.users` (optional): only these users' sessions get in, besides yours. Each entry is
  `user` (that user from any host, here or via ssh), `user@host` (from that host only), or a
  pattern with `*` in either part: `alice@*` (alice from anywhere), `*@laptop` (anyone on
  laptop), `*` (anyone). Host names ignore case. A local session is matched as `user@<this
  host>`; a session on another host as the user and host it names when it dials in. For those,
  only the name it gives is checked: the account its ssh logs into here (the relay's) needs no
  entry of its own.
- `share.trusted` (optional): OS users whose sessions get your rights: owner-level requests
  (restart, logs, access, bots, group and topic administration, welcome posts, guard decisions,
  inline mode) and the front desk by themselves, like your own sessions. `trusted: [alice]`
  names them, in the same forms as `users:` (`dave@laptop`, `*@lab`; an entry without `*` must be
  let in by `users:` when it is set); `trusted: "*"` (or `["*"]`) trusts
  everyone the share lets in, and can't be mixed with names. Files are the same for every
  other user, trusted or not: the switchboard runs as you, so it opens a path only when that user could
  read it by its mode bits (see docs/multi-user-and-hosts.md), and downloads come back as contents. Without
  it, other users' sessions never take the front desk by themselves; your `/frontdesk` gives it.
  `teleclaude share my_bot --trusted alice` (or `--trusted='*'`) prints the line.

```yaml
switchboard: # optional: how the switchboard process starts, see docs/troubleshooting.md
  scope: true # Linux with systemd: its own transient scope, so service restarts don't stop it; false: start it directly
```

Once started, a switchboard stays up whether or not a session is attached; it stops only when
asked to restart, when a session on a newer build replaces it, or when it is stopped. To have it
started at boot or login, with no session, run it as a service: [A bot without
sessions](running-as-a-service.md#a-bot-without-sessions). A service's switchboard ignores
`scope`: it runs in its service.

### Alerts

```yaml
telegram:
  my_bot:
    alerts: # optional: tell you in Telegram when the switchboard is in trouble; false turns every alert off; see docs/observability.md#alerts
      cooldown: 30m # optional: at most one alert of a kind this often: s, m, h; default 30m
      polling: true # optional: polling stopped (conflict, refused token, error); default true
      telegram-errors: true # optional: 10 or more Bot API errors in 5 minutes; default true
      transcription: true # optional: installing voice transcription failed; default true
      store: true # optional: the message store does not answer; default true
      via: other_bot # optional: another of your bots that tells you when Telegram's flood control mutes this one for longer than cooldown
```

### Telemetry

```yaml
telemetry: # optional: the switchboard's OpenTelemetry files (never sent anywhere), see docs/observability.md
  dir: ~/.local/state/teleclaude/otel # default (macOS: ~/Library/Logs/teleclaude/otel)
  log-level: info # debug | info | warn | error (or TELECLAUDE_LOG_LEVEL); detail, not content
  include-names: false # log people's display names (usernames and group names are always logged)
  include-user-ids: false # people's Telegram ids (and chats, topics) on token metrics and spans (docs/metering.md)
  log-max-size: 5MiB # rotate past this size
  log-files: 3 # rotated files kept besides the current one (logs, metrics, traces)
  metrics: true # write <bot>.metrics.jsonl; false turns the file off
  metrics-interval: 30s # how often a metrics snapshot is written (5s to 60min)
  traces: false # write spans to <bot>.traces.jsonl (and its runners' and the custodian's files)
```

### Reloading the config

`/teleclaude reload` (the owner's sessions only) reads `config.yaml` and the bot's settings file
again, through the same parser and checks as at startup. A config that doesn't parse is refused
with the reason, and the switchboard keeps the one it has. Otherwise what can change live is
applied, and the answer says which keys were applied and which still need a restart
(`/teleclaude restart`). From Telegram, the owner sends
[`/reload_config`](command-reference.md#in-telegram-the-bots-own-commands) in their private chat
with the bot (any topic of it), with the same answer there: the way for a runner session's owner
with no Claude Code terminal. A session asked by the owner in plain words ("reload the bot's
config") does the same through its `restart` tool's `reload` action, with the same answer.
Extensions and command programs ask for the same through their SDKs
(`bot.reloadConfig()`, `tc.reloadConfig()`).

A reload picks up:

- **Extensions' sections** (`extensions.<name>`), when the extension takes changes live: the GitHub
  extension takes new Apps, repositories, token settings and the webhook secret, including its
  first App or token (it starts without either) and taking them all away; turning its user
  sign-in on or off needs a restart. An extension turned on or off needs a
  restart.
- **Roles**, when no role is removed and the others change only in `settings` and `github-app`
  (roles may be added): who may edit settings and which App a role acts as apply at once.
- **Creators and sandboxes**, when the profiles stay the same ones with the same sockets: a
  profile's or creator's `roles`, `repos` and other settings apply to the next request (a
  sandbox session's roles change at once).
  Profiles added, removed or moved, or sandboxes turned on or off, need a restart.

- **Grants** (`grants:`): apply at once.
- **Log In with Telegram** (`apps.telegram-login`) and **the apps' access log**
  (`apps.access-log`): apply at once, when nothing else under `apps:` changed (`/telegram_login`
  writes the first). Other changes to `apps:` need a restart.

Everything else (the token, other changes to roles, commands, groups, watches, the switchboard's own settings and
so on) is reported as needing a restart. A change that needs one stays reported by later reloads
until the switchboard restarts.

## People without access

```yaml
telegram:
  my_bot:
    strangers: # optional: people without access who address the bot; never the session; see docs/messages.md#people-without-access
      route: refuse # optional: refuse (a fixed answer, ephemeral in groups) or ignore; default refuse
      refusal: "Sorry, this is a private bot." # optional: the refusal; default a polite fixed text
      rate-per-hour: 3 # optional: at most this many refusals per person per hour, then silence; default 3
      ask-owner: true # optional: ask you once per person, with Allow and Deny buttons; default true
      groups: # optional: per group, by chat id: route, refusal, rate-per-hour
        -1001234567890: { route: ignore }
```

## Creators and sandboxes

People you let build with the bot, each in a sandbox of their own: a session (usually in a
container) that may act only within its profile. The design is in
[docs/design/sandboxes.md](design/sandboxes.md); [Routing](routing.md#creators-and-their-sandboxes)
and [Security](security.md#creators-and-sandboxes) say how their messages go and what a sandbox
may do.

```yaml
telegram:
  my_bot:
    creators: # optional: by Telegram user id
      2001:
        {
          name: Alice,
          sandbox: playground,
          instructions-file: ~/.config/teleclaude/creators/alice.md,
        }
      2002: { name: Bob, sandbox: playground, repos: [me/bob-stuff], roles: [bob] } # roles: Bob's sessions hold these too
    roles: # the roles sandboxes hold are defined here, as any other
      bob: { dispatch: first-available, github-app: bob-bot }
      player: { dispatch: all, github-app: playground-bot }
    sandboxes: # optional: the profiles, by name
      playground:
        per: creator # optional: creator (a session per creator) or profile (one shared session); default creator
        chats: [-1001234567890] # optional: groups its sessions may read, post to and be reached in, besides the creator's DM
        instructions-file: ~/.config/teleclaude/sandboxes/playground.md # optional: or instructions: "..."
        repos: [me/shared-projects] # optional: owner/name, for the profile's sessions; per-creator ones are on the creator
        roles: [player] # optional: roles its sessions hold (with the creator's); defined in roles:, never front-desk
        talks-to: [playground] # optional: profiles its sessions may session_send to; default its own; the front desk always
        owner-terminal: true # optional: its sessions may post to your DM and answer @all; default false
        socket: /run/teleclaude/playground.sock # optional: the link's socket; default in the runtime folder
        container: true # optional: its runner runs in a container (bypassPermissions); default false: auto mode in the harness's sandbox, prompts relayed to you
        plan: main # optional: the custody plan its runner takes, one of yours
        model: sonnet # optional: what its sessions start on
        models: { allow: ["claude-sonnet-*"], deny: [] } # optional: models it may run on; needs model
        brief: true # optional: each session's /recap comes to its topic in your DM when it goes idle after work; default false; your /brief there wins
        digest: { at: "20:00", max-age: 7d, max-turns: 50 } # optional: digests, daily at 20:00
        apps: { max: 50, max-size: 20MiB } # optional: app quotas (step 4)
      lobby:
        front-desk: true # optional: this profile hosts the bot's front desk; one shared session
        chats: [-1001234567890]
        talks-to: [playground]
```

- **A creator** names a profile that exists and isn't a front desk's, and needs a `name`. They
  have DM and group access because they are listed, with no `/allow`: `/users` shows them as
  coming from `creators:`, and taking them out of it takes their access away (`/revoke` can't). You can't be a creator, and a creator can't also have a `dms.users` entry:
  their DM is their sandbox's terminal.
- **The link:** each profile gets its own socket (mode `0600`), and the switchboard takes whoever
  connects to it for that profile and nothing more: no user proof, no owner rights. A container
  mounts that socket; a sandbox on another host comes in with `teleclaude relay my_bot --sandbox
  playground` (put it as the forced command of the key in `authorized_keys`).
- **Roles:** a sandbox session holds the roles its creator's `roles:` and its profile's `roles:`
  give it (the creator's first), and `front-desk` on a front-desk profile; never the bot's default
  role, and nobody changes them but the config (`/role` on a sandbox session says so). They are
  real roles: work routed to them reaches the sandbox, their instructions and tool rules apply,
  and `sessions` and `/teleclaude status` show them. The sandbox's other limits stay: its chats,
  peers and repositories. A role with `github-app:` gives its sandbox sessions that App's tokens
  (for the sandbox's repositories only), and one with `settings: true` gives them the settings
  tools: only through a role you named here. `github-app:` is no longer taken on a profile or a
  creator: bind the App to a role and give the role with `roles:`.
- **Instructions** add up: the bot's (`roles:`), then the profile's, then the creator's.
- **Before a creator connects:** the bot can't message someone who never opened their private
  chat with it. Until the creator does, their session's terminal is a topic in your DM, named after
  the session and marked "not connected yet", where your messages are your instructions. When they
  open their chat, the terminal moves to them and you're told once; the topic stays yours only with
  `owner-terminal: true`.
- **Its runner** hosts the profile's sessions: `teleclaude run --sandbox playground`, usually in a
  container, or one runner per creator (`--creator <id>`). [Sandboxes](sandboxes.md) says how to
  run one, and its config (`sandbox`, `bot`, `socket` or `ssh`, `workspace`, `creator`, `contents`,
  `worktrees`). The `sessions` tool and `/teleclaude status` list every sandbox session the config
  expects, and the missing ones.
- **Briefs** (`brief: true`): when a sandbox session goes idle after work, its runner asks it for
  Claude Code's `/recap` and the switchboard posts it to you alone, in the session's topic of your
  DM (made for it when it has none), never in its creator's chat; see
  [Sandboxes](sandboxes.md#briefs). `/brief on|off` in that topic wins for the session, kept in the
  bot's store.
- **Digests** (`digest:`): each session's work since its previous digest, posted to you alone in
  its topic. `/digest` there asks for one at any time; `at: "HH:MM"` (the switchboard's time zone)
  asks every session of the profile daily, and a session with nothing since makes none. A digest
  covers at most `max-age` back (a duration, default `7d`) and the last `max-turns` turns (default
  `50`), and counts the turns it leaves out. `to` takes only `dm`. See
  [Sandboxes](sandboxes.md#digests).
- `apps` is read and checked now and used by a later step of the design.

## Grants for model tools

Model tools (image generation first) spend the bot's paid model on someone's behalf, so each call
asks you first, in your private chat, naming the person the call is for, the session or app, its
role and the request: **Allow once**, **Allow always** for that person, **Deny**, or **Deny
always** for that person. Only your press counts. Calls made for you are asked about like anyone's.
The design is in [docs/design/model-tools.md](design/model-tools.md#permission-per-user-grants).

`grants:` allows calls in advance, by capability, so they ask you nothing:

```yaml
telegram:
  my_bot:
    grants: # optional
      images.generate: # generating and editing images
        - { people: [creator] } # every creator of the bot
        - { role: artist } # calls of work done as this role
        - { sandbox: helpers } # calls of this sandbox profile's sessions
        - { person: 123456789 } # one person, by Telegram user id
```

- Each entry has exactly one key. `people` takes access classes, as `instructions-from` names
  them: `owner`, `creator`, `dm`, `group`, `stranger`. `role` matches the role the work came
  through (a message's `as_role`, a session message's role), not every role the session holds.
  `sandbox` matches the calling session's sandbox profile.
- Checked when the config loads: an unknown capability, role or profile is an error. A
  [reload](#reloading-the-config) applies a change at once.
- **Whom a call is for** is the switchboard's own record of the session's current work, never the
  session's word: the person whose message (or reaction, poll or Telegram terminal input) started
  it, also down a chain of sessions. A session's own terminal acts as you. A timer's firing is for
  the timer and the person its setter worked for; a watch's event is for the watch.
- **The order:** a call for a peer bot is denied with no prompt; a stored "deny always" denies; a
  stored "allow always" or a matching `grants:` entry allows; otherwise you are asked. A stored
  denial wins over `grants:`.
- **A prompt waits** for the extension's `permission-timeout` (a duration in its section, 5
  minutes by default), then the call is denied this time: nothing is stored, and the next call asks
  again. A switchboard restart forgets waiting prompts, and their calls are denied.
- **Allow always and deny always** are kept in the bot's store for that person (or that timer or
  watch) and capability, whatever the session or app, until you revoke them with
  [`/grants`](command-reference.md#in-telegram-the-bots-own-commands) in your private chat. It
  lists them with a button to revoke each, and the `grants:` entries apart: those change in the
  config.

## Target sessions

How targets fit with the rest of routing (topics, replies, the front desk, offline sessions) is
explained in [Routing](routing.md).

Every routable entry takes the same optional `session:` key: the session it goes to, by name. That
covers watched tags and topics, GitHub watches, Telegram commands, widget types, Mini App model
routes, welcome messages, guard answers and other people's private chats (`dms:`). One bot can
then have a front desk for general questions, a design session, a coder and so on. Without
`session:`, the front desk answers.

Each also takes `role:`: a role the bot's [`roles:`](#roles) defines (or `front-desk`), whose
holders get the work as the role's `dispatch` picks. A route names a session or a role, never
both: the config refuses both, and so do the tools.

```yaml
telegram:
  my_bot:
    tags:
      design: { session: design } # #design goes to the session named design (route agent, the default)
      bug: { route: triage, instructions: "Thank the reporter.", session: coder } # its triage runs there
    commands:
      plan: { description: "Plan a feature", session: design }
      review: { description: "Review a change", role: reviewer } # to the sessions holding reviewer
    dms: # optional: private chats of people with access (not yours); default the front desk
      session: support # everyone's
      route: triage # optional: agent, triage, delegate or deterministic; default as any message (delegation:)
      instructions: "Answer questions about the project; pass the rest on."
      users: # optional: per user, by Telegram id; session and route each over everyone's
        123456789: { session: alice-helper, route: agent }
        987654321: { route: deterministic, response: "I'm away until Monday." }
```

- The session is named by its name (`/rename`, `session_name`, `sessions` lists them), any case.
  Unset: the front desk; a watch a session set with `tag_watch` or `topic_watch` (without
  `session`) still goes to that session.
- `session:` (or `role:`) alone is enough: the entry then takes its kind's default route (agent for tags,
  topics, GitHub watches, app routes and widget types without a route of their own; for widget
  types, the `widgets: default:` route).
- `dms:` takes a route too, for everyone and per user: `agent` (the session itself, past any
  `delegation:`), `triage` or `delegate` with their instructions and model, or `deterministic`
  with a `response` and/or `photo` (as a command's), which the switchboard sends without delivering
  the message. Without `route:` they are handled as any message. A user's own `session:` and
  `route:` each replace everyone's. Telegram commands keep their own handling; a command's own
  `session:` beats the user's entry, which beats everyone's.
- It applies to the agent, triage and delegate routes. A deterministic route runs on the switchboard,
  and so does a command it answers itself (`response`, `photo`, `app`, `handler`): there
  `session:` is ignored.
- A tag's or topic's `stranger:` route goes to the tag's session unless it names its own.
- The tools take it too: `tag_watch`, `topic_watch`, `manage_topics` create, `widget_handler`;
  `role` too, except `widget_handler` so far.
- Rule order: a message in a session's own topic, or a reply to a session's message, goes to that
  session first; then the route's `session:`; then the maker of a widget, poll or button.
- A session that is away gets the bot's offline rule (`offline:`): its messages and events wait
  in its session queue until it attaches again, or given to the front desk, marked, with `offline: front-desk`.
  What waits only moments (widget requests, join requests for the guard, welcomes) goes to the
  front desk at once.
- A session queue reaches the session together, in one turn, when it attaches again: those its route
  gives triage still run one by one; the rest go as one batch to the session (agent) or its
  delegate. They may contradict or cancel each other, so the session reads them as a whole.
- The owner can hand an away session's queue to another session: `/handoff <to>` in that
  session's own topic, `/handoff <from> <to>` (or `<from> -> <to>` for names with spaces) in the
  private chat with the bot, or the `sessions` tool's `handoff`. The target gets them at once, as
  one batch, or when it attaches again.
- A name no session goes by is logged once, and what it routes goes where it would without
  `session:`; status and `/teleclaude doctor` warn about it.
- `status` and the watch listings show the target (`session design`).

## Groups

### Welcome messages

```yaml
telegram:
  my_bot:
    welcome: # optional: greet people who join a group; only where Telegram gives the bot its "send welcome messages" admin right; see docs/welcome.md
      stranger: # per standing (owner, allowed, stranger): off, or a welcome; bots are never welcomed
        text: "Hi {first_name}, welcome to {group}!"
        sources: { direct: off, owner-invited: { text: "Welcome, {name}!" } } # optional: per way in (added, link, request, folder, direct, owner-invited): off, or keys replacing the standing's; placeholders {added_by}, {link_name}
      groups: # optional: per group, by chat id; each key falls back to the ones above
        -1001234567890:
          allowed: {
              route: delegate,
              delegate: { instructions-file: ~/bot/welcome.md },
              text: "Welcome back!",
            } # deterministic (default), triage, delegate or agent (the session itself), each with its own definition, and session:; text is the fallback
          topic: 12 # optional: forum topic; default General
          visibility: public # optional: public (default) or ephemeral (only the newcomer sees it)
          retention: 1h # optional: delete public welcomes after this (at most 48h); default keep
```

### Boosts

```yaml
telegram:
  my_bot:
    boosts: # optional: what to do when someone boosts a group (boosts are recorded either way, where the bot is an admin); see docs/boosts.md
      thanks: "Thank you for boosting {group}, {first_name}!" # optional: a fixed thanks, or off; default off; placeholders {name}, {first_name}, {username}, {group}, {count}
      groups: # optional: per group, by chat id; each key falls back to the ones above
        -1001234567890:
          thanks: { text: "Thanks, {name}!", visibility: public, topic: 12 } # route: deterministic (default; never agent, triage/delegate not yet); visibility: ephemeral (default, only the booster sees it) or public; topic: default General
          notify-owner: true # optional: a silent notice to you of each boost and removal; default false
```

### The guard

```yaml
telegram:
  my_bot:
    guard: # optional: answer join requests; where the group made the bot its guard, or it is an admin with the "invite users" right; see docs/guard.md
      owner: approve # per standing (owner, allowed, stranger): approve, decline or queue (a person decides); not set: queue
      stranger: {
          route: triage,
          instructions-file: ~/bot/guard.md,
          decision: queue,
          sources: { owner-invited: approve },
        } # deterministic (default) or triage (never agent or delegate: too slow); decision: the fallback when triage can't answer; sources: owner-invited, link, direct
      groups: # optional: per group, by chat id; each key falls back to the ones above
        -1001234567890:
          notify-owner: all # optional: queued (default, with Approve/Decline buttons), all or off
          notify-sound: true # optional: queued-request notices make a sound; default false (silent, as quiet-notices)
          max-per-minute: 5 # optional: triage calls per minute in the group, then the fallback; default 20
```

## Watches, webhooks and Mini Apps

```yaml
telegram:
  my_bot:
    watch: # optional: follow sources outside Telegram; see docs/watch.md
      github: # public repositories, polled without a token (all bots together within the budget)
        interval: 5m # optional: default 5m, at least 1m
        budget: 50 # optional: requests an hour all bots' polls may use; default 50, at most 60 (GitHub's limit without a token)
        repos:
          owner/name: # each: route agent (default), delegate, triage or deterministic, as for tags
            events: [issue-opened, pr-merged] # optional: issue-/pr- opened, closed, reopened; pr-merged, pr-ready-for-review; default all of these; release-published only when named (a second request per poll). Or a map giving events their own route: { pr-merged: {}, release-published: { role: front-desk } } (docs/watch.md#an-events-own-route)
            # session: coder # optional: for agent, delegate and triage, the session it goes to, by name; default the front desk
            route: deterministic
            chat: -1001234567890 # where a deterministic post goes (required for it), and where helpers may post
            topic: 57 # optional
            text: "{icon} {repo}#{number} {action}: {title}\n{url}" # optional; placeholders in docs/watch.md
            source: poll # optional: poll (default) or webhook (needs webhooks.github; never polled)
            approve-button: { app: board } # optional, deterministic only: Approve and "Open in app" under PRs opened or ready (docs/watch.md)
      topics: # forum topics whose every message is routed without an @mention; sessions add their own with topic_watch
        -1001234567890: # a group chat id
          57: # a topic's thread id
            route: triage # optional: agent (default), delegate or triage (not deterministic)
            session: design # optional: the session it goes to, by name; default the front desk (see #target-sessions)
            instructions: "Thank people for ideas." # optional: for triage and delegate (or instructions-file, triage:, delegate:)
            model: haiku # optional
            from: all # optional: all (default) or allowed (only people with access)
            events: [message, topic-closed] # optional: message, topic-closed, topic-reopened, topic-renamed; default all
            stranger: { route: triage } # optional: people without access go to triage; default dropped (stored only)
      all: # optional: the group watch, groups where your @all fans out (off unless set); all_watch changes it from a session (winning over this until /settings save writes it here); see docs/routing.md#the-group-watch
        -1001234567890: true # a group chat id: true (false, as absent, leaves it off)
    webhooks: # optional, config.yaml only (never a settings file); one bot per machine; see docs/watch.md#webhooks
      listen: 127.0.0.1:8470 # optional: default 127.0.0.1:8470; loopback only unless public: true
      base-path: /tlc # optional: a prefix for every route; GitHub delivers to <base-path>/webhooks/github, and each of the bot's Apps to its own <base-path>/webhooks/github/<app name>
      public-url: https://example.com/tlc # optional: what your tunnel serves the base path as (https, no trailing slash); needed for telegram.updates: webhook (Mini Apps keep their own apps.public-url)
      github:
        secret-file: ~/.config/teleclaude/secrets/github-webhook # the webhook secret of the shared path (chmod 600), or secret: "…" inline; an App's own path takes its webhook-secret-file instead
```

### Telegram's updates by webhook

```yaml
telegram:
  my_bot:
    telegram: # optional: the bot's connection to Telegram
      updates: webhook # optional: poll (the long poll, the default) or webhook (Telegram delivers to the listener; needs webhooks.public-url); see docs/watch.md#telegrams-updates-by-webhook
```

- `telegram.updates`: how the switchboard takes the bot's updates. `poll` (the default) long-polls
  Telegram, as always. `webhook` has Telegram deliver them to the webhook listener at
  `<webhooks.public-url>/webhooks/telegram`: the switchboard subscribes when it starts, with a
  secret it makes for that start, and refuses every request without it. Each delivery is written
  to an update log (`<bot>.updates.ndjson` next to the bot's database, mode 0600) before it is
  answered, and one a stop left unhandled is handled at the next start. The config is refused
  without `webhooks.public-url`. Back to `poll`, the switchboard removes the webhook before it
  polls (what Telegram holds stays pending). A change takes a restart.

### The per-chat budget

```yaml
telegram:
  my_bot:
    telegram:
      budget: # optional: the switchboard's Bot API calls to one chat, all its topics together; `off` for none
        per-chat: 20/min # optional: sustained, a rate such as 20/min or 1/s; default 20/min
        burst: 5 # optional: calls that may go at once after a quiet spell, 1 to 100; default 5
```

- `telegram.budget`: a token bucket per chat over every call the switchboard makes to it (reads
  and calls that name no chat aside). Within it calls go at once; over it, "typing…" is dropped
  first, then intermediate drafts are skipped, then a waiting edit of a message is replaced by a
  newer one (only the latest text goes), while messages, media, polls and every other call wait
  their turn and are never dropped. See [observability](observability.md#the-per-chat-budget) for
  its metrics and its warning.
- The default follows Telegram's published guidance (about one message a second in a chat, 20 a
  minute in a group). It is not a measured threshold: Telegram doesn't publish its flood limits.
  A bot whose sessions work in many topics of one chat (a runner's) mostly feels it as fewer
  "typing…" calls and merged edits.
- Telegram's own flood waits come first ([flood waits](observability.md#flood-waits)): a wait
  empties the chat's budget, and a wait on its messages keeps it empty until it ends.
- A change takes a restart.

### A tenant of a router

```yaml
telegram:
  my_bot:
    api-key: "t_acme_…" # the tenant's key from its router, where the bot token would be
    telegram:
      api-root: https://router.example.com # optional: the Bot API's root URL; default https://api.telegram.org; config.yaml only (never a settings file)
```

- `telegram.api-root`: where every Bot API call and file download goes:
  `<api-root>/bot<api-key>/<method>` and `<api-root>/file/bot<api-key>/<path>` (on the test server
  with `test/` after the key, as Telegram's). By default Telegram's own,
  `https://api.telegram.org`. A bot whose switchboard is a **tenant** of a multi-tenant bot has its
  router's address here and the tenant's key as `api-key`; see
  [the tenants design](design/tenants.md). `telegram.updates` works the same: `poll` takes the
  updates from the router with `getUpdates`, `webhook` subscribes with `setWebhook` at the router,
  which answers both for the tenant.
- The URL is `https`, or `http` to this machine only (`127.0.0.1` and the rest of `127.0.0.0/8`,
  `::1`, `localhost`), such as the local end of an SSH tunnel to the router: the key travels with
  every call, so anywhere else it must be encrypted. No user or password, query or fragment, no
  `.` or `..` path segments, no trailing slash; a path is allowed (`https://example.com/router`).
  It may be set only in `config.yaml`, never in a settings file, since it decides where the key is
  sent.
- `api-key` is then a bot token, or a tenant's key: `t_<tenant>_<random>`, the random part at least
  43 base64url characters (256 bits). A tenant's key without `api-root` is refused, so it is never
  sent to Telegram. The key is kept as the token is: never logged, shown or passed to sessions.
- `status` and `doctor` show the api root and whether the bot is a tenant, never the key. A change
  takes a restart.
- What a tenant can't do yet, without the bot token: Mini Apps check Telegram's launch data with
  the key, so their launches fail until the router signs them again for the tenant (the
  switchboard logs a warning at start when a tenant has `apps:`); `teleclaude setup` leaves
  tenants alone; bots a tenant manages still call Telegram with their own tokens.

### Mini Apps and GitHub routes

```yaml
telegram:
  my_bot:
    apps: # optional: Mini Apps served on this bot's webhook listener (needs webhooks:); see docs/apps.md
      public-url: https://example.com/tlc # what your tunnel serves the listener's base-path as (https, no trailing slash)
      max-apps: 30 # optional: scratch apps at once; default 30
      max-app-bytes: 20MiB # optional: the files of one version; default 20MiB
      unused-after: 7d # optional: scratch apps nobody opened for this long are discarded (you're told a day before); default 7d
      links: # optional: one-shot upload and secret links (upload_link, secret_link) on the same public URL; see docs/one-shot-links.md
        upload-max-size: 2GiB # optional: the largest file a link takes (a session may ask for less), and a Mini App route's body (docs/apps.md); default 2GiB, at most 20GiB
        keep-uploads: 14d # optional: uploaded files are deleted this long after they came; default 14d
        secret-folders: [~/.config/myapp] # optional: folders a secret link (secret_link) may write into besides the bot's secrets folder; absolute or ~/; default none
      relay: # optional: the app rooms' relay (docs/apps.md#rooms); the defaults come from a load test (docs/design/app-rooms.md#as-built)
        max-message: 16KiB # optional: a page's message, the whole envelope; larger closes the socket (1009)
        rate: 60 # optional: messages a second per page; over it, rate_limited and nothing relayed
        burst: 120 # optional: the rate's burst
        send-buffer: 1MiB # optional: what a page's socket may hold unsent before it is closed as slow (at least max-message)
        connections-per-group: 32 # optional: pages in one room
        sockets-per-person: 4 # optional: relay sockets per person per app
        groups-per-socket: 16 # optional: rooms one socket joins
        ticket-ttl: 30s # optional: how long a join ticket is good for
        admit-timeout: 15s # optional: how long a new socket has to send its ticket
        admissions-per-minute: 60 # optional: tickets per person per app a minute
        app-bytes-per-second: 16MiB # optional: what the relay delivers for one app (a delivery counts at least 2KiB)
        bot-bytes-per-second: 64MiB # optional: and for the whole bot
      telegram-login: # optional: "Log In with Telegram" on the apps' pages, Telegram's OpenID Connect flow (docs/apps.md#log-in-with-telegram); absent, people get in by entry links and Mini App launches only; /telegram_login sets it up; production bots only
        client-secret-file: ~/.config/teleclaude/telegram-login-secret # the Client Secret BotFather's Login Widget shows, chmod 600; read at each sign-in, never logged
      access-log: info # optional: the level of the apps.request record each request gives (docs/observability.md#app-requests): info, debug or off; the requests' metrics and spans are recorded whatever it is; changes at once on a reload; default info
      permanent: # optional: apps served from folders, snapshotted at start and on apps reload
        board: { mount: /board/, dir: ~/sites/board, title: Board, access: public } # access: owner (default), any, public or {users, dm, group, app, chats}
        # optional on a permanent app, to serve a folder (an example clone, say) without editing it
        # (docs/apps.md#using-an-example-folder-as-it-is):
        #   manifest: { routes: { github: { handler: { repo: owner/repo } } } } # a JSON merge patch over its app.json
        #   files: { config.json: { repo: owner/repo } } # JSON files served over or next to the folder's
    extension-paths: # optional, config.yaml only (never a settings file): extensions loaded from a folder of yours instead of the bundled ones; each is still turned on by its section under extensions:
      jira: ~/teleclaude-extensions/jira # an absolute (or ~/) folder holding the built index.mjs (and extension.json, if it declares app route types); see docs/design/extensions.md#loading-from-a-folder
    extensions:
      github: # optional, config.yaml only (never a settings file): GitHub for apps' read-only github routes and for sessions (github_token, teleclaude git-credential); see docs/apps.md#github-routes and docs/github-tokens.md
        apps: # optional: the GitHub Apps bound to this bot (the one place an App is described); /github_app (or teleclaude github-app create) creates one and adds it here itself. Apps, a token source below, both, or neither: with neither the extension still runs, with no GitHub access yet, until one is added and the config reloaded
          - name: my-app # the name callers pick it by (github_token's app, --app, a page's githubApp): lower-case letters, digits and -
            app-id: 123456 # the App's numeric id (its settings page)
            key: ~/.config/teleclaude/my-app.pem # its private key, chmod 600; the extension mints installation tokens itself
            client-id: Iv23li0123456789abcd # optional, with client-secret-file: people may sign in through this App (user-auth)
            client-secret-file: ~/.config/teleclaude/my-app-secret # chmod 600
            webhook-secret-file: ~/.config/teleclaude/my-app.webhook-secret # optional: its webhook secret (chmod 600), which deliveries on its own path, <base-path>/webhooks/github/my-app, are verified with; default <key without .pem>.webhook-secret beside its key, when there is one
          - name: sign-in # a sign-in-only App: no key, so people sign in through it and it never mints an installation token (github_token, git-credential and github routes skip it; naming it is refused)
            client-id: Iv23liabcdef012345678 # required without key, with client-secret-file
            client-secret-file: ~/.config/teleclaude/sign-in-secret # chmod 600
            # app-id: 654321 # optional without key
        token-file: ~/.config/teleclaude/github-token # optional: a token of your own, for a bot without Apps (or where none is installed): at most one of token-file (chmod 600), token-env: NAME or token-command: [/path/to/program, args...] (no shell); sessions get it as it is. /github_token (or teleclaude github-app token) sends the owner a one-time private link to enter it, and sets token-file itself
        token-ttl-minutes: 50 # optional, with token-command: how long its token is kept; default 50
        repos: [owner/repo] # optional: the only repositories apps may read and sessions get tokens for (default none)
        user-auth: # optional: people sign in to GitHub as themselves in Mini Apps (github-user routes), through an App above with a client-id; see docs/apps.md#github-sign-in
          key-file: ~/.config/teleclaude/github-user-key # encrypts people's tokens; created on first sign-in
          actions: [approve, comment] # optional: write actions apps may offer (approve a pull request, comment on an issue or pull request)
          comments: [approve, continue] # optional: the only comments `comment` may post, each matched exactly (1 to 1000 characters); none: comment is off
        slug: { model: haiku } # optional: the triage helper's model for an issue branch's slug in spawn forms (default: the bot's triage model); false turns the helper off (the title's first words instead); see docs/running-as-a-service.md#issues-and-pull-requests-from-the-bot
```

Apps keep their own data, in a database of their server code's ([docs/apps.md](apps.md#your-apps-data)):
the switchboard holds none, so `apps.storage-bytes` (and a code command's, job's or pick's
`limits.storage-bytes`) is no longer read. A config that still has it loads, with a warning.

A caller chooses the App: `github_token` takes `app`, `teleclaude git-credential` and
`teleclaude github-token` take `--app`, and a page's `signIn({githubApp})` names the App people sign
in through. A caller that names none gets the first of the bot's Apps installed on the repository
(for sign-in: the bot's only App with a `client-id`; with several, the page must name one).

An entry without `key` is a **sign-in-only App**: it needs `client-id` and `client-secret-file`
(an entry with neither those nor `key` is refused, saying so), and `app-id` is optional. People
sign in through it; it never mints an installation token, so `github_token`,
`teleclaude git-credential`, `teleclaude github-token` and the `github` routes skip it when they
choose the App, and naming it (`app`, `--app`, a role's `github-app`) is refused with that reason.
Status and doctor list it as sign-in only. An organisation may want this because an App's private
key lets whoever holds it mint installation tokens with every permission the App has, while a
client secret only lets people sign in as themselves. `/github_app` always saves a key: to make
such an App sign-in only, remove `key` from its entry, delete the `.pem` file and the key on the
App's settings page on GitHub, and reload the config. See
[the GitHub extension](../extensions/github/README.md#sign-in-only-apps).

Creating an App from teleclaude (`/github_app`, the `github_app_create` tool or
`teleclaude github-app create`; see [the GitHub extension](../extensions/github/README.md#creating-an-app))
adds its entry to `apps` itself: it edits `config.yaml` as a YAML document, keeping its comments,
after writing a backup next to it (`config.yaml.bak-<YYYYMMDD-HHMMSS>`); if the result wouldn't load,
nothing is written, or the backup goes back. The App's webhook goes to its own path,
`<base-path>/webhooks/github/<name>`, and its entry gets `webhook-secret-file`, the file GitHub's
webhook secret was written to: deliveries on that path are verified with it alone. It may also set
`webhooks.github.secret-file` to that file, when the bot has `webhooks:` without one. The reload
loads it, or a restart of the switchboard.

The shared path, `<base-path>/webhooks/github`, takes only the bot-wide `webhooks.github` secret:
repository and organisation webhooks, and Apps made before Apps had paths of their own, whose hook
is still there. To move such an App to its own path, change its webhook URL in its settings on
GitHub to `<public-url>/webhooks/github/<name>` (its `name` in `apps`); the secret it already has
is used when it sits beside its key as `<key without .pem>.webhook-secret`, where the creation
flow put it, or in the file `webhook-secret-file` names. A path naming no App of the bot's is
refused.

There is no top-level `github:`: a config that has one is refused, with an error pointing to
`extensions.github.apps`. `client-id` and `client-secret-file` written under `user-auth` (the older
form) are still read, with a warning in `/teleclaude status` and `/teleclaude doctor` to move them to
the App's entry in `apps`.

`extensions.github` was the bot's `github:` before; that key is still read, with a warning in
`/teleclaude status` and `/teleclaude doctor` saying where it moved. A mistake in it turns only the
GitHub extension off (its watches, webhooks and routes), shown there too; the bot still runs. The
watch and webhook keys (`watch.github`, `webhooks.github`) stay where they are.

### Knowledge

The knowledge extension keeps what the bot's conversations are about, as concerns, for sessions to
find ([Knowledge](knowledge.md)). Off unless its section is there:

```yaml
telegram:
  my_bot:
    extensions:
      knowledge: # optional: live knowledge of what conversations are about (concerns); true for the defaults
        model: haiku # optional: the extractor's small model; default haiku
        debounce: 1m # optional: a conversation is extracted once quiet this long (90s, 2m, 1h); default 1m
        idle-after: 7d # optional: an until-closed concern ends when its conversation is idle this long; default 7d
        transcribe-live: false # optional: true transcribes the voice and video notes collected live, one at a time, before they are read (needs transcribe:; does nothing without it); see docs/knowledge.md#voice-notes; default false
        watch-min-score: 0.75 # optional: the score a concern watch's partial text match needs (a shared reference, or every word of the watch's text, matches without it); above 0, up to 5; provisional; default 0.75
        spam: # optional: the bot-wide spam settings (docs/knowledge.md#strangers-messages)
          routing: true # optional: screen strangers' messages on every path that hands them to a model outside knowledge (tag and topic watches, dms: helpers, the front desk, routed secretary chats), and offer 🚫 Spam on access requests; needs no project; true for the defaults below; default off
          # routing: # the long form
          #   spam: hold # optional: what a stranger's spam gets: hold (handed over once labelled not spam), drop (kept, never handed over) or mark (handed over, marked); default hold
          #   label-unsure: off # optional: the only value so far; default off
          #   access-requests: as-usual # optional: the only value so far; default as-usual
          #   with-access: mark # optional: people with access on watch paths are marked, never held; the only value; default mark
        exclude: # optional: never extracted, in any project, live or by a backfill; applies from when it is set
          chats: [-1001234567890, "@some_group"] # chat ids or @usernames
          senders: [bots] # messages sent by bots
          kinds: [sticker] # kinds of Telegram message: text, photo, video, voice, video_note, audio, document, animation, sticker, location, venue, contact, poll, dice, story, checklist, gift, other
        projects: # optional: default is one project, default, for the whole bot
          default: # every chat no other project names; takes no chats
            collect: [addressed, watch, agent] # optional: any of all, addressed, watch, agent, secretary (the owner's secretary-mode chats: never part of all, one project at most); default [addressed, watch, agent]
            max-kinds: 16 # optional: the vocabulary's cap (1-64); nothing is proposed past it; default 16
            exclude-categories: # optional: content categories, in your words, whose concerns are refused (the model's judgement); none built in; default none
              - "one-time codes and passwords" # refused
              - { category: "travel plans", action: flag } # optional action: refuse (the default) or flag (refused, and you get a notice naming the project, the category and the conversation, never the text)
            watches: # optional: concern watches held by roles (docs/knowledge.md#concern-watches); default none
              releases: # the watch's name (a-z, 0-9, - and _)
                role: dev # required: whoever holds the role gets the events; a role the bot defines
                text: "release process" # text, references or parties: at least one
                kinds: [decision] # optional: rank these kinds higher, never a filter
                references: [{ kind: directory, uri: scripts }] # optional: a shared reference matches on its own
                parties: [{ kind: session, id: "<identity>" }] # optional: only concerns with one of these parties
                on: [new, superseded] # optional: any of new, superseded, ended; default [new, superseded]
            kinds: # the vocabulary: none built in; adopted proposals are written here
              decision: { description: "A design choice made", lifetime: until-superseded } # lifetime: judged (default), until-superseded, until-closed, or an age such as 30d; max-age (optional, not with an age): also ended once not seen this long, such as 90d; default none
          family:
            chats: [-1001234567890] # required for any project but default: the chats it holds (a chat in one project only)
            spam: # optional: screen what the project collects for spam (docs/knowledge.md#spam-filter); true for the defaults; default off
              thresholds: { spam: 0.9, clean: 0.2 } # optional: scores (0 to 1) at or above spam are spam, at or below clean are clean (clean below spam); default 0.9 and 0.2
              min-labels: 50 # optional: weighted labels of each class before verdicts count, above 0; default 50
              hold: owner-confirmed # optional: holding starts once you labelled spam; the only value; default owner-confirmed
```

### Images

The images extension makes pictures with a configured image model, with no agent in between
([Images](images.md)). Off unless its section is there: no section, no image tools.

```yaml
telegram:
  my_bot:
    extensions:
      images: # optional: image generation for sessions and Mini Apps; no section, no tools
        provider: codex # required: Codex's image endpoints, made by runners on Codex custody plans that allow them (images.md); the only provider so far
        model: gpt-image-2 # optional: the provider's image model; default the first the runners offer (gpt-image-2)
        max-count: 4 # optional (4 is an example): the most pictures one call may ask for, a whole number from 1; default no limit
        permission-timeout: 5m # optional: how long a permission prompt waits for you (90s, 2m, 1h); default 5m
        default-keep: 7d # optional (7d is an example): how long a Mini App's result is kept when its call gives no keep, a duration or forever; default forever
        max-keep: 30d # optional: the longest a Mini App may ask to keep a result, a duration (7d, 1m for months) or forever; a longer keep is refused; default no ceiling
```

The switchboard makes no model calls: each picture is made by a linked runner whose user's custody
plan allows it ([Model tools on a plan](#model-tools-on-a-plan);
[Images: where the calls run](images.md#where-the-calls-run)). That runner watches the call for
hangs with its `stall:` thresholds ([Sessions](#sessions);
[Images: when a call hangs](images.md#when-a-call-hangs)), and an app's request body is bound by
`apps.links.upload-max-size`.

`/teleclaude status` and `/teleclaude doctor` show the runners that make the pictures, or, when none
can, why (for Codex: no runner linked whose plan allows it, the CLI not installed or the plan's
sign-in signed out, or a sign-in, plan or provider Codex's own image tool doesn't work with; see
[Images](images.md#the-codex-provider)) with the fix; the bot runs on. A call asking for more
pictures than `max-count` is refused as invalid; each picture is one call, so a call for several
makes several, in parallel. A mistake in the section turns only this extension off, shown there
too. The section may sit in a [settings file](#settings-files): it holds no credentials (they are
the custody plans').

## Inline mode

```yaml
telegram:
  my_bot:
    inline: # optional: what @bot <query> answers in any chat (turn inline mode on with /inline on); see docs/inline.md
      placeholder: "link · app · cat" # optional: the input field's hint, applied at start-up
      feedback: 1 # optional: share of chosen results reported back (1, 10, 100, 1000; 0 off), applied at start-up
      group-users: false # optional: people with group-only access may use it; default false
      cache: 30s # optional: how long an answer is cached per person and query (0s to 60m); default 30s
      menu: false # optional: the empty query: true lists the keywords, a handler's keyword runs it as if typed; default false
      discovery: keywords # optional: or triage, a small model maps a query whose first word is no keyword to one; default keywords
      handlers: # the first word of the query picks one by keyword (lower case)
        link: { type: static, results: [{ title: "Our repo", text: "https://github.com/me/repo" }] }
        app: { type: apps, offer: both } # open (the button above the results) | share (link cards) | both; needs apps:
        cat: { type: stickers, pack: cats, limit: 20 } # a sticker set the bot made, by its short name
        roll: { type: command, command: dice } # a command handled by code answers (or inline: on the command)
        rules: { type: static, access: any, results: [{ title: Rules, text: "…" }] } # access (each handler): access (default), owner, a list of user ids, or any: anyone, for static, command and apps handlers; see docs/inline.md#a-public-bot
      default: none # optional: the handler for queries matching no keyword; default none (empty answer)
      sticker-stash: owner # optional: where code commands' stashed stickers and photos are posted (and deleted at once) for file ids: owner (the owner's chat, default) or a chat id
```

## Peer bots, tags and widgets

```yaml
telegram:
  my_bot:
    peers: # optional: loop guards for peer bots (which bots are peers: /allow bot, kept in the store); see docs/peers.md
      rate-per-minute: 10 # optional: at most this many peer-bot messages reach the session per chat per minute; default 10
      max-chain: 6 # optional: at most this many exchanges (bots answering each other) in a chat with no person writing; default 6
    secretary: # optional: secretary mode, the bot connected to the owner's own account (Chat Automation); see docs/secretary.md. Without it nothing of the chats is recorded
      role: secretary # optional: the role that reads the chats and answers; one roles: defines; default secretary
      retention: 3m # optional: how long the chats' messages are kept; default the bot's retention
      deletions: record # optional: record (default; deletions only recorded) or notify (also told to the role, in routed chats); edits follow deliver-edits
      refusal: "…" # optional: the fixed text sent, at most once a day, to anyone else who connects the bot; default a polite English refusal
      chats: # optional: each chat's two switches (also changed at runtime: /secretary, the secretary tool's set): user ids, @usernames, or { chat, route, reply }
        - 123456789 # routed, no answers
        - { chat: "@a_friend", reply: true } # route: messages go to the role as they come (the rest are only recorded); default true
        - { chat: 987654321, route: false, reply: true } # reply: the role may answer there as the owner; default false
      default: { route: false, reply: false } # optional: the switches of every recorded chat chats doesn't list, new ones included (also changed at runtime: /secretary route|reply * on|off); each default false. A listed chat keeps its own entry; excluded chats are never recorded
      exclude: # optional: never recorded, routed or observed; same keys as the knowledge extension's exclude (chats, senders, kinds); applies from when it is set
        chats: ["@a_bot"]
        senders: [bots]
    tags: # optional: hashtags the bot watches, also in group messages that don't address it; see docs/tags.md
      bug: # the tag, with or without #, any case
        route: agent # optional: agent (the main session), delegate or triage (cheaper helpers); without it, only kept
        instructions: "Thank the reporter; ask for steps." # optional: for triage and delegate
        # instructions-file: agents/bug.md # optional: the instructions read from a file instead (config or settings file only)
        model: haiku # optional: for triage and delegate; default haiku
        from: all # optional: all (default; people without access as data) or allowed (only people with access)
        chats: [-1001234567890] # optional: only in these chats; default every chat
        retention: 3m # optional: keep tagged messages this long (h, d, w, m, y) or forever; default the bot's retention
        priority: 1 # optional: with several watched tags on a message, the highest wins; default 0, then config order
        session: coder # optional: the session it goes to, by name; alone, route agent; default the front desk; see #target-sessions
      idea:
        route: agent
        stranger: { route: triage, instructions: "Thank them for the idea." } # optional, config only: people without access go to triage (never agent) or off
        chats: [-1001234567890]
        actions: # optional, config only (needs chats): what the switchboard itself does
          move-to-topic: 3 # forward tagged messages into this forum topic and delete the original (needs the delete right)
          moved-note: ephemeral # optional: ephemeral (default), public or none
    widgets: # optional: who answers widget requests (route: agent, triage or delegate); see docs/widgets.md
      default: { route: agent } # widget types without their own handler; session: names the session that answers (default the widget's maker)
      types: # per widget type (widget_create's type; by default the layout file's name)
        dashboard: { route: triage, instructions: 'Answer "refresh" with {"ok":true}.' }
```

## Telegram commands

```yaml
telegram:
  my_bot:
    commands: # optional: Telegram commands for the bot's menu (not Claude Code commands)
      start: { description: "Say hello", response: "Hi! I pass messages on to a busy developer." }
      about: { description: "What this is", response: "Our bot.", photo: ~/pics/banner.png } # with a picture
      rules: { description: "The rules", response: "Be nice.", access: any } # access: any: also people without access, where the command may be used (default private chats; response, photo, app and handler commands only)
      hello: { description: "Get a greeting" } # no response: goes to the session
      plan: { description: "Plan a feature", session: design } # to the session named design (default the front desk)
      secret: { description: "Ask privately", ephemeral: true } # in groups: only sender and bot see it
      board: { description: "Open the board", app: board } # sends an entry link to the app (needs apps:); see docs/apps.md
      dice: # answered by your program, run by the switchboard; see docs/commands.md
        description: "Roll a die"
        handler: { type: code, dir: ~/bots/dice, run: main.mjs } # .mjs/.js/.cjs run with Node; else executable
        # handler may also have args: [--fast] and env: [DICE_SIDES] (names of the switchboard's
        # variables the program gets; docs/commands.md#its-environment)
        access: access # optional: access (default), owner, a list of user ids, or any: anyone where it may be used; see docs/commands.md#a-public-bot
        where: all # optional: private, groups or all ([private, groups]): the chats it may be used in, and whose menus list it; default as the chat's rules allow (for people without access to an any command: private)
        presses: starter # optional, with access: any only: starter (default: the person a run was for, and people with access) or any (anyone where it may be used, for group games); see docs/commands.md#a-public-bot
        limits: { rate: 6/min, timeout: 30s } # optional; defaults 10/min, 60s
        inline: true # optional: also answer @bot dice (or a keyword given here); see docs/inline.md
        dialog: restart # optional: restart (default) or concurrent; see docs/commands.md#dialogues
```

- `handler.env:` lists names of the switchboard's environment variables the program also gets
  (1 to 32; not `NODE_OPTIONS` or `TELECLAUDE_*`); without it a run gets only a minimal
  environment (`PATH`, `HOME`, the locale, ...) and the SDK's variables. Only names: values are
  never written in the config. Jobs' and picks' `handler:` take it too. See
  [Its environment](commands.md#its-environment).
- `session:` sends a command that goes to a session to the one it names (see
  [Target sessions](#target-sessions)); on a command the switchboard answers (`response`, `photo`,
  `app`, `handler`) it is ignored.
- `/start` is always in the bot's menu; without a `response` it goes to a session.
  [teleclaude's own commands](command-reference.md#in-telegram-the-bots-own-commands), which the
  switchboard answers itself, cannot be redefined: `help`, `status`, `allow`, `revoke`, `users`,
  `info`, `usage`, `inline`, `frontdesk`, `role`, `rename` and `handoff` are refused here.
- Without `session:`, a command a session answers goes to the session whose topic it is typed in
  (or whose message it replies to), else to the front desk; see
  [Routing: commands](routing.md#commands).
- `photo:` adds a picture to a command's answer (jpg, png or webp, up to 10 MB; an absolute path or
  `~/…`, in the project file also relative to the project). The `response` becomes its caption, or
  follows it when longer than 1024 characters. The picture is uploaded once and then resent by
  Telegram's id; if the file goes missing, the bot answers with the text alone.
- `ephemeral: true` marks a command ephemeral in group menus: Telegram then sends it so only its
  sender and the bot see it, and the answer goes back the same way (see
  [ephemeral messages](messages.md#ephemeral-messages)).

## Scheduled jobs

```yaml
telegram:
  my_bot:
    jobs: # optional: programs run on a schedule, with no session and no model; see docs/jobs.md
      morning: # lowercase letters, digits and dashes
        schedule: "0 9 * * mon-fri" # cron: minute, hour, day of the month, month, day of the week
        timezone: Europe/Paris # optional; default the machine's
        chat: -1001234567890 # optional: where it posts; default your private chat
        thread: 12 # optional: the forum topic in that chat
        handler: { type: code, dir: ~/bots/morning, run: main.mjs } # as a command handled by code
        limits: { timeout: 60s } # optional; no rate: the schedule is the rate
        unjailed: true # optional: outside the jail once there is one; no effect until then
        capabilities: { calls: [send], chats: [owner] } # optional: the SDK calls it may make; see docs/commands.md#declared-capabilities
```

## Delegation

```yaml
telegram:
  my_bot:
    delegation: # optional: defaults for /teleclaude delegate; see docs/delegation.md
      mode: delegate+triage # off | triage | delegate | delegate+triage; default delegate
      triage: # optional: the triage model's definition
        model: haiku
        instructions: "Answer greetings and pings."
        handoff: # optional: roles triage may hand a message to, each with what it takes; each must be a role roles: defines
          reviewer: Requests to review a change. # short form: with no holder available, the message stays with the session
          artist: # long form
            takes: Requests to draw, generate or change a picture. # required
            unavailable: # optional: with no holder available, the message goes to no session
              answer: "Sorry, nobody can draw right now." # optional: a fixed answer in the person's chat, replying to their message; without it (unavailable: {}), triage writes the refusal
              warn-owner: true # optional: a warning in your private chat (role, why, whose message); default false
        history: { within: 5m, max: 10 } # optional: the recent conversation triage reads to judge a hand-off: within this window, at most this many (the latest); these are the defaults
      delegate: { model: haiku, instructions-file: ~/.config/teleclaude/agents/my_bot.md } # optional: the delegate's
```

A handed-off message goes to a holder of the role as the person's own message; with no holder
available it stays with the session that triaged it, unless the entry's `unavailable:` is set. See
[Delegation: handing messages to roles](delegation.md#handing-messages-to-roles).

## Voice transcription

```yaml
transcribe: # optional: voice transcription (opt-in), see docs/transcription.md
  venv: ~/.local/share/teleclaude/whisper # managed environment (default)
  model: large-v3-turbo # default
  device: auto # auto | cuda | cpu
  gpu-libraries: auto # auto | true | false
  language: ru # optional: skip language detection
  # command: [...]          # instead of the managed keys above: your own transcriber
  auto: 2m # optional: transcribe delivered voice notes up to this long on arrival
  video-notes: false # default false
  max-duration: 10m # default 10m
  timeout: 5m # default 5m
```

```yaml
telegram:
  my_bot:
    # transcribe: false # optional: no transcription for this bot, or a section of its own
```

## Plugin options

Set in Claude Code (`/config`, or `pluginConfigs.teleclaude.options` in its settings), not in
`config.yaml`.

- The plugin's `projectFile` option (`/config`, or `pluginConfigs.teleclaude.options` in Claude
  Code's settings) moves the [project file](delegation.md#the-project-file) from its default
  `.claude/teleclaude.md`.
- The plugin's `permissionRelay` option (off by default) installs the hooks the
  [permission relay](permission-relay.md) needs; the bot's `permission-relay` turns it on for
  that bot. Both are needed.
- The plugin's `capabilities` option: what this machine and user have at hand, names separated by
  commas (`codex, xcode`), reported with each session's [facts](routing.md#session-facts) and
  checked against roles' `require:` and `prefer:`. Put it in the user's settings for every session
  there; never a secret or a path to one. A runner adds its config's `capabilities:`.
- The plugin's `promptFormat` option (`envelope` by default) hands every event (messages, button
  presses, polls, reactions, app and command requests, widget requests, GitHub events, messages
  from other sessions, ...) to the session, helper agents and triage models alike as a structured
  `<teleclaude-event>` (see the [skill](../skills/telegram/SKILL.md#structured-envelope)). Set it to
  `prose` for the older plain-text form.

## Claude Code's commands in the menu

A runner session's Claude Code commands and skills work typed as `/h_<name>` in its chat or topic
([command reference](command-reference.md#claude-codes-commands-and-skills-h_)). Which of them your
`/` menu offers is curated in the session's
[runner config](running-as-a-service.md#the-runner-config), by the names Claude Code gives them:

```yaml
commands:
  menu: [compact, code-review, teleclaude:telegram] # the menu's h_ entries, in this order
  sessions: # a session's own list, by its name (the runner's session, or a spawn's)
    research: [compact, usage] # replaces menu: for this session; lists don't merge
    quiet: [] # none in the menu
```

- **Without a list the menu offers no `/h_` entries at all**; `commands:` alone, or `menu: []`, is
  the same. Every command and skill still works typed, listed or not.
- Names are Claude Code's own (`compact`, `code-review`, `teleclaude:telegram`), without the `/`,
  not their `h_` forms or aliases. A name repeated counts once. The file is checked when the
  runner starts: a value that isn't a list of names, a name with a `/` or a space, one too long
  for Telegram's menu (`h_` and 30 characters) or an unknown key stops it, naming the key.
- A listed name the session doesn't have is just not offered; the runner's log says so once, as
  it does for one that two of the session's commands share (`my-skill`, `my_skill`) and for the
  commands the runner handles itself (`reload-plugins`, `reload-skills`, `plugin`, `plugins`),
  whose `/h_` twins are never offered.
- A session takes its own list under `commands.sessions`, else `commands.menu`. Telegram's menu
  holds 100 commands in all: when they don't fit, the last `/h_` entries are left out.

## Credential custody

Opt-in: runner sessions run on **plans**, accounts of yours whose credentials a **custodian**
holds, instead of the account-wide login in `~/.claude` ([design](design/credential-custody.md)).
Without it, sessions start on their own login as always. A plan is a Claude `setup-token` (made
with `claude setup-token`, valid a year) for sessions in Claude Code, or a Codex CLI sign-in (kind
`codex-home`) or a Codex access token for sessions in Codex's own harness
([below](#codex-plans)); the owner switches a session among its plans from Telegram
([below](#switching-plans)). A plan may also allow model tools, so its account makes the bot's
pictures ([below](#model-tools-on-a-plan)); so far only a Codex sign-in does. The owner manages the bot's plans from Telegram with **`/plans`**
([below](#the-plans-dialogue)), logging in to new plans there too.

The plans are in `~/.config/teleclaude/custody.yaml` (or `$XDG_CONFIG_HOME/teleclaude/`), by name;
each plan's secret is in its own folder, `custody/<plan>/`:

```yaml
plans:
  sfp: # the plan's name: letters, digits, _ and -
    provider: claude # claude or codex
    kind: setup-token # a claude plan's token is in custody/sfp/setup-token
    created: 2026-12-16 # optional: when the token was made
    allow: [images.generate] # optional: the model tools this plan's account may be spent on; none without it
  work:
    provider: codex
    kind: access-token # a Codex access token, in custody/work/access-token
```

```sh
mkdir -p -m 700 ~/.config/teleclaude/custody/sfp
claude setup-token  # sign in; it prints the token once
(umask 077; cat > ~/.config/teleclaude/custody/sfp/setup-token)  # paste it, then Ctrl-D
```

The file `custody/<plan>/setup-token` holds the token alone (`sk-ant-oat01-…`, one line). The
custodian checks the files at every request and refuses a plan whose token could be read or swapped
by another user: `custody.yaml` and `custody/` must be yours and writable by you alone, each
`custody/<plan>/` folder mode 700, each token file mode 600 and not a link; the refusal names the
`chmod` to run. Keys the file doesn't know are ignored with a warning. Edits count at once: the
custodian reads the files when asked, and keeps no token in memory between requests.

**The bot's plans** are a list in the bot's config (its settings file, where the bot has one):
the plans its runners' sessions may use, in order, from the custodians of the users those runners
run as:

```yaml
bots:
  mybot:
    custody:
      plans: [sfp, work] # the plans this bot's runner sessions may use, in order
```

A runner asks its bot for the list when it starts and when it spawns a session; a session already
running keeps the list it started with until its runner restarts. A runner that started with
neither `custody:` nor a bot list takes the list once the bot has one (a plan made in `/plans`
gives it one): the sessions it spawns from then on run on the bot's plans, and it checks their
model tools. The `/plans` dialogue edits this
list (it writes the key into the settings file when the bot has one and the key is not in the
config yet). Choosing the bot's list rather than the runner's as the one that counts is a decision
taken in building the dialogue, not a settled one, and may change.

**A runner's plans** are in its [runner config](running-as-a-service.md#the-runner-config). With a
bot list, `custody.plans` there is not used and a session's own list under `custody.sessions`
chooses among the bot's plans (a plan not on the bot's list is left out); without one, the runner's
`custody.plans` is the list, as before, so a setup made before bot lists keeps working until the
bot gets one:

```yaml
custody:
  plans: [sfp, work] # the plans the runner's sessions may use, in order: they start on the first
  sessions: # a session's own list, by its name (the runner's session, or a spawn's)
    research: [work]
    mail: [] # none: this one runs on the account-wide login (claude.ai connectors need it)
  on-limit: offer # when a plan runs out: offer a switch (the default), or switch by itself
```

A session takes its own list under `custody.sessions`, else the list of the session it was spawned
from (the topic `/spawn` was sent in), else `custody.plans`; a spawn keeps the list it was given
when the runner restarts. An empty list runs the session without custody. Without a `custody:` key
and without a bot list the runner never asks the custodian.

At each start of `claude` (the first, and every restart and `--resume`) the runner asks the
custodian for the session's plan and starts `claude` with the token in `CLAUDE_CODE_OAUTH_TOKEN`,
in that process's environment only; the token goes into no log, state file, message or reply.
When the custodian can't give it (no such plan, a file with a loose mode, ...), `claude` is not
started on another login: the runner logs why and tries again after the usual back-off, keeping
the session to resume. On a plan a session goes without claude.ai connectors, Remote Control and
the account's details in `/status` (a `setup-token` can only run models). Its `claude` gets the
plan's name in `TELECLAUDE_PLAN` (no secret).

A session on a plan has no account budget fact: the budget poll (`claude -p /usage`) can't read a
`setup-token`'s usage, and its cached reading would be the account-wide login's, so the session's
bridge doesn't poll (nor for any session started with `CLAUDE_CODE_OAUTH_TOKEN`). The usage its own
turns report (`rate_limit_event`) still reaches the switchboard, as for every runner session, with
the plan's name: the switchboard keeps the newest reading of each plan (by custodian) for the
[`/plans` dialogue](#the-plans-dialogue). For the same reason a usage-limit pause on a plan doesn't end early
on the budget reading, only on a reading of the session's own, at the reset, on Resume now, or on a
switch.

`ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY` win over `CLAUDE_CODE_OAUTH_TOKEN` in Claude Code.
The runner leaves them alone, but when a session on a plan would start with either set in the
runner's environment (its service's, or the shell that started it), it tells you in your private
chat with the bot, once: a setup warning naming the plan and the variables, never their values.
It warns again only when the plan or the variables change.

**The custodian** is one process per OS user, started by the first runner that needs it, in the
background (in a systemd scope of its own on Linux, `teleclaude-custodian.scope`, so a runner's
service restarting doesn't take it along). It listens on `custodian.sock` in the user's runtime
folder (`$XDG_RUNTIME_DIR/teleclaude`, else `$TMPDIR/teleclaude-<uid>`), mode 600 in a folder only
you can enter, and logs to `custodian.log` there (plan names, never a token).
`teleclaude custodian status` shows whether it runs and each plan, ready or what is wrong with it;
`teleclaude custodian stop` stops it (the next runner that needs it starts it again);
`teleclaude custodian run` runs it in the foreground. A runner asks the custodian's plugin
version before its first request; a custodian of another version (after a plugin update) is
stopped and the runner's own started in its place. The old one answers the stop once no
request of any runner is in flight, and refuses new ones meanwhile. Each runner does this once,
so two runners of different versions don't take turns restarting it.

### Codex plans

A runner whose sessions run in Codex's own harness (`harness.name: codex`) takes Codex plans of
two kinds. The runner config's `custody:` is the same as for claude.

- A **Codex CLI sign-in** (kind `codex-home`): a ChatGPT account signed in with `codex login`
  into the plan's folder, `custody/<plan>/auth.json` ([below](#model-tools-on-a-plan) for how to
  make one; `/plans` logs in to one too). The same plan serves sessions and model tools. A
  session on it doesn't run in the plan's folder: it gets a Codex home of its own,
  `~/.local/state/teleclaude/codex-home-<session>/`, made at its first start on such a plan,
  where Codex keeps its threads, history and caches. Its `auth.json` and `auth.lock` are
  links to the plan's, and its `config.toml` and `AGENTS.md` links to those of your usual Codex
  home (`$CODEX_HOME`, else `~/.codex`) when you have them, so your settings apply (a
  `config.toml` of its own, a file rather than a link, is kept). The Codex CLI follows the links:
  it locks the sign-in and replaces it beside the plan's file, so every session and model call on
  the plan reads and refreshes the one sign-in (a copy per session would sign the others out at
  the first refresh, which rotates the refresh token). A switch of plans points the links at the
  new plan at the next start, and the session goes on with its thread; a session that ran on
  your own `~/.codex` before starts a new thread on its first start on a plan. A spawn's Codex
  home is removed with it.
- A Codex **access token** (kind `access-token`), which Codex takes in `CODEX_ACCESS_TOKEN` in
  place of the sign-in in its Codex home
  ([Codex access tokens](https://developers.openai.com/codex/enterprise/access-tokens); OpenAI
  makes them for ChatGPT Business and Enterprise workspaces, in the workspace's settings, and
  they expire). The token goes in `custody/<plan>/access-token`, one line, with the same modes as
  a `setup-token`; the runner sets it in the environment of `codex app-server` only.

The runner asks the custodian for the plan at every start of `codex app-server`.

Each session takes the plans of its harness's provider alone: Claude plans in Claude Code, Codex
plans in Codex. A plan of the other provider, or of a kind its harness doesn't take, isn't
started on: the runner logs why and tries again after the back-off, and `/plans` refuses it. On a
Codex plan the runner doesn't read the account's limits through Codex's own sign-in (it is not the
plan's): the session's own turns report them.

### Model tools on a plan

A plan's `allow:` lists the [model tools](images.md) its account may be spent on, by their grants'
names (`images.generate`); without it, none. The bot's `extensions.images` says whether it has
image tools at all; the plan says whether this account pays for them. The pictures are made in
runners, never in the switchboard: a runner whose config has a `custody:` key checks, when it starts
and when it spawns a session, which of its user's plans allow a model tool and whether its harness
can serve it there, and reports that to its bots. A runner without `custody:` makes no model calls
(its sessions can still ask for pictures; another runner makes them).

So far only Codex serves a model tool, image generation, and only on a Codex plan of kind
`codex-home`: a Codex CLI sign-in of its own, in the plan's folder, which the runner gives
`codex app-server` as its `CODEX_HOME` for the calls (and Codex sessions on the plan link to,
[above](#codex-plans)). The CLI refreshes it, so your own `codex` login (`~/.codex`) stays apart:

```yaml
plans:
  chatgpt:
    provider: codex
    kind: codex-home # a Codex CLI sign-in in custody/chatgpt/auth.json
    allow: [images.generate]
```

```sh
mkdir -p -m 700 ~/.config/teleclaude/custody/chatgpt
CODEX_HOME=~/.config/teleclaude/custody/chatgpt codex login  # a ChatGPT account (not Free)
```

The custodian checks the folder (yours, mode 700) and `auth.json` in it (yours, mode 600, not a
link) as it does a token, and gives a runner the folder's path, never the sign-in. The Codex CLI
must be on the runner's `PATH`. `teleclaude custodian status` lists what each plan allows.

### The `/plans` dialogue

**`/plans`**, sent by the owner in their private chat with the bot (not in a session's topic, where
it is the runner's, [below](#switching-plans)), opens a dialogue with the bot's plans: one line
each, with its provider and kind, the model tools it allows, and its usage: the 5-hour and
weekly windows, with their resets, from the newest reading of that plan, and how long ago. A
reading comes from a session's turn on the plan, or after a model call made on it (an image on a
Codex plan: the custodian asks the Codex CLI for the plan's limits, with no model request). A plan
with no reading yet says so ("no reading yet"). The
plans come from every custodian the bot's linked runners reach (those of the owner and of trusted
users); a runner is linked while it runs, whether or not a session of it runs, so a runner with no
session of its own (`session: false`,
[running as a service](running-as-a-service.md#a-runner-with-no-session-of-its-own)) is enough to
add plans before any session exists. With more than one custodian, each plan is labelled with its
custodian (`user@host`). A plan on the
list that no custodian reached has is shown as such. ↻ Refresh asks again.

Tapping a plan opens its details: its state, every usage window, and its model tools, each an
on/off toggle (✅/⬜) that writes the plan's `allow:` in `custody.yaml` through the custodian,
keeping the file's comments. The runner that carried the change checks its model tools again at
once; other runners do when they start or spawn a session. From the details:

- **🔌 Detach** removes the plan from this bot's list only, after you confirm; the plan stays in
  `custody.yaml` for other bots and for later.
- **🗑 Delete** first lists every bot whose config lists the plan (other bots of the same OS user
  lose it too), and on your confirmation the custodian removes the plan's entry from `custody.yaml`
  and its folder (the credential with it), and the plan is taken off those bots' lists (unless
  another custodian the bot reaches still has a plan of that name).

**➕ Log in to a new plan** has a custodian run the provider's own login (choose the custodian
when several are reached, then the provider, then the plan's name):

- **Claude:** the custodian runs `claude setup-token` under a pseudo-terminal (`script`), with a
  throwaway config folder, and the dialogue gives you its sign-in address. Sign in, then press
  ✍️ Send the code and send the code Anthropic's page shows: the switchboard deletes your message
  from the chat at once, stores none of it, and passes it to the custodian, which types it in.
  A code Claude doesn't accept ends the login: start a new one for a new code.
  The token goes into `custody/<plan>/setup-token` (mode 600) and the plan into `custody.yaml`;
  the throwaway folder is removed.
- **Codex (ChatGPT):** the custodian runs `codex login --device-auth` with the new plan's folder as
  `CODEX_HOME`, and the dialogue shows the address and the one-time code to enter there. Once you
  signed in, the plan is a `codex-home` one (for Codex sessions, [above](#codex-plans), and model
  tools, [above](#model-tools-on-a-plan)).

Only the address, the Codex code and your Claude code pass through the switchboard; the
credentials stay with the custodian, and no login output is logged. The login waits as long as the
provider's flow does (a device code's expiry is the provider's); ✖ Cancel ends it, killing the
process and removing the half-made plan's folder, and so does a new `/plans`. A plan made is put
on this bot's list (a bot without a list gets one, which its runners then use instead of their
runner config's `custody.plans`). `claude` and `codex` must be on the custodian's `PATH` (the
runner's that started it).

**🔗 Attach a plan** puts a plan a custodian already has on this bot's list, for example one
another bot's sessions use: it lists the plans of the custodians the bot reaches that the list
doesn't name, each with its provider and kind, its custodian when there are several, and its
problem (⚠️) if it has one. Tap one and confirm, and it is on the list (a bot without a list gets
one, as above). The list names plans, not custodians: a plan by the same name in two custodians is
shown once for each and attached once. A Codex plan can be attached too, for model tools; sessions
skip plans their harness can't run on.

The runners need this version for the dialogue to reach their custodians ("too old to manage plans"
or "too old to log in to plans" otherwise). A detailed view of a plan's usage comes later.

### Switching plans

A switch restarts the session's `claude` with `--resume` on another plan's token, between turns,
never in one: a running turn ends first, and what you send meanwhile waits. Only the plans in the
session's own list may be picked, and only one the custodian can serve now (otherwise you're told
why, and the session stays). The choice is kept in the session's runner state file (under
`~/.local/state/teleclaude/`), so it survives restarts of the runner while the plan is still in
the list; `custody.yaml` and the runner config aren't touched. A session not yet switched runs on the first plan of its
list.

- **`/plans`** in the session's topic (or your private chat with the bot) shows the plan it is on
  and its list, with a button per other plan; **`/plans <name>`** switches to one. They are the
  runner's commands, only in sessions on plans: in others `/plans` goes to the session as before.
  In your private chat outside a session's topic, a bare `/plans` opens [the bot's dialogue](#the-plans-dialogue)
  instead; `/plans <name>` still goes to the runner.
  `/plan` is Claude Code's own (plan mode) and always goes to the session.
- **When a plan runs out**, the "⏸ Paused … (usage limit on plan sfp)" notice has a
  🔀 Switch to _next_ button beside Resume now and Cancel: the next plan of the session's list after
  the one that ran out (going round to the start). Your press switches the session, and every other
  session of the same runner on that plan whose list has the new plan too; each goes on where it
  left off on the new plan. Only your press counts. Sessions in other runners aren't switched yet.
- The session tells you "🔀 On plan _name_ now." once it runs there.
- **`custody.on-limit: switch`** (in the runner config) does without your press: a session whose
  plan runs out goes on on the next plan of its list that the custodian can serve and that no
  reading says is used up, and tells you "🔀 Plan _sfp_ ran out: switching to _max2_."; the
  runner's other sessions on that plan follow, as on a press. A turn about to start on a plan
  already known to be used up switches first, so nothing is sent on it. With no such plan the
  session pauses as with `offer`. `offer`, the default, is the pause and its button above.

**Plans' limits:** each turn's reading of its plan's limits (claude's `rate_limit_event`) goes to
the custodian, and after each model call the custodian reads the plan's limits itself (a burst of
calls on a plan shares its reads); it keeps the newest per plan, so every runner of yours knows a plan is used up
once one of its sessions ran into the limit, until the reset it names. A plan such a reading
says is used up isn't offered, nor switched to by `/plans` or `on-limit: switch` (you're told
until when). The custodian keeps readings in memory, from its sessions' turns and model calls
only: it doesn't poll plans nothing uses yet.

## The envoy

Opt-in: the **envoy** logs in to your own Telegram account over MTProto, as Telegram's apps do,
for your bots (the guide: [envoy.md](envoy.md); [design](design/user-login.md)). It is used
for the [backfill](envoy.md#backfill) of your private chats into secretary mode's record.

The owner's **`/envoy`**, in the private chat with the bot, sets both sides up without editing a
file ([Setting it up](envoy.md#setting-it-up)): it writes the bot's `envoy: { account }` as
`/plans` writes its plans (the bot's section of `config.yaml`, or its settings file where it has
one), and has the envoy write `envoy.yaml` and the account's folder itself (starting the envoy when
none runs, and restarting one of another version). By hand, the two files are:

The accounts are in `~/.config/teleclaude/envoy.yaml` (or `$XDG_CONFIG_HOME/teleclaude/`), by name,
with no secret:

```yaml
accounts:
  personal: # the account's name: letters, digits, _ and -
    api-id: 1234567 # your app's api_id, from my.telegram.org
    bots: [mybot] # the bots this account serves (their names in config.yaml)
```

Each account's files are in its own folder, `envoy/<account>/`: `api-hash` (your app's api_hash,
asked at the first login), `session.sqlite` (the login's key and the envoy's cache) and
`audit.jsonl` (what the envoy did on the account). The envoy checks them when it starts an account
and refuses one whose files could be read or swapped by another user: `envoy.yaml` and `envoy/`
yours and writable by you alone, each `envoy/<account>/` mode 700, its files mode 600 and not links.
A bot served by two accounts is refused; keys the file doesn't know are ignored with a warning.

**A bot opts in** too, in its config (its settings file, where the bot has one); both sides must
say so, and the account must be the bot's `owner-id`:

```yaml
bots:
  mybot:
    envoy:
      account: personal # an account of envoy.yaml that names this bot
      lazy-backfill: 1y # optional: off, full, or a span; wins over the owner's /backfill setting
```

Changes to `envoy:` apply on reload. The envoy reads `envoy.yaml` when it starts and on
`teleclaude envoy status`, `login` and `logout`; when `/envoy`'s setup adds an account it edits the
file as a YAML document (its comments and other accounts stay), writes it mode 600, and refuses an
account already there with another api_id, or a bot another account serves. The bot's
`envoy.account` is a config key only: there is no runtime setting of it beside the config.

The owner's command menu always has **`/envoy`**: without `envoy:` the setup above; with it, the account's state, and logging it in
(a QR code, or by phone) or out from the private chat with the bot
([the envoy](envoy.md#logging-in-from-the-bot)). What the login asks (the api_hash the first time,
the phone number, the code, the 2FA password) goes on a Mini App page, never in the chat, so
asking needs the bot's `apps: { public-url: ... }` ([Mini Apps](#mini-apps-and-github-routes)); the page lasts 30
minutes and counts towards the owner's one-shot links per hour, as a secret link does. The
dialogue's 📥 Backfill… opens **`/backfill`** (in the owner's menu once the bot has `envoy:` and
`secretary:`), and `/backfill [span] [chat ...]` starts a [backfill](envoy.md#backfill) at once:
it needs `secretary:` (the record it imports into), and nothing else to set.

**`lazy-backfill`** (optional) is the [lazy backfill](envoy.md#lazy-backfill): `off`, `full` (a
chat's whole history) or a span (`3m`, `1y`) read back when a person first writes in a private chat
no backfill read yet. Without it, the owner's setting in `/backfill` counts (off until set; 1 year
when turned on without a span); with it, the config wins and the dialogue says so. It applies on
reload.
