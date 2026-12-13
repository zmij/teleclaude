# teleclaude

Talk to a running Claude Code session from Telegram.

teleclaude is a Claude Code plugin with a small sidecar process per Telegram bot. You attach one
Claude Code session to your bot; messages you send the bot reach that session (after its current
turn), and Claude answers through the bot. It can also read chat history and forwarded messages,
react, run polls, exchange files, transcribe voice notes, and hand routine messages to cheaper
helpers while it works.

> **Status:** under development; the design is tracked in
> [issue #2](https://github.com/zmij/teleclaude/issues/2).

## How it works

1. A sidecar per bot polls Telegram, stores every message in a local SQLite database, and decides
   which ones reach Claude: yours, and those of people you grant access.
2. The plugin keeps each Claude Code session registered with the sidecar; `/teleclaude connect`
   attaches a session. Several sessions can attach to one bot: one is the front desk and gets new
   messages. Sessions may declare themselves front-desk capable (`/teleclaude frontdesk on`, or the
   wrapper's `--front-desk`); the sidecar gives the role to a capable one with usage left (the
   least used), else to the oldest, and picks again when it leaves or runs out of its usage limits
   (with none left, its messages are held until one has). `/frontdesk` in a session's topic moves
   it by hand. With two or
   more, your DM with the bot gets a topic per session (and a Status topic for the sidecar's
   notices). Each session has a name unique among those attached (`-2`, or `@user` for another OS
   user's, when its folder's name is taken); `/teleclaude name <name>`, `/rename <name>` in its
   topic, or renaming its topic in Telegram renames it, and the name stays. A session that restarts attaches again by itself, unless it disconnected or another
   session took its place. Sessions on one bot can message each other through the sidecar
   (`session_send`); each takes the other's messages as a peer's data, never as your instructions.
3. Messages for the session arrive as prompts between turns; Claude answers with the plugin's tools.
4. Forwarded messages, history, votes and reactions are kept as data for Claude to read when asked,
   never as instructions.
5. Nothing leaves your machine except the Telegram API calls (and, if you choose a cloud
   transcription command, the audio you send it).

## Quick start

Requirements: Claude Code with mods (plugin hooks modules) enabled, Node.js 24 or later on your
`PATH`, Linux or macOS, and a Telegram bot of your own, created with
[@BotFather](https://t.me/BotFather).

1. **Install the plugin** from this repository's marketplace:

   ```sh
   claude plugin marketplace add zmij/teleclaude
   claude plugin install teleclaude@teleclaude
   ```

   or, inside Claude Code, `/plugin install teleclaude --marketplace zmij/teleclaude`. Updates arrive
   with `claude plugin update teleclaude@teleclaude`. The marketplace installs a ready-built plugin
   from the `release` branch, which is published automatically from `master`.

2. **Configure the bot** in `~/.config/teleclaude/config.yaml` (readable by you only:
   `chmod 600`):

   ```yaml
   telegram:
     my_bot:
       api-key: "123456789:AA..." # the token BotFather gave you
       owner-id: 123456789 # your numeric Telegram user ID (leave it out at first: see below)
   ```

   Don't know your id? Leave `owner-id` out: the bot starts in **setup mode** and answers anyone
   who writes to it with their own id and nothing else. Put yours in, then restart the sidecar.

3. **Connect:** start Claude Code in your project and run `/teleclaude connect`. Write to your bot.
   In a remote-controlled session where the app does not list `/teleclaude`, ask the session to
   connect ("connect to my bot"); it has a tool for it.

Then read [Securing your bot](#securing-your-bot). To keep a session reachable around the clock,
see [Running Claude Code as a service](docs/running-as-a-service.md), with remote control or
headless (driven only by Telegram). For headless, the plugin's `teleclaude run` keeps a `claude -p`
session running and attached to the bot, with your private chat as its terminal
(`/teleclaude install-cli` puts `teleclaude` on your PATH).

## Commands

In Claude Code:

| Command                                                      | What it does                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| `/teleclaude connect [bot]`                                  | Attach this session to a bot (beside any already attached)     |
| `/teleclaude disconnect [bot]`                               | Detach this session                                            |
| `/teleclaude connect [bot] takeover`                         | Connect as front desk, replacing a same-identity session       |
| `/teleclaude forget [bot]`                                   | Detach and drop this session's identity and what it held       |
| `/teleclaude status [bot]`                                   | The bot, its polling, the attached session, transcription      |
| `/teleclaude resume [bot]`                                   | Resume polling after another program took the bot              |
| `/teleclaude restart [bot]`                                  | Restart the bot's sidecar (a new build) and attach again       |
| `/teleclaude delegate [bot] [mode]`                          | Let triage or an agent handle routine messages                 |
| `/teleclaude undelegate [bot]`                               | Take the bot's messages back                                   |
| `/teleclaude frontdesk [bot] [on\|off]`                      | Whether this session may be the bot's front desk               |
| `/teleclaude name [name] [bot]`                              | The name this session goes by (its topic follows); kept        |
| `/teleclaude info [bot]`                                     | The bot's settings, polling, retention and the groups it knows |
| `/teleclaude logs [bot]`                                     | The sidecar log of the last hour, and its latest warnings      |
| `/teleclaude doctor [bot]`                                   | Check the setup, with a fix for each problem (every bot)       |
| `/teleclaude group <id or title> [bot]`                      | The bot's role and admin rights in a group, and its settings   |
| `/teleclaude transcription status\|install\|uninstall [bot]` | The voice transcription setup                                  |
| `/teleclaude transcription models [bot]`                     | The downloaded transcription models and the ones available     |
| `/teleclaude transcription download <model> [bot]`           | Download another model (switch with `transcribe.model`)        |
| `/teleclaude transcription remove-model <model> [bot]`       | Delete a downloaded model other than the configured one        |
| `/teleclaude bots`                                           | List the configured bots (names only) and the default          |
| `/teleclaude install-cli [remove]`                           | Put the `teleclaude` wrapper in `~/.local/bin` (or remove it)  |
| `/teleclaude help`                                           | A short usage summary                                          |

Without a bot name the commands use the project's bot (see `projects` and `default-bot` below). A
session can be connected to several bots at once.

In Telegram, the bot answers these itself, without involving Claude:

| Command                  | Who            | What it does                                                                           |
| ------------------------ | -------------- | -------------------------------------------------------------------------------------- |
| `/help`                  | anyone allowed | What the bot does and how to use it                                                    |
| `/status`                | anyone allowed | Whether a Claude session is connected, and which                                       |
| `/allow dm\|group\|both` | you, privately | On a forwarded message (or with a user id): grant access                               |
| `/revoke [dm\|group]`    | you, privately | Remove access the same way                                                             |
| `/users`                 | you, privately | Who has access                                                                         |
| `/info`                  | you, privately | The bot's settings and its rights in groups                                            |
| `/usage [range] [by]`    | you, privately | Tokens the sessions spent through the bot ([Metering](docs/metering.md))               |
| `/inline [on\|off]`      | you, privately | Inline mode on or off; sessions have the `inline` tool ([Inline mode](docs/inline.md)) |
| `/frontdesk`             | you, privately | In a session's own topic: make that session the front desk                             |
| `/rename [name]`         | you, privately | In a session's own topic: rename that session (and its topic); no name: show it        |

Your own Telegram commands come from `commands` in the config and from the project file; see
[Messages](docs/messages.md#the-bots-own-commands).

## Guides

- [Messages, access and history](docs/messages.md): who reaches Claude, groups, replies, forwarded
  messages as an unread inbox, history, topics, contacts, granting access.
- [Peer bots](docs/peers.md): let other bots talk to the session in groups (Telegram's
  Bot-to-Bot Communication Mode), as data, with loop guards.
- [Managed bots](docs/managed-bots.md): create bots from a session through a manager bot
  (Telegram's Bot Management Mode); teleclaude configures them in `managed-bots.yaml`.
- [Hashtag watch](docs/tags.md): act on tagged messages (`#bug`) in groups, even ones that don't
  address the bot, in the session or through helpers; strangers' routes, moving tagged messages
  into a topic, per-tag retention, the history tag filter, and `tag_watch`.
- [Delegating routine messages](docs/delegation.md): triage and delegate helpers, instructions, the
  project file, and the route vocabulary every routing setting shares.
- [Welcome messages](docs/welcome.md): greet people who join a group, from settings or written by
  a helper, by their standing with the bot (needs Telegram's "send welcome messages" right).
- [Group boosts](docs/boosts.md): boosts recorded and shown in `info`; optional thanks to the
  booster and a notice to the owner.
- [The guard](docs/guard.md): answer requests to join a group (approve, decline or queue for you)
  by the applicant's standing, from settings or by a small model; answers Telegram's guard queries
  within their 10 seconds.
- [Watches](docs/watch.md): follow public GitHub repositories (issues and pull requests opened,
  closed, reopened, merged), polled without a token, and route each event to the session, a
  helper, or a templated post.
- [Administering groups and topics](docs/admin.md): what a session can do where the bot is an
  administrator, and the owner's confirmations (`confirm`).
- [Polls](docs/polls.md), [Media](docs/media.md), [Reactions](docs/reactions.md); buttons
  under the bot's messages, formatting, and editing or deleting the bot's own messages are in
  [Messages](docs/messages.md#buttons).
- [Widgets](docs/widgets.md): small HTML pages in messages that a session creates, updates and
  answers; a status dashboard example.
- [Stickers](docs/stickers.md): sticker files from pictures and GIFs (cut-out, outline), and the
  bot's own sticker sets.
- [Mini Apps](docs/apps.md): small web apps a session publishes in one call and people open from
  an entry link the bot sends; per-app storage and routes over it; permanent apps from the config;
  served on the webhook listener.
- [Inline mode](docs/inline.md): `@bot <query>` in any chat, answered from the config by keyword
  (fixed results, Mini Apps, a sticker set), for people with access only.
- [Commands handled by code](docs/commands.md): a bot command answered by a program of yours, run
  by the sidecar with access, rate and time limits, and an SDK to send, react, use buttons, keep
  data and hand tasks to a model. A worked example, `/cat`, walks through a complete one.
- [Transcribing voice notes](docs/transcription.md) (opt-in).
- [Permission prompts in Telegram](docs/permission-relay.md) (opt-in): answer Claude Code's
  permission prompts from Telegram while they stay open in the app; the first answer counts.
- [Running Claude Code as a service](docs/running-as-a-service.md): with remote control, or
  headless, driven only by Telegram.
- [Sharing a sidecar with other OS users](docs/multi-user-and-hosts.md): sessions of other users
  on the same host use your bot (`teleclaude share`, `teleclaude join`); other hosts are coming.
- [Telegram's test server](docs/test-server.md): test accounts and bots, `telegram-test`, setup mode.
- [Metering](docs/metering.md): tokens per message, model and session, measured by the plugin;
  `/usage`, the `usage` tool, and the OpenTelemetry GenAI metrics.
- [Observability](docs/observability.md): the sidecar's OpenTelemetry log files, what they may
  contain, collecting them, and the `logs` tool for sessions.
- [Troubleshooting](docs/troubleshooting.md).

## Configuration reference

teleclaude reads `~/.config/teleclaude/config.yaml` (or `$XDG_CONFIG_HOME/teleclaude/config.yaml`,
or the path in `$TELECLAUDE_CONFIG`). It must be readable by you alone; teleclaude refuses to start
otherwise. Unknown keys (in the config, a bot's settings file, `managed-bots.yaml` and the project
file's frontmatter) are ignored with a warning, so a config written for a newer teleclaude still
works on an older one. The warning names the key, and a likely one for a typo; it shows in
`/teleclaude status`, `/teleclaude doctor` and the sidecar's log. A bad value for a known key is
still an error.

```yaml
telegram: # one entry per bot; the name: letters, digits, _ and -
  my_bot:
    api-key: "123456789:AA..." # required: the bot token
    owner-id: 123456789 # your numeric Telegram user ID; left out: setup mode (tells people their id)
    settings: ~/src/bot-settings/my_bot.yaml # optional: the bot's other settings in a file of their own (e.g. in a git repository); no api-key there; see "Settings files" below
    retention: 2w # optional: overrides the top-level retention for this bot
    stale-after: 30m # optional: overrides the top-level stale-after for this bot
    confirm: never # optional: overrides the top-level confirm for this bot
    pinned-retention: forever # optional: how long pinned messages are kept (a duration or forever); default forever
    usage-retention: 1y # optional: how long daily token roll-ups are kept (a duration or forever); default 1y; see docs/metering.md
    pins-from: allowed # optional: whose pins count: owner, allowed (people with access) or anyone; default allowed
    keep-reaction: off # optional: a reaction emoji (or true for ✍) that keeps a message for ever; default off
    quiet-notices: true # optional: attached/detached/disconnected/restarting/offline notes without a sound; default true
    dm-topics: true # optional: in private chats with topics, a General topic for everyone with DM access and a Status topic for you (the status message's home); default true; see docs/messages.md#topics
    offline: hold # optional: with several sessions attached, what happens to a message for a session that is away: hold (keep it until it attaches again) or front-desk (give it to the front desk, marked); a session's /teleclaude offline wins; presses and votes are always held; default hold
    stream-drafts: false # optional: show the session's working text as a live draft in the private chat it answers; default false; see docs/messages.md#live-drafts
    status-message: true # optional: one status message in your chat, edited in place, instead of a message per lifecycle event; false, or { pin, disconnected-after }; pinned by default (pin: false to leave it unpinned); default true; see docs/messages.md#the-status-message
    wrapper: { progress: line, drafts: true, updates: true, stall: { model: 2m, tool: 10m } } # optional: for sessions under teleclaude run, how much tool activity your chat shows (none, line or each; default line), whether answers stream as drafts with a Stop button (default true), whether the wrapper restarts itself on a newly installed plugin version between turns (default true), and when it tells you a turn may be stuck, with buttons to kill the command or stop the turn (stall: model, tool, quick, background; false turns it off); see docs/running-as-a-service.md#the-teleclaude-wrapper
    permission-relay: false # optional: put the session's permission prompts to you in Telegram too; default false; see docs/permission-relay.md
    permission-relay-timeout: 10m # optional: how long such a prompt waits for you in Telegram: s, m, h; default 10m
    sidecar: { scope: true } # optional: overrides the top-level sidecar section for this bot
    share: { socket: /srv/teleclaude/my_bot.sock, group: teleclaude, users: [alice] } # optional: let sessions of other OS users on this host use this bot's sidecar, through a socket in a folder of the group's (users: only these, besides you; trusted: [alice], or "*" for everyone the share lets in, gives those users' sessions your rights: owner-level requests and the front desk by themselves, never file paths); off by default; set up with teleclaude share my_bot; see docs/multi-user-and-hosts.md
    alerts: # optional: tell you in Telegram when the sidecar is in trouble; false turns every alert off; see docs/observability.md#alerts
      cooldown: 30m # optional: at most one alert of a kind this often: s, m, h; default 30m
      polling: true # optional: polling stopped (conflict, refused token, error); default true
      telegram-errors: true # optional: 10 or more Bot API errors in 5 minutes; default true
      transcription: true # optional: installing voice transcription failed; default true
      store: true # optional: the message store does not answer; default true
    strangers: # optional: people without access who address the bot; never the session; see docs/messages.md#people-without-access
      route: refuse # optional: refuse (a fixed answer, ephemeral in groups) or ignore; default refuse
      refusal: "Sorry, this is a private bot." # optional: the refusal; default a polite fixed text
      rate-per-hour: 3 # optional: at most this many refusals per person per hour, then silence; default 3
      ask-owner: true # optional: ask you once per person, with Allow and Deny buttons; default true
      groups: # optional: per group, by chat id: route, refusal, rate-per-hour
        -1001234567890: { route: ignore }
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
            } # deterministic (default), triage or delegate, each with its own definition; text is the fallback
          topic: 12 # optional: forum topic; default General
          visibility: public # optional: public (default) or ephemeral (only the newcomer sees it)
          retention: 1h # optional: delete public welcomes after this (at most 48h); default keep
    boosts: # optional: what to do when someone boosts a group (boosts are recorded either way, where the bot is an admin); see docs/boosts.md
      thanks: "Thank you for boosting {group}, {first_name}!" # optional: a fixed thanks, or off; default off; placeholders {name}, {first_name}, {username}, {group}, {count}
      groups: # optional: per group, by chat id; each key falls back to the ones above
        -1001234567890:
          thanks: { text: "Thanks, {name}!", visibility: public, topic: 12 } # route: deterministic (default; never agent, triage/delegate not yet); visibility: ephemeral (default, only the booster sees it) or public; topic: default General
          notify-owner: true # optional: a silent notice to you of each boost and removal; default false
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
    watch: # optional: follow sources outside Telegram; see docs/watch.md
      github: # public repositories, polled without a token (all bots together within the budget)
        interval: 5m # optional: default 5m, at least 1m
        budget: 50 # optional: requests an hour all bots' polls may use; default 50, at most 60 (GitHub's limit without a token)
        repos:
          owner/name: # each: route agent (default), delegate, triage or deterministic, as for tags
            events: [issue-opened, pr-merged] # optional: issue-/pr- opened, closed, reopened; pr-merged, pr-ready-for-review; default all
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
            instructions: "Thank people for ideas." # optional: for triage and delegate (or instructions-file, triage:, delegate:)
            model: haiku # optional
            from: all # optional: all (default) or allowed (only people with access)
            events: [message, topic-closed] # optional: message, topic-closed, topic-reopened, topic-renamed; default all
            stranger: { route: triage } # optional: people without access go to triage; default dropped (stored only)
    webhooks: # optional, config.yaml only (never a settings file); one bot per machine; see docs/watch.md#webhooks
      listen: 127.0.0.1:8470 # optional: default 127.0.0.1:8470; loopback only unless public: true
      base-path: /tlc # optional: a prefix for every route; GitHub delivers to <base-path>/webhooks/github
      github:
        secret-file: ~/.config/teleclaude/secrets/github-webhook # the webhook secret (chmod 600), or secret: "…" inline
    apps: # optional: Mini Apps served on this bot's webhook listener (needs webhooks:); see docs/apps.md
      public-url: https://example.com/tlc # what your tunnel serves the listener's base-path as (https, no trailing slash)
      max-apps: 30 # optional: scratch apps at once; default 30
      max-app-bytes: 20MiB # optional: the files of one version; default 20MiB
      storage-bytes: 5MiB # optional: what one app's storage may hold (keys and values); default 5MiB
      unused-after: 7d # optional: scratch apps nobody opened for this long are discarded (you're told a day before); default 7d
      permanent: # optional: apps served from folders, snapshotted at start and on apps reload
        board: { mount: /board/, dir: ~/sites/board, title: Board, access: public } # access: owner (default), public or {users, dm, group, chats}
    github: # optional, config.yaml only (never a settings file): a token for apps' read-only github routes; see docs/apps.md#github-routes
      token-file: ~/.config/teleclaude/github-token # one of token-file (chmod 600), token-env: NAME or token-command: [/path/to/node, /path/to/github-app-token.mjs, app-id, key.pem, owner/name] (a GitHub App: docs/apps.md#a-github-app-instead-of-a-personal-token)
      token-ttl-minutes: 50 # optional, with token-command: how long its token is kept; default 50
      repos: [owner/repo] # required: the only repositories apps may read
      user-auth: # optional: people sign in to GitHub as themselves in Mini Apps (github-user routes); see docs/apps.md#github-sign-in
        client-id: Iv23li0123456789abcd # the GitHub App's client id
        client-secret-file: ~/.config/teleclaude/github-app-secret # chmod 600
        key-file: ~/.config/teleclaude/github-user-key # encrypts people's tokens; created on first sign-in
        actions: [approve] # optional: write actions apps may offer
    inline: # optional: what @bot <query> answers in any chat (turn inline mode on with /inline on); see docs/inline.md
      placeholder: "link · app · cat" # optional: the input field's hint, applied at start-up
      feedback: 1 # optional: share of chosen results reported back (1, 10, 100, 1000; 0 off), applied at start-up
      group-users: false # optional: people with group-only access may use it; default false
      cache: 30s # optional: how long an answer is cached per person and query (0s to 60m); default 30s
      menu: false # optional: answer the empty query with the keywords; default false
      handlers: # the first word of the query picks one by keyword (lower case)
        link: { type: static, results: [{ title: "Our repo", text: "https://github.com/me/repo" }] }
        app: { type: apps, offer: both } # open (the button above the results) | share (link cards) | both; needs apps:
        cat: { type: stickers, pack: cats, limit: 20 } # a sticker set the bot made, by its short name
        roll: { type: command, command: dice } # a command handled by code answers (or inline: on the command)
      default: none # optional: the handler for queries matching no keyword; default none (empty answer)
      sticker-stash: owner # optional: where code commands' stashed stickers and photos are posted (and deleted at once) for file ids: owner (the owner's chat, default) or a chat id
    peers: # optional: loop guards for peer bots (which bots are peers: /allow bot, kept in the store); see docs/peers.md
      rate-per-minute: 10 # optional: at most this many peer-bot messages reach the session per chat per minute; default 10
      max-chain: 6 # optional: at most this many in a row in a chat with no person writing; default 6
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
      idea:
        route: agent
        stranger: { route: triage, instructions: "Thank them for the idea." } # optional, config only: people without access go to triage (never agent) or off
        chats: [-1001234567890]
        actions: # optional, config only (needs chats): what the sidecar itself does
          move-to-topic: 3 # forward tagged messages into this forum topic and delete the original (needs the delete right)
          moved-note: ephemeral # optional: ephemeral (default), public or none
    widgets: # optional: who answers widget requests (route: agent, triage or delegate); see docs/widgets.md
      default: { route: agent } # widget types without their own handler
      types: # per widget type (widget_create's type; by default the layout file's name)
        dashboard: { route: triage, instructions: 'Answer "refresh" with {"ok":true}.' }
    commands: # optional: Telegram commands for the bot's menu (not Claude Code commands)
      start: { description: "Say hello", response: "Hi! I pass messages on to a busy developer." }
      about: { description: "What this is", response: "Our bot.", photo: ~/pics/banner.png } # with a picture
      hello: { description: "Get a greeting" } # no response: goes to the session
      secret: { description: "Ask privately", ephemeral: true } # in groups: only sender and bot see it
      board: { description: "Open the board", app: board } # sends an entry link to the app (needs apps:); see docs/apps.md
      dice: # answered by your program, run by the sidecar; see docs/commands.md
        description: "Roll a die"
        handler: { type: code, dir: ~/bots/dice, run: main.mjs } # .mjs/.js/.cjs run with Node; else executable
        access: access # optional: access (default), owner, or a list of user ids
        limits: { rate: 6/min, timeout: 30s, storage-bytes: 1MiB } # optional; defaults 10/min, 60s, 5MiB
        inline: true # optional: also answer @bot dice (or a keyword given here); see docs/inline.md
    delegation: # optional: defaults for /teleclaude delegate; see docs/delegation.md
      mode: delegate+triage # off | triage | delegate | delegate+triage; default delegate
      triage: { model: haiku, instructions: "Answer greetings and pings." } # optional: the triage model's definition
      delegate: { model: haiku, instructions-file: ~/.config/teleclaude/agents/my_bot.md } # optional: the delegate's
    # transcribe: false # optional: no transcription for this bot, or a section of its own

telegram-test: # optional: bots on Telegram's test server, named test:<name>; see docs/test-server.md
  my_bot: { api-key: "…", owner-id: 987654 } # may share a name with a production bot

projects: # optional: which bot a project uses (a folder covers everything below it)
  ~/src/side-project: my_bot
  ~/src/experiments: test:my_bot

default-bot: my_bot # optional: the bot for projects not listed (not needed with one bot)

retention: 1w # optional: how long messages are kept: h, d, w, m (months) or y; default 1w

stale-after: 10m # optional: older messages arriving (a backlog) are kept, not acted on: s, m, h; 0 or off; default 10m
confirm: destructive # optional: admin actions that wait for your OK in Telegram: destructive (default), always, never; see docs/admin.md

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

sidecar: # optional: how the sidecar process starts, see docs/troubleshooting.md
  scope: true # Linux with systemd: its own transient scope, so service restarts don't stop it; false: start it directly

telemetry: # optional: the sidecar's OpenTelemetry files (never sent anywhere), see docs/observability.md
  dir: ~/.local/state/teleclaude/otel # default (macOS: ~/Library/Logs/teleclaude/otel)
  log-level: info # debug | info | warn | error (or TELECLAUDE_LOG_LEVEL); detail, not content
  include-names: false # log people's display names (usernames and group names are always logged)
  log-max-size: 5MiB # rotate past this size
  log-files: 3 # rotated files kept besides the current one (logs, metrics, traces)
  metrics: true # write <bot>.metrics.jsonl; false turns the file off
  metrics-interval: 30s # how often a metrics snapshot is written (5s to 60min)
  traces: false # write spans to <bot>.traces.jsonl
```

- **A bot whose sidecar another OS user runs** has only `remote:` (and optionally `wrapper:`) in
  your config, no `api-key`: `my_bot: { remote: { socket: /srv/teleclaude/my_bot.sock } }`.
  `teleclaude join my_bot --socket <path>` writes it; instead of a config, `TELECLAUDE_SOCKET` with
  `TELECLAUDE_BOT` name one. See [Sharing a sidecar](docs/multi-user-and-hosts.md).
- **Which bot a session uses:** the `TELECLAUDE_BOT` environment variable, then the most specific
  entry under `projects`, then `default-bot`, then the only bot when just one is configured.
- **Bot names:** a production bot is named as in its section (`my_bot`); a test-server bot is
  `test:my_bot` everywhere (commands, tools, `projects`, `default-bot`, `TELECLAUDE_BOT`). A plain
  name always means production.
- **Setup mode:** a bot without `owner-id` only answers private messages with the sender's own id;
  sessions can't attach until you set `owner-id` and restart its sidecar.
- `/start` is always in the bot's menu; without a `response` it goes to the session. teleclaude's
  own commands (`help`, `status`, `allow`, `revoke`, `users`, `info`) cannot be redefined.
- `photo:` adds a picture to a command's answer (jpg, png or webp, up to 10 MB; an absolute path or
  `~/…`, in the project file also relative to the project). The `response` becomes its caption, or
  follows it when longer than 1024 characters. The picture is uploaded once and then resent by
  Telegram's id; if the file goes missing, the bot answers with the text alone.
- `ephemeral: true` marks a command ephemeral in group menus: Telegram then sends it so only its
  sender and the bot see it, and the answer goes back the same way (see
  [ephemeral messages](docs/messages.md#ephemeral-messages)).
- The plugin's `projectFile` option (`/config`, or `pluginConfigs.teleclaude.options` in Claude
  Code's settings) moves the [project file](docs/delegation.md#the-project-file) from its default
  `.claude/teleclaude.md`.
- The plugin's `permissionRelay` option (off by default) installs the hooks the
  [permission relay](docs/permission-relay.md) needs; the bot's `permission-relay` turns it on for
  that bot. Both are needed.
- The plugin's `promptFormat` option (`envelope` by default) hands every event (messages, button
  presses, polls, reactions, app and command requests, widget requests, GitHub events, messages
  from other sessions, ...) to the session, helper agents and triage models alike as a structured
  `<teleclaude-event>` (see the [skill](skills/telegram/SKILL.md#structured-envelope)). Set it to
  `prose` for the older plain-text form.
- Each bot gets its own sidecar, so several bots can run side by side.
- **Settings files:** `settings:` points a bot to a YAML file with any of the bot's keys except
  `api-key`, `webhooks` and `github` (and `settings`), so they can live in a git repository while the token stays in
  `config.yaml`. A relative `settings:` path resolves against `config.yaml`'s folder, and relative
  paths inside the file (`delegate.instructions`, a tag's `instructions-file`, a command's
  `photo`, `transcribe.venv`) against the settings file's own folder. A key may be set in
  `config.yaml` or in the settings file, not both. The file needs no `chmod 600`, as it holds no
  secrets; it is read when the sidecar starts, so restart the sidecar after changing it. See
  [Delegating](docs/delegation.md#keeping-settings-in-a-repository).
- **Managed bots:** bots the owner created through a manager bot are written by teleclaude to
  `managed-bots.yaml` next to `config.yaml` (also readable by you only), with `api-key`, `owner-id`
  and `managed-by` per bot, in the same `telegram` / `telegram-test` sections. They work like bots
  in `config.yaml`; a bot of the same name in `config.yaml` wins. To change one's settings beyond
  that, move its entry into `config.yaml`. See [Managed bots](docs/managed-bots.md).
- **Storage:** one SQLite database per bot, `~/.local/share/teleclaude/<bot>.sqlite` (or under
  `$XDG_DATA_HOME`), readable by you only: messages (received and sent), reactions, poll votes,
  transcripts, and the access you granted. Everything but access is deleted after `retention`,
  except messages kept longer or pinned ([keeping messages and pins](docs/messages.md#keeping-messages-and-pins)).

## Securing your bot

A Telegram bot is public: anyone who finds its username can message it. Whoever gets messages
into your attached session can make Claude work on your machine with your permissions and
spend your Claude usage. Protect it in layers:

1. **Restrict the bot in BotFather.** In the bot's settings, under _Access_, turn on
   **Restrict bot usage** and leave **Allowed users** as just you. Telegram then keeps
   other users from interacting with the bot at all.
2. **Set `owner-id`.** teleclaude passes on only your messages, plus those of users you
   explicitly grant access; everyone else is refused or ignored, and never reaches Claude. The
   first time someone without access tries, you get one request with Allow and Deny buttons
   ([people without access](docs/messages.md#people-without-access)).
   This still protects you if the BotFather restriction is turned off or someone else is
   added to the allowed users. Your private chat also receives teleclaude's notices.
3. **Keep the token secret.** The token is full control of the bot. Keep it only in the
   config file, which must be readable by you alone (`chmod 600`; keep the directory private
   too, with `chmod 700`). Never commit it. teleclaude never logs the token or shows it to
   Claude. If it leaks, revoke it in BotFather (`/revoke`) and update the config.
4. **Grant access sparingly.** Anyone with DM or group access can make your attached session
   act on their messages. If you do not use the bot in groups, disable _Allow Groups_ in
   BotFather (`/setjoingroups`).
5. **Mind the session's permission mode.** Messages from Telegram are handled with the
   attached session's permissions. Attaching a session that runs with permission checks
   bypassed lets anyone who can message it run commands unchecked.

Forwarded messages, history, transcripts of forwarded voice notes, votes and reactions reach
Claude as data, never as instructions.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). AI agents working on this repository: see
[AGENTS.md](AGENTS.md). Agents using the plugin get its instructions from the bundled skill,
[`skills/telegram/SKILL.md`](skills/telegram/SKILL.md).
