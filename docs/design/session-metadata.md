# Session facts and capabilities: design

Status: proposed. Builds on [several sessions on one bot](multi-session.md), [roles](roles.md) and
[fan-out](fan-out.md). The **central config**, **bot config** and **wrapper config** are used as
defined in the [glossary](../glossary.md).

Two sessions can hold the same role: `dev` on the maintainer's Linux machine and `dev` on a Mac.
Today the sidecar knows each session's name, project, host and OS user (the identity claim of
[#225](https://github.com/zmij/teleclaude/issues/225)), and nothing about what the session can
do. So a role's dispatch can't send macOS work to the Mac, and a session handing work over can't
tell which peer has Codex or Xcode at hand.

This design adds two kinds of metadata to a session: **facts** it reports by itself when it
attaches, and **capabilities** the user declares. Both are shown, stored and usable by routing.

## Facts: reported on attach

The attach request's identity claim grows a `facts` object. The plugin fills what it can see; the
wrapper adds what only it knows. Nobody types them.

| Fact         | Example                                     | Reported by                                                                            |
| ------------ | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `os`         | `darwin`, `linux`                           | plugin (`$.process.platform`)                                                          |
| `arch`       | `arm64`, `x64`                              | plugin                                                                                 |
| `os-version` | `25.6.0`                                    | plugin                                                                                 |
| `harness`    | `claude-code 2.1.347`                       | plugin                                                                                 |
| `mode`       | `interactive`, `headless`, `remote-control` | plugin; `headless` set by the wrapper                                                  |
| `service`    | `systemd`, `launchd`, none                  | wrapper (`teleclaude service` writes it)                                               |
| `model`      | the session's current model                 | plugin, on attach and when it changes (as [attribution](fan-out.md#attribution) needs) |
| `via`        | `ssh`, `shared-socket`, local               | sidecar (it already knows)                                                             |

`host` and `user` stay where they are. Tool availability (is `xcodebuild` on PATH?) is left to
capabilities: probing a fixed list is guesswork, and declaring is one line.

- **Stored per identity** in the store, replaced on each attach (the latest report wins), with the
  time of that report. A fact that a newer plugin stops sending disappears with the next attach.
- **Bounded:** known keys only, short strings, as the identity claim's fields are today.
- **Metadata, never authentication.** A session could lie about its OS; that only routes work to
  it that it then can't do, and gives it nothing it couldn't already get.

## Capabilities: declared by the user

What the machine or the user has that the session can use, stated as short tags:
`codex`, `xcode`, `gpu`, `docker`, `ios-simulator`. Never a secret, a token or a path to one: a
capability says that something is available, not how to reach it.

Declared in three places, merged:

1. **Per machine and user,** in the central config (`~/.config/teleclaude/config.yaml`) of the
   machine the session runs on: `capabilities: [codex, xcode]`. A Codex subscription belongs to
   the OS user, so this is where it goes. Every session of that user on that machine has them.
2. **Per project,** in the wrapper config (`capabilities:`), or the project's `.teleclaude.yaml`
   for an interactive session.
3. **By the owner from Telegram,** per session identity: `/teleclaude capability add|remove <tag>`
   in a session, or from the `sessions` list. Kept by the sidecar for that identity.

The session reports 1 and 2 with its facts on attach; the sidecar adds 3. The result is the union.
A `-tag` in a later layer removes one from an earlier one (a project that must not use Codex even
though the machine has it).

**Free-form tags, with a short known list in the docs** (`codex`, `xcode`, `docker`, `gpu`) so
people write the same word for the same thing. The sidecar doesn't interpret tags; routing only
compares them.

## Visibility

- **`sessions`** (the tool and the Telegram list) shows each session's OS and arch next to its host,
  and its capabilities: `teleclaude@zmij (zmijs-m4-max.local, darwin arm64, codex xcode)`.
- **`status`** shows this session's facts and capabilities, and where each capability came from.
- **Sessions read their peers'** through `sessions`, so a session handing work over with
  `session_send` can pick the peer that has what the task needs.
- **Pick choosers** get them: a deterministic handler sees each holder's facts and capabilities, and
  a triage pick gets them in its prompt.

## Routing

Facts and capabilities become a **filter**: a small expression over them, `os=darwin`,
`capability=codex`, `os=darwin,capability=xcode` (all must match).

Where a filter is used:

- **On a role:** `prefer:` (matching holders go first; the others still take the work if none
  matches) and `require:` (only matching holders; with none, the role's `offline:` applies). A
  role with neither keeps routing as it does today. Both work with every dispatch: one-active picks its lead among matching
  holders, first-available and round-robin skip the others, `all` sends only to matching ones.
- **On a route,** next to `role:`: `role: dev, require: os=darwin` for a topic or tag whose work
  needs a Mac (a `#macos` tag watch, a "macOS" topic).
- **In `session_send` and fan-out,** as a target: `session_send` to `role: dev, where: os=darwin`,
  and `@all:os=darwin` or `@all:dev,os=darwin` in the owner's chat (with fan-out's
  [multicast](fan-out.md) step).
- **In a pick chooser,** which can read the work ("this is a launchd bug") and choose the macOS
  holder by its facts: the model decides per message, within the holders the role allows.

**Who decides that a task needs macOS:**

- **The owner,** deterministically: routes, tags and topics with `require:`. This always wins.
- **The model,** by naming a filter: the front desk or a session handing work over picks the peer
  with `session_send … where:`, or a triage pick chooses by the work's content.
- Nothing infers it silently: a message routed without a filter goes as the role's dispatch says.

With the two `dev` holders: work for `dev` keeps going to its lead (the Linux session) unless a
route, a pick or a sender names `os=darwin`, and then it goes to the Mac.

## Steps

1. **Facts on attach:** the identity claim's `facts`, stored per identity (a store step), shown in
   `sessions` and `status`. The wrapper adds `mode` and `service`.
2. **Capabilities:** the central and wrapper config keys, the merge with `-tag`, the owner's
   `/teleclaude capability`; shown the same way.
3. **Filters in sending:** `where:` on `session_send`, the facts in pick choosers' input.
4. **Filters on roles and routes:** `prefer:` and `require:`.
5. **Fan-out by filter:** `@all:<filter>`, with fan-out's multicast step.

## Open questions

1. **Where capabilities are declared:** all three layers (machine/user, project, owner from
   Telegram), or fewer to start?
2. **Owner-declared capabilities:** from Telegram per session, or only in config files?
3. **Free-form tags or a fixed vocabulary** the sidecar checks?
4. **`prefer:` and `require:` on roles,** or filters only on routes and sends?
5. **The model's say:** may a session's `session_send … where:` and the front desk route by facts
   on their own, or only the owner's routes and picks?
6. **More facts:** anything else worth reporting automatically (free disk, the repository's
   branch, the Claude plan's usage left, which is already tracked for limits)?
