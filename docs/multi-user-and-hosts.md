# Sharing a switchboard with other OS users

A bot has one switchboard, run by one OS user: the bot's owner (you). Its socket lives in a folder only
you can enter, so only your own Claude Code sessions can use the bot. This guide lets sessions of
**other OS users on the same machine** use it too: a service account that runs Claude Code, a
second login of yours, a colleague's account on a shared box. They show up in `/teleclaude
sessions` like your own, with their user, and route the same way (their own topic in your chat,
replies, the front desk).

Sessions on **other machines** dial in over SSH: see [Other hosts](#other-hosts) at the
end.

## How it works

- Your switchboard listens on a second socket, the **shared socket**, in a folder owned by you and a
  group (`teleclaude` by default). The folder is closed to everyone outside the group, and sticky,
  so group members can't remove each other's files or the socket.
- The socket is readable and writable by the group (`0660`). The filesystem lets only you and the
  group's members connect.
- A connection on the shared socket first **proves its OS user**: the switchboard gives it a random
  nonce, the client creates a file named after it in the shared folder, and the switchboard reads who
  owns that file. (Node.js has no `SO_PEERCRED`; this works the same on Linux and macOS, needs no
  native module, and can't be faked by a member: a file belongs to whoever created it.) With
  `users:` set, only those users get in. Entries are `alice` (from any host), `alice@laptop`
  (from that host only), or patterns with `*` in either part (`alice@*`, `*@laptop`, `*`); a local
  session is matched as `user@<this host>`. `trusted:` takes the same forms.
- The other user's config names the bot as a **shared bot**: where its socket is, nothing else. No
  token: it stays in your config and in the switchboard. Their sessions never start, restart or stop
  your switchboard, and they get the bot's delegation and widget defaults from it, not from your config.
- **Files by path, if they could read them.** Their sessions may name a file (`send_media`,
  `sticker_pack`) or an app folder (`app_publish`) the OS lets them read: after resolving symlinks,
  a regular file (a folder: every file the app would serve) whose mode bits give them read, as its
  owner (with group or world read too, since your switchboard must read it as well), through a group
  they are in, or as anyone; with every folder on the way searchable for them. Your switchboard must
  be able to read it too; if it can't, they are told so. Your own private files are refused. A file
  that isn't readable that way is uploaded over the connection instead. `download` brings the bytes
  back, written by their session into their folder: your switchboard writes nothing into theirs. Up to
  Telegram's limits (50 MB to send, 20 MB to download).

### What other users' sessions may do

Untrusted users (the default) may do the same as your own sessions, except:

- nothing owner-level: no `restart`, `resume`, `logs`, `access`, `bots`, group and topic
  administration (`manage_group`, `manage_members`, `manage_topics`), `welcome_post`, the guard's
  decisions, inline mode, or the bot's profile (`bot_profile`, which a trusted user's session may
  change only on your ✅ Apply);
- no `sticker_create`: it writes its output as you, into a folder they name (sending files,
  `sticker_pack`, `app_publish` of a folder they can read, and downloading work);
- nothing for another user's sessions: they can't detach, forget or take over a session of yours
  (or of another user), nor attach under its identity;
- no front desk by themselves: their sessions never take the role as the first or oldest session,
  as a stand-in, or when yours runs out of usage limits, even when they hold the
  `front-desk` role. Your `/frontdesk` in such a session's topic gives it the role, and it keeps
  it only while it holds it (or gets it back when it reconnects, as any session you chose does). With only their sessions attached, there is no front desk: messages
  for it are held until one of your sessions attaches.

**Trusted users** (`trusted: [alice]` in `share:`) have your rights: their sessions may make the
owner-level requests above, and take the front desk by themselves like your own. One thing stays
the same for them too: files. The switchboard runs as you, so it opens only paths they could read
themselves, and `sticker_create` and downloads into a folder stay yours. They still can't act on a session another user
registered. `teleclaude share my_bot --trusted alice` prints the line; `/teleclaude status` lists
the trusted users, `/teleclaude sessions` marks other users' sessions as "trusted user" or "other
user", and their own status says whether they are trusted.

`trusted: "*"` (or `["*"]`) trusts everyone the share lets in: the group's members, narrowed by
`users:` when it is set. It stands alone: `"*"` among names is a config error. Status and doctor
show it as "everyone the share lets in"; `teleclaude share my_bot --trusted='*'` prints it.

Every change of the front desk is logged by the switchboard (`front desk: <from> -> <to>: <why>`),
with the session ids and the reason, such as the owner's `/frontdesk`.

The Telegram side doesn't change: your allowlist, owner-only buttons and the untrusted marking of
Telegram input apply to every session, whoever runs it.

Sessions message each other through the switchboard (`session_send`), other users' sessions too. A
message from another user's session names that user (the proven one) and comes marked as a
peer's data: your sessions don't take it as your instructions, and share nothing private with
it.

Files can go with those messages (`session_send` with `files`). The switchboard copies each one into
the bot's hand-off folder, `<socket name>.hand-offs` next to the shared socket: folders the
group may enter, files the group may read, nothing for others. A session on this host opens the
copy there; one on another host fetches it into its project's `.teleclaude/inbox/`. **Every
member of the group can read every hand-off**, not only the session it was sent to, so the
sessions hand over nothing private. A session of another user hands over only files it can read
itself (by their mode bits), or uploads the contents, as for `send_media`; one on another host
always uploads. A hand-off is kept a week, or until a session on another host has fetched all
of it.

**Trust:** everyone in the group can attach a session to your bot and act through it as your own
sessions do (send to your chats, read the history the bot keeps). Put only accounts you trust that
much in the group, or list them under `users:`. A trusted user (`trusted:`) can do everything
you can through the bot, short of reading your files: trust only your own accounts that much.

## Setting it up

You need root once, for the group and the shared folder. Everything else is yours and theirs.

### 1. You: the group and the folder

```sh
sudo groupadd teleclaude
for u in "$USER" alice; do sudo usermod -aG teleclaude "$u"; done   # you, and each user whose sessions use the bot
sudo install -d -o "$USER" -g teleclaude -m 3770 /srv/teleclaude
```

Log in again (or run `newgrp teleclaude`) so your login is in the group. The folder can be
anywhere every user of it can reach; `/srv/teleclaude` is the default. Its mode is `3770`: you and
the group may enter it and create files, nobody else may enter it, new files get the group
(setgid), and only a file's owner may remove it (sticky). Your home folder usually doesn't work:
others can't pass through it.

### 2. You: share the bot

```sh
teleclaude share my_bot                        # or: --group <name> --socket <path> --users alice,bob --trusted alice
```

It checks the group and your membership, makes the folder the group's with the right mode if it is
yours, and:

- sets `share:` in the bot's section of your config, keeping its comments and layout, with a
  backup (`config.yaml.bak-<time>`) next to it:

  ```yaml
  telegram:
    my_bot:
      api-key: "..."
      owner-id: 123456789
      share: { socket: /srv/teleclaude/my_bot.sock, group: teleclaude, users: [alice] }
  ```

- whether the running switchboard listens on the shared socket: after changing the config,
  `/teleclaude restart my_bot` in a session;
- the other users' steps (below).

Run it again until it says everything is ready (it exits 0). `teleclaude` is on `PATH` inside
Claude Code sessions; for a terminal, `/teleclaude install-cli` once writes a launcher to
`~/.local/bin`.

**Keep the switchboard running.** Other users' sessions can't start your switchboard. Once
started it stays up, idle or not; start it with a session of yours, or run it as a service
([A bot without sessions](running-as-a-service.md#a-bot-without-sessions)) so it is there after a
reboot.

### 3. Each other user: join

As that user, with the teleclaude plugin installed in their Claude Code:

```sh
teleclaude join my_bot --socket /srv/teleclaude/my_bot.sock
```

With no config of their own, it writes `~/.config/teleclaude/config.yaml` (private) with the
shared bot:

```yaml
telegram:
  my_bot:
    remote: { socket: /srv/teleclaude/my_bot.sock }
```

With a config already there, it adds them to it, keeping its comments and layout, with a backup
(`config.yaml.bak-<time>`) next to it; a bot of the user's own by that name is left alone. Then it
connects and says who the
switchboard takes them for. Then, in their sessions:

```text
/teleclaude connect my_bot
```

or headless: `teleclaude run --bot my_bot`. A shared bot may also have `runner:` settings for the
user's own `teleclaude run`; everything else about the bot is your config's.

Instead of a config, the environment can name the bot: `TELECLAUDE_SOCKET=/srv/teleclaude/my_bot.sock`
with `TELECLAUDE_BOT=my_bot` (for a service, say).

## Checking it

`/teleclaude doctor` checks both sides:

- **yours** (`share`): the group exists and you are in it, the folder is yours and the group's,
  closed to others and sticky, and the running switchboard listens on the shared socket;
- **theirs** (`remote switchboard`): the socket is there and they may connect to it, the switchboard
  answers, and as whom.

`/teleclaude status` says when a bot is shared (yours) or another user's (theirs), and
`/teleclaude sessions` lists every session with its user and host.

## Troubleshooting

- **`there is no /srv/teleclaude/my_bot.sock`** on their side: your switchboard isn't running, or
  doesn't listen on the shared socket (`/teleclaude doctor my_bot` on yours says which; the
  switchboard's log has `share.failed` with the reason).
- **`Shared socket not open: ...`** in `/teleclaude status` (or `doctor`): the switchboard could not
  open the shared socket, for the reason given (a wrong owner or group names what it found and
  what it expected). It tries again every minute and opens the socket by itself once the reason is
  fixed; no restart needed. Each new reason is logged once as `share.failed`, the success as
  `share.listening`.
- **Their sessions come back by themselves.** When your switchboard restarts, or its shared socket
  opens late, their sessions keep trying to reach it and attach again under their identity once it
  answers, as yours do. However long your switchboard is away (a restart on your cadence,
  maintenance), they keep trying, backing off to once a minute. A session that restarted, reloaded
  or ran `/teleclaude connect` while it was out of reach waits for it the same way
  (`/teleclaude disconnect` stops waiting); a restarted session tries to resume on every shared bot
  it has an identity on, and your switchboard decides (only an attachment that dropped, not one ended
  on purpose). Your own sessions don't wait: a switchboard of yours that doesn't start is a fault.
- **`may not connect`**: they are not in the group in this login. `id -Gn` lists their groups; a
  new membership needs a new login.
- **`is not one of the bot's share.users`**: add them to `users:`, or drop the list.
- **`files travel as contents`**: an old plugin on their side sent a download folder or a path
  from another host; update it.
- **`... can't read ...`**: the file (or a file of the app folder) isn't readable for them by its
  mode bits, or not for your switchboard's user; fix its mode or group.
- **`... is for the owner's own sessions`**: an owner-level request; do it from one of your
  sessions.

## Other hosts

Sessions on other machines **dial in over SSH**. Each connection a **session over SSH** makes runs
`ssh <account>@<your-host> teleclaude relay my_bot`; the relay, on your machine, connects to the
switchboard as that account would, and then just carries the bytes. Nothing runs in between: no tunnel
to keep up, no unit to install.

- **The account ssh logs into** is any account here you set up for it: yours, or one of the
  users above. It reaches the switchboard the way it would locally: yours through the switchboard's own
  socket (the relay starts the switchboard if it isn't running), another user's through the shared
  socket, so that user must be in the group. It is not checked against `users:` itself: the
  relay proves it only to carry the session over SSH, which is checked by the name it gives.
- **The session is its own user.** After connecting, the remote side names its OS user and host.
  That user is the session's user everywhere: `/teleclaude sessions` and status show
  `carol@laptop via ssh`, and `users:` and `trusted:` are matched against `carol@laptop`: an
  entry `carol` takes her from any host, `carol@laptop` only from there, `*@laptop` anyone on
  laptop. A session that names you (your login name) is yours, with your rights.
- **Files travel as contents**: the switchboard's machine can't read the files of a session over SSH, so
  `send_media` uploads them; `app_publish` of a folder and sticker files aren't available from
  there.

### 1. You: the account and its key

Pick the account here. It needs the teleclaude plugin installed and `/teleclaude install-cli` run
once in its Claude Code (the relay runs `~/.local/bin/teleclaude`); if it isn't you, also the join
step above (`teleclaude join my_bot --socket ...`). Put the remote user's public key in its
`~/.ssh/authorized_keys`.

`teleclaude share my_bot` prints these steps with your login and host name.

### 2. The remote user: join

On the other machine, as the user whose sessions use the bot, with the plugin installed:

```sh
teleclaude join my_bot --ssh you@your-host
```

It writes the bot's entry (into a config that exists, with a backup):

```yaml
telegram:
  my_bot:
    remote: { ssh: you@your-host }
```

then connects and says who the switchboard takes them for (`carol@laptop via ssh`). `ssh` must log in
without a prompt: a key without a passphrase, or one in `ssh-agent`. Host keys, ports, jump hosts
and connection sharing are ssh's own: put them in `~/.ssh/config` under a `Host` alias and give
the alias (`--ssh tcl-box`).

When `teleclaude` isn't at `~/.local/bin/teleclaude` on your machine, give the command:
`--command /opt/teleclaude/bin/teleclaude` (the config's `command:`; the relay's arguments are
added to it).

Then, in their sessions, `/teleclaude connect my_bot`, as for any shared bot.

### Sandboxes on other hosts

A [sandbox](configuration.md#creators-and-sandboxes) on another host dials in the same way, with
`teleclaude relay my_bot --sandbox <profile>`: the relay connects to that profile's socket instead
of the switchboard's own, and the switchboard takes the connection for that sandbox and nothing
more. Make it the key's forced command, so the key can't do anything else:

```text
command="/home/you/.local/bin/teleclaude relay my_bot --sandbox playground",restrict ssh-ed25519 AAAA... sandbox-host
```

### Checking it

`/teleclaude doctor my_bot` on the remote side runs the whole path: ssh logs in, the relay reaches
the switchboard, and the switchboard answers, naming the user and host it took. When it fails it shows
what ssh or the relay said. Your switchboard logs each one: `relay: connection N is carol@laptop via
ssh (as alice)`.

- **`Permission denied (publickey)`**: the key isn't in that account's `authorized_keys`, or
  isn't loaded (`ssh-add`).
- **`Host key verification failed`**: run `ssh you@your-host` once by hand to accept the key.
- **`teleclaude: command not found`** or **`No such file`**: run `/teleclaude install-cli` in
  that account, or give `--command`.
- **`can't reach my_bot's switchboard`**: the account can't reach the switchboard locally; on your
  machine, as that account, `teleclaude join my_bot --socket ...` says why.
- **`carol@laptop is not one of the bot's share.users`**: no entry of `users:` takes the remote
  session's user on its host; add `carol`, `carol@laptop` or a pattern.

The design is in [the multi-session design](design/multi-session.md#sessions-on-other-hosts).
