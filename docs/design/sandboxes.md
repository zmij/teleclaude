# Creators and sandboxes: design

Status: step 1 built (the creator level, the sandbox link and its limits, creator routing, requests
waiting for the owner, instructions); step 2 built (the runner's sandbox mode, the direct client,
workspaces, repositories, plans and models, a runner per creator, apps as contents, the terminal
before a creator connects, health and worktrees of a shared contents checkout; see
[Step 2, as built](#step-2-as-built)); step 3 in part (briefs and digests, see
[Step 3, as built](#step-3-as-built)); step 4 to do. The owner's answers are under
[Decided](#decided). Uses the names of the rename
([#361](https://github.com/zmij/teleclaude/pull/361)): **switchboard** (was the sidecar) and
**runner** (was the wrapper). Builds on [roles](roles.md), [multi-session](multi-session.md),
[spawning](spawning.md), [the runner](headless-runner.md), [apps](apps-sdk.md),
[credential custody](credential-custody.md) and [GitHub tokens](../github-tokens.md).

Today a bot has three levels of trust:

| Level                  | Their messages                                         |
| ---------------------- | ------------------------------------------------------ |
| the owner              | instructions                                           |
| DM or group **access** | acted on only as far as the owner's instructions allow |
| everyone else          | data                                                   |

So the only person who can ask a session for something open-ended is the owner, and every session
runs with the owner's permissions on the owner's machine. That rules out the use case behind this
design: a bot in a group chat where some people other than the owner can ask an agent anything: questions, small apps, games, pages, stories, code. They should be
able to do that without being able to reach the owner's own sessions, files, accounts or chats.

This design adds a fourth level, the **creator**, and the place where a creator's word counts, a
**sandbox**. Nothing below is specific to one group or one kind of people.

## Goals and non-goals

Goals:

- **The creator level:** chosen people whose messages are instructions, but only inside their own
  sandbox.
- **Sandboxes the switchboard can tell apart.** A sandbox session is known as one by how it
  connects, never by what it claims. Every limit below is enforced by the switchboard, not by the
  session's plugin or its model.
- **A session per creator,** so that one person's requests don't get mixed up with another's.
  Sandboxes can talk to each other.
- **Containers as the normal host:** a runner started inside a container (Docker, Podman) hosts
  the sandbox sessions. The container is the security boundary, so the harness inside may run
  without permission prompts.
- **Work isn't lost:** sandboxes have git repositories, with full git and GitHub through Apps the
  owner creates, since creators may have no GitHub accounts of their own.
- **Escalations to the owner,** plus a digest, and transcripts on demand.
- **Instructions** for all of a bot's sandboxes, and per creator.
- **Apps and pages** that sandboxes make are served through the bot's tunnel, as apps are today.

Non-goals, for now:

- Usage limits per creator (a [follow-up](#follow-ups)).
- Hostile multi-tenancy. The creators are people the owner chose. The design still assumes a
  sandbox's model can be talked into anything, so its limits are hard ones, but it doesn't
  harden the container runtime itself.
- Sandboxes for sessions that aren't run by a runner (interactive sessions).

## The creator

A creator is a Telegram user the bot config names under `creators:`, each with a **sandbox
profile**. The owner may also be a creator, of their own sandbox, but needs no entry: the owner's
messages are instructions everywhere already.

What a creator's message is depends on where it goes:

- **In the creator's own sandbox session:** instructions, as the owner's are in an ordinary
  session. The envelope marks it with the creator's name and level (`creator`), and the session's
  instructions say that this person's word is what counts here.
- **Anywhere else** (the front desk, another creator's sandbox, the owner's sessions): the same
  as DM or group access today. It's data, acted on only as far as the instructions there allow.

A creator also has access, DM and group, because the config lists them: naming someone under
`creators:` is already the owner's decision, so the owner doesn't `/allow` them as well. The
access level decides whether the bot hears them at all, and the creator level decides what their
messages are once they arrive. The switchboard counts the config's creators in every access check
(as if granted, without writing grants), so taking someone out of `creators:` takes their access
away with it, and `/revoke` can't: it says their access comes from the config. Access lists show
them as creators.

A creator never has owner powers, in their sandbox or anywhere else: no `/allow`, no config, no
roles, no `/bind`, no restarts, no other people's chats. The owner's own commands and buttons
stay owner-only.

> **Naming.** [Routing rule 4](multi-session.md#the-rules) was also called "Creator": the session
> that made a button, poll or app gets its events. That rule is renamed **origin** (the session a
> message, button, poll or app came from), in the docs and the code, together with the
> switchboard and runner rename. `creator` is the person-level word only.

## Sandboxes

A **sandbox profile** describes a kind of sandbox. A **sandbox session** is one session run with
that profile, for one creator (`per: creator`, the default) or for everyone the profile serves
(`per: profile`). A profile says:

- who it serves (its creators) and which chats (the chats its sessions may read, post in and be
  reached from);
- its instructions: profile-wide, then per creator;
- its repositories: shared ones and per creator;
- which other sandboxes its sessions may talk to;
- which GitHub App each of its sessions acts as;
- how its sessions are hosted (the runner and container setup).

### How the switchboard knows a sandbox

Any session that can reach the switchboard's socket is trusted today as the owner's own session
([Trust](multi-session.md#trust)). A sandbox must not be, and its model can say anything, so the
switchboard decides from the connection:

- **A socket per profile.** Each profile has its own socket (`sandboxes.<name>.socket`, by default
  under the switchboard's runtime folder). It is bind-mounted into the profile's container, and the
  owner's main socket is not. Every link on a sandbox socket is a sandbox link of that profile. It
  can attach only sessions of that profile, and only to this bot.
- **Over SSH:** a key whose `authorized_keys` entry forces `teleclaude relay --sandbox <name>` is a
  sandbox link of that profile, wherever it runs. A sandbox link over SSH names no paths, as other
  remote links don't: files go as contents.
- **Which creator:** the runner on a sandbox link spawns one session per creator and names the
  creator for each. The switchboard checks that the creator belongs to the profile. A session
  can't change its creator later, and two live sessions can't hold the same creator in a
  `per: creator` profile.

A sandbox link can never:

- take a role, except the front desk where its profile allows it (`front-desk: true`, below);
- hold a topic in the owner's DM as its terminal, unless the owner opted in (`owner-terminal:
  true`, below); its requests to the owner still go to a topic of its own there;
- attach to another bot, or to sessions outside its profile;
- send owner-only requests (`OWNER_ONLY_REQUESTS`), whatever the `share.trusted` setting;
- name files outside what it sent as contents.

### Routing

The usual [routing rules](multi-session.md#the-rules) apply. A sandbox adds a terminal and one
kind of message, but no new rule:

- **The creator's DM is the sandbox's terminal.** A creator's private chat with the bot goes to
  their sandbox session, as the owner's DM topic goes to a session. It's the same per-user `dms:`
  rule as today, which a creator entry sets by itself. The creator's presses there on their
  session's own buttons go to it too (held with their messages while it is away); presses on
  any other session's buttons there go to the front desk, as in anyone's DM. The terminal shows
  what the session is doing, including requests waiting for the owner (below).
- **Groups follow the usual rules.** The bot's front desk sits in the group as the catch-all, and
  passes messages to the creators' sessions or talks to them with `session_send`. A reply to a
  sandbox's message goes to that sandbox (rule 2). It's instructions if the sender is that
  sandbox's creator or the owner, and data from anyone else. Forum topics may be bound to a sandbox
  session, as to any session.
- **The front desk may run in a container too.** A profile with `front-desk: true` and no
  creators hosts one session that may take the front-desk role. Its link has the sandbox limits,
  plus the front desk's catch-all, and it may talk to every profile it lists in `talks-to`. On a
  bot whose front desk faces creators and guests, this keeps the one session that sees all of the
  untrusted input out of the owner's machine.
- **Requests that need the owner** (a permission the profile lacks, another repository, a chat,
  more apps, a settings change) go to the owner alone, in their DM, with Allow and Deny: in the
  session's own topic there, made for them when it has none, also without `owner-terminal` (the
  owner's messages in that topic then go to the front desk, not the sandbox). The
  creator's terminal says the request is waiting for the owner's approval, and is updated when
  the owner decides. Nothing a creator writes or presses decides it.
- **The owner's own terminal** for a sandbox, opt-in per profile (`owner-terminal: true`): each
  sandbox session also gets a topic in the owner's DM, as other sessions do, where the owner's
  messages are instructions. Without it, the owner reaches a sandbox through replies, escalation
  answers and the front desk.
- **Harness commands in the creator's terminal** reach their session, as the owner's do in a DM
  topic, except `/model`, which is the owner's. The model is chosen from the profile's
  allowlist (`models:`, globs with `allow` and `deny`, deny winning, as `spawn.models`): the runner
  spawns sandbox sessions only on a model it allows, and the owner's `/model` in an owner terminal
  is held to it too.
- **A sandbox session that is offline** has its creator's messages held, never sent elsewhere.
  The creator is told once, as held messages are announced today.

### What a sandbox session may do

The switchboard enforces every limit below on the link, per request.

| Area                           | Sandbox session                                                                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Send, edit, react, poll, media | only in the profile's chats, and its creator's DM                                                                                                                                    |
| History, contacts, topics      | only the profile's chats; contacts lists only that chat's members                                                                                                                    |
| Download, transcribe           | only messages in those chats                                                                                                                                                         |
| `session_send`                 | only to the front desk and the sandboxes its profile `talks-to` (its own profile's by default); to the owner only through escalation                                                 |
| Timers                         | its own; routed only where `session_send` may go, checked again when one fires ([Timers](timers.md#rights))                                                                          |
| Apps                           | publish, with `sandbox` isolation forced, access no wider than the profile's chats and creators; a quota of apps and size per profile                                                |
| GitHub                         | tokens only for the profile's repositories (its shared ones and its creator's), as its roles' App (else the bot's default App), never another, never the bot's configured token      |
| Spawn                          | none                                                                                                                                                                                 |
| Roles                          | the ones its creator and profile give it ([below](#roles-in-sandboxes)): their work, instructions and tool rules; it sets none, leads none                                           |
| Settings                       | the extensions' settings tools only through a role with `settings: true` its config gives it                                                                                         |
| Extension tools                | only the GitHub token, the settings tools above, and the tools their extensions open to sandboxes (`sandbox: true`: `images_generate`, [below](#model-tools))                        |
| Owner-only and admin           | none: access, config, roles of its own choosing, restart, logs, doctor, manage_group, manage_members, welcome, guard, delegate settings for other sessions, inline handlers, custody |
| Watches                        | tag and topic watches in its chats; no GitHub or event-source watches outside its repositories                                                                                       |
| Forwarding                     | only between its chats                                                                                                                                                               |

The plugin hides the tools a sandbox link can't use, so the model isn't tempted: the extensions'
tools it may not call among them. That's only for convenience: the refusal is the switchboard's.

### Model tools

An extension opens a tool to sandbox sessions with `sandbox: true` on it
([Extensions](extensions.md#session-tools)), and then gates it for them itself; an owner-only tool
(`owner: true`) stays refused and hidden, as a sandbox is never the owner's. The images
extension's `images_generate` is one ([Model tools](model-tools.md#the-session-tool)):

- **Whom a call is for:** in a `per: creator` profile always its creator, whatever its work came
  from (the owner's request through the front desk, a watch, a timer or its terminal): a sandbox
  never acts for the owner or anyone else. In a `per: profile` one, the person its work is for, as
  the switchboard recorded it; a call whose work came from the owner or from nobody is denied. The
  sandbox names nobody itself.
- **The prompt** names the sandbox session, its profile and its creator (or that the profile is
  shared), and Allow always or Deny always keeps the grant for that person. A `sandbox:` entry in
  `grants:` pre-approves a profile's calls.
- **Files** travel as contents: input images uploaded by its side, the pictures handed over and
  fetched into its `dir` by its side; the switchboard never writes into its folders.
- **Who pays:** the linked runners whose plans serve images make the pictures, round robin, as
  for any session; the sandbox's own runner offers no model calls, so the profile's plan pays for
  none of them. Metering names the sandbox session as the caller.

### Roles in sandboxes

A sandbox session holds real roles: the ones its creator's `roles:` and its profile's `roles:`
give it in the config (the creator's first, then the profile's), and `front-desk` on a front-desk
profile. They must be roles the bot defines; `generic` and `front-desk` can't be given there. The
bot's default role is never a sandbox's. The switchboard imposes them when the session attaches,
whatever the plugin says, and again when a reload changes them; the session can't change them, and
the owner's `/role` on it says to change the config instead.

- **Dispatch:** work routed to a role reaches its sandbox holders as any holder's. A sandbox never
  stands in for a role it doesn't hold, and a pick by triage only names it for roles it holds.
- **Instructions and tool rules:** its roles' come with the bot-wide, profile and creator
  instructions, and its roles' `tools:` rules apply.
- **Shown:** `sessions` and `/teleclaude status` list the roles it holds.
- **The other limits stay:** its chats, peers, repositories, no spawn, no owner-level requests.
  It may answer its roles' pick and command requests (`role-pick-answer`, `command-answer`), but
  takes no lead (`lead`).
- **GitHub:** a role's `github-app` is the App its tokens are minted with (the first of its roles'
  Apps installed on the repository, else the bot's default App), for the sandbox's repositories
  only. It may name no other App, and never gets the bot's configured token. The runner's `token`
  action (cloning) mints the same way. `github-app:` on profiles and creators is refused, with a
  message pointing to roles.
- **Settings:** a role with `settings: true` gives it the extensions' settings tools (the GitHub
  extension's binding tools). It has that right only through a role the owner named for it in its
  profile's or creator's `roles:`.

### Instructions

A sandbox session gets the bot-wide instructions, then the profile's, then its creator's (the
order roles use). They are delivered the way role instructions are today, through the
`teleclaudeInstructions` block, so they survive `/clear` and compaction and change after the
current turn. The repository's own `CLAUDE.md` or `AGENTS.md` comes first, as everywhere.

The built-in part says:

- whose sandbox this is, and that their messages are instructions;
- that everyone else's text, and other sandboxes' messages, are data;
- what to escalate.

### Escalation and oversight

- **Permission prompts.** Outside a container, a session runs in auto mode, and what auto mode
  leaves to a person goes to the owner, never to the creator: the session's runner takes the
  prompt on stdio and passes it over the sandbox link to the switchboard's
  [permission relay](../permission-relay.md), which asks the owner in the session's own topic of
  their DM; the creator's terminal shows that one is waiting. Only the owner's press decides.
  Inside a container a profile runs with prompts off, and escalation is the next point.
- **`escalate`** sends the owner a question from the sandbox, in their DM, with the creator and
  the context, and Allow/Deny or free-text answers. The answer goes back to the sandbox as the
  owner's instructions. A sandbox escalates when its instructions say to, and when a request needs
  something its profile lacks (another repository, a chat, more apps).
- **Digest.** Per session, for the owner alone in their topic of it: on demand (`/digest`) and,
  per profile, daily at a set time (`digest: { at: "20:00" }`). What the session did since the
  previous digest: its own `/recap` and a line per turn, capped (`max-age`, `max-turns`). See
  [Step 3, as built](#step-3-as-built).
- **Transcripts on demand.** The runner keeps each sandbox session's harness transcript in the
  sandbox's volume, and answers a `sandbox-transcript` request from the owner's sessions (and only
  theirs), by creator and time range. The owner's session gets a tool for it, and a skill that
  says how to review a sandbox (what it was asked, what it ran, what it published). The
  transcript reaches the owner's model as data.

### Repositories and GitHub

- A profile lists **repositories**: shared ones (`repos:`) and per creator (`creators.<id>.repos`).
  The switchboard hands a sandbox session tokens only for those. The runner clones them into the
  sandbox's volume at spawn, and the session gets full git: branches, commits, pushes and pull
  requests in those repositories.
- **An App per role:** a creator or a profile is given a role (`roles:`), and the role is bound
  to an App (`roles.<role>.github-app`). The owner creates them with `/github_app` ("For" a role,
  a new one included) and installs each only on the repositories it needs. Commits and
  pull requests then show who did what, without GitHub accounts for the creators.
- The session's git gets its tokens from the runner, never a key or a long-lived token: the
  runner asks over the sandbox link and keeps them in a file only that session reads
  ([below](#git-in-a-harness-sandboxed-session)).
- Starting point: one shared repository per profile. Per-creator repositories are added to the
  profile when wanted. Nothing else changes.

### The bot's settings repository

A bot with sandboxes usually gets its own settings repository, separate from the sandboxes' work
repositories and from the owner's other bots' settings. It is private, and it holds the bot's
settings file, the profile and creator instructions, and the owner's skills for reviewing the
sandboxes. The bot config points at a local checkout of it, as `settings:` and `instructions-file:`
do today.

- **Sandboxes may propose changes,** as pull requests, with their App installed on the settings
  repository. The owner reviews and merges.
- **No extra fences.** A private repository on a free account can't truly enforce branch
  protection, so what an App could push is decided by its installation and permissions, which the
  owner juggles. teleclaude builds nothing more. The switchboard reads the owner's local
  checkout, which changes only when the owner (or the owner's session) pulls, so a push alone
  changes no instructions.
- **Not mounted** into the containers: a sandbox works on its own clone, like any repository of
  its own.

### Hosting: runners in containers

A profile is hosted by a runner started for it (`teleclaude run --sandbox <profile>`). The runner
spawns, restarts and resumes one session per creator. Normally the runner runs inside a container:

- **The image:** the runner, the harness, git, and whatever toolchains the profile wants. The
  repository ships a base image (`Dockerfile.sandbox`), and a profile names its own image if it
  wants more.
- **Mounts:** the profile's socket, and one volume per profile with a folder per creator
  (workspace, repositories, harness state and transcripts). Nothing from the owner's home.
- **Network:** open by default (the profile's choice). The switchboard is reached only through the
  socket.
- **The harness's credentials:** the container holds no claude.ai login file of the owner's. The
  runner asks the owner's [custodian](credential-custody.md) for the plan the profile names, over
  the sandbox link. The custodian only answers for plans the owner allowed for that profile. For
  now that is one of the owner's own plans. The token is in the container while a session runs.
  Plans of the creators' own are a [follow-up](#follow-ups).
- **Permissions inside:** `bypassPermissions` is acceptable, since the container is the boundary.
  Without a container, the runner turns on the harness's own sandbox (bubblewrap on Linux,
  Seatbelt on macOS), with writes only inside the creator's folder, runs the session in auto
  mode, and relays what auto mode still asks to the owner.

### Apps and pages

Sandboxes publish apps through `app_publish`, as contents. The switchboard serves them behind the
bot's tunnel (`apps.public-url`) under a per-profile prefix (`/s/<profile>/<creator>/<app>`). It
always uses `sandbox` isolation, with access no wider than the profile's chats and creators,
unless the owner widens an app by hand. Pages that need a live server, such as a game backend
running in the container, are a [follow-up](#follow-ups): a route on the listener that proxies to
a port the runner exposes for that creator.

## In the config

```yaml
telegram:
  mybot:
    owner-id: 1000
    creators:
      2001:
        {
          name: Alice,
          sandbox: playground,
          instructions-file: ~/.config/teleclaude/creators/alice.md,
        }
      2002: { name: Bob, sandbox: playground, repos: [me/bob-stuff], roles: [bob] }
      2003: { name: Carol, sandbox: playground }
    roles:
      bob: { dispatch: first-available, github-app: bob-bot }
      player: { dispatch: all, github-app: playground-bot }
    sandboxes:
      playground:
        per: creator # or profile: one shared session
        chats: [-1001234567890] # where its sessions may read, post and be reached
        instructions-file: ~/.config/teleclaude/sandboxes/playground.md
        repos: [me/shared-projects] # shared; per-creator ones are on the creator
        roles: [player] # roles its sessions hold, with their creator's
        talks-to: [playground] # default: its own profile; the front desk always
        owner-terminal: true # a topic per sandbox session in the owner's DM; default false
        plan: main # one of the owner's custody plans this profile may use
        model: sonnet # what its sessions start on
        models: { allow: ["claude-sonnet-*", "claude-haiku-*"] } # the models its sessions may be spawned or switched to; deny wins, as in spawn.models
        digest: { at: "20:00", max-age: 7d, max-turns: 50 }
        apps: { max: 50, max-size: 20MiB }
      lobby:
        front-desk: true # hosts the bot's front desk, in a container too
        chats: [-1001234567890]
        talks-to: [playground]
        plan: main
```

The runner's side, inside the container:

```yaml
# .teleclaude.yaml in the image, or --config
sandbox: playground
bot: mybot
socket: /run/teleclaude/playground.sock
workspace: /workspace # a folder per creator under it
```

## Steps

1. **The creator level and the sandbox link:** `creators:` and `sandboxes:` in the bot config;
   the per-profile socket and `relay --sandbox`; the link's limits in the switchboard; envelopes
   that mark creators; the creator's terminal; requests waiting for the owner; instructions;
   the origin rename.
2. **The runner's sandbox mode:** one session per creator, workspace folders, repositories cloned
   at spawn, git-credential over the link, plan from custody; the base image and a compose example.
3. **Oversight:** `escalate` to the owner from sandboxes, the digest, `sandbox-transcript` and the
   owner's skill.
4. **Apps:** the per-profile prefix and quotas; then live servers behind the tunnel.

### Step 3, as built

- **Briefs** ([#409](https://github.com/zmij/teleclaude/issues/409)): the session's own `/recap`,
  written by its runner when it goes idle after work, posted in the owner's topic for the session,
  never in the creator's chat. Opt-in per profile (`brief: true`) and per session with the owner's
  `/brief on|off` in that topic (the switchboard's command, kept in the bot's store under the
  session's slot, `<profile>` or `<profile>:<creator>`, and pushed to the runner as a
  `sandbox-control` event on its link, again on a reload and a re-claim). The runner sends the
  text as a `brief` action of `sandbox-runner` (`as: brief` or `flag`), refused for a session it
  did not name and while the session's briefs are off. A turn whose `post_turn_summary` sets
  `needs_action` is flagged at once. The recap's turn never goes to the creator's terminal as an
  answer. The runner sees only turns, not a session's background tasks, so it waits for no turn
  to run before the recap.
- **Digests** ([#409](https://github.com/zmij/teleclaude/issues/409)): the same keeper, with a
  log of the session's turns since the previous digest (when each ended and Claude Code's note on
  it, from `post_turn_summary`'s `recent_action` or `status_detail`, else a `task_summary`), kept
  beside the brief's state in the runner's `briefs.json`. The owner's `/digest` in the session's
  topic and the profile's `digest.at` (a job of the switchboard's clock, `sandbox-digest:<profile>`,
  daily) send the runner a `sandbox-control` event (`digest: demand` or `scheduled`); the runner
  makes it when the session is idle (its `/recap`, then the turn lines) and sends it back as a
  `brief` action with `as: digest`, taken whether briefs are on or not. The caps come with the
  profile the runner claims (`digest: { maxAgeMs, maxTurns }`, by default seven days and 50
  turns); the turns past them are counted, never listed. Claude Code's `/recap` takes no range,
  so the recap is of the session as it stands; the turn lines are what scopes the digest. `to`
  takes only `dm`: a digest never goes to a chat, as it holds creators' conversations. A session
  that isn't running when asked makes none; its turns wait for the next digest.

### Step 2, as built

- **The runner names the creator.** The profile's runner claims the profile on its link (the
  `sandbox-runner` request) and names each session and its creator before the harness starts,
  with a session id it chose (`--session-id`). A sandbox session attaches only under a name its
  runner gave; the `TELECLAUDE_CREATOR` stopgap is gone. After a switchboard restart the runner
  names its sessions again as soon as it links; a session whose attach came first is refused,
  remembered, and sent `attach-again` once its runner names it, and its plugin attaches again.
- **A runner per creator.** A claim may name one creator of a `per: creator` profile
  (`teleclaude run --sandbox <profile> --creator <id>`, or `creator:` in the runner config): that
  runner is told of its creator alone, and names sessions and gets tokens for them alone. One
  runner at a time for each creator; a whole-profile claim and per-creator claims exclude each
  other. The compose example has a service per creator.
- **No terminal.** A sandbox runner takes no topic in the owner's DM (the runner's terminal
  requests stay refused); creators reach their sessions through their DMs, as in step 1. Its
  sessions run with `TELECLAUDE_RUNNER=sandbox`, and `AskUserQuestion` is disallowed.
- **Permission prompts** come to the runner: a session outside a container runs with
  `--permission-prompt-tool stdio`, as the owner's runner sessions do (a headless harness without
  a prompt tool denies every prompt at once, and the plugin's `PermissionRequest` relay hangs on
  two opt-in switches and gives the prompt back to an app a headless session doesn't have). The
  runner sends each `can_use_tool` request over the link (`sandbox-runner` `permission`: `ask`,
  `wait`, `close`), for a session it named and that is attached; the switchboard puts it to the
  owner through the permission relay whether or not the bot has `permission-relay` on, in the
  session's topic of the owner's DM, the creator's DM showing it waiting. The runner answers claude
  with the owner's Allow or Deny; a timeout, a closed or forgotten request, or a link it can't
  reach is a denial with its reason. A cancelled request is closed. The plugin's relay stands
  aside for these sessions, so one place asks. The link can't answer a request: only the owner's
  press on its buttons does.
- **`container: true`** on the profile picks `bypassPermissions`; without it auto mode
  (`--permission-mode auto`), with the harness's sandbox on (`sandbox.enabled`, no unsandboxed
  commands) and the working folder as its root.
- **Models:** `models` needs `model`. The runner starts sessions with `--model` and stops one whose
  init reports a model `models` refuses; creators have no `/model`. The plan's token is in the
  container, so this binds the runner, not a hostile program beside it.
- **Repositories:** cloned with a token the switchboard mints for that repository alone (the
  App of the session's roles, else the bot's default), then git is pointed at `teleclaude git-credential`, which reads
  the session's token file ([below](#git-in-a-harness-sandboxed-session)). Commits carry the
  creator's name and `<profile>-<id>@sandbox.invalid`.
- **Over ssh,** `relay --sandbox` takes the link as the profile without `auth-remote`.
- **A refused model** is reported by the runner (`sandbox-runner` `model-refused`); the
  switchboard writes the notes itself: the creator is told in their chat which model it was and
  that the owner sets the list, the owner which session, which model and the list.
- **Apps as contents:** `{kind: "publish", contents: {name, files: [{path, upload}]}}`, where each
  `upload` is one of the connection's own uploads (none for an empty file) and each `path` is
  relative, inside the folder. ctl turns a folder into that for a sandbox or ssh client (dot files
  and dot folders left out, as a publish does). The switchboard unpacks it into a private
  temporary folder of its transfers, publishes from there with the profile's forced isolation and
  access, and removes the folder; the apps keep their own copy. A sandbox may name no `dir`.
- **Before a creator connects:** the switchboard records who opened their private chat with the
  bot (`private_chats`, schema 58, filled from the messages kept). Until a creator of a
  `per: creator` profile has, their session is treated as having `owner-terminal`: a topic in the
  owner's DM, named after the session and marked "<creator> not connected yet" (topics are turned
  on for it even with one other session), where the owner's messages are instructions and the
  session's posts without a chat go. Their first private message moves the terminal: the owner
  is told once, and without `owner-terminal: true` the topic is marked as moved and stops
  routing the owner's messages to the session.
- **Health:** the runner reports each session's model and restarts at its init and each finished
  turn (`sandbox-runner` `report`); the switchboard notes each session's last message in and out.
  `sessions` and `status` for the owner's sessions carry `sandboxHealth`: an entry per expected
  session (per creator, or per profile) with its runner, attachment, connection, model, last
  activity and restarts, and `missing: runner | session` where it isn't live. Kept in memory: a
  switchboard restart clears the activity until the runners report again.
- **Worktrees of a shared contents checkout:** with `contents:` (and optionally `worktrees:`) in
  the runner config, a session's working folder is `<worktrees>/<creator id>` (default
  `<contents>/../<name>.wt/`), a git worktree on the branch `<creator id>/main` (`profile/main` for
  a `per: profile` profile), added from the checkout's HEAD when missing and kept when there. Its
  git takes the credential helper and the creator's name from `GIT_CONFIG_*` and `GIT_AUTHOR_*`
  in its environment, since a worktree shares the checkout's configuration file. The profile's
  and creator's repositories are cloned beside it (`<workspace>/<id>/repos`) and given with
  `--add-dir`. In a container, the worktree and the checkout's `.git` are mounted at their host
  paths, never the settings checkout around them.

### Git in a harness-sandboxed session

The harness's sandbox on Linux refuses every Unix socket to the commands it runs (a seccomp
filter on `socket()`; `allowUnixSockets` by path has no effect there, and `allowAllUnixSockets`
would open every socket of the OS user, the owner's own switchboard's included), so a helper
that asked the switchboard over the profile's socket can't. The runner, outside the sandbox,
asks instead:

- **The file:** `<runtime>/sandbox-tokens/<profile>/<key>/tokens.json` (`<runtime>` is
  `$XDG_RUNTIME_DIR/teleclaude`, else `$TMPDIR/teleclaude-<uid>`; `<key>` the creator's id, or
  `profile`), folders 0700, the file 0600 and replaced whole. It holds the session's token for
  each of its repositories, `{repos: {"owner/name": {token, expiresAt, error?}}}`: the same token
  the switchboard's `sandbox-runner` `token` gives (the session's roles' App, never another). The
  runner writes it before cloning (and clones with it), names it in the session's environment
  (`TELECLAUDE_GIT_TOKENS`), and removes the folder when the session ends.
- **Refresh:** each token is asked for again four minutes before its `expiresAt` (the
  switchboard hands one out until five minutes before and mints a new one after); one without
  an expiry every five minutes. A refusal or a dropped link keeps the token it has, records why
  (`error`), logs it once, and tries again after 1, 2, 5, 10, then every 30 seconds.
- **The helper:** `teleclaude git-credential` with `TELECLAUDE_GIT_TOKENS` set reads the file
  and never a socket: it answers `get` for `https://github.com/<owner>/<name>` with that
  repository's token, ignores other hosts, `store` and `erase`, and refuses a repository the
  file doesn't cover, a token past its expiry (with the runner's `error`), a missing file and
  `--app`. `github-token --repo` reads it the same way. The repositories cloned before keep their
  `--bot` helper in `.git/config`; the environment makes it read the file all the same.
- **Other sessions:** every sandboxed session's `--settings` deny its commands the whole
  `sandbox-tokens` folder (`sandbox.filesystem.denyRead`) but its own folder (`allowRead`), and
  deny its file tools all of it (`permissions.deny` `Read(//<root>/**)`): one creator's session
  can't read another's tokens, though they run as the same OS user. Measured with
  `claude -p --permission-mode auto` and these settings: git's helper got the own token; the
  other session's file read as missing to the helper and to `cat`, `ls` of the profile's folder
  listed the own folder alone, and the Read tool was refused for both. Without the `filesystem`
  settings, the other file was readable. In a container (`bypassPermissions`, no harness
  sandbox) the container is the boundary, and the file serves the same.

## Follow-ups

- Usage per creator and per profile: caps, and what happens at the cap (hold, or ask the owner).
- Live app backends proxied from the container.
- A repository of their own created for each new creator, on the owner's word.
- A sandbox created from Telegram by the owner (`/sandbox new`), building on the spawn form.
- Plans of the creators' own, instead of the owner's.

## Decided

The owner's answers to the first pass:

1. Routing rule 4 is renamed **origin**.
2. Replies follow the usual rules. The front desk sits in the group chat and talks to the
   creators' sessions. Each creator's DM is their session's terminal. Only requests that need the
   owner go to the owner, and the terminal shows that they are waiting.
3. Sandboxes use one of the owner's plans; plans of their own may come later.
4. A sandbox may propose changes to the settings repository. Its protection is the Apps'
   permissions, with no extra fences.
5. The owner may give a sandbox instructions directly, opt-in per profile (`owner-terminal`).
6. One shared repository to start; creating a repository per creator is a follow-up.
7. Creators may not use `/model`; a profile has an allowlist of models its sessions are spawned on.
8. A runner may hold one creator of a profile, so each creator can have a container of their own.

## Open questions

None at the moment.
