# Sandboxes

A sandbox is where a [creator](configuration.md#creators-and-sandboxes) builds with the bot: Claude
sessions that act only within a profile you configure. Each creator talks to their own session in
their private chat with the bot (or, in a `per: profile` profile, everyone shares one session). The
sessions run under a runner of their own, `teleclaude run --sandbox <profile>`, normally in a
container that holds nothing of yours. The design is in [design/sandboxes.md](design/sandboxes.md);
what a sandbox may and may not do is in [Security](security.md#creators-and-sandboxes).

## Setting one up

1. **Configure the profile and its creators** in the bot's config (`creators:` and `sandboxes:`, see
   [Configuration](configuration.md#creators-and-sandboxes)). Being listed gives the creators DM
   and group access: no `/allow` is needed. For a runner in a container, set `container: true` on the profile.
2. **Give it a plan.** The sessions need a Claude plan to run on. With
   [credential custody](design/credential-custody.md) set up, name one of your plans in the
   profile's `plan:`. The runner asks your custodian for it over the profile's socket when it
   starts a session; the container never holds your login files. Without `plan:` the sessions use
   whatever login the container has.
3. **Give it repositories,** if it should have any: `repos:` on the profile (shared by its
   sessions) and on each creator (theirs only), each a repository the bot's GitHub extension is
   configured for, with the App of the sandbox's roles installed on it (below), or the bot's
   default App.
4. **Give it roles,** if it should act as an App of its own or take a role's work: `roles:` on
   the profile (its sessions) and on each creator (theirs), naming roles the bot's `roles:`
   defines. A role's `github-app:` is the App the sandbox acts as on GitHub; `/github_app` with
   "For" a role (a new one included) creates and binds one. A role with `settings: true` lets the
   sandbox edit the bot's settings through the settings tools: give one only on purpose.
   (`github-app:` on a profile or creator is refused: bind the App to a role instead.)
5. **Restart the switchboard.** It makes the profile's socket (`socket:` on the profile, or a
   default in its runtime folder) and listens on it.
6. **Start the runner** with that socket, as below: one for the profile, or one per creator.
7. **Ask the creators to open their private chat with the bot** (send it anything, or press
   Start). Until a creator does, the bot can't message them, and their session's terminal is
   yours (see [Before a creator connects](#before-a-creator-connects)).

## The runner

`teleclaude run --sandbox <profile>` keeps the profile's sessions running: one per creator of the
profile (or one for the profile), started when the runner starts, restarted when they exit and
resumed after a restart. Its config, in `.teleclaude.yaml` in the folder it starts in or the file
`--config` names:

```yaml
sandbox: playground # the profile it hosts
bot: my_bot # the bot; needed over ssh
socket: /run/teleclaude/playground.sock # the profile's socket
workspace: /workspace # a folder per creator under it; default ./workspace
creator: 2001 # optional: run only this creator's session (a runner per creator)
contents: /srv/settings/.teleclaude/contents # optional: work in worktrees of this checkout
worktrees: /srv/settings/.teleclaude/contents.wt # optional: where they go; this is the default
claude: claude # optional: the harness's executable
```

Or the same as arguments: `teleclaude run --sandbox playground --socket <path> --workspace <dir>
[--creator <id>]`.
On the switchboard's own host, without a socket, the runner takes the profile's socket from the
bot's config. A runner on another host reaches the switchboard over ssh instead of a socket:

```yaml
sandbox: playground
bot: my_bot
ssh: me@switchboard-host # its authorized_keys entry forces teleclaude relay my_bot --sandbox playground
ssh-command: teleclaude relay my_bot --sandbox playground # optional
workspace: /workspace
```

The profile says the rest: the runner takes no claude arguments, roles or `--codex` (its sessions'
roles are the profile's and the creator's `roles:`). What it does:

- **Workspaces:** `<workspace>/<creator id>/` for each creator (`<workspace>/profile/` for a
  `per: profile` profile), with `work/` (the session's working folder and its repositories),
  `claude/` (the harness's settings and transcripts, `CLAUDE_CONFIG_DIR`) and the runner's state.
  Nothing of yours is read from the runner's home. With `contents:`, the working folder is a
  worktree instead ([below](#a-shared-contents-checkout)).
- **Repositories:** the profile's and the creator's repositories are cloned into `work/<name>` at
  the first start and fetched at every later one. The switchboard mints tokens only for those
  repositories, with the App of the session's roles (the creator's first, then the profile's),
  else the bot's default App. The runner keeps the session's tokens in a file of its own
  (`$XDG_RUNTIME_DIR/teleclaude/sandbox-tokens/<profile>/<creator id>/tokens.json`, mode 0600,
  removed when the session ends), asks for each again a few minutes before GitHub's expiry, and
  points the session at it (`TELECLAUDE_GIT_TOKENS`); git's helper, `teleclaude git-credential`,
  reads it, so `git fetch` and `git push` need no socket (the harness's sandbox allows none). A
  session's sandbox can read its own folder there and no other session's. When a token couldn't
  be refreshed, git says so (and why), and the runner's log has the details. Commits are made as
  the creator's name.
- **Models:** sessions start on the profile's `model`. With `models:`, a session that reports
  another model is stopped, and not started again until its runner restarts. The creator is told
  in their chat which model it was and that you set the list; you're told too, with the list.
  Creators can't switch models (they have no `/model`).
- **Permissions:** with `container: true`, sessions run with `bypassPermissions` (the container is
  the boundary; the harness refuses that as root, so the image runs as an ordinary user). Without
  it, they run in auto mode (`--permission-mode auto`) with the harness's own sandbox on (commands
  stay in it): auto mode lets routine work through, such as edits in the session's folder, and
  turns down what its classifier finds risky, which the session is told, with the reason, and goes
  on without. What auto mode still leaves to a person comes to you: the runner takes the prompt
  (`--permission-prompt-tool stdio`) and the switchboard asks you in the session's own topic of
  your DM, with Allow and Deny, while the creator's DM shows that one waits. Only your press
  decides; nothing the creator writes or presses does. A prompt you don't answer within the bot's
  `permission-relay-timeout` is denied, so the session goes on instead of hanging. This needs no
  `permission-relay` on the bot.
- **Answers:** sessions answer with the teleclaude tools, in the creator's chat and the profile's
  chats; they have no terminal in your chat (but [before a creator connects](#before-a-creator-connects)).
- **Apps:** `app_publish` works from a sandbox: the folder goes as contents (each file uploaded
  over the profile's socket), and the switchboard unpacks it into a private temporary folder and
  publishes it from there, always with `sandbox` isolation and access no wider than the profile's
  chats and creators. Dot files and dot folders are left out, as in any publish.

### One runner per creator

A runner holds the whole profile, or one creator of a `per: creator` profile (`--creator <id>`,
or `creator:` in its config), so each creator can have a container of their own. One runner at a
time for each creator; a whole-profile runner and per-creator runners exclude each other, so a
second one is refused until the first stops. A per-creator runner is told of its creator alone,
and asks tokens and names sessions for them alone.

## Before a creator connects

A bot can message only people who opened their private chat with it. Until a creator has, their
session's terminal is yours: a topic in your DM named after the session and marked "<creator>
not connected yet". Your messages there are your instructions, so you can check the session is
alive and try it out; what it posts without naming a chat goes there.

When the creator first writes to the bot in private (or presses Start), the terminal moves to
them, and you're told once. The topic stays yours only with `owner-terminal: true` on the
profile; otherwise it is marked as moved, and your messages there no longer reach the session.
Requests that need you (escalations, permission prompts) still come to you, in the session's own
topic in your DM: the switchboard makes one for them (again, if you deleted it), though your
messages there no longer reach the session.

## Linux hosts

The harness's sandbox runs commands under bubblewrap, which needs an unprivileged user namespace.
Ubuntu (23.10 and later) restricts those through AppArmor
(`kernel.apparmor_restrict_unprivileged_userns=1`): bubblewrap can't start its nested namespace,
and every command the session runs fails. The fix is the AppArmor profile for bubblewrap from
Claude Code's [sandbox troubleshooting](https://code.claude.com/docs/en/sandbox-troubleshooting):
a profile named `bwrap` for `/usr/bin/bwrap`, with `flags=(unconfined)` and `userns,`. Ubuntu's
own `bwrap-userns-restrict` profile defines a profile of the same name, so move it out of
`/etc/apparmor.d` first, then load the new one. Or run the profile's runner in a container
(`container: true`).

## Health

The `sessions` tool and `/teleclaude status` list every sandbox session the config expects: one
per creator of a `per: creator` profile, one for a `per: profile` profile. For each:

- its profile and creator, and whether the creator has connected;
- whether its runner has claimed it, and whether the session is attached;
- the model its harness reported, and a model it was stopped for;
- when it was last active: its last message in, its last message out, its last finished turn;
- how often its runner restarted it.

A session no runner has claimed, or whose runner has no live session for it, is marked
**missing**, so you can see at a glance that they are all alive.

## In a container

The repository ships a base image, [`Dockerfile.sandbox`](../Dockerfile.sandbox): Node.js 24, the
harness, git and the runner, run as an unprivileged user. A profile that needs more (compilers,
languages, tools) builds its own image `FROM` it.

```sh
docker build -f Dockerfile.sandbox -t teleclaude-sandbox .
```

The container mounts the profile's socket and a workspace, and nothing else of yours.
[`examples/sandbox/`](../examples/sandbox/) has a compose file and the runners' configs: one
service per creator, each with a workspace of its own.

```yaml
services:
  playground-2001:
    image: teleclaude-sandbox
    restart: unless-stopped
    user: "1000:1000" # the socket's owner, or a group with access to it
    command: ["--config", "/etc/teleclaude/runner.yaml", "--creator", "2001"]
    volumes:
      - /run/teleclaude/playground.sock:/run/teleclaude/playground.sock
      - ./runner.yaml:/etc/teleclaude/runner.yaml:ro
      - ./workspace/2001:/workspace
    environment:
      HOME: /workspace
  playground-2002:
    # the same, with 2002
```

The socket is yours, mode `0600`: run the container as your uid, or make the socket reachable to
the container's user some other way. The container's network is open unless you close it; it
reaches the switchboard only through the socket.

## A shared contents checkout

A runner can give each creator a git worktree of one contents checkout, instead of clones of its
own: set `contents:` in its config. A creator's working folder is then
`<contents>/../<name>.wt/<creator id>` (or `<worktrees>/<creator id>`), on the branch
`<creator id>/main`, made from the checkout's current commit the first time. A worktree that is
already there is kept, so you can make them yourself on the host:

```sh
git -C /srv/settings/.teleclaude/contents worktree add -b 2001/main \
  /srv/settings/.teleclaude/contents.wt/2001
```

The intended layout: your bot's settings repository checked out where your own session works,
the shared contents checked out under its `.teleclaude/contents`, and the creators' sessions in
worktrees beside it. The profile's and the creator's `repos:` are then cloned beside the worktree
(`<workspace>/<creator id>/repos/`) and added to the session. Git in the session takes its
credential helper and the creator's name from its environment, so nothing is written into the
configuration the worktrees share. For pushes, the contents repository must be one of the
profile's `repos:`, with its App installed on it.

**In a container**, mount only the creator's worktree and the git folder it points at, never the
settings checkout. A worktree's `.git` is a file that names its git folder by absolute path
(`gitdir: <contents>/.git/worktrees/<creator id>`), which in turn names the shared one
(`<contents>/.git`); so mount both at the same paths as on the host:

```yaml
volumes:
  - /srv/settings/.teleclaude/contents/.git:/srv/settings/.teleclaude/contents/.git
  - /srv/settings/.teleclaude/contents.wt/2001:/srv/settings/.teleclaude/contents.wt/2001
```

and give the runner `contents: /srv/settings/.teleclaude/contents` (only its `.git` is there; the
runner needs it only to add a missing worktree). The git folder holds every branch and object of
the contents, so the session can read the other creators' branches and move their refs; what
reaches GitHub is still up to each creator's role's App. Keep the own-clone mode (no `contents:`) where
creators must not see each other's work.

## Other clients on the socket

Anything that connects to a profile's socket is that profile and nothing more. The plugin's
tools in a runner's sessions find the socket through `TELECLAUDE_SOCKET` and `TELECLAUDE_SANDBOX`,
which the runner sets for its sessions; over ssh, `TELECLAUDE_SSH` (and `TELECLAUDE_SSH_COMMAND`)
instead of the socket. In a bot's client config the same is
`remote: { socket: <path>, sandbox: <profile> }` or `remote: { ssh: <destination>, sandbox: <profile> }`.
Such a client never starts or restarts the switchboard, names no paths (files go as contents),
and attaches no session the runner didn't name. `teleclaude git-credential` and
`teleclaude github-token --repo` in a runner's session read the session's token file instead
(`TELECLAUDE_GIT_TOKENS`, see [the runner](#the-runner)), never the socket. When the switchboard
restarts, the sessions and the runner link again in either order; a session that comes back
before its runner has named it again is told to attach once the runner has, so it needs no restart.

## Briefs

To keep up with a sandbox session without reading its creator's conversation, turn on its briefs:
`brief: true` on the profile, or `/brief on` in the session's topic of your DM (your word there
wins for that session and is kept in the bot's store; `/brief` alone shows the setting). When the
session goes idle after work (three minutes with no turn running, while its prompt cache is still
warm), its runner writes Claude Code's own `/recap` to it, and the switchboard posts the one or two
sentences it gives (the goal, what was done, what is pending) in that topic, quietly:
"📝 playground-alice: Building a maze game; next: the monsters." There is none when nothing
happened since the last brief, or near the rate limit (Claude Code's own warning).

- **Paid from the session's own plan,** cheaply: the recap reuses its prompt cache. The recap's
  turn lands in the session's conversation; it is the runner's own, never counted as the
  creator's message, and nothing of it reaches the creator.
- **Flags:** with briefs on, a turn after which the session says it needs a person
  (`needs_action` in Claude Code's summary of the turn) is posted at once, with a notification:
  "❗ playground-alice needs you: …".
- **Only to you.** Briefs and flags go to your topic for the session (made for it when it has
  none), never to the creator's chat; they are the session's own words, so read them as such.
  `/brief` there is the switchboard's, whoever that topic's messages go to.

## Digests

A digest is what a sandbox session did since its previous digest, for you alone, in your topic of
the session: `/digest` there asks for one now, and a profile's `digest: { at: "20:00" }` asks each
of its sessions every day at that time (the switchboard's time zone). It is made the way a brief
is: when the session is idle, its runner writes `/recap` to it, and the digest is that recap with a
line per turn since the previous digest (when it ended, UTC, and Claude Code's own note on it):

```text
🗞 Digest of playground-alice: 3 turns since 2026-12-17 20:00 UTC.
A maze game with three levels; the monsters are next.
• 2026-12-18 09:12: Drew the map
• 2026-12-18 09:40: Added a second level
• 2026-12-18 10:05: Added a third level
```

- **Caps.** A digest covers at most the last seven days and the last 50 turns; older turns are
  counted ("… and 12 earlier turns, not covered"). `digest: { max-age: 3d, max-turns: 20 }` sets
  both for the profile.
- **Nothing since:** `/digest` says so; the schedule posts nothing.
- **Briefs need not be on.** A digest of a busy session waits until it has been idle three
  minutes; near the rate limit, or when the recap fails, it comes without the recap.
- **A session that isn't running** makes none; its runner keeps its turns for the next digest
  (`briefs.json` in the creator's folder of the workspace). The `/recap` itself covers the session
  as Claude Code sees it; Claude Code's recap takes no range.

## Not yet

Escalation and transcripts for you (step 3 of the design), and app quotas and per-profile prefixes
(step 4) come later.
