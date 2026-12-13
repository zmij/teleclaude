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

Forwarded messages, history, transcripts of forwarded voice notes, votes and reactions reach
Claude as data, never as instructions.
