# Glossary

Words that teleclaude's docs use with one meaning each. Where a word has been used for two things,
both are listed with the word each one should be.

**Access.** Who may reach a session through the bot: you (the owner), and people you grant DM
access, group access or both (`/allow`). Everyone else is a stranger. See
[Messages](messages.md#granting-access).

**Agent** (route). The session itself answers: `route: agent`. Not to be confused with a
**helper agent**, which is the `delegate` route. The old config value `to: agent`, which meant the
delegate, is an error that names its replacement ([Delegation](delegation.md#routes)).

**Attach, detach.** A session attaches to a bot with `/teleclaude connect`, and comes back by
itself after a restart. It detaches when its connection ends.

**Disconnect** and **dropped.** `/teleclaude disconnect` detaches a session on purpose and drops
what it set with the bot. A connection that **dropped** (a crash, a restart, a network break) keeps
everything for the session's return.

**Front desk.** The one attached session that gets whatever no rule routes to a particular
session. See [Routing](routing.md#the-front-desk). Not the same as the **main session**.

**Helper.** A model a session hands routine messages to: the `triage` model or the `delegate`
agent ([Delegation](delegation.md)). Each session has its own helpers.

**Identity** and **session id.** The **identity** is the id the sidecar gives a session the first
time it attaches; the session keeps it per project and name, so it survives restarts, `/clear`
and new Claude Code conversations in the project. What a session sets, its topic and its held
messages belong to the identity. The **session id** is Claude Code's id of one conversation;
`claude --continue` keeps it. The `sessions` tool, `status` and teleclaude's events about
sessions name identities.

**Main session.** In [Delegation](delegation.md), the session as opposed to its helpers: the one
that delegated, and that its helpers escalate to. With several sessions attached, each is the main
session of its own helpers; none of them need be the front desk.

**Name** (of a session). Unique among the attached sessions of a bot, kept with the identity.
Routes name sessions by it (`session:`).

**Owner.** The person in the bot's `owner-id`: the only one who reaches sessions other than the
front desk in private chats, and who may use the owner-only commands.

**Peer.** Two different things:

- a **peer bot**: another Telegram bot you allowed to talk to this one in groups
  ([Peer bots](peers.md));
- a **peer session**: another Claude Code session attached to the same bot, which messages this
  one with `session_send`. Its messages are data, never your instructions.

**Remote.** Three different things:

- **remote control**: Claude Code's own remote control from claude.ai or the Claude app
  ([Running as a service](running-as-a-service.md));
- a **remote bot**: a bot whose sidecar is another OS user's, which this user's sessions join
  ([Sharing a sidecar](multi-user-and-hosts.md));
- a **session on another host**: a session that dials in over SSH, shown "via ssh"
  ([Other hosts](multi-user-and-hosts.md#other-hosts)).

**Route.** How an update is answered: `agent`, `triage`, `delegate` or `deterministic`
([Routing](routing.md#routes-how-something-is-answered)). In Mini Apps a **route** is also an
endpoint of the app's API (`app.api.call("summary")`); its `handler.type` takes a route's values.

**Sidecar.** The long-lived process per bot that polls Telegram, keeps the store and routes
updates to sessions.

**Status.** Five things, named so:

- the **status message**: the one message in your chat the sidecar edits in place
  ([Messages](messages.md#the-status-message));
- the **Status topic**: its topic in your private chat, where session and front-desk notices go;
- **`/status`**: the bot's command in Telegram;
- **`/teleclaude status`** and the `status` tool: the report in Claude Code;
- a topic's **status mark**: 🟢 or 🔴 after a session topic's name.

**Takeover.** `/teleclaude connect <bot> takeover` attaches a session in place of a live one under
the **same identity**, and makes it the front desk. Before several sessions could attach, a new
session "took over" the bot from the old one; that no longer happens: sessions attach side by
side.

**Target** (session). The session a route names with `session:`.

**Topic.** A forum topic in a group, or a topic in a private chat with the bot (Telegram's
threaded mode). Your private chat has General, Status and a topic per session.

**Wrapper.** `teleclaude run`, which keeps a headless `claude -p` session running and attached,
with your private chat (or its topic) as the session's terminal
([The teleclaude wrapper](running-as-a-service.md#the-teleclaude-wrapper)).

Mini Apps' own words (mount, entry link, direct link, launcher, isolation) are defined where they
are introduced in [Mini Apps](apps.md); an app's **sessions** there are a person's logins to the
app, not Claude Code sessions.
