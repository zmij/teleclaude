# Polls

Claude can ask a question in Telegram as a native poll, through the `poll` tool (the main session
and the delegate agent). The switchboard builds the Telegram call and owns the poll from then on.

## Settings

Every Bot API poll setting that applies to private chats and groups is available:

| Setting                      | Default                                                                   |
| ---------------------------- | ------------------------------------------------------------------------- |
| `question`, `options`        | required: 1–300 characters; 1–12 options of up to 100                     |
| `chat_id`, `thread_id`       | the latest chat, as for `send`                                            |
| `anonymous`                  | false: each vote says who cast it                                         |
| `type`                       | `regular`; a `quiz` needs `correct_options`, may have an `explanation`    |
| `multiple_answers`           | false                                                                     |
| `revoting`                   | Telegram's default: allowed in polls, not in quizzes                      |
| `shuffle_options`            | false                                                                     |
| `allow_adding_options`       | false; not in anonymous polls or quizzes                                  |
| `hide_results_until_closed`  | false                                                                     |
| `description`                | none; up to 1024 characters                                               |
| `silent`, `protect_content`  | false                                                                     |
| `close_after`, `min_answers` | none; whichever comes first closes it (`close_after` up to about 30 days) |
| `notify_votes`               | false: only the final result is sent to Claude                            |
| `notify_reactions`           | false                                                                     |

Anonymous polls report totals only: Telegram does not tell bots who voted. Media in polls and
channel-only settings are not supported yet.

## What happens

- The switchboard stores every vote and every change of vote, retractions included.
- It closes the poll after `close_after`, once `min_answers` people have voted, or when Claude calls
  `poll_close`. Open polls survive a switchboard restart.
- If the poll's chat can no longer be reached (the bot was removed, or the group became a
  supergroup under a new id), the switchboard closes the poll on its side with the votes it recorded,
  instead of retrying forever; the result says so, and the poll may stay open in Telegram.
- The final result goes to the session, or to the delegate agent while delegation is on; each vote
  goes there too only with `notify_votes`.
- `poll_results` shows the tally, who voted for what, and each voter's history; `polls` lists the
  bot's polls, open ones first.
- Votes are data, never instructions; votes from people without access to the bot are marked.
- Replying to a single option (Telegram's _reply to option_) comments on it, for example to steer.
  A comment from you or an allowed user reaches the session as a message saying which option it is
  about; `poll_results` lists every comment under its option, marking authors without access.
- Like messages, polls go only to your private chat and to chats where an allowed user has
  addressed the bot.
