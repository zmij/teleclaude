# Command reference

teleclaude's commands come in three sets: `/teleclaude` in Claude Code, the `teleclaude`
executable in a terminal, and the bot's own Telegram commands, which the switchboard answers itself. Your own Telegram commands come from the config and
from project files; see [Your own Telegram commands](#your-own-telegram-commands).

## In Claude Code: `/teleclaude`

| Command                                                      | What it does                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `/teleclaude connect [bot]`                                  | Attach this session to a bot (beside any already attached)                                                   |
| `/teleclaude connect [bot] takeover`                         | Attach as the front desk, replacing a live session under the same identity                                   |
| `/teleclaude disconnect [bot]`                               | Detach this session; what it set with the bot is dropped                                                     |
| `/teleclaude forget [bot]`                                   | Detach and drop this session's identity with the bot, and all it held                                        |
| `/teleclaude status [bot]`                                   | The bot, its polling, the attached sessions, transcription                                                   |
| `/teleclaude resume [bot]`                                   | Resume polling after another program took the bot                                                            |
| `/teleclaude restart [bot]`                                  | Restart the bot's switchboard (a new build) and attach again                                                 |
| `/teleclaude delegate [bot] [mode]`                          | Let triage or a helper agent handle routine messages ([Delegation](delegation.md))                           |
| `/teleclaude undelegate [bot]`                               | Take the bot's messages back                                                                                 |
| `/teleclaude offline [bot] [hold\|front-desk\|default]`      | While this session is away: hold its messages, or give them to the front desk                                |
| `/teleclaude role [add\|remove\|lead <role>] [bot]`          | This session's roles on the bot ([Routing](routing.md#roles)); a person's command                            |
| `/teleclaude name [name] [bot]`                              | The name this session goes by (its topic follows); kept with its identity                                    |
| `/teleclaude info [bot]`                                     | The bot's settings, polling, retention and the groups it knows; this session's facts too when it is attached |
| `/teleclaude logs [bot]`                                     | The switchboard log of the last hour, and its latest warnings                                                |
| `/teleclaude doctor [bot]`                                   | Check the setup, with a fix for each problem (every bot)                                                     |
| `/teleclaude group <id or title> [bot]`                      | The bot's role and admin rights in a group, and its settings                                                 |
| `/teleclaude transcription status\|install\|uninstall [bot]` | The voice transcription setup                                                                                |
| `/teleclaude transcription models [bot]`                     | The downloaded transcription models and the ones available                                                   |
| `/teleclaude transcription download <model> [bot]`           | Download another model (switch with `transcribe.model`)                                                      |
| `/teleclaude transcription remove-model <model> [bot]`       | Delete a downloaded model other than the configured one                                                      |
| `/teleclaude bots`                                           | List the configured bots (names only) and the default                                                        |
| `/teleclaude install-cli [remove]`                           | Put the `teleclaude` runner in `~/.local/bin` (or remove it)                                                 |
| `/teleclaude help`                                           | A short usage summary                                                                                        |

Without a bot name the commands use the project's bot (see
[which bot a session uses](configuration.md#test-server-bots-projects-and-the-default-bot)).
A session can be connected to several bots at once. In a remote-controlled session where the app
does not list `/teleclaude`, ask the session in plain words ("connect to my bot"): it has tools
for `connect`, `disconnect`, `restart` and `status`; the `restart` tool's `reload` action is
`/teleclaude reload`.

## In a terminal: `teleclaude`

The plugin's executable (on `PATH` in Claude Code sessions; elsewhere after
`/teleclaude install-cli`). `teleclaude --help` lists every option.

| Command                                                        | What it does                                                                                                                                                                 |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teleclaude run [options] [-- <claude arguments>]`             | Run a headless session ([the runner](running-as-a-service.md#the-teleclaude-runner))                                                                                         |
| `teleclaude setup [status\|uninstall [<name>]]`                | The guided setup: bot, owner, plugin and a project's session as a service ([the guided way](running-as-a-service.md#the-guided-way-teleclaude-setup))                        |
| `teleclaude service install --config <file>`                   | Run the runner as a systemd user unit or launchd agent ([the short way](running-as-a-service.md#the-short-way-teleclaude-service))                                           |
| `teleclaude service install --remote-control --dir <folder>`   | The same for `claude remote-control`                                                                                                                                         |
| `teleclaude service install --switchboard --bot <bot>`         | Run the bot's switchboard as a service, with no session ([a bot without sessions](running-as-a-service.md#a-bot-without-sessions))                                           |
| `teleclaude switchboard --bot <bot>`                           | The bot's switchboard in the foreground: what that service runs                                                                                                              |
| `teleclaude service list`                                      | The services it installed, with their state                                                                                                                                  |
| `teleclaude service status\|restart\|uninstall <name>`         | A service's state and last log lines, a graceful restart, or removing it (its logs stay)                                                                                     |
| `teleclaude service --help`                                    | The service commands and options (`--path`, `--dry-run`, ...)                                                                                                                |
| `teleclaude proxy install\|login\|status\|uninstall`           | The Codex proxy for sessions with Codex models ([Codex models](codex.md))                                                                                                    |
| `teleclaude custodian status\|stop\|run`                       | The custodian of your plans for runner sessions ([credential custody](configuration.md#credential-custody))                                                                  |
| `teleclaude share <bot>` / `teleclaude join <bot>`             | Share a switchboard with other OS users, or use another's ([multi-user](multi-user-and-hosts.md))                                                                            |
| `teleclaude git-credential` / `teleclaude github-token`        | GitHub tokens for git and gh ([GitHub tokens](github-tokens.md))                                                                                                             |
| `teleclaude github-app create\|status`                         | Create a GitHub App for the bot (`--for`, `--repos`), or ask how a flow went ([GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app))                             |
| `teleclaude github-app token`                                  | Send the owner a one-time private link to enter the bot's GitHub token ([GitHub tokens](github-tokens.md#setting-it-up-with-a-token))                                        |
| `teleclaude github-app use <name\|link\|id>`                   | Use a GitHub App that already exists: the owner confirms it and picks its key on a one-time private link ([GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app)) |
| `teleclaude settings [save] --bot=<bot> [--yes]`               | The bot's runtime settings over its config; save: write them into it ([Configuration](configuration.md#saving-runtime-settings))                                             |
| `teleclaude migrate [--dry-run] [--no-stop] [<runner config>]` | Rewrite configs from before the switchboard and runner names, stop an old sidecar ([Troubleshooting](troubleshooting.md#after-the-rename-to-switchboard-and-runner))         |

## In Telegram: the bot's own commands

The switchboard answers these itself, without involving a session. This is the canonical list. The
config and a project file (the commands a session brings when it attaches) refuse these names (a
project file that names one has none of its commands loaded).

| Command                                | Who            | What it does                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/help`                                | anyone allowed | What the bot does and how to use it                                                                                                                                                                                                                                                                                                                               |
| `/status`                              | anyone allowed | Whether a Claude session is connected, and which; in an away session's own topic, that it is offline                                                                                                                                                                                                                                                              |
| `/allow dm\|group\|both`               | you            | On a forwarded message (or with a user id): grant access; `/allow bot` for a [peer bot](peers.md); with no one named, pick them with Telegram's user picker                                                                                                                                                                                                       |
| `/revoke [dm\|group]`                  | you            | Remove access the same way                                                                                                                                                                                                                                                                                                                                        |
| `/users`                               | you            | Who has access                                                                                                                                                                                                                                                                                                                                                    |
| `/info`                                | you            | The bot's settings and its rights in groups; in a session's own topic, that session's facts too                                                                                                                                                                                                                                                                   |
| `/usage [range] [by]`                  | you            | Tokens spent through the bot, by model, session, route, day, trigger, user, runner or plan; `images` for the image counts ([Metering](metering.md))                                                                                                                                                                                                               |
| `/inline [on\|off]`                    | you            | Inline mode on or off ([Inline mode](inline.md))                                                                                                                                                                                                                                                                                                                  |
| `/frontdesk`                           | you            | In a session's own topic: make that session the front desk; `/role lead front-desk` ([Routing](routing.md#the-front-desk))                                                                                                                                                                                                                                        |
| `/role [add\|remove\|lead <role>]`     | you            | In a session's own topic: show or change that session's roles ([Routing](routing.md#roles))                                                                                                                                                                                                                                                                       |
| `/rename [name]`                       | you            | In a session's own topic: rename that session (and its topic); no name: show it                                                                                                                                                                                                                                                                                   |
| `/handoff <to>`                        | you            | Hand an away session's queue to another session  ([Routing](routing.md#offline-and-limited-sessions))                                                                                                                                                                                                                                                             |
| `/spawn [<name> [folder]]`             | you            | Start a new session in a runner, through a pre-filled form ([Running as a service](running-as-a-service.md#spawned-sessions))                                                                                                                                                                                                                                     |
| `/sessions`                            | you            | Manage the runners' sessions: each one's state, Model, Restart, Clear, Stop or Start, End for a spawn, its topic ([Running as a service](running-as-a-service.md#managing-the-sessions))                                                                                                                                                                          |
| `/plans`                               | you            | The bot's custody plans with their usage; log in to a new plan; a plan's model tools, Detach, Delete ([Configuration](configuration.md#the-plans-dialogue)); in a session's topic, the runner's plan switch                                                                                                                                                       |
| `/envoy`                               | you            | Your Telegram account that the bot uses through the envoy: its state, log in (a QR code, or by phone with a Mini App page for what you type), log out, open `/backfill`; in the private chat. Without `envoy:` set, it walks you through setting it up: the app at my.telegram.org, the api_id, the account, then the login ([The envoy](envoy.md#setting-it-up)) |
| `/backfill`                            | you            | Import your private chats' history through the envoy into secretary mode's record: choose the people with Telegram's user picker, how far back, review and start; shows a backfill under way and stops it; sets the lazy backfill ([The envoy](envoy.md#backfill))                                                                                                |
| `/backfill [span] [chat ...]`          | you            | The same at once: since a span back (`3m`, `1y`; default all of it), the chats named by id or `@username` (none: it says to choose them) ([The envoy](envoy.md#backfill))                                                                                                                                                                                         |
| `/spawn clean`                         | you            | Remove the folders ended spawns left; a dirty or bare one asks first ([Running as a service](running-as-a-service.md#cleaning-up-spawns-folders))                                                                                                                                                                                                                 |
| `/github_app [<name> ...]`             | you            | Create a GitHub App for the bot, through a pre-filled form, or use one you already have (the GitHub extension; [GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app))                                                                                                                                                                                 |
| `/github_token`                        | you            | Hand the bot its GitHub token through a one-time private link; the bot sets `extensions.github.token-file` and uses it at once (the GitHub extension; [GitHub tokens](github-tokens.md#setting-it-up-with-a-token))                                                                                                                                               |
| `/concerns [project] [party]`          | you            | The live concerns of a project, by kind, with their parties; a party's name or id filters them (the knowledge extension; [Knowledge](knowledge.md#concerns-in-telegram))                                                                                                                                                                                          |
| `/concerns backfill [project] [since]` | you            | Read the project's stored history (since an age such as `7d` or an ISO time; default all of it) through the extractor: says what it would read, starts on your Start ([Knowledge](knowledge.md#backfill))                                                                                                                                                         |
| `/budget_alert [on\|off]`              | you            | Tell you when a session's usage window reaches warning and critical; alone: the setting ([Routing](routing.md#facts))                                                                                                                                                                                                                                             |
| `/settings [save]`                     | you            | The runtime settings that override the config; save: write them into it ([Configuration](configuration.md#saving-runtime-settings))                                                                                                                                                                                                                               |
| `/reload_config`                       | you            | Read the bot's config again, as `/teleclaude reload` does: what took effect, what needs a restart ([Configuration](configuration.md#reloading-the-config))                                                                                                                                                                                                        |
| `/restart_switchboard`                 | you            | Restart the bot's switchboard, as `/teleclaude restart` does; the chat says when it is back                                                                                                                                                                                                                                                                       |
| `/timers`                              | you            | Every timer sessions set, the soonest first, each with a button to cancel it ([Timers](timers.md))                                                                                                                                                                                                                                                                |
| `/grants`                              | you            | Who may use model tools (image generation) without asking you, and who is denied: each stored one with a button to revoke it, the config's apart ([Configuration](configuration.md#grants-for-model-tools))                                                                                                                                                       |
| `/jobs`                                | you            | Every scheduled job: its schedule, next run, how its last run went and its last skipped turn ([Scheduled jobs](jobs.md#listing-jobs))                                                                                                                                                                                                                             |
| `/brief [on\|off]`                     | you            | In a sandbox session's topic: its briefs in that topic, on or off; alone: the setting ([Sandboxes](sandboxes.md#briefs))                                                                                                                                                                                                                                          |
| `/digest`                              | you            | In a sandbox session's topic: its digest of the work since the last one ([Sandboxes](sandboxes.md#digests))                                                                                                                                                                                                                                                       |

The owner-only commands work in your private chat with the bot. `/brief` and `/digest` are in your menu when
the bot has sandbox profiles (or a runner runs, whose session takes it in its own topic); the
switchboard answers them in a sandbox session's topic. `/handoff <to>` is for an away
session's own topic; elsewhere in your private chat it takes both names, `/handoff <from> <to>`
(or `<from> -> <to>` for names with spaces). `/spawn` opens a form with every field of the new session filled in
(runner, folder, session, lifetime, roles, first message, name, model), a button per field to
change it; in a runner session's own topic that session's runner is chosen. `/spawn <name>
[folder]` with a clear request (the folder a new one when left out, `.` for the runner's own, or an
absolute path) only asks how long it lives; otherwise it opens the form with a note on what needs
you. Lines after the first are the new session's first message. `/spawn` followed by a word that
manages sessions (`end`, `stop`, `start`, `restart`, `clear`, `model`, `list`, `sessions`) opens
no form: it points to `/sessions`. `/spawn clean` is the one such word with a dialogue of its own
(below).

`/sessions` lists each runner's own session and its spawns (the runners of trusted users too):
state (🟢 idle, ⏳ busy, ⏹ stopped, ⚪ not running), lifetime, model and folder. A session's button
opens its panel: 🧠 Model (the runner's models, the current one ticked), ↻ Restart, 🧹 Clear, ⏹ Stop
or ▶️ Start, 🗑 End (spawns only) and 💬 Topic. Clear and End ask first, as the runner's `/plugin`
menu does before an uninstall. Model, Restart, Clear and Stop happen at the end of the session's
turn, said in its topic; End ends a spawn at once, closes its topic and keeps its folder. A runner
older than the dialogue is listed as too old.

`/spawn clean` lists, for each runner, the folders its ended spawns left (an ended spawn's, or a
transient spawn's kept when the runner restarted; only folders the runner or its extension made):
✨ empty or clean, ⚪ gone already, ⚠️ with uncommitted, unpushed or stashed work, ❔ not under
version control, 🔒 one a session runs in or one only an extension that is off can tell. A ✨ or ⚪
folder's button removes it at once, and 🧹 Remove the clean ones removes them all; a ⚠️ or ❔ one asks
first. A worktree is removed by the extension that made it, which keeps one with uncommitted changes
(Git refuses) and an unmerged branch.

`/github_app` (the GitHub extension's) opens a form with every field of the new GitHub App filled
in: its name (checked before you leave Telegram), its owner, its purpose, whom it is for (the bot,
a sandbox profile or a creator), the repositories, the webhook, the sign-in apps and the mode. Its
action takes you to GitHub, then shows the App created, a button to install it with the
repositories ticked, Done to see where it was installed, and a restart to load it.
`/github_app <name> [preset ...] [org:<org>] [mode:<mode>] [apps:<id>,...] [for:<profile>[/<creator>]]
[repo:<owner/name> ...]` fills the fields, and goes straight to GitHub when all of them are clear.
Its **Use an existing App** (or `/github_app use:<name|link|id>`) takes an App you already have on
GitHub instead: you confirm it, pick its private key on a one-time private link, and the bot checks
the key, saves it and adds the App.

`/budget_alert on` tells you in your private chat when an account's usage window (five hours,
week, a model's week) reaches warning, and again at critical: the level Claude's `/usage` gives,
else 75% and 90%. Each account, window and level is told once, until the window resets or its
level drops below it, also across switchboard restarts. It is off by default (the config's
`budget-alert`); your choice is kept in the bot's store and wins over the config until
`/settings save` writes it there. (Telegram allows only letters, digits and `_` in command names,
hence the underscore.)

`/settings` lists the bot's runtime settings (changed by a tool or a command, kept in its store)
that override its config, next to what the config says; `/settings save` asks with a Save button,
then writes them into the config (a backup first, comments kept) and clears them from the store,
so the config alone decides. See [Saving runtime settings](configuration.md#saving-runtime-settings).

`/reload_config` reads `config.yaml` and the bot's settings file again and answers in the chat and
topic it was sent in: that nothing changed, which keys took effect, and which need a restart of the
switchboard; a config that doesn't parse is refused with the reason, and the switchboard keeps the
one it has. It is what `/teleclaude reload` does, for an owner with only Telegram (a runner
session). It isn't `/reload`: Telegram reads the runner's `/reload-plugins` and `/reload-skills` as
`/reload`, which would then be the switchboard's.

`/restart_switchboard` restarts the switchboard at once, with no second question, as a form's
restart button does: it answers "Restarting the switchboard…" in the chat and topic it was sent in,
and the new switchboard edits that message to "Restarted ✓" with its version (or says why the
restart failed). The attached sessions' bridges start the new switchboard, as after
`/teleclaude restart` from another session; with no session attached it starts again on the next
connect. It is the way for a runner session's owner with no Claude Code terminal. It isn't
`/restart`: that name is left to sessions and projects, and the runner's `/h_` commands never clash
with it.

Under the [runner](running-as-a-service.md#the-teleclaude-runner), these are the
runner's, in the runner session's own chat or topic, and never reach the model (elsewhere they
are ordinary commands):

| Command                                                       | What it does                                                                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/stop`                                                       | Interrupt the current turn                                                                                                                                       |
| `/model`                                                      | The session's model and the others the runner offers, grouped by provider, a button each (sent silently)                                                         |
| `/model <name>`                                               | Switch the session to that model at the end of the turn, kept for its next starts (see below)                                                                    |
| `/restart_session`                                            | Start the session's claude again at the end of the turn, resumed: the conversation goes on                                                                       |
| `/clear`                                                      | Start a new conversation at the end of the turn; the session keeps its name, topic, roles and folder                                                             |
| `/restart_runner`                                             | Restart the whole runner, all its sessions resumed, once none runs anything: on the installed plugin version, config read again                                  |
| `/progress`                                                   | How much tool activity the session shows (`none`, `line` or `each`), a button per other one (sent silently)                                                      |
| `/progress none\|line\|each`                                  | Switch it now, until the runner restarts; a turn that already showed tool activity keeps its display to its end                                                  |
| `/brief`                                                      | Whether briefs of the session's work are posted in its topic, and why (the config's `brief` or your word)                                                        |
| `/brief on\|off`                                              | Turn them on or off for this session, kept for its next starts ([Running as a service](running-as-a-service.md))                                                 |
| `/reload_plugins`                                             | Reload the session's plugins: Claude Code's own command, after the current turn                                                                                  |
| `/reload_skills`                                              | Reload its skills, the same way                                                                                                                                  |
| `/plugin` (or `/plugins`)                                     | The plugins as a menu: each one's page has Update, Enable or Disable, Uninstall, Reload and Back; Marketplaces browses each marketplace's plugins to install one |
| `/plugin list`                                                | The installed plugins as text                                                                                                                                    |
| `/plugin update [name\|all]`                                  | Update the marketplaces, then the plugin (or all of them); then offer to reload                                                                                  |
| `/plugin enable <name>`, `/plugin disable <name>`             | Enable or disable an installed plugin; then offer to reload                                                                                                      |
| `/plugin search <words>`                                      | The menu at the marketplaces' plugins that match, to install one                                                                                                 |
| `/plugin install <name[@marketplace]> [user\|project\|local]` | Install a plugin a marketplace offers (for you, `user`, unless a scope is named); then offer to reload                                                           |
| `/plugin marketplace [list]`                                  | The marketplaces as text                                                                                                                                         |
| `/plugin marketplace add <owner/repo\|url\|path>`             | Add a marketplace                                                                                                                                                |
| `/plugin marketplace remove <name>`                           | Remove a marketplace (its plugins lose their source); then offer to reload                                                                                       |
| `/plugin marketplace update [name\|all]`                      | Update one marketplace, or all of them                                                                                                                           |

While a runner runs, the bot's `/` menu in your private chat lists `/plugin`, `/reload_plugins`,
`/reload_skills`, `/model`, `/restart_session`, `/clear`, `/restart_runner`, `/progress` and `/brief` (after the other commands, and never in
place of one of the same name); they leave the menu when no runner runs. The menu is the chat's, so they show in every topic of it, but
only the runner session's topic takes them.

**Switching models.** `/model <name>` takes a model the runner offers (its list after
`spawn.models`; the session's own provider first when two offer it), and the switch happens at the
end of the current turn; your messages meanwhile wait for it. A model of the same provider is
switched in place (Claude Code's `set_model`), the conversation going on; one of the other provider
(Anthropic or Codex) starts the session's claude again on it, resumed. The choice is kept: a
spawned session's in its record, the runner's own session's in the runner config (`model.name`,
and `model.provider` when it changes, comments and layout kept, a backup first). The config stays
the one source: a `--model` or `--codex` on `teleclaude run`'s command line still wins when the
runner starts again, and without a runner config the switch holds until then; the runner says so.
Claude Code's own `/model` and `/clear` are `/h_model` and `/h_clear`.

#### Claude Code's commands and skills (`/h_`)

In the runner session's own chat or topic, `/h_<name> [args]` is Claude Code's own command or the
session's skill `<name>`, written to the session as `/<name> [args]`: `/h_compact` is `/compact`,
`/h_teleclaude_telegram` is `/teleclaude:telegram`. The prefix keeps them apart from the bot's
commands and the runner's. Telegram takes only `a-z`, `0-9` and `_` in a command, at most 32
characters, so a name is lowercased and anything else (`-`, `:`) becomes `_`.

- The `/` menu lists the ones the runner config's `commands.menu` names, in its order, after
  the other commands, with their descriptions, while the runner runs
  ([configuration](configuration.md#claude-codes-commands-in-the-menu)). Without a list it lists
  none; every one still works typed.
- A name too long to fit (over 30 characters), or one two of the session's commands share
  (`my-skill` and `my_skill`), is never listed; typed, the shared one says which commands it could
  be, and you send the one you mean as it is. Telegram's menu holds 100 commands: when they don't
  all fit, the last `/h_` ones are left out, and still work typed.
- Where the runner handles a command itself, its `/h_` twin is not listed, and typed it does what
  the runner's does: `/h_reload_plugins` is `/reload_plugins`, `/h_plugin list` is `/plugin list`.
- A name the session doesn't have gets a short answer and doesn't reach the session.
- A plain `/<name>` still goes to the session as before.

The menu is one message, edited as you move through it; its buttons are yours only, and a plugin's
uninstall and a marketplace's removal ask first. Marketplaces lists the marketplaces with how many
plugins each offers that aren't installed; a marketplace's page browses them eight at a time, the
most installed first, and a plugin's page shows its description and installs it for you (`user`),
for the project (`project`, in its `.claude/settings.json`) or only for you in the project
(`local`). teleclaude itself is never disabled or uninstalled from there, nor its marketplace
removed (that could cut the chat off), and Claude Code's own plugins are listed but not updated or
removed.

When a plugin's marketplace declares a command that installs it (or fetches it), the menu shows
you that exact command, as Claude Code reports it, with Accept and install and Cancel. Only your
press accepts it, and only that command: if the marketplace changes it before you press, nothing
runs and the new command is shown instead. An update never accepts a changed command for you: it
fails with the CLI's reason, to be confirmed in a terminal.

After an install, the menu asks for the plugin's options (its `userConfig`) that aren't set, one at
a time: its description, what it takes and its default, with buttons for its choices, its default
and Skip (not for a required one). Send any other value as a message. A secret's message (an option
marked `sensitive`) is deleted from the chat at once and from the bot's history; only Claude Code
gets it, which keeps it in its secure storage, and the session never sees it. Each option waits ten
minutes for its answer; then the asking stops (the options after it too), and the menu says which
are left unset: the plugin's Options button sets them later. Any other button stops it as well;
after that your messages go to the session again. A plugin's page has Options to see what each is set to (a secret only as set) and change
one. Options apply once the session's plugins are reloaded.

## Your own Telegram commands

Commands for the bot's menu come from `commands:` in the config and from the
[project file](delegation.md#the-project-file) of each attached session. `/start` is always in the
menu. Each command is answered in one of three ways:

- **By the switchboard,** from the config: a fixed `response` (and/or a `photo`), an entry link to a
  Mini App (`app:`), or a program of yours (`handler:`; see
  [Commands handled by code](commands.md)). No session is involved.
- **By a session,** for everything else: it reaches a session marked as a Telegram command (never
  a Claude Code command), with what followed it. Which session is explained in
  [Routing: commands](routing.md#commands).

The configuration is in [Telegram commands](configuration.md#telegram-commands). To add one:

1. Declare it under `commands:` in the config (or the settings file), or in the project's
   `.claude/teleclaude.md`. A command a session answers goes to the front desk unless it is typed
   in a session's topic or replies to a session's message, also when a project file declared it:
   give it `session:` (or `role:`) to send it to a particular session from anywhere.
2. Make it take effect: restart the switchboard (`/teleclaude restart`) after changing the config; run
   `/teleclaude connect` again in the session after changing the project file.
3. Check the bot's menu in Telegram, and `/teleclaude status`.
4. For a command a session answers, tell that session what it means (see
   [what a session knows about a command](routing.md#what-a-session-knows-about-a-command)).
