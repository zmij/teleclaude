# Sandboxes

A sandbox is where a [creator](configuration.md#creators-and-sandboxes) builds with the bot: Claude
sessions that act only within a profile you configure. Each creator talks to their own session in
their private chat with the bot (or, in a `per: profile` profile, everyone shares one session). The
sessions run under a runner of their own, `teleclaude run --sandbox <profile>`, normally in a
container that holds nothing of yours. The design is in [design/sandboxes.md](design/sandboxes.md);
what a sandbox may and may not do is in [Security](security.md#creators-and-sandboxes).

## Setting one up

1. **Configure the profile and its creators** in the bot's config (`creators:` and `sandboxes:`, see
   [Configuration](configuration.md#creators-and-sandboxes)), and give the creators access
   (`/allow`). For a runner in a container, set `container: true` on the profile.
2. **Give it a plan.** The sessions need a Claude plan to run on. With
   [credential custody](design/credential-custody.md) set up, name one of your plans in the
   profile's `plan:`. The runner asks your custodian for it over the profile's socket when it
   starts a session; the container never holds your login files. Without `plan:` the sessions use
   whatever login the container has.
3. **Give it repositories,** if it should have any: `repos:` on the profile (shared by its
   sessions) and on each creator (theirs only), each a repository the bot's GitHub extension is
   configured for, with the App the profile or the creator names (`github-app:`) installed on it.
4. **Restart the switchboard.** It makes the profile's socket (`socket:` on the profile, or a
   default in its runtime folder) and listens on it.
5. **Start the runner** with that socket, as below.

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
claude: claude # optional: the harness's executable
```

Or the same as arguments: `teleclaude run --sandbox playground --socket <path> --workspace <dir>`.
On the switchboard's own host, without a socket, the runner takes the profile's socket from the
bot's config. A runner on another host reaches the switchboard over ssh instead of a socket:

```yaml
sandbox: playground
bot: my_bot
ssh: me@switchboard-host # its authorized_keys entry forces teleclaude relay my_bot --sandbox playground
ssh-command: teleclaude relay my_bot --sandbox playground # optional
workspace: /workspace
```

The profile says the rest: the runner takes no claude arguments, roles or `--codex`. What it does:

- **Workspaces:** `<workspace>/<creator id>/` for each creator (`<workspace>/profile/` for a
  `per: profile` profile), with `work/` (the session's working folder and its repositories),
  `claude/` (the harness's settings and transcripts, `CLAUDE_CONFIG_DIR`) and the runner's state.
  Nothing of yours is read from the runner's home.
- **Repositories:** the profile's and the creator's repositories are cloned into `work/<name>` at
  the first start and fetched at every later one. Git asks `teleclaude git-credential` for tokens,
  over the profile's socket: the switchboard mints them only for those repositories, with the
  creator's or the profile's App. Commits are made as the creator's name.
- **Models:** sessions start on the profile's `model`. With `models:`, a session that reports
  another model is stopped and the runner logs why (until its profile is fixed); creators can't switch models (they have no
  `/model`).
- **Permissions:** with `container: true`, sessions run with `bypassPermissions` (the container is
  the boundary; the harness refuses that as root, so the image runs as an ordinary user). Without
  it, the harness's own sandbox is on, and permission prompts come to your DM with Allow and Deny.
- **Answers:** sessions answer with the teleclaude tools, in the creator's chat and the profile's
  chats; they have no terminal in your chat.

Only one runner may hold a profile at a time: a second one is refused until the first stops.

## In a container

The repository ships a base image, [`Dockerfile.sandbox`](../Dockerfile.sandbox): Node.js 24, the
harness, git and the runner, run as an unprivileged user. A profile that needs more (compilers,
languages, tools) builds its own image `FROM` it.

```sh
docker build -f Dockerfile.sandbox -t teleclaude-sandbox .
```

The container mounts the profile's socket and a workspace, and nothing else of yours.
[`examples/sandbox/`](../examples/sandbox/) has a compose file and the runner's config:

```yaml
services:
  playground:
    image: teleclaude-sandbox
    restart: unless-stopped
    user: "1000:1000" # the socket's owner, or a group with access to it
    volumes:
      - /run/teleclaude/playground.sock:/run/teleclaude/playground.sock
      - ./runner.yaml:/etc/teleclaude/runner.yaml:ro
      - ./workspace:/workspace
    environment:
      HOME: /workspace
```

The socket is yours, mode `0600`: run the container as your uid, or make the socket reachable to
the container's user some other way. The container's network is open unless you close it; it
reaches the switchboard only through the socket.

## Other clients on the socket

Anything that connects to a profile's socket is that profile and nothing more. A `teleclaude`
command in the container (`git-credential`, `github-token` and the plugin's own tools) finds the
socket through `TELECLAUDE_SOCKET` and `TELECLAUDE_SANDBOX`, which the runner sets for its sessions;
over ssh, `TELECLAUDE_SSH` (and `TELECLAUDE_SSH_COMMAND`) instead of the socket. In a bot's
client config the same is `remote: { socket: <path>, sandbox: <profile> }` or
`remote: { ssh: <destination>, sandbox: <profile> }`. Such a client never starts or restarts the
switchboard, names no paths (files go as contents), and attaches no session the runner didn't
name.

## Not yet

Escalation, the daily digest and transcripts for you (step 3 of the design), app quotas and
per-profile prefixes (step 4), and publishing apps from a sandbox (it can't name a folder, and the
contents form isn't built yet) come later.
