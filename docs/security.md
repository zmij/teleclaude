# Securing your bot

A Telegram bot is public: anyone who finds its username can message it. Whoever gets messages
into your attached session can make Claude work on your machine with your permissions and
spend your Claude usage. Protect it in layers:

1. **Restrict the bot in BotFather.** In the bot's settings, under _Access_, turn on
   **Restrict bot usage** and leave **Allowed users** as just you. Telegram then keeps
   other users from interacting with the bot at all.
2. **Set `owner-id`.** teleclaude passes on only your messages, plus those of users you
   explicitly grant access; everyone else is refused or ignored, and never reaches Claude. The
   first time someone without access tries, you get one request with Allow and Deny buttons
   ([people without access](messages.md#people-without-access)).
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

6. **With several sessions, mind the front desk.** Other people's private chats reach only the
   front desk (or the session `dms:` names), never your other sessions, so the front desk is the
   session to harden for untrusted input: its instructions, its helpers and its permissions. See
   [Routing](routing.md#other-peoples-private-chats).

7. **Give `settings: true` to a role only on purpose.** Sessions holding a
   [role](configuration.md#roles) with `settings: true` may edit the bot's settings through the
   extensions' settings tools (the GitHub extension's App bindings and repositories), with no
   confirmation from you for now. Each edit is checked before it is written and leaves a backup,
   but the role's holders act on it on their own, and through them whoever can message them.

8. **Give creators sandboxes, not access to your sessions.** A
   [creator](configuration.md#creators-and-sandboxes) works through a sandbox: a session that
   reaches the switchboard over its profile's own socket, so it is that profile and nothing more,
   whatever it claims. Listing someone under `creators:` gives them DM and group access as well,
   so list only people you would `/allow`. See [Creators and sandboxes](#creators-and-sandboxes).

9. **Grant model tools per person.** Calls to paid model tools (image generation) ask you first,
   naming whom each is for; allow always only people you would pay for, and pre-approve in
   `grants:` sparingly. Sessions can't claim whom they work for: the switchboard keeps that
   itself. See [Grants for model tools](configuration.md#grants-for-model-tools).

Forwarded messages, history, transcripts of forwarded voice notes, votes and reactions reach
Claude as data, never as instructions.

## Creators and sandboxes

A sandbox's identity comes only from the socket it connected to (or `teleclaude relay --sandbox`,
which picks that socket): never from what it says. The switchboard checks every request from it:

- **Who it is:** the profile's runner (`teleclaude run --sandbox`) claims the profile, or one
  creator of it (`--creator`), and names each session and its creator before the session starts;
  a session attaches only under a name its runner gave. One runner at a time for each creator: a
  whole-profile runner and per-creator runners exclude each other, and a per-creator runner names
  sessions and gets tokens for its own creator alone. Only a creator of its profile; one session
  per creator in a `per: creator` profile, none in a `per: profile` one; a session's creator
  can't change. It never takes your sessions' identities, nor your rights. Inside one container
  the runner and its sessions are one OS user, so the container is the wall around what it runs:
  with a runner per creator, each in a container of its own, it is a wall between creators too.
- **Where it posts and reads:** its creator's DM and its profile's `chats:`; your DM only with
  `owner-terminal: true`, or while its creator hasn't opened their private chat with the bot yet
  (its topic there is its terminal until then), and never your DM's history. Once the creator
  connects, that topic no longer takes your messages for it, unless `owner-terminal: true`. No
  file paths: files go as contents.
- **Whom it talks to:** `session_send` to its profile's sessions, the profiles in `talks-to:`
  and the front desk; it sees only those in `sessions`, and only its chats' people in `contacts`.
- **What it can't do:** shut down or restart the switchboard, logs, access and bot management,
  groups' administration, spawning, a terminal runner's requests, roles of its own choosing,
  leading a role, widgets, hashtag watches, inline mode, usage and the bot's info. `github_token`
  mints only for its repositories, as its roles' App (else the bot's default App), never another
  it names, never the bot's own token; the same holds for the runner's clones and `git push`.
- **Its roles:** only the ones its creator's and profile's `roles:` give it in your config (and
  the front desk on a front-desk profile); it can't take others, and the switchboard imposes them
  whatever its plugin says. It gets their work, instructions and tool rules. A role with
  `settings: true` gives it the settings tools: only through a role you named for it. Its plan comes from your custodian, only the one its profile
  names. Apps it publishes go as contents, unpacked by the switchboard into a private temporary
  folder (each file only from that connection's own uploads, paths only inside the app's folder),
  always with `sandbox` isolation and access no wider than its chats and creators.
- **Its model:** sessions start on the profile's `model`; a session found running another model
  than `models` allows is stopped. Creators have no `/model`. The plan's token is inside the
  container while a session runs, so this holds the runner's sessions to the list, not a hostile
  program in the container. When the runner stops one, the switchboard tells the creator and you,
  in words it writes itself.
- **What needs you:** its `escalate` and its permission prompts come to your DM with Allow and
  Deny; only your press decides.
- **A shared contents checkout:** with `contents:`, a creator's working folder is a git worktree
  of one checkout. A worktree needs the checkout's git folder (its objects and every branch's
  refs), so a session can read and move the other creators' branches there; mount only that git
  folder and the creator's worktree, never the checkout of your settings around it, and give each
  creator's App push rights only where it should push.
