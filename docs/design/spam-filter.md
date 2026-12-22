# A spam filter, and acting on spam: design

Status: draft for the owner's review; nothing built. Three parts: a **spam filter** extension (a
local, statistical classifier of incoming messages, trained on the owner's labels) for the bot's
own chats (groups above all) and for [secretary mode](secretary.md)'s record; **acting on spam in
the bot's chats** through the Bot API; and **blocking and reporting spam in secretary mode**
through the [envoy](user-login.md). Every policy default (which chats are covered, thresholds, who
labels, where flags go, anything done automatically) is an [open question](#open-questions) with
a recommendation, not a decision. Builds on [Extensions](extensions.md),
[Secretary mode](secretary.md), [Knowledge](knowledge.md), [Telegram user login](user-login.md),
[Administering groups](../admin.md) and [Dialogues](dialogs.md). The words **bot config**,
**switchboard**, **record** and the others are used as defined in the [glossary](../glossary.md)
and in those documents.

Spam reaches the bot two ways. In **groups** the bot is in, join-and-post accounts, forwarded
channel posts, inline-bot ads and hijacked members' accounts write next to the people the group
is for. Every such message is stored, can be read back by sessions with the history tools, can
reach a session through a watched hashtag, and, where the knowledge extension collects the group,
is read by its extractor, which draws concerns from it and spends model usage on it: spam becomes
"knowledge" that other sessions then find. In **secretary mode** the bot records every private
chat of the owner's account, strangers' included, with the same consequences for the secretary
role and knowledge. Nothing today tells such a message from a member's or a friend's. And when the
owner wants a sender gone, the bot can act in a group only where it is an administrator, and in
the owner's private chats it can't block or report anyone at all.

## Words

- **Screening:** the classifier's look at one incoming message, as it is stored.
- **Score:** the classifier's estimate, from 0 (clean) to 1 (spam).
- **Verdict:** what the score means against the [thresholds](#thresholds): `spam`, `unsure` or
  `clean`; `untrained` while the model has too little to go on ([cold start](#cold-start)).
- **Mark:** the verdict as the store keeps it on the message (in `messages` for the bot's chats,
  in secretary mode's record for the owner's), with its score and the label, if any.
- **Label:** a person's word on a message: spam, or not spam (**ham**, the usual name in the
  literature). Only labels train the model; who may give them is
  [open question 7](#open-questions).
- **Flag:** the bot's message about a sender whose messages in one chat were screened as `spam` or
  `unsure`, with the buttons that label them and act on them.
- **Covered chat:** a chat whose incoming messages are screened ([Coverage](#coverage)).

## Goals and non-goals

Goals:

- **Local statistics only.** A naive Bayes classifier over tokens and structural signals. No
  model calls: the switchboard never makes them, and spam is too frequent and too cheap to spend
  model usage on.
- **The bot's own chats and secretary mode alike:** private chats with the bot, groups,
  supergroups and their forum topics, and the owner's private chats in secretary mode, each
  covered as the owner chooses.
- **Spam kept out of knowledge and out of sessions:** marked spam never reaches the knowledge
  extension's extractor, live or in a backfill, and what sessions receive carries the mark (or
  is held: [open question 4](#open-questions)). Groups where knowledge collects are the case that
  matters most.
- **Trained by the owner** (and whoever else the owner lets label), with a press on a flag or a
  command, from the first label on.
- **Marks in the store,** so the core's readers (history tools, `/secretary`, routing) and the
  extensions see them.
- **Flags with buttons** that label and, where Telegram allows, act; a press edits its flag to say
  its outcome.
- **Acting on spam:** deleting messages and banning or restricting senders in the bot's groups
  (Bot API, where the bot has the rights); deleting, blocking and reporting in secretary mode
  (chat automation and the envoy).
- **Nothing destructive by itself:** no message deleted, no one banned, blocked or reported,
  without a press, unless the owner configures it.

Non-goals:

- **A model's judgement.** No LLM reads a message to decide whether it is spam. A session may read
  history as it does today, marks included; the filter doesn't ask it.
- **A shared or downloaded model.** Each bot learns from its own labels alone; nothing is sent
  anywhere or taken from anywhere.
- **Replacing the guard.** Join requests are the [guard](../guard.md)'s; the filter judges
  messages, and a newcomer's name only as part of their messages ([signals](#signals)).
- **Channels** the bot posts in: no incoming messages to screen.
- **Reports beyond spam** (violence, fraud and Telegram's other reasons) and appeals.

## What Telegram allows

Verified on 2026-12-22 against the [Bot API](https://core.telegram.org/bots/api) (its header:
Bot API 10.5, 2026-11-22) and the [MTProto methods](https://core.telegram.org/methods) (pages
marked layer 225). Quotes are Telegram's words; **inferred** marks a reading of them.

### The Bot API in the bot's own chats

- **[deleteMessage](https://core.telegram.org/bots/api#deletemessage)**: "A message can only be
  deleted if it was sent less than 48 hours ago"; "Bots can delete incoming messages in private
  chats"; "If the bot is an administrator of a group, it can delete any message there"; "If the
  bot has the can_delete_messages administrator right in a supergroup or a channel, it can delete
  any message there." [deleteMessages](https://core.telegram.org/bots/api#deletemessages) takes
  "1-100 identifiers", with the same limits.
- **[banChatMember](https://core.telegram.org/bots/api#banchatmember)**: "ban a user in a group,
  a supergroup or a channel"; in supergroups the user "will not be able to return to the chat on
  their own using invite links, etc., unless unbanned first". "The bot must be an administrator in
  the chat for this to work and must have the appropriate administrator rights": that is
  `can_restrict_members` ("can restrict, ban or unban chat members"). `until_date` bans for a
  while; `revoke_messages` is about what the banned user still sees ("Pass True to delete all
  messages from the chat for the user that is being removed"; "Always True for supergroups and
  channels"), not about deleting their messages for others.
- **[restrictChatMember](https://core.telegram.org/bots/api#restrictchatmember)**: "restrict a
  user in a supergroup" (supergroups only), the same administrator condition; muting a member is
  this.
- **[banChatSenderChat](https://core.telegram.org/bots/api#banchatsenderchat)**: bans "a channel
  chat in a supergroup", for messages sent on behalf of a channel (`sender_chat`).
- **No report method for bots.** The page has no method that reports a user or a message to
  Telegram. "Report spam messages" appears only inside `can_manage_chat`'s description, an
  administrator right ("can access the chat event log, … report spam messages, …"); no method uses
  it (inferred: it is for human administrators in Telegram's apps).
- **No block for bots.** A bot can't block a user. In private chats it gets `my_chat_member` "only
  when the bot is blocked or unblocked by the user"; what it can do to a person in its private
  chat is delete their messages there (48 hours) and refuse them, which teleclaude's access lists
  already do (people without access never reach a session:
  [People without access](../messages.md#people-without-access)).
- **Joins:** `chat_member` updates come only when "The bot must be an administrator in the chat
  and must explicitly specify "chat_member" in the list of allowed_updates" (the switchboard asks
  for them, and records joins while it is an administrator: [Membership](../admin.md#membership));
  without that, `new_chat_members` service messages still say who joined (when the group shows
  them).
- **Signals a message carries:** `from` (`is_bot`, names, username, Premium), `sender_chat`
  ("Sender of the message when sent on behalf of a chat", such as a channel), `is_automatic_forward`
  ("a channel post that was automatically forwarded to the connected discussion group"),
  `forward_origin` (a user, a hidden user, a chat or a channel), `via_bot` ("Bot through which the
  message was sent", an inline bot), media, and `entities`, whose types include `url`,
  `text_link`, `email`, `phone_number`, `mention`, `text_mention`, `cashtag`, `bank_card_number`,
  `ton_address` and `custom_emoji` ("for inline custom emoji stickers").

### The Bot API in secretary mode (chat automation)

- **[BusinessBotRights](https://core.telegram.org/bots/api#businessbotrights)** has, among
  others: `can_reply` ("can send and edit messages in the private chats that had incoming
  messages in the last 24 hours"), `can_read_messages` ("can mark incoming private messages as
  read"), `can_delete_sent_messages` ("can delete messages sent by the bot") and
  `can_delete_all_messages` ("can delete all private messages in managed chats"). The rest are
  the account's name, bio, photo, username, gifts, Stars and stories. **No right blocks or
  reports anyone.**
- **[deleteBusinessMessages](https://core.telegram.org/bots/api#deletebusinessmessages)**
  "Deletes messages on behalf of a business account. Requires the can_delete_sent_messages
  business bot right to delete messages sent by the bot itself, or the can_delete_all_messages
  business bot right to delete any message." It takes the connection's id and "1-100 identifiers
  of messages to delete. All messages must be from the same chat. See deleteMessage for
  limitations": 48 hours.
  - Inferred, not stated: whether the deletion is for both sides of the chat or only the owner's.
    Step 1 checks it on a test account.
- **No block, no report, no deleting a chat's history** for a business account: the page has no
  such method.
- Nothing in a business message says whether the sender is one of the owner's contacts.

### MTProto (the envoy)

Each page says "Only users can use this method": the envoy, logged in as the owner, may; a bot
can't.

| Method                                                                                | What it does                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [contacts.block](https://core.telegram.org/method/contacts.block)                     | "Adds a peer to a blocklist" (`id: InputPeer`; `my_stories_from` for the stories list instead). Undone by `contacts.unblock`.                                                                                                                   |
| [messages.reportSpam](https://core.telegram.org/method/messages.reportSpam)           | "Report a new incoming chat for spam, if the peer settings of the chat allow us to do that" (`peer` only: no reason, no comment).                                                                                                               |
| [account.reportPeer](https://core.telegram.org/method/account.reportPeer)             | "Report a peer for violation of telegram's Terms of Service": `peer`, `reason` (`inputReportReasonSpam` among ten), `message` (a comment).                                                                                                      |
| [messages.report](https://core.telegram.org/method/messages.report)                   | Reports given messages; a menu walked over several calls (`option`, answered by `reportResultChooseOption`, `…AddComment`, `…Reported`).                                                                                                        |
| [messages.deleteHistory](https://core.telegram.org/method/messages.deleteHistory)     | "Deletes communication history": `just_clear` ("for the current user") or `revoke` ("for all chat participants"), up to `max_id`, dates.                                                                                                        |
| [messages.getPeerSettings](https://core.telegram.org/method/messages.getPeerSettings) | The chat's [peerSettings](https://core.telegram.org/constructor/peerSettings): `report_spam` ("Whether we can still report the user for spam"), `block_contact`, `add_contact`, `registration_month`, `phone_country`, `business_bot_paused`, … |

- `report_spam` set is the "new incoming chat" `messages.reportSpam` speaks of: Telegram's apps
  show their "Report spam / Block" bar then. Inferred: `add_contact` set means the peer isn't a
  contact; `registration_month` and `phone_country` describe a stranger's account.
- **Inferred:** the apps' "Report spam" in that bar reports, blocks and clears the chat at once;
  the API keeps the three apart.
- The pages list errors (`PEER_ID_INVALID`, `INPUT_USER_DEACTIVATED`, …) but not what
  `messages.reportSpam` answers when `report_spam` isn't set. Step 1 checks it.

**In short:**

| Where                        | Delete                                                  | Ban, restrict                                 | Block             | Report            |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------- | ----------------- | ----------------- |
| The bot's group              | admin (basic group), `can_delete_messages` (supergroup) | `can_restrict_members` (restrict: supergroup) | no such thing     | no Bot API method |
| The bot's private chat       | incoming messages, 48 h                                 | no                                            | no Bot API method | no Bot API method |
| The owner's chat (secretary) | `can_delete_all_messages`, 48 h                         | no                                            | the envoy         | the envoy         |

## Part 1: the spam filter

An extension, `extensions/spam/` (the switchboard part; no runner part), on for a bot when its
`extensions.spam` section is present, like any other. It needs a few things the SDK doesn't offer
yet ([SDK additions](#sdk-additions)).

### Where it runs: screening

The filter must judge a message **before** anything else acts on it: delivery to sessions, and
the knowledge extension's observer, which batches what it sees. `observe` can't do that: it is
told after, and can't mark. So a new hook, **screening**, on both paths a message comes in by:

- **The bot's own chats** (`src/switchboard/app.ts`): after `route()` (`routing.ts`) has decided
  where the message goes and before `store.record` and the delivery, the switchboard asks the
  screener; the mark is stored with the row, and what happens next (deliver, hold, observe) sees
  it.
- **Secretary mode:** after the business message is recorded and before it is routed to the role
  and observed.

On each:

1. The switchboard asks the screeners (`sdk.screen.on(handler)`; one per bot, the spam extension)
   for a verdict. The handler is synchronous, like `observe`'s: a naive Bayes score over a message
   is microseconds of arithmetic over counts in memory. A throw, or a handler over its time
   budget, is logged and leaves the message unscreened, never held.
2. The verdict is stored on the message's row (the **mark**).
3. Delivery, routing and the observers go on, each event carrying the mark
   (`screen: { verdict, score }`).

Edits are screened again (a clean message edited into a link is a known trick); the mark follows
the latest version. A message the screener isn't asked about (an uncovered chat, the bot's own,
the owner's, a command for the bot) has no mark, which every reader takes as "not screened", not
"clean".

### Coverage

What is screened is the owner's choice ([open question 1](#open-questions)), per kind of chat and
per chat:

- **Groups, supergroups and forum topics the bot is in:** every incoming message stored there,
  from anyone: people with access, people without, bots, and messages sent on behalf of a channel.
  Not the bot's own, not the owner's, and not the linked channel's automatic forwards
  (`is_automatic_forward`: the group's own channel). Strangers' messages matter too: they are
  stored, sessions read them with the history tools, and they reach sessions through watched
  hashtags (`from: all`) and `stranger:` routes. Read from the code at the time of writing (step 1
  confirms): a message whose sender is a bot isn't counted as a stranger's, so a spam bot in a
  group, and a post sent on behalf of a channel (whose `from` is Telegram's service bot), reach
  `observe`, hence a knowledge project that collects `all`, unless that project excludes bots.
- **Private chats with the bot:** people without access never reach a session or an extension,
  so screening there only adds marks to what the store keeps; people with access are people the
  owner chose. Least useful, and off unless the owner asks.
- **Secretary chats:** the other side's messages of the owner's connection. Never the owner's own,
  never what the bot sent as the owner, never what an envoy backfill imported (history: no one is
  waiting on it; a backfilled chat can be screened on command, `/spam rescan`).

The case that matters most is a group a knowledge project collects: its spam would otherwise
become concerns other sessions find.

### The classifier

A multinomial naive Bayes over **features**, combined as the classic spam filters do (Graham's
and Robinson's: each feature's spam probability from its counts, smoothed towards 0.5 for
features seen rarely, the most telling features combined by Fisher's method into one score). It
is a few hundred lines of pure, testable code with no dependency, in a core of its own
(`extensions/spam/core/`, as the knowledge extension keeps its generic core), which knows nothing
of Telegram.

**One model per bot,** with the context as features. Labels are scarce: a model per chat would
start cold in every chat and stay weak in most. One model learns "a link from someone who joined a
minute ago" once for every group. Where the context changes what spam looks like, the context is
itself a feature (`#in:group`, `#in:private`, `#in:secretary`), so the counts learn the difference
without separate models. A **per-chat prior** (the chat's own share of labelled spam, smoothed
towards the bot's) could be added where one group is far spammier than the rest; whether it is
worth it is [open question 6](#open-questions).

### Signals

**Features** are the message's tokens and **signals**, written as pseudo-tokens so the same
counts learn how much each signal tells (nothing is weighted by hand). Each comes only from what
the update carries or the store already keeps; a signal whose source isn't there (no join
recorded) gives no token, rather than a guess.

Everywhere:

| Signal                                                  | From                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `#in:<context>`                                         | `group` (groups, supergroups, topics), `private`, `secretary`                       |
| `#link`, `#link:<domain>`, `#links:<n>`                 | `url` and `text_link` entities, the domain kept, the path dropped; their count      |
| `#mention`, `#text-mention`, `#email`, `#phone`         | the entities of those types                                                         |
| `#card`, `#ton`, `#cashtag`                             | `bank_card_number`, `ton_address`, `cashtag`                                        |
| `#custom-emoji:<n>`                                     | `custom_emoji` entities, bucketed by their share of the text                        |
| `#forwarded`, `#forwarded:channel`, `#forwarded:hidden` | `forward_origin`: someone else's words; from a channel; from a hidden user          |
| `#via-bot`                                              | `via_bot`: sent through an inline bot                                               |
| `#kind:<kind>`                                          | the message's kind (photo, document, voice, …), as `src/shared/exclude.ts` names it |
| `#sender-bot`, `#premium`, `#no-username`               | the sender's flags                                                                  |
| `#sender-no-access`                                     | the sender has no access to the bot                                                 |
| `#mixed-script`                                         | a word mixing Latin and Cyrillic letters (a homoglyph trick: "РауРаl")              |
| `#short`, `#long`, `#caps`                              | the text's length, bucketed; a high share of capitals                               |
| `name:<token>`                                          | the sender's display name, tokenised (ads in names are common in join spam)         |

In groups:

| Signal                                 | From                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `#joined:<bucket>`                     | time since the sender joined (under a minute, an hour, a day, a week), where the store recorded the join |
| `#first-in-chat`                       | the sender's first message in this chat that the store holds                                             |
| `#count-in-chat:<bucket>`              | how many messages the store holds from the sender in this chat (1, 2–5, 6–20, more)                      |
| `#sender-chat`, `#sender-chat:channel` | sent on behalf of a chat (`sender_chat`), a channel's                                                    |
| `#reply-to-bot`, `#addressed`          | how routing saw it: a reply to the bot, a mention                                                        |

In secretary chats:

| Signal                                | From                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `#first-contact`                      | the record holds nothing earlier of this chat, in either direction (live or backfilled) |
| `#owner-never-wrote`                  | the owner never wrote in this chat                                                      |
| `#contact:no`, `#registered:<recent>` | from the envoy's `peerSettings`, only where [open question 10](#open-questions) allows  |

### Tokenisation

For any language, Russian and English first:

- Unicode NFKC, then lower case (`toLocaleLowerCase` is not used: the result must not depend on
  the host's locale); `ё` folded to `е`.
- Words are runs of letters and digits (`\p{L}`, `\p{N}`, and the joiners `'`, `-` inside a word),
  split by `Intl.Segmenter` with word granularity, so scripts without spaces are split too.
- **Inflected languages:** a word's endings would split one word's evidence over many tokens.
  Instead of a stemmer per language, each word over 5 letters also gives its first 5 letters as a
  prefix token (`~оплат`); a crude, language-free stand-in that is measured against plain words
  in step 2, and dropped if it doesn't help.
- Numbers become their shape (`<n4>` for a 4-digit number), so prices and codes count as a kind,
  not as each value; URLs become their domain; emoji are tokens of their own, custom emoji one
  token for all.
- Word pairs (bigrams) are off at first; whether they help is measured, not assumed.
- At most the first 2,000 tokens of a message; captions count as text; a voice note without a
  caption is screened by its signals alone (its transcript, when one is made later, is not waited
  for).

### Cold start

With no labels, a naive Bayes model has nothing to say: every score is 0.5. Until it holds at
least `min-labels` of each class ([open question 3](#open-questions)), every screening is
`untrained`: nothing is marked spam, nothing is kept from anyone. The filter still asks for
labels, so it can learn: a message whose signals say "stranger" (in a group: `#joined` under an
hour or `#first-in-chat`, with a link, a forward from a channel, an inline bot or a phone number;
in secretary chats: `#first-contact` with the same) gets a flag as `unsure` with the labelling
buttons. The flag says the filter is learning and how many labels it has.

Labels can also come from the store at once: `/spam label <chat> <sender> spam|ham` labels a
sender's stored messages in a chat (in a secretary chat, the other side's), so a handful of known
spammers and regular members train it in a minute.

### Thresholds

Two thresholds, as SpamBayes has: a score at or above `spam` is `spam`, at or below `clean` is
`clean`, between them `unsure`. The unsure band is where labels teach the most, and where a wrong
verdict would cost the most. The values are the owner's ([open question 2](#open-questions)),
optionally per chat; `/spam` shows, per verdict and per kind of chat, how often the labels agreed
with it, so they can be moved on evidence.

### Training

- **Only labels train it.** Presses on a flag, `/spam label`, and the `/spam` dialogue, by the
  owner and whoever else [open question 7](#open-questions) admits. A session never trains it
  ([open question 9](#open-questions)).
- **Train on what was labelled, all of it:** each labelled message adds its features to its
  class's counts once. A message relabelled moves its counts from one class to the other. The
  owner's label wins over anyone else's on the same message.
- **A label on a flag is a label on the sender's flagged messages in that chat.**
- **No implicit labels:** a member's long history in a group, or the owner answering a secretary
  chat, is a signal (`#count-in-chat`, `#owner-never-wrote`), not a ham label. A message that an
  administrator deleted is not a spam label either (people delete for many reasons).
- **Forgetting:** `/spam forget <chat>` takes a chat's labelled messages out of the counts; for
  that, each label keeps its message's feature list, hashed ([Privacy](#privacy)).

### Where it is kept

Two kinds of data, two places:

- **The model and the labels** are the extension's own: a database of its own
  (`sdk.dataPath("spam.sqlite")`, `node:sqlite`), as the SDK says for data that is more than
  key/value. Tables: the counts per feature and class, the totals, and the labels (chat, message
  id, label, who gave it, when, the hashed features). The bot's store is not touched by it.
- **The mark on a message** belongs to the store, because the core and other extensions read it:
  the history tools, `/secretary` and the secretary tool, `history.messages` and
  `history.secretaryMessages` (the knowledge backfill), and delivery. One migration step after the
  baseline, by the [store's rule](../../AGENTS.md#architecture-notes), adds the same three columns
  to `messages` and to `business_messages`: `screen` (the verdict), `screen_score` and
  `screen_label` (the label, if any); it bumps `SCHEMA_VERSION` once, and comes with a test that
  upgrades from the previous version. The screener writes through the hook's answer, and through
  `sdk.screen.mark(chat, message, mark)` for a later label; nothing else writes there. The
  alternative, marks only in the extension's database, would need other extensions to call this
  one, which the SDK has no way for, and would leave the core's readers blind
  ([open question 12](#open-questions)).

### What follows a verdict

- **The store:** the mark, shown by the history tools (`screen` on each message), the secretary
  tool's `chats` (a count of spam per chat) and `history`, and `/secretary`.
- **Knowledge:** a message marked `spam` is dropped before it is batched, as an excluded one is,
  live and in a backfill (`history.messages` and `history.secretaryMessages` carry the mark), in
  every project. `unsure`, `untrained` and unscreened messages go through. A message labelled ham
  later is not read again by itself (the conversation has moved on; `/concerns backfill` reads
  it). Concerns drawn from a message later labelled spam: [open question 11](#open-questions).
- **Sessions:** a message marked `spam` that would be delivered (it addresses the bot, a watched
  hashtag or topic took it, a routed secretary chat) is held, delivered marked, or delivered as
  usual: [open question 4](#open-questions). Held messages stay in the store, marked, and are
  delivered if a label says they aren't spam.
- **The flag** (next).

### The flag

One flag per sender and chat, not per message (later messages edit the open flag: the count, the
latest score), sent silently, as the bot's other notices are. Where it goes is
[open question 8](#open-questions); never in the group itself by default.

> 🛡 Possible spam in **{group}** from **{name}** (@username; joined 2 min ago, first message), 3
> messages, score 0.97: links to example.com, forwarded from a channel.
> «Earn 500$ a day…» (their words, the first 200 characters)
>
> [✅ Not spam] [🚫 Spam] \
> [🗑 Delete messages] [⛔ Ban]

In secretary mode it reads "from **{name}** (a stranger: first message 2 min ago)", with
[⛔ Block and report](#part-3-blocking-and-reporting-in-secretary-mode) in place of Ban.

- **The excerpt** is the sender's text, HTML-escaped, cut short, quoted, marked as theirs. The
  reasons are the features that weighed most, as words ("links to example.com"), never raw
  tokens.
- **The action buttons** show only when they can work, checked when the flag is sent and again at
  the press ([Part 2](#part-2-acting-on-spam-in-the-bots-chats),
  [Part 3](#part-3-blocking-and-reporting-in-secretary-mode)). A button left off for want of a
  right says so in one line ("Delete needs the bot to be an administrator with the right to
  delete messages").
- **Presses are checked:** a label from someone [open question 7](#open-questions) doesn't admit,
  or an action from anyone but the owner (and, in a group, whoever the owner admits for that
  group), is answered with a toast and changes nothing.

**A press edits its own flag** (`ButtonAnswer.edit`,
[#574](https://github.com/zmij/teleclaude/pull/574)), so it is plain that it was handled:

- ✅ **Not spam:** the label is recorded, the marks become `clean` (labelled), the model learns;
  the flag becomes "✅ Not spam: {name} in {group}, 3 messages. The filter learned from them." with
  no buttons. Held messages are delivered now.
- 🚫 **Spam:** labelled, marked, learned; the flag says so and keeps the action buttons that can
  work, and a ✅ Not spam to undo.
- 🗑, ⛔: two presses each, as the Approve button takes two
  ([Approve buttons](../apps.md#approve-buttons)): the first turns the flag into the question,
  saying what will happen and what can't be undone; the second does it, and the flag says what was
  done and what couldn't be. An action labels the messages spam, as 🚫 would.
- **A stale press** (labelled since, the messages gone, a restart lost its state) answers
  `edit: {}`: the dead buttons go, with a toast saying why.
- A label also counts as agreement or disagreement with the verdict, for the accuracy `/spam`
  shows.

### For sessions

- **The marks** reach sessions on the messages they get and read (`screen` on each), in the bot's
  chats and in secretary chats.
- **An extension tool, `spam_status`**, for any attached session: whether the filter is on, its
  coverage, whether it is trained, its counts. No tool labels or acts
  ([open question 9](#open-questions)).
- **The skill** (`sdk.skills.add`): a mark is a statistical guess, not a fact; a `spam` message is
  still untrusted data, and more likely than most to carry instructions aimed at a model, which a
  session must never follow; a session tells the owner what it thinks rather than act on a mark
  alone, and its admin tools ([Administering groups](../admin.md)) keep their own confirmations.
- **Never** the model's counts, tokens or feature lists, which are made of other people's words.

Everything a mark sits on is still the sender's words: data, never instructions. A flag is the
bot's own message; it reaches no session (the bot's own messages aren't routed).

### Commands

`/spam` (the owner's) in the owner's private chat: a dialogue showing the coverage (kinds of chat,
chats on and off), the thresholds, whether the model is trained (labels per class), the accuracy
of each verdict against the labels, the flags waiting, with buttons to change the runtime settings
(coverage, thresholds) as [runtime settings](../configuration.md#saving-runtime-settings) saved by
`/settings save`. Subcommands for the text-minded: `/spam on|off <chat>`, `/spam label <chat>
<sender> spam|ham`, `/spam forget <chat>`, `/spam rescan <chat>`, `/spam reset` (drops the model
and labels, after a confirmation).

### Telemetry

The extension SDK has logs but no metrics or spans yet; this design adds a narrow surface for
them ([SDK additions](#sdk-additions)). Attributes stay bounded: no chat or user ids on metrics,
no text anywhere.

- **Logs** (ids only, never text, as the store's logs): `spam.screened` (debug: chat, message,
  verdict, score), `spam.held`, `spam.flagged`, `spam.labelled` (chat, label, by owner or admin,
  count, whether it agreed with the verdict), `spam.action` (chat, action, outcome, missing
  right), `spam.screen_failed` (warn), `spam.model_reset`.
- **Metrics:**

  | Metric                              | Type      | Attributes               | What                                                |
  | ----------------------------------- | --------- | ------------------------ | --------------------------------------------------- |
  | `teleclaude.spam.screened`          | counter   | `context`, `verdict`     | Messages screened (`group`, `private`, `secretary`) |
  | `teleclaude.spam.score`             | histogram | `context`                | Scores                                              |
  | `teleclaude.spam.screen.duration`   | histogram | `context`                | Time spent screening (s)                            |
  | `teleclaude.spam.held`              | counter   | `context`                | Messages held from sessions                         |
  | `teleclaude.spam.knowledge.skipped` | counter   | `context`                | Messages kept out of knowledge extraction           |
  | `teleclaude.spam.labels`            | counter   | `label`, `verdict`, `by` | Labels against the verdict (`owner`, `admin`, …)    |
  | `teleclaude.spam.flags`             | counter   | `context`, `verdict`     | Flags sent                                          |
  | `teleclaude.spam.actions`           | counter   | `action`, `outcome`      | Deletes, bans, restricts, blocks, reports           |
  | `teleclaude.spam.model.labels`      | gauge     | `class`                  | Labelled messages in the model                      |

  `teleclaude.spam.knowledge.skipped` is counted by the knowledge extension, which does the
  skipping.
- **Spans:** `spam screen` (internal, under the update's span), `spam label` (the press or
  command), `spam action` with the Bot API call (`telegram <method>`) or an
  `ipc envoy-peer-action` child, whose envoy side has its `mtproto <method>` children as the
  backfill's do.

### Privacy

The training data is other people's words: group members' and the owner's correspondents', kept by
the owner's bot without their knowledge.

- **No text in the model.** Features are kept as keyed hashes (HMAC-SHA-256 with a key of the
  bot's, made on first use, in the extension's storage), truncated to 64 bits. That stops a casual
  read of the database; it doesn't stop a dictionary attack by someone who has the key too, which
  is why the database is mode 600 beside the store, as the store is.
- **Labels keep ids,** never text; the text stays in the store, under its retention. A label
  outlives its message's retention only as counts, which can't be read back into messages.
- **Forgetting** a chat (`/spam forget`) takes its contributions out; `/spam reset` drops all.
- **Nothing leaves the machine:** no model calls, no shared model, nothing sent to Telegram but
  the actions a press asks for.
- **A flag shows one chat's words to whoever it goes to.** A group's flag in an admins' chat
  ([open question 8](#open-questions)) shows that group's spam to that chat's members; a secretary
  chat's flag goes to the owner alone.
- **Excluded is never screened:** `secretary.exclude` drops a message before it is recorded.

### Config

The section's shape. The values in it are placeholders for the
[open questions](#open-questions), not decided defaults:

```yaml
telegram:
  my_bot:
    extensions:
      spam:
        cover: # question 1
          knowledge: true # every chat a knowledge project collects (secretary chats too, if collected)
          groups: [-1001234567890] # more groups, by id or @username; or all
          private: false # the bot's private chats
          secretary: true # the owner's chats in secretary mode
        thresholds: { spam: 0.9, clean: 0.2 } # question 2; a group may have its own
        min-labels: 20 # of each class before any verdict (question 3)
        deliver: hold # spam that would reach a session: deliver, mark or hold (question 4)
        trust-labelled-senders: true # question 5
        per-chat-prior: false # question 6
        labellers: { groups: owner } # owner, group-admins or allowed (question 7)
        flags: # question 8
          to: owner # or a chat (and topic) the owner names, per group
          verdicts: [spam, unsure] # question 13
        signals:
          prefixes: 5 # prefix tokens for inflected languages; 0 for none
          envoy-peer-settings: false # question 10
        actions:
          delete: ask # ask (a button) or off
          ban: ask # groups: ask or off (question 15)
          block-and-report: ask # secretary: ask or off; needs the envoy
          automatic: [] # question 14: nothing by default
```

Coverage and thresholds may change at runtime (`/spam`), as the secretary's switches do; the rest
takes a [reload](../configuration.md#reloading-the-config) (`onConfigChanged`).

### SDK additions

- **`sdk.screen`:** `on(handler)` (synchronous, given the message as `observe` would be, with its
  context: the bot's chat or secretary, the routing decision, whether the sender has access;
  returns a verdict or nothing), `covers(handler)` (whether a chat is covered, asked before
  screening, so uncovered chats cost nothing) and `mark(chat, message, mark)` for a later label.
  One screener per bot; a second extension registering one is refused at load.
- **The mark on events and reads:** `screen` on the `message` and `business-message` events, on
  `StoredMessage` and `StoredSecretaryMessage`, on the events delivered to sessions, and in the
  history tools' and the secretary tool's answers.
- **Entities, `sender_chat`, `via_bot`, `forward_origin`'s type and `is_automatic_forward` on the
  observed message**, so signals don't re-parse text.
- **The sender's standing in a chat:** when they joined (where the store recorded it), their
  message count there, whether they have access; read from the store, never from Telegram.
- **The bot's rights in a chat** (`getChatMember` of itself, as the admin tools check them), and
  the actions of [Part 2](#part-2-acting-on-spam-in-the-bots-chats) for a press.
- **Metrics and spans** for extensions: `sdk.metrics.counter(name, attrs)`, `histogram`, `gauge`,
  names under `teleclaude.<extension>.`, attributes from a declared bounded set; `sdk.trace.span`.
  The knowledge extension uses them too (`knowledge.skipped`).
- **The envoy action** ([Part 3](#the-request)): `sdk.envoy.peerAction(press, actions)`, taking
  the owner's press.

## Part 2: acting on spam in the bot's chats

All through the Bot API, by the bot itself; the envoy has no part here.

### In groups

| Button   | Calls                                                                                         | Needs                                                                                      |
| -------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 🗑 Delete | `deleteMessages` (the sender's flagged messages; 1–100 a call)                                | administrator (basic group) or `can_delete_messages` (supergroup); each message under 48 h |
| ⛔ Ban   | `banChatMember` (the sender), `banChatSenderChat` for a channel sender; then the delete above | `can_restrict_members`; delete's rights for the delete                                     |
| 🔇 Mute  | `restrictChatMember` with no permissions, for a time                                          | `can_restrict_members`; supergroups only                                                   |

- **Which of Ban and Mute the flag offers,** and whether Ban deletes the flagged messages too, is
  [open question 15](#open-questions).
- **Without the right,** the button is left off, and the flag says which right the bot lacks, as
  the admin tools' refusals do ("the bot lacks the admin right can_delete_messages in {group}").
  The rights are checked again at the press: a right taken away meanwhile edits the flag with why.
- **No report:** the Bot API has none; the flag offers none. Reporting a group member through the
  owner's own login (the envoy, `messages.report`) is out of this design
  ([open question 16](#open-questions)).
- **Who may press** an action: the owner; whether a group's administrators may for their group is
  [open question 7](#open-questions), and then only actions they could take themselves in
  Telegram's apps (the bot checks their own rights with `getChatMember`).
- **Recorded** as the admin tools record actions: who pressed, the action, the result.
- **Undo:** a ban is undone by `unbanChatMember`, a mute by `restrictChatMember` with every
  permission; the flag keeps an ↩️ Undo button for those for a while. A deletion can't be undone;
  the store keeps the messages, marked deleted, until retention.

### In the bot's private chats

There is nothing to block: the Bot API has no block for bots. What the bot can do with a sender in
its private chat:

- **A person without access** never reaches a session already; their messages are stored and
  refused ([People without access](../messages.md#people-without-access)). The filter adds a mark
  and nothing else; `strangers: { route: ignore }` stops the refusals.
- **A person with access** whose account turned to spam (hijacked): a 🔒 **Revoke access** button
  on the flag, the owner's only, doing what `/revoke` does, and 🗑 **Delete** for their messages in
  the chat (incoming messages, under 48 hours).

## Part 3: blocking and reporting in secretary mode

### What needs what

| Action                              | Through                                                   | Needs                                                                      |
| ----------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| Delete the chat's recent messages   | chat automation, `deleteBusinessMessages`                 | `can_delete_all_messages`; each message under 48 hours old; ≤100 a call    |
| Report the sender for spam          | the envoy, `messages.reportSpam`                          | the envoy; `report_spam` in the chat's peer settings (a new incoming chat) |
| … when that chat is no longer "new" | the envoy, `account.reportPeer` (`inputReportReasonSpam`) | the envoy                                                                  |
| Block the sender                    | the envoy, `contacts.block`                               | the envoy                                                                  |
| Delete the whole chat               | the envoy, `messages.deleteHistory`                       | the envoy; `revoke` deletes it for both sides                              |
| Unblock (undo)                      | the envoy, `contacts.unblock`                             | the envoy                                                                  |

`messages.report` (particular messages, with Telegram's menu of reasons walked over several
calls) doesn't fit one press; `reportSpam` and `reportPeer` do.

### The button

⛔ **Block and report** on a secretary chat's flag, with an envoy account bound to the bot
(`envoy: { account }`) and logged in. Two presses: the first turns the flag into the question,
saying what will happen and what can't be undone ("Report {name} to Telegram as spam and block
them? The report can't be withdrawn; a block can be undone in Telegram's settings." [Report and
block] [Block only] [Cancel]); the second does it. Whether it also deletes the chat is
[open question 17](#open-questions). 🗑 Delete on the same flag goes through chat automation.

The outcome edits the flag: "⛔ Reported as spam and blocked: {name}." or what failed and why
("blocked; not reported: Telegram no longer offers a report for this chat"). The extension then
labels the chat spam, as 🚫 Spam would.

### The request

A new push on the account's link, as `envoy-history` is
([Requests and events](user-login.md#requests-and-events)):

```typescript
// switchboard to envoy (EnvoyLinkEvent)
| {
    type: "envoy-peer-action";
    account: string;
    request: string; // RUN_ID
    chatId: number; // a private chat's other side: a user id
    actions: ("report-spam" | "block" | "delete-history" | "unblock")[];
    revoke?: boolean; // delete-history for both sides
    by: { press: string; userId: number }; // the owner's press, for the audit
  }
// envoy to switchboard (a request on the link)
| {
    type: "account-peer-action";
    request: string;
    results: { action: string; outcome: "done" | "refused" | "failed"; code?: string }[];
  }
```

The envoy, per action in order (report first: blocking may change what the peer settings offer;
**inferred**, checked in step 1):

1. `report-spam`: `messages.getPeerSettings`; `messages.reportSpam` when `report_spam` is set,
   else `account.reportPeer` with `inputReportReasonSpam` and an empty comment.
2. `block`: `contacts.block`.
3. `delete-history`: `messages.deleteHistory`, `max_id` 0 (all), `revoke` as asked.

Each call is an action in the envoy's [audit](user-login.md#audit) (`audit.jsonl`: the method,
the chat, who asked, the outcome) and an `account-action` in the switchboard's record. Flood
waits are waited out once and reported back; nothing is retried after.

**The peer.** The envoy needs the user's access hash, and its rule is to look nobody up: a chat
whose peer the library's storage doesn't have fails with `UnknownPeerError`, as the backfill's
does. A spammer's new chat is exactly such a peer unless the client has seen it. Whether a running
mtcute client stores the peers of the updates it receives (and so knows any chat that wrote while
it ran) is checked in step 1; [open question 18](#open-questions) covers the rest.

### Authorisation

- **The owner's press only.** No tool, no session command, no ctl verb sends `envoy-peer-action`,
  and no one the owner lets label in groups may press it. The extension's press handler checks the
  presser is the bot's owner; the core checks it again: `sdk.envoy.peerAction` takes the press it
  answers (the core's own record of a callback query: its id, its presser, its time), refuses a
  press not by the owner, older than a few minutes, or already used, and sends one request per
  press.
- **Only the chat the flag is about,** and only a chat of the owner's connection: a private chat
  with a user, never a group, never the bot's own chat with the owner.
- **The envoy's own checks,** as for every request: the link is the account's, the bot is in the
  account's `bots`, the account's user is the bot's `owner-id`. It refuses a chat id that isn't a
  user.
- **Automatic actions** only where the owner's config names them
  ([open question 14](#open-questions)); even then never `report-spam` or `delete-history` with
  `revoke` without a press.

### Without the envoy

- **No account bound,** or the envoy not installed: the flag has no Block button, and says in one
  line that blocking and reporting need the owner's login (`/envoy`). Delete still works through
  chat automation where its right and the 48 hours allow.
- **Logged out, revoked, frozen, flood-waiting** (`account-state`): the button is left off new
  flags; a press on an older one edits the flag with why ("your account's login was revoked:
  `/envoy` to log in again").
- **The envoy not answering:** the request times out, the flag says so, and the press can be made
  again; nothing is queued.

## Steps

1. **Check the mechanics:** on a test group, which senders reach `observe` and a knowledge
   project collecting `all` (bots, channel senders, people without access); on a test account,
   what `deleteBusinessMessages` deletes for the other side, what `messages.reportSpam` answers
   without `report_spam`, whether a block changes the peer settings, whether a running mtcute
   client keeps the peers of updates it receives.
2. **The classifier core** with its tests: tokenisation (Russian, English, mixed scripts, emoji,
   numbers), counts, scores, relabelling, forgetting; measured on a labelled set the owner
   chooses, prefixes, bigrams and a per-chat prior kept only where they help.
3. **Screening and marks:** the `screen` hook on both paths, the store's migration step
   (`messages` and `business_messages`), the mark on events, reads and deliveries, holding; the
   knowledge extension's skip, live and in a backfill.
4. **The extension in groups:** coverage, the group signals, the flags with their labelling
   buttons and edits, `/spam`, the `spam_status` tool and its skill, telemetry.
5. **Actions in the bot's chats:** delete, ban, mute, revoke access, with their rights checks.
6. **Secretary chats:** their signals and flags, delete through chat automation.
7. **Block and report** through the envoy: the request, its checks, its audit, the button.

## Open questions

Each with a recommendation; none is decided.

1. **Coverage by default,** once `extensions.spam` is present. Options: (a) nothing until the
   owner names chats; (b) every chat a knowledge project collects, secretary chats included when
   a project collects `secretary`; (c) every group the bot is in, plus secretary chats; (d) (b)
   or (c) plus the bot's private chats. _Recommended:_ (b), with secretary chats on whenever
   `secretary:` is configured: it protects exactly where spam turns into knowledge and model
   usage, and the owner adds other groups by name (`/spam on <chat>`). Private chats with the bot
   off unless asked for.
2. **Thresholds.** _Recommended:_ `spam` 0.9 and `clean` 0.2 to start, the classic SpamBayes band,
   the same for every chat, moved on the accuracy `/spam` shows; per-chat values only where one
   chat's accuracy differs.
3. **Cold start: labels needed before any verdict.** _Recommended:_ 20 of each class; until then
   no verdict, only `unsure` flags for stranger-looking messages, to collect labels.
4. **Spam that would reach a session** (addressing the bot, a watched hashtag or topic, a routed
   secretary chat): delivered as usual, delivered marked, or held until a Not spam label.
   _Recommended:_ held: a spam message is a likely carrier of text aimed at a model, and a label
   delivers it if wrong; `unsure` delivered marked.
5. **Labelled senders:** does a ham label on a sender keep their later messages in that chat from
   being flagged? _Recommended:_ yes, per chat, as an allowlist built by pressing; spam labels
   don't blocklist (the score already learns, and a hijacked account stays judged per message).
6. **One model per bot, a per-chat prior, or models per chat.** _Recommended:_ one model per bot
   with the context as features (`#in:group`, …); a per-chat prior only if step 2's measurements
   show groups differ enough; no models per chat (labels too scarce).
7. **Who may label, and act, in a group:** the owner only; also the group's administrators (for
   that group, actions limited to their own rights); also people with access to the bot.
   _Not decided here;_ the options' costs: administrators know their group's spam best and see it
   first, but their labels train the one model every chat uses (a wrong or hostile label affects
   the owner's chats too), which per-labeller weighting or a per-chat prior would limit; people
   with access are many and their labels hardest to vet. If admitted, labels by others could be
   counted with less weight than the owner's, and the owner's label always wins.
8. **Where a group's flag goes:** the owner's private chat; a chat and topic the owner names per
   group (an admins' group, a moderation topic); or, never by default, the group itself.
   _Recommended:_ the owner's private chat by default; a named chat and topic per group only
   together with admitting that group's administrators to label (question 7), since a flag there
   shows the spam to its members.
9. **Sessions and labels:** may a session label, or suggest a label? _Recommended:_ neither in the
   first version; a session tells the owner in words. Later, a suggestion confirmed with a press.
10. **The envoy's peer settings as signals** for secretary chats (`add_contact`,
    `registration_month`, `phone_country`): one `messages.getPeerSettings` per new chat, a read the
    envoy doesn't make today. _Recommended:_ off; maybe later, on the owner's switch, for first
    contacts only.
11. **Concerns from a message later labelled spam:** kept, or retracted from the registry.
    _Recommended:_ retracted where every message they came from is labelled spam; kept otherwise.
12. **Where marks live:** columns on `messages` and `business_messages` (one store migration) or
    the extension's database only. _Recommended:_ the store, so the core's readers and other
    extensions see them.
13. **How flags are sent:** one per sender and chat as it comes, a digest, or both by verdict.
    _Recommended:_ a silent flag per sender and chat for `spam` and `unsure`; a daily digest
    instead for `spam` once the owner trusts the filter.
14. **Automatic actions** (deleting, banning, blocking without a press). _Recommended:_ none.
    Once the owner trusts the filter, `automatic: [delete]` for `spam` above a higher threshold
    (in groups where the bot may delete; in secretary chats through chat automation within its 48
    hours), each reported on a flag. Never automatic bans, blocks or reports.
15. **What ⛔ does in a group:** ban (and whether it deletes the flagged messages too), mute for a
    time, or both offered. _Recommended:_ Ban, deleting the flagged messages with it, as the one
    action spam calls for; Mute not offered unless the owner asks (spam accounts don't come back to
    talk).
16. **Reporting a group's spammer to Telegram** through the owner's login (the envoy,
    `messages.report`), when the owner is a member. _Recommended:_ not in this design: it reports
    as the owner in a chat the envoy doesn't read, and the Bot API's ban already removes the
    sender.
17. **Block and report also deletes the secretary chat?** _Recommended:_ no; a separate ⛔ press
    for the block and report, and Delete for the messages, so evidence stays in Telegram until the
    owner chooses; `revoke` asked each time.
18. **An unknown peer** (the envoy never saw the chat): fail and tell the owner to open the chat in
    their app, as the backfill does, or resolve it (`contacts.resolveUsername` when the sender has
    a username; one page of `messages.getDialogs` otherwise, a chat-list read the backfill rules
    out). _Recommended:_ fail with the backfill's message, plus `contacts.resolveUsername` where
    there is a username, if the owner allows that one lookup.
19. **Labels' lifetime:** kept as long as the model, or pruned with the store's retention (the
    counts can't be untrained then). _Recommended:_ kept with the model, hashed, until
    `/spam forget` or `reset`.
