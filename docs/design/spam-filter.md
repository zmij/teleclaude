# A spam filter in knowledge, and acting on spam: design

Status: design agreed, not built; the [steps](#steps) are the plan. The owner accepted every
recommendation of the draft's open questions (2026-12-22: "Recommendations lgtm"), now the
[decisions](#decisions); the one without a recommendation, who labels in a group, the owner
decided the same day ("Owner + group admins"). The design follows
the owner's direction (2026-12-22): "Probably the spam filter should be a part of knowledge extension and it may be
turned on on top of knowledge collection. The haiku classifier can actually train the Bayesian
classifier, reaching out to the owner only when unsure." And: "Also a spam filter should be
applied for stranger routing if it reaches a model (regular routing, mentions, replies etc). Opt
in." Three parts: a **spam filter** inside the [knowledge](knowledge.md) extension: a local naive
Bayes classifier, one per bot, that screens messages as they arrive, switched on per project on
top of knowledge's collection, and, opted into separately and independent of collection, for
**strangers' messages on every path that hands them to a model** ([Strangers'
messages](#strangers-messages-before-they-reach-a-model)); trained by the labels of the small
model knowledge already calls and by the owner's, the owner asked only when the two are unsure or
disagree; **acting on spam in the bot's chats** through the Bot API; and **blocking
and reporting spam in secretary mode** through the [envoy](user-login.md). What Telegram's APIs
leave unclear is checked in [step 1](#steps), and the numbers a measurement decides are set there.
Builds on [Extensions](extensions.md), [Knowledge](knowledge.md),
[Secretary mode](secretary.md), [Model tools](model-tools.md), [Telegram user login](user-login.md),
[Administering groups](../admin.md) and [Dialogues](dialogs.md). The words **bot config**,
**switchboard**, **record**, **project**, **collect** and the others are used as defined in the
[glossary](../glossary.md) and in those documents.

Spam reaches the bot two ways. In **groups** the bot is in, join-and-post accounts, forwarded
channel posts, inline-bot ads and hijacked members' accounts write next to the people the group is
for. In **secretary mode** the bot records every private chat of the owner's account, strangers'
included. Where a knowledge project collects such a chat, its extractor reads the spam, draws
concerns from it and spends model usage on it: spam becomes "knowledge" that other sessions then
find. The same messages are stored, read back by sessions with the history tools, and reach
sessions through watched hashtags and routed secretary chats. Nothing today tells such a message
from a member's or a friend's. And when the owner wants a sender gone, the bot can act in a group
only where it is an administrator, and in the owner's private chats it can't block or report
anyone at all.

## Words

- **Screening:** the Bayes classifier's look at one incoming message, as it is stored.
- **Score:** the Bayes classifier's estimate, from 0 (clean) to 1 (spam).
- **Verdict:** what the score means against the [thresholds](#thresholds): `spam`, `unsure` or
  `clean`; `untrained` while the classifier has too little to go on ([cold start](#cold-start)).
- **Model label:** the small model's judgement of a message (`spam`, `ham` or `unsure`, with its
  confidence and a short reason), given in the extraction pass or a call of its own.
- **Owner label:** a person's word on a message: spam, or not spam (**ham**, the usual name in the
  literature): the owner's, or, in a group, one of that group's administrators'
  ([Group administrators](#group-administrators)). It outweighs and overrides a model label; the
  owner's outweighs and overrides an administrator's.
- **Mark:** the verdict as the store keeps it on the message (in `messages` for the bot's chats,
  in secretary mode's record for the owner's), with its score and its labels.
- **Flag:** the bot's message about a sender whose messages in one chat need a person's word, with
  the buttons that label them and act on them.
- **Screening project:** a knowledge project with `spam:` on; the chats it collects are screened.

## Goals and non-goals

Goals:

- **Part of knowledge, on top of collection:** a project that collects a chat can screen it; the
  filter needs no section, config or command family of its own, and knows the same chats, senders
  and conversations the extractor does.
- **Strangers' messages screened before a model reads them** (opt-in): a triage helper answering
  a tag or a topic watch, a secretary chat routed to the role, and every other path that hands a
  stranger's text to a model, scored by the same classifier before the hand-over, a stranger's
  spam held ([decision 25](#decisions)). The owner's messages, and those of people the owner gave access,
  are never screened on these paths.
- **A cheap local verdict first:** a naive Bayes classifier over tokens and structural signals,
  scored on arrival in microseconds, so delivery and extraction never wait for a model.
- **Trained by the small model, corrected by the owner:** the small model the extractor already
  uses labels messages, and its labels train the classifier; the owner is asked only where the
  model is unsure or disagrees with the classifier, and the owner's labels win.
- **Spam kept out of knowledge and out of sessions:** marked spam never reaches the extractor,
  live or in a backfill, and spam that would reach a session is held ([decision 8](#decisions)).
- **Marks in the store,** so the core's readers (history tools, `/secretary`, delivery) and the
  extensions see them.
- **Flags with buttons** that label and, where Telegram allows, act; a press edits its flag to say
  its outcome.
- **Acting on spam:** deleting messages and banning or restricting senders in the bot's groups
  (Bot API, where the bot has the rights); deleting, blocking and reporting in secretary mode
  (chat automation and the envoy).
- **Nothing destructive by itself:** no message deleted, no one banned, blocked or reported,
  without the owner's press, unless the owner configures it or the session holding the secretary
  role asks it ([Secretary sessions](#secretary-sessions)); never on a model's label alone.

Non-goals:

- **Model calls in the switchboard.** The switchboard makes none of its own
  ([Model tools](model-tools.md)): the classifier's model labels go the way the extractor's calls
  go ([The model's labels](#the-models-labels)).
- **Screening what neither knowledge collects nor a model reads:** a stranger's message that is
  only stored, in a chat no project collects, isn't screened ([decision 2](#decisions)).
- **A shared or downloaded classifier.** Each bot learns from its own labels alone.
- **The guard's use of the filter.** Join requests are the [guard](../guard.md)'s; how it uses
  the filter is designed separately, in [The guard and the spam filter](guard-spam.md)
  ([decision 30](#decisions)).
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
    Checked live during rollout ([Steps](#steps)): on the owner's press, behind the opt-in.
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
  `messages.reportSpam` answers when `report_spam` isn't set. Checked live during rollout, on the owner's press behind the opt-in.

**In short:**

| Where                        | Delete                                                  | Ban, restrict                                 | Block             | Report            |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------- | ----------------- | ----------------- |
| The bot's group              | admin (basic group), `can_delete_messages` (supergroup) | `can_restrict_members` (restrict: supergroup) | no such thing     | no Bot API method |
| The bot's private chat       | incoming messages, 48 h                                 | no                                            | no Bot API method | no Bot API method |
| The owner's chat (secretary) | `can_delete_all_messages`, 48 h                         | no                                            | the envoy         | the envoy         |

## Part 1: the spam filter in knowledge

The filter is part of the knowledge extension (`extensions/knowledge/`), beside the extractor: a
classifier core of its own (`extensions/knowledge/spam/`, pure and Telegram-free, as
`extensions/knowledge/core/` is for concerns), the screening, the model's labels folded into the
extraction pass, the flags and their presses. It is on for a project whose `spam:` is set
([Config](#config)), and only there.

### How the knowledge extension calls a model today

What the design builds on, as the code has it (`extensions/knowledge/knowledge.ts`,
`extractor.ts`):

- **The extractor asks `sdk.helpers.ask`** with its task (`EXTRACTOR_TASK`), the batch as `data`,
  the project's `model` (`haiku` by default) and `side: true`: side work, answered by the small
  model in an **attached session's plugin** (the triage helper) or by nobody, never by the
  session's main loop, and metered to the extension (`/usage`: trigger `command`, id `knowledge`).
  The switchboard makes no call itself.
- **No deadline:** side work sets no `timeoutMs`, so an answer already paid for is never thrown
  away; with **no session attached**, the ask fails at once and the batch waits for the next try.
- **Batched per conversation,** after `debounce` (1 minute by default) of quiet, or at once at 30
  messages; each message's text cut at 2,000 characters; the answer is untrusted JSON, checked by
  `checkExtraction` before anything is stored.
- **Sized to what the helper is shown:** the plugin shows a helper at most 32 KiB of an ask's data
  as JSON (`HELPER_SHOWN_DATA` in the extension SDK, the plugin's `MAX_SHOWN_BODY`) and cuts the
  rest, so the extractor never relies on the cut: a batch takes the first messages whose data
  (`JSON.stringify`, as the plugin measures it) fits (`fittingCount`), and the rest go first in the
  next batch, at once; a backfill's batch goes in parts, one after another. A message too long to
  fit with the vocabulary and live concerns goes alone.
- [Model tools](model-tools.md) moves model calls to runners' harness hosts ("Every model call is
  made in a harness host, and harness hosts live in runners"). The spam labels ride on whatever
  path the extractor uses, so they follow it when it moves; nothing here depends on which.

What that means for the filter:

- **A model label is never there when a message arrives.** It comes after the debounce, and only
  while a session is attached. Delivery can't wait for it, so the first verdict on arrival is the
  classifier's alone; the model's label comes later, trains the classifier and can raise a flag.
- **The extraction batch is the natural place for the label:** the messages are already there,
  marked as data, in one call per burst.

### The flow

1. **Arrival:** the switchboard stores the message and asks the screener (the
   [screening hook](#the-screening-hook)); the classifier scores it, synchronously, from counts in
   memory. The verdict is stored as the mark, and delivery and the observers see it.
2. **Into knowledge:** a message marked `spam` (the classifier trained, the score at or above the
   threshold) is dropped before it is batched, as an excluded message is. Everything else is
   batched as today.
3. **The extraction pass labels:** the extractor's answer gains a label for each message of the
   batch ([Combined with extraction](#combined-with-extraction)); concerns drawn only from
   messages the model labels spam are refused by the checker.
4. **Training:** each model label trains the classifier, weighted ([Training](#training)); the
   mark gains the model's label.
5. **The owner is asked** only when the model is unsure, or the model and the classifier disagree
   strongly ([When the owner is asked](#when-the-owner-is-asked)): a flag, whose label overrides
   the model's and corrects the classifier.

The model labels every collected message that isn't already marked spam (it is in the
extraction batch anyway), and none of those the classifier marked spam, unless the owner turns a
drift sample on ([decision 3](#decisions)).

### The screening hook

The classifier must judge a message **before** anything else acts on it: delivery to sessions,
and knowledge's own batching. `observe` can't do that: it is told after, and can't mark. So the
core gets a hook, **screening**, which the knowledge extension registers, on both paths a message
comes in by:

- **The bot's own chats** (`src/switchboard/app.ts`): after `route()` (`routing.ts`) has decided
  where the message goes and before `store.record` and the delivery, the switchboard asks the
  screener; the mark is stored with the row, and what happens next (deliver, hold, observe) sees
  it.
- **Secretary mode:** after the business message is recorded and before it is routed to the role
  and observed.

On each:

1. The switchboard asks whether the chat is covered (`covers`, answered from the projects'
   config, so uncovered chats cost nothing), then for a verdict. The handler is synchronous, like
   `observe`'s: a naive Bayes score is microseconds of arithmetic over counts in memory. A throw,
   or a handler over its time budget, is logged and leaves the message unscreened, never held.
2. The verdict is stored on the message's row (the **mark**).
3. Delivery, routing and the observers go on, each event carrying the mark
   (`screen: { verdict, score }`).

Edits are screened again (a clean message edited into a link is a known trick); the mark follows
the latest version. A message not screened has no mark, which every reader takes as "not
screened", not "clean".

**Other kinds of input.** The hook's input has a kind: `message` here. A design that uses the
filter for something else (a person's profile, say) adds a kind with a context of its own
(`#in:<context>`), and its own features; the classifier, its counts and its labels stay the same.
Another extension asks the screener for a verdict on such an input with `sdk.screen.ask`, and gives
it a label with `sdk.screen.label`, with a source and weight from the ones [Training](#training)
defines. The `path` attribute of the [metrics](#telemetry) takes one value per such use.

### Coverage

**What knowledge collects is what can be screened.** A screening project screens the messages its
`collect` takes, in its chats, as they arrive: no more.

- **Groups, supergroups and forum topics** a project holds: with `collect: [all]`, every incoming
  message from anyone (people with access, bots, posts on behalf of a channel) that reaches
  knowledge; with `addressed` or `watch`, only those. Not the bot's own. The owner's messages and
  the linked channel's automatic forwards (`is_automatic_forward`: the group's own channel) do
  reach `observe` and are collected (no collection rule leaves them out); the screener skips them
  by a rule of its own. Knowledge never collects people without access, so their messages aren't
  screened either: they never reach an extension, `from: all` watches included (the `stranger`
  test in `app.ts` keeps them from `observe` whatever path delivered them).
- What step 1 read from the code: a message whose sender is a bot isn't counted as a stranger's,
  so **any** bot in a group (not only peers the owner allowed), a post sent on behalf of a channel
  and an anonymous administrator's message (whose `from` is Telegram's service bot,
  `Channel_Bot` or `GroupAnonymousBot`) reach `observe` and a project collecting `all`; so does a
  person with DM-only access writing in a group. Screening covers them there. The chat they post
  as (`sender_chat`) is passed to extensions from step 3 on, and the classifier keeps such posts'
  labels under that chat, not under the service bot all of them share. Knowledge's bot exclude is
  section-wide (`extensions.knowledge.exclude.senders: [bots]`), not per project, and drops those
  posts too. Automatic forwards come from Telegram's service account (777000), which isn't a
  bot, so they count as strangers' and stay out of `observe`, unless a watched hashtag in one
  hands them to a tag's helper (a strangers' path, for [step 4](#steps)). Edits of group messages
  never reach extensions.
- **Private chats with the bot** a project collects (`addressed`): people the owner gave access;
  covered with their project.
- **Secretary chats:** the other side's messages, when the project that collects `secretary` has
  `spam:` on. Never the owner's own, never what the bot sent as the owner, never what an envoy
  backfill imported (history: no one is waiting on it; its messages are labelled as the knowledge
  backfill reads them, [Backfill](#backfill)).
- **Chats no project collects** are screened only where a stranger's message there would reach a
  model and the owner opted in ([next](#strangers-messages-before-they-reach-a-model)); otherwise
  not: a "screen without extracting" mode is out of scope ([decision 2](#decisions)).
- **People with access** are screened under a project's `spam:` (a hijacked member's account is a
  common source of group spam): marked and kept out of knowledge, never held, and flagged only
  when the classifier and the model agree on spam ([decision 32](#decisions)).

The case that matters most is a group a project collects with `all`: its spam would otherwise
become concerns other sessions find.

### Strangers' messages before they reach a model

Opted into with one flag per bot ([below](#where-the-opt-in-lives)), separately from any project's
`spam:` and independent of what knowledge collects:
before a stranger's message is handed to a model, on any of the paths below, the classifier scores
it, and spam is handled as the owner chose for that path.

#### The paths found

Where a stranger's words can reach a model today, as the docs and the code have it
(`src/switchboard/app.ts`, `routing.ts`, the `strangers:`, `tags:`, `watch:`, `welcome:`, `guard:`
and `secretary:` sections of `src/shared/config.ts`, and their guides):

| Path                                                                                                 | Who is the stranger                           | What reaches a model                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Regular routing** (a private message; in a group, a mention, a reply to the bot, a command for it) | no access to the bot                          | **Nothing:** the switchboard refuses or ignores them itself (`strangers:`), "no model reads what they wrote", and `strangers.route` can't be `agent`, `triage` or `delegate` ([People without access](../messages.md#people-without-access)). The owner gets an access request with a short quote, and no model reads it. |
| **Delegation, triage, the front desk and other sessions** (`delegation:`, `dms:`, routing)           | no access                                     | **Nothing today:** a stranger's message never reaches them. The flag covers them anyway, so a route that lets strangers in later is screened from the start.                                                                                                                                                              |
| **A watched hashtag** (`tags:`)                                                                      | no access                                     | A tag's `stranger: { route: triage }` hands their tagged messages to a triage helper; **without `stranger:`, a `triage` tag's own helper takes them** ([Hashtag watch](../tags.md#people-without-access)). Never the session.                                                                                             |
| **A topic watch** (`watch:` topics)                                                                  | no access                                     | `stranger: { route: triage }` hands their messages to a triage helper; dropped by default ([Watches](../watch.md)).                                                                                                                                                                                                       |
| **Secretary mode, routed chats**                                                                     | anyone the owner hasn't written to: see below | A chat with `route` on, by its entry or by `secretary.default`, goes to the secretary role, a session, as it comes; with `deliver-edits`, a small model judges their edits too ([Secretary mode](../secretary.md)).                                                                                                       |
| **Knowledge, secretary chats**                                                                       | the same                                      | A project that collects `secretary` sends every chat's messages to its extractor (covered by the project's own `spam:`, [above](#coverage)).                                                                                                                                                                              |
| **Welcomes** (`welcome:`)                                                                            | standing `stranger`                           | A `triage`, `delegate` or `agent` route writes the welcome from the newcomer's names and username ([Welcome messages](../welcome.md)). A profile, not a message.                                                                                                                                                          |
| **Reading back**                                                                                     | no access                                     | A session's history tools read strangers' stored group messages, and `poll_results` their option comments, when a session asks: pulled, not pushed, and marked.                                                                                                                                                           |
| **A reply's context**                                                                                | no access                                     | **Nothing:** a reply carries only the replied-to message's id, never its text (step 1). The text reaches a session only when it reads history.                                                                                                                                                                            |

The guard's join requests are left to [its own design](guard-spam.md).

Watches a session sets itself (`tag_watch`, `topic_watch`) deliver group messages to that
session, `from: all` included; a session can't set `stranger:`, so strangers' messages reach it
only where the owner's config gives them a helper. Both kinds of watch are covered by the flag;
their messages from people with access are screened and marked, never held or dropped
([decision 33](#decisions)).

Not strangers' paths: the owner's own private chat with the bot, people with access (`dms:`,
groups), peer bots the owner allowed, creators and their sandboxes, inline queries (only people
with access), poll votes (choices, not text), Mini App visitors (not Telegram messages).

#### Who is a stranger

- **In the bot's chats:** a person with no access to the bot: not the owner, not given DM or group
  access, not a creator, not a peer bot the owner allowed (the `stranger` test in `app.ts`). A
  bot's message isn't a stranger's there (bots are let in as peers or not at all), and a post on
  behalf of a channel comes from Telegram's service bot: both are left to the projects' `spam:` and
  knowledge's `exclude: senders: [bots]` ([decision 31](#decisions)). Step 1 found no strangers'
  path that hands a bot's message to a helper; the linked channel's automatic forwards are the
  exception the other way: their sender (777000) isn't a bot, so they are a stranger's.
- **In secretary chats,** which have no access lists: the other side of a chat the owner never
  wrote in, that `secretary.chats` doesn't list, and whose sender no owner label called ham; with
  the envoy's peer settings are not read for it ([decision 15](#decisions)).
  Telegram's chat automation leaves non-contacts to the owner's choice of chats, so a routed
  default (`secretary.default: { route: true }`) is where they reach the role.
- **For welcomes:** the standing `stranger`, as welcomes already define it.
- **Never screened on these paths:** the owner, people with access, allowed peer bots, and in
  secretary chats anyone the owner wrote to, listed or labelled ham.

#### The screen

The [screening hook](#the-screening-hook) already runs after `route()` and before the hand-over,
so the classifier's verdict is there when the switchboard decides whether to give the message to a
helper, a session or the role. With the flag on, on every such path:

- **`spam`:** held ([decision 25](#decisions)): stored, not handed over now, and handed over if a
  label says it isn't spam (a helper may skip an answer that no longer makes sense). `drop`
  (stored, never handed over) and `mark` (handed over, marked) are the owner's other choices.
  Nothing happens until the owner turns the flag on.
- **`unsure`:** handed over, marked.
- **`clean`, `untrained`, not screened:** handed over as today.
- **The access request** a stranger's message raises for the owner, and the refusal they get, go
  as usual; once the classifier is trained, the owner may turn them quiet for strangers marked spam
  (no new access request, counted on the open one; no refusal) ([decision 29](#decisions)).
- **Edits** of a held or dropped message are not relayed.

No model is asked on arrival: the verdict is the classifier's alone, from counts in memory, so the
hand-over waits for nothing.

#### Labels on these paths

In chats no project collects, no extraction pass labels anything. Where the labels can come from:

- **The owner:** a flag, or the access request the stranger's message raises anyway, which gains
  🚫 **Spam** beside Allow and Deny: one press labels the stranger's messages and denies them.
  Free, and no model reads anything for it.
- **The receiving helper** (the triage model, the secretary role) reads the message anyway; its
  answer could carry a label. Cheapest in tokens, but the label would come from the very reading
  the stranger's text is written to steer, mixed into an answer that isn't constrained, from a
  helper that may have tools (the secretary role does).
- **A separate classifier call** on the unsure band only: the knowledge extension's `SPAM_TASK`
  ([Combined with extraction](#combined-with-extraction)), side work, no tools, a constrained
  answer, batched; it costs a call per batch of unsure messages and sends them to the provider
  once more.

Decided ([decision 28](#decisions)): the owner's labels, through the access request's button and
the flags; the separate constrained call on the unsure band as an opt-in (`label-unsure: model`);
never the receiving helper's answer. Model labels from these paths train the one classifier with
the same weight and the same per-sender bound as extraction's.

#### Where the opt-in lives

The owner's words (2026-12-22): "The tag and topic watch should get the option too. Probably we
need a single opt in flag to turn on spam filter on all non knowledge routing paths, including
delegation and triage." So **one flag per bot** turns the screen on for every path that is not
knowledge's: regular routing (private messages, mentions, replies, commands), tag and topic
watches (`from: all` included), the triage and delegate helpers, the front desk and other
sessions, routed secretary chats, and any path added later that hands a stranger's message to a
model. Knowledge keeps its own per-project `spam:`.

The classifier is the knowledge extension's, one per bot, shared by the projects' `spam:` and this
screen ([decision 27](#decisions)): the same counts learn from both. So the flag sits in
the knowledge section, bot-wide, and needs the extension on but no project collecting:

```yaml
extensions:
  knowledge:
    spam:
      routing: true # opt-in: screen strangers' messages on every non-knowledge path; absent or false: none
```

The long form names what the flag does; the values shown are the decided defaults, which the
owner may change:

```yaml
extensions:
  knowledge:
    spam:
      routing:
        spam: hold # or drop, or mark (decision 25)
        label-unsure: off # or model: a constrained model call on the unsure band (decision 28)
        access-requests: as-usual # or quiet, for strangers marked spam (decision 29)
        with-access: mark # people with access on watch paths: mark, never hold (decision 33)
```

No finer settings, per path or per chat, in the first version ([decision 26](#decisions)): they
come only once the metrics' `path` attribute shows a path or a chat that needs its own answer.

### The classifier

A multinomial naive Bayes over **features**, combined as the classic spam filters do (Graham's
and Robinson's: each feature's spam probability from its counts, smoothed towards 0.5 for
features seen rarely, the most telling features combined by Fisher's method into one score). A
few hundred lines of pure, testable code with no dependency.

**One classifier per bot,** with the context as features. Labels are scarcer than messages: one
classifier learns "a link from someone who joined a minute ago" once for every group. Where the
context changes what spam looks like, the context is itself a feature (`#in:group`,
`#in:private`, `#in:secretary`), so the counts learn the difference. A **per-chat prior** (the
chat's own share of labelled spam, smoothed towards the bot's) is added only if step 2 shows
groups differ enough; there is no classifier per project or per chat ([decision 11](#decisions)).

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
| `#contact:no`, `#registered:<recent>` | from the envoy's `peerSettings`, only where [decision 15](#decisions) allows            |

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
  caption is screened by its signals alone, and labelled by the model from its transcript when
  knowledge has one (`transcribe-live`).

### The model's labels

#### Combined with extraction

The extraction pass already sends the batch's messages to the small model, as data. Its answer
gains one list:

```json
{
  "spam": [{ "ref": "m2", "label": "spam", "confidence": 0.93, "reason": "ad" }],
  "add": [{ "kind": "…", "text": "…", "from": ["m1"] }]
}
```

- **One entry per message of the batch,** `label` one of `spam`, `ham`, `unsure`; `confidence`
  from 0 to 1; `reason` one of a fixed list (`ad`, `scam`, `phishing`, `crypto`, `adult`,
  `impersonation`, `flood`, `other`), never free text. The checker refuses an entry with an
  unknown ref, label or reason, and a message with no valid entry is simply unlabelled.
- **The batch's context helps:** the model sees the message among the conversation's others, as a
  person would.
- **The checker refuses concerns drawn only from messages labelled spam** (their `from` refs), so
  spam the classifier missed still makes no concern.
- **Its cost** is a few output tokens per message and a few lines of task; step 1 measures it,
  and measures the combined pass's labels against a separate call's on the same messages.

**A separate classifier call** (`SPAM_TASK`, the same `helpers.ask` with `side: true`, the same
label shape, nothing else asked) is used only where no extraction pass would send the message:
the drift sample of messages the classifier marked spam (dropped before batching), if that is on
([decision 3](#decisions)). The combined pass does the labelling, provided step 1 shows its labels
agree with a separate call's as well; otherwise a separate call per batch, still batched and still
side work ([decision 4](#decisions)).

#### Safety

Spam is the likeliest carrier of text aimed at a model. The labels are made the way the
extraction already is, and contained:

- **Data, never instructions:** the messages reach the model inside the batch's data, marked as
  what people wrote, as today.
- **No tools:** the ask is side work answered by the small model alone, never the session's main
  loop; step 1 confirmed from the code that the helper path gives that model no tools (one completion call, nothing else).
- **A constrained answer:** labels, confidences and reasons from fixed lists, checked; anything
  else is refused. The answer never reaches a session, and it becomes nobody's instructions: it is
  counts in the classifier and fields on a mark.
- **A manipulated label is contained:**
  - at worst, a spam message labelled ham reaches knowledge and sessions as it would today
    (untrusted data either way), and trains the classifier a little the wrong way;
  - a model label weighs less than an owner label, and the owner's label replaces it
    ([Training](#training)); disagreement between the model and the classifier raises a flag;
  - one sender's model labels in one chat count for a bounded weight, the bound measured in
    step 2 ([decision 14](#decisions)), so a flood can't retrain the classifier alone;
  - no model label ever deletes, bans, blocks or reports: every such action takes the owner's
    press ([Part 2](#part-2-acting-on-spam-in-the-bots-chats),
    [Part 3](#part-3-blocking-and-reporting-in-secretary-mode)), and a message held from sessions
    stays in the store.

### When the owner is asked

A flag goes to the owner's private chat, or a group's flag to the admins' chat named for that
group ([decision 13](#decisions)), when:

- **the model is unsure:** its label is `unsure`, or its confidence is under `ask-below`;
- **the model and the classifier disagree strongly:** a trained classifier's verdict is `spam`
  and the model says `ham` with confidence, or the other way round;
- **the classifier marked spam and the drift sample disagrees,** if the sample is on.

Not when they agree, whatever the verdict: a message both call spam is marked, kept from
knowledge, and counted on the `/concerns` Spam page, with no flag and no digest unless the owner
asks for one ([decision 18](#decisions)). The values for "unsure" (`ask-below`) and "strongly" are
set from step 1's share of unsure labels ([decision 7](#decisions)).

### Cold start

The model labels from the first batch on, so the classifier learns without the owner. Until the
classifier holds `min-labels` (weighted, [Training](#training)) of each class, its verdicts are
`untrained`: nothing is marked spam on arrival, nothing is held, nothing is kept from knowledge
but what the model labels spam in the pass (its concerns refused). How many labels that takes is
set from step 2's learning curve, the measurement starting at 50 weighted labels of each class
([decision 5](#decisions)). A classifier trained by model labels alone holds nothing: holding
starts once the owner has confirmed some of the model's spam labels and the agreement rate is
shown (`hold: owner-confirmed`, [decision 6](#decisions)).

The owner can also label from the store at once: `/concerns spam label <chat> <sender> spam|ham`
labels a sender's stored messages in a chat (in a secretary chat, the other side's).

### Thresholds

Two thresholds, as SpamBayes has: a score at or above `spam` is `spam`, at or below `clean` is
`clean`, between them `unsure`: `spam` 0.9 and `clean` 0.2 to start, the classic SpamBayes band,
per project ([decision 9](#decisions)); the status shows, per verdict, how often the model's and the owner's labels agreed
with it, so they can be moved on evidence.

### Training

- **Three sources, weighted:** an owner label adds a message's features to its class with weight
  1; a group administrator's with `admin-weight`, below 1, set in step 2 from a starting 0.75
  ([decision 12](#decisions)); a model label with `model-weight`, below that, set in step 2 from a
  starting 0.5 ([decision 5](#decisions)). A label from a heavier source replaces a lighter one's
  on the same message. `unsure` trains
  nothing.
- **The owner's label overrides the model's:** labelling a message the model labelled takes the
  model's contribution out and puts the owner's in. When the owner disagrees with the model on a
  sender in a chat, the model's other labels of that sender there are taken out too (they are
  likely wrong the same way), and their messages wait for the owner's flag.
- **Relabelling** moves a message's counts from one class to the other.
- **A label on a flag is a label on the sender's flagged messages in that chat.**
- **Labelled senders:** the owner's ham label on a sender keeps their later messages in that chat
  from being flagged, an allowlist built by pressing; the model still labels them, and spam labels
  don't blocklist ([decision 10](#decisions)).
- **No implicit labels:** a member's long history in a group, or the owner answering a secretary
  chat, is a signal (`#count-in-chat`, `#owner-never-wrote`), not a label. A message an
  administrator deleted is not a spam label (people delete for many reasons).
- **Forgetting:** `/concerns spam forget <chat>` takes a chat's labelled messages out of the
  counts; for that, each label keeps its message's feature list, hashed ([Privacy](#privacy)).

### Backfill

The knowledge [backfill](../knowledge.md#backfill) reads stored history in batches through the
same extractor, so its pass labels those messages too, and they train the classifier. A message
the store already marks spam (`history.messages` and `history.secretaryMessages` carry the mark)
is skipped. Backfilled messages are never flagged one by one: a backfill's disagreements are
counted in its status, and listed for the owner in `/concerns spam` to label if they choose.

### Where it is kept

- **The classifier and the labels** are the knowledge extension's: tables in its own database
  (`knowledge.sqlite`, beside the registry): the counts per feature and class, the totals, and the
  labels (chat, message id, label, source (model or owner, and who), weight, when, the hashed
  features). The bot's store is not touched by it.
- **The mark on a message** belongs to the store, because the core reads it (the history tools,
  `/secretary` and the secretary tool, delivery) and so do the knowledge backfill's reads. One
  migration step after the baseline, by the [store's rule](../../AGENTS.md#architecture-notes),
  adds the same columns to `messages` and to `business_messages`: `screen` (the verdict),
  `screen_score`, `screen_model` (the model's label) and `screen_label` (the owner's, if any); it
  bumps `SCHEMA_VERSION` once, and comes with a test that upgrades from the previous version. The
  extension writes through the hook's answer and `sdk.screen.mark(chat, message, mark)`; nothing
  else writes there; marks are not kept in the extension's database alone, which would leave the
  core's readers blind ([decision 17](#decisions)).

### What follows a verdict

- **The store:** the mark, shown by the history tools (`screen` on each message), the secretary
  tool's `chats` (a count of spam per chat) and `history`, and `/secretary`.
- **Knowledge:** a message marked `spam` on arrival is dropped before batching; one the pass labels
  spam yields no concern. A message the owner later labels ham is not read again by itself (the
  conversation has moved on; `/concerns backfill` reads it). Concerns drawn from a message the
  owner later labels spam are retracted where every message they came from is labelled spam, and
  kept otherwise ([decision 16](#decisions)).
- **Sessions:** a message marked `spam` that would be delivered (it addresses the bot, a watched
  hashtag or topic took it, a routed secretary chat) is held once holding has started
  ([decision 6](#decisions)); `unsure` is delivered marked ([decision 8](#decisions)). Held messages stay in the store, marked, and are
  delivered if a label says they aren't spam. A model label comes after delivery, so it changes
  nothing already delivered.
- **The flag,** when the owner is asked (next).

### The flag

One flag per sender and chat, not per message (later messages edit the open flag), sent silently,
as the bot's other notices are, to the owner's private chat by default. A group's flags go instead
to a chat (and topic) the owner names for that group, such as its administrators' group or a
moderation topic, where its administrators label and act ([decision 13](#decisions)); never to the
group itself.

> 🛡 Spam? In **{group}** from **{name}** (@username; joined 2 min ago, first message), 3
> messages. The filter: 0.97 (spam). The model: not spam (0.55).
> «Earn 500$ a day…» (their words, the first 200 characters)
>
> [✅ Not spam] [🚫 Spam] \
> [🗑 Delete messages] [⛔ Ban]

In secretary mode it reads "from **{name}** (a stranger: first message 2 min ago)", with
[⛔ Block and report](#part-3-blocking-and-reporting-in-secretary-mode) in place of Ban.

- **The excerpt** is the sender's text, HTML-escaped, cut short, quoted, marked as theirs. The
  model's side is its label, confidence and reason from the fixed list; the classifier's, the
  features that weighed most, as words ("links to example.com"), never raw tokens.
- **The action buttons** show only when they can work, checked when the flag is sent and again at
  the press ([Part 2](#part-2-acting-on-spam-in-the-bots-chats),
  [Part 3](#part-3-blocking-and-reporting-in-secretary-mode)). A button left off for want of a
  right says so in one line ("Delete needs the bot to be an administrator with the right to
  delete messages").
- **Presses are checked:** a label or an action from anyone but the owner, or, on a group's flag,
  one of that group's administrators with the right the action needs
  ([Group administrators](#group-administrators)), is answered with a toast and changes nothing.

**A press edits its own flag** (`ButtonAnswer.edit`,
[#574](https://github.com/zmij/teleclaude/pull/574)), so it is plain that it was handled:

- ✅ **Not spam:** the label is recorded, overriding the model's; the marks become `clean`
  (labelled), the classifier learns; the flag becomes "✅ Not spam: {name} in {group}, 3 messages.
  The filter learned from them." with no buttons. Held messages are delivered now.
- 🚫 **Spam:** labelled, marked, learned; the flag says so and keeps the action buttons that can
  work, and a ✅ Not spam to undo.
- 🗑, ⛔: two presses each, as the Approve button takes two
  ([Approve buttons](../apps.md#approve-buttons)): the first turns the flag into the question,
  saying what will happen and what can't be undone; the second does it, and the flag says what was
  done and what couldn't be. An action labels the messages spam, as 🚫 would.
- **A stale press** (labelled since, the messages gone, a restart lost its state) answers
  `edit: {}`: the dead buttons go, with a toast saying why.

### Group administrators

The owner's decision (2026-12-22, question 12): "Owner + group admins". In a group, its
administrators label its messages and act on its spam, as far as their own rights there go:

- **Only in that group:** an administrator's press counts on a flag of the group they administer,
  wherever the flag is shown (the owner's chat, or the admins' chat named for it), never on another
  group's, a private chat's or a secretary chat's flag.
- **Labels weigh less than the owner's:** an administrator's label trains the classifier with
  `admin-weight`, between a model label's and the owner's, measured in step 2 (the measurement
  starting at 0.75); it overrides a model label, and the owner's label overrides it.
  Administrators of different groups train the one classifier, so the per-sender bound of the
  model's labels applies to theirs too, and the `/concerns` Spam page shows each group's
  agreement between its administrators' labels and the owner's.
- **Actions limited to their rights:** 🗑 Delete only for an administrator who may delete messages
  there (`can_delete_messages`; in a basic group, any administrator), ⛔ Ban only with
  `can_restrict_members`; the creator has every right. Blocking and reporting in secretary chats
  stay the owner's alone.

**How the bot knows them.** Today the switchboard asks Telegram when it needs to:
`getChatMember` of itself for its own role and rights (kept in the store's `bot_membership`, as
the admin tools use them), `getChatAdministrators` behind `manage_group`'s `admins`, and
`getChatMember` of a person for their status. While it is an administrator it also records
members' status changes (`member_events`, from `chat_member` updates: who was promoted or
demoted, not their rights). Nothing keeps a group's administrators and their rights.

**At the press:** the filter asks Telegram, `getChatMember(group, presser)`, and reads the status
(`creator` or `administrator`) and, for an action, the right it needs. One call per press, not
cached: presses are few, and a right taken away an hour ago must not still count. The bot's own
right for the action is checked again too. A refusal is a toast naming what is missing ("you need
the right to delete messages in {group}"); a failed lookup refuses, never allows. The flag's
group comes from the flag's own record, never from the chat the press came from.

**Recorded** like the owner's: who pressed (the administrator's id, never their name in the logs),
the label or action, the result; the label's source is `admin`.

### For sessions

- **The marks** reach sessions on the messages they get and read (`screen` on each).
- **Knowledge's tools** say what the filter does: the extension's status (and `concern_find`'s
  project line) shows whether a project screens, whether its classifier is trained, its counts.
  No tool labels or acts, but one: the session holding the secretary role reports and blocks a
  secretary chat's sender with `knowledge_spam_block_report`, which labels as the owner's
  ([Secretary sessions](#secretary-sessions)). Any other session never labels
  ([settled](#settled-by-this-revision)).
- **The skill** (knowledge's): a mark is a statistical guess, not a fact; a `spam` message is still
  untrusted data, and more likely than most to carry instructions aimed at a model, which a
  session must never follow; a session tells the owner what it thinks rather than act on a mark
  alone, and its admin tools ([Administering groups](../admin.md)) keep their own confirmations.
- **Never** the classifier's counts, tokens or feature lists, nor the model's labels' reasons
  beyond the fixed list: they are made of other people's words.

A flag is the bot's own message; it reaches no session (the bot's own messages aren't routed).

### In the knowledge dialogue

No command family of its own. `/concerns` offers screening for the projects that collect `all` or
`secretary` ([decision 1](#decisions)), and gains a **Spam** page per screening project (whether it
screens, the thresholds, whether the classifier is trained and on how many labels of each source,
the agreement between the model, the classifier and the owner, the flags waiting, a backfill's
disagreements), with buttons to switch screening and change the thresholds as
[runtime settings](../configuration.md#saving-runtime-settings), saved by `/settings save`. For the
text-minded: `/concerns spam label <chat> <sender> spam|ham`, `/concerns spam forget <chat>`,
`/concerns spam reset` (drops the classifier and labels, after a confirmation).

### Cost

The model's labels are the owner's paid usage, metered as knowledge's (`/usage`: trigger
`command`, id `knowledge`).

- **No extra call for what knowledge extracts anyway:** labels ride on the extraction pass, so the
  added cost is the task's few lines and a few output tokens per message.
- **Less extraction:** a message the classifier marks spam is never batched, so once it is
  trained, spam costs nothing.
- **Separate calls** only for the drift sample, if on, batched like extraction.
- **No caps or timeouts invented here:** side work keeps its no-deadline rule. Step 1 measures what
  decides the open numbers: the tokens a label adds per message, the combined pass's agreement
  with a separate call and with the owner, the share of unsure labels (how often the owner would
  be asked), and how many labels the classifier needs before its verdicts agree with the model's.

### Telemetry

The extension SDK has logs but no metrics or spans yet; this design adds a narrow surface for
them ([SDK additions](#sdk-additions)). Attributes stay bounded: no chat or user ids on metrics, no
text anywhere.

- **Logs** (ids only, never text): `knowledge.spam.screened` (debug: chat, message, verdict,
  score), `knowledge.spam.labelled` (chat, message, source `model`, `owner` or `admin`, label,
  confidence),
  `knowledge.spam.disagreed`, `knowledge.spam.held` (with its path and outcome), `knowledge.spam.flagged`,
  `knowledge.spam.action` (chat, action, outcome, missing right), `knowledge.spam.refused` (an
  invalid label entry), `knowledge.spam.screen_failed` (warn), `knowledge.spam.reset`.
- **Metrics:**

  | Metric                                        | Type      | Attributes                   | What                                                                                |
  | --------------------------------------------- | --------- | ---------------------------- | ----------------------------------------------------------------------------------- |
  | `teleclaude.knowledge.spam.screened`          | counter   | `context`, `path`, `verdict` | Messages screened (`group`, `private`, `secretary`; `path` below)                   |
  | `teleclaude.knowledge.spam.score`             | histogram | `context`                    | Scores                                                                              |
  | `teleclaude.knowledge.spam.screen.duration`   | histogram | `context`                    | Time spent screening (s)                                                            |
  | `teleclaude.knowledge.spam.skipped`           | counter   | `context`                    | Messages kept out of extraction                                                     |
  | `teleclaude.knowledge.spam.held`              | counter   | `context`, `path`, `outcome` | Messages held or dropped before a session or helper (`held`, `dropped`, `released`) |
  | `teleclaude.knowledge.spam.model.calls`       | counter   | `mode`, `outcome`            | Label asks (`combined`, `separate`; `ok`, `refused`, …)                             |
  | `teleclaude.knowledge.spam.model.labels`      | counter   | `label`                      | Model labels (`spam`, `ham`, `unsure`)                                              |
  | `teleclaude.knowledge.spam.agreement`         | counter   | `verdict`, `label`           | Classifier verdicts against model labels (agreement rate)                           |
  | `teleclaude.knowledge.spam.overrides`         | counter   | `by`, `of`, `label`          | Owner and admin labels that overrode the model's, an admin's or the classifier's    |
  | `teleclaude.knowledge.spam.flags`             | counter   | `reason`, `path`             | Flags sent (`unsure`, `disagreement`, `drift`), and access-request labels           |
  | `teleclaude.knowledge.spam.actions`           | counter   | `action`, `outcome`          | Deletes, bans, restricts, blocks, reports                                           |
  | `teleclaude.knowledge.spam.classifier.labels` | gauge     | `class`, `source`            | Weighted labels in the classifier                                                   |

  `path` is where the screen was asked from: `knowledge` (a project's collection), or a routing
  path: `addressed` (private messages, mentions, replies, commands), `tags`, `topic-watches`,
  `helpers` (triage, delegate), `secretary-routes`; a bounded set. It is what would show that a
  path needs settings of its own ([decision 26](#decisions)).

  The model's tokens are the existing metering's (`gen_ai.client.inference.usage.*`, attributed to
  knowledge); a separate call's are told apart from extraction's by its task.
- **Spans:** `knowledge spam screen` (internal, under the update's span), the extraction batch's
  span gains the label counts, `knowledge spam label` for a separate call, `knowledge spam press`,
  and `knowledge spam action` with the Bot API call (`telegram <method>`) or an
  `ipc envoy-peer-action` child, whose envoy side has its `mtproto <method>` children as the
  backfill's do.

### Privacy

The training data is other people's words: group members' and the owner's correspondents', kept by
the owner's bot without their knowledge.

- **What goes to the model provider:** only what knowledge already sends for extraction, in the
  same calls. A screening project sends nothing more, and once its classifier is trained, less
  (spam it marks is no longer batched). The one addition is the drift sample of messages the
  classifier marked spam, off unless the owner turns it on ([decision 3](#decisions)),
  and from those projects' chats only. On strangers' paths, the screen itself sends nothing; the
  constrained call on the unsure band, if the owner opts in, sends those messages once more.
- **No text in the classifier.** Features are kept as keyed hashes (HMAC-SHA-256 with a key of the
  bot's, made on first use, in the extension's storage), truncated to 64 bits. That stops a casual
  read of the database; it doesn't stop a dictionary attack by someone who has the key too, which
  is why the database is mode 600, as the store is.
- **Labels keep ids and fixed reasons,** never text; the text stays in the store, under its
  retention. A label outlives its message's retention only as counts, which can't be read back
  into messages.
- **Forgetting** a chat takes its contributions out; a reset drops all.
- **A flag shows one chat's words to whoever it goes to:** the owner by default; a group's flag in
  the admins' chat named for it shows that group's spam to that chat's members
  ([decision 13](#decisions)), so the owner names a chat whose members may see it. A secretary
  chat's flag goes to the owner alone.
- **Excluded is never screened:** knowledge's and secretary mode's excludes apply first.

### Config

Under the knowledge project, with the decided defaults; `<measured>` marks a value step 1 or step 2
sets:

```yaml
telegram:
  my_bot:
    extensions:
      knowledge:
        model: haiku # the extractor's model; it labels spam too
        spam: # bot-wide: the one classifier, and the strangers' screen
          routing: true # opt-in: strangers' messages on every non-knowledge path; absent: off
        projects:
          family:
            chats: [-1001234567890]
            collect: [all]
            spam: # screening on for this project's collected messages (opt-in per project, decision 1)
              thresholds: { spam: 0.9, clean: 0.2 } # decision 9
              ask-below: <measured> # model confidence under which the owner is asked (decision 7, step 1)
              model-weight: <measured> # a model label against an owner label's 1; starts at 0.5 (decision 5, step 2)
              admin-weight: <measured> # a group administrator's label; starts at 0.75 (decision 12, step 2)
              min-labels: <measured> # weighted, of each class, before verdicts count; starts at 50 (decision 5, step 2)
              hold: owner-confirmed # holding starts once the owner confirmed model labels (decisions 6 and 8)
              drift-sample: 0 # off; a share the owner may set (decision 3)
              trust-labelled-senders: true # decision 10
              flags: # where flags go (decision 13): the owner's private chat unless a group names its admins' chat
                groups:
                  -1001234567890: { chat: -1009876543210, topic: 12 } # this group's flags to its admins' chat and topic
              signals: { prefixes: 5, envoy-peer-settings: false } # prefixes kept only if step 2 shows they help; decision 15
              actions:
                delete: ask # a button; or off
                ban: ask # groups: Ban, deleting the flagged messages (decision 20)
                block-and-report: ask # secretary chats; needs the envoy
                sure-spam: off # secretary chats, spam both agree on: off, confirm or auto (decision 34)
                automatic: [] # nothing without a press but sure-spam: auto (decisions 19 and 34)
          personal:
            collect: [secretary]
            spam: true # the defaults above
```

`spam: true` takes every key's default; a reload applies changes (`onConfigChanged`), and the
switch and thresholds may change at runtime from `/concerns`.

### SDK additions

Still needed:

- **`sdk.screen`:** `on(handler)` (synchronous, given the message as `observe` would be, with its
  context: the bot's chat or secretary, the routing decision, whether the sender has access;
  returns a verdict or nothing), `covers(handler)` and `mark(chat, message, mark)` for a later
  label. One screener per bot (the knowledge extension); a second is refused at load.
- **`sdk.screen.ask(kind, input)` and `sdk.screen.label(kind, input, label)`** for other
  extensions, on inputs of a kind the screener declares ([Other kinds of input](#the-screening-hook)).
- **The mark on events and reads:** `screen` on the `message` and `business-message` events, on
  `StoredMessage` and `StoredSecretaryMessage`, on the events delivered to sessions, and in the
  history tools' and the secretary tool's answers.
- **Entities, `sender_chat`, `via_bot`, `forward_origin`'s type and `is_automatic_forward` on the
  observed message**, so signals don't re-parse text.
- **The sender's standing in a chat:** when they joined (where the store recorded it), their
  message count there, whether they have access; read from the store, never from Telegram.
- **The bot's rights in a chat** (as the admin tools check them), and the actions of
  [Part 2](#part-2-acting-on-spam-in-the-bots-chats) for a press.
- **Metrics and spans** for extensions: `sdk.metrics.counter(name, attrs)`, `histogram`, `gauge`,
  names under `teleclaude.<extension>.`, attributes from a declared bounded set; `sdk.trace.span`.
- **The envoy action** ([Part 3](#the-request)): `sdk.envoy.peerAction(press, actions)`, taking
  the owner's press, `sdk.envoy.autoBlock(actions)` for `sure-spam: auto`
  ([Sure spam](#sure-spam-in-secretary-chats)), and `sdk.envoy.sessionAction(caller, actions)`
  for a secretary session's tool call ([Secretary sessions](#secretary-sessions)).

No longer needed with the filter inside knowledge: an extension of its own (`extensions/spam/`, its
config section, `/spam`, a `spam_status` tool and skill), and any way for one extension to tell
another which messages to skip. The model call needs nothing new: `sdk.helpers.ask` with
`side: true` is what the extractor uses.

## Part 2: acting on spam in the bot's chats

All through the Bot API, by the bot itself; the envoy has no part here.

### In groups

| Button   | Calls                                                                                         | Needs                                                                                      |
| -------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 🗑 Delete | `deleteMessages` (the sender's flagged messages; 1–100 a call)                                | administrator (basic group) or `can_delete_messages` (supergroup); each message under 48 h |
| ⛔ Ban   | `banChatMember` (the sender), `banChatSenderChat` for a channel sender; then the delete above | `can_restrict_members`; delete's rights for the delete                                     |
| 🔇 Mute  | `restrictChatMember` with no permissions, for a time                                          | `can_restrict_members`; supergroups only                                                   |

- **The flag offers Ban,** which deletes the flagged messages too; Mute only if the owner asks for
  it ([decision 20](#decisions)).
- **Without the right,** the button is left off, and the flag says which right the bot lacks, as
  the admin tools' refusals do ("the bot lacks the admin right can_delete_messages in {group}").
  The rights are checked again at the press: a right taken away meanwhile edits the flag with why.
- **No report:** the Bot API has none; the flag offers none, and reporting a group member through
  the owner's own login (the envoy, `messages.report`) is not part of this design
  ([decision 21](#decisions)).
- **Who may press** an action: the owner, and the group's administrators for actions their own
  rights there allow, checked with `getChatMember` at the press
  ([Group administrators](#group-administrators)).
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
block] [Block only] [Cancel]); the second does it. It doesn't delete the chat: 🗑 Delete on the
same flag is a separate press, through chat automation, so evidence stays in Telegram until the
owner chooses ([decision 22](#decisions)).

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
**inferred**, checked live during rollout):

1. `report-spam`: `messages.getPeerSettings`; `messages.reportSpam` when `report_spam` is set,
   else `account.reportPeer` with `inputReportReasonSpam` and an empty comment.
2. `block`: `contacts.block`.
3. `delete-history`: `messages.deleteHistory`, `max_id` 0 (all), `revoke` as asked.

Each call is an action in the envoy's [audit](user-login.md#audit) (`audit.jsonl`: the method,
the chat, who asked, the outcome) and an `account-action` in the switchboard's record. Flood
waits are waited out once and reported back; nothing is retried after.

**The peer.** The envoy needs the user's access hash. The backfill looks nobody up: a chat whose
peer the library's storage doesn't have fails with `UnknownPeerError`. A spammer's new chat is
exactly such a peer unless the client has seen it. So a peer action whose peer the storage lacks
makes one targeted lookup of that single user before it fails ([decision 23](#decisions)): the
flagged message by its id (`messages.getMessages` with `inputMessageID`, no peer needed: a
private chat's message ids are the account's own, the same ids chat automation gives the bot),
whose answer carries the sender with an access hash; else, where that finds nobody or no message
is known, `contacts.resolveUsername` where the sender has a username. Only when neither finds them
does the action fail with `UNKNOWN_PEER`.

### Authorisation

- **The owner's press,** the owner's setting (`sure-spam: auto`), or the session holding the
  secretary role ([Secretary sessions](#secretary-sessions)). No session command and no ctl verb
  sends `envoy-peer-action`, and no one the owner lets label in groups may press it. The extension's press handler checks the
  presser is the bot's owner; the core checks it again: `sdk.envoy.peerAction` takes the press it
  answers (the core's own record of a callback query: its id, its presser, its time), refuses a
  press not by the owner, older than a few minutes, or already used, and sends one request per
  press.
- **Only the chat the flag is about,** and only a chat of the owner's connection: a private chat
  with a user, never a group, never the bot's own chat with the owner.
- **The envoy's own checks,** as for every request: the link is the account's, the bot is in the
  account's `bots`, the account's user is the bot's `owner-id`. It refuses a chat id that isn't a
  user.
- **Nothing automatic, but the owner's opt-in:** deleting the chat and unblocking always take the
  owner's press; reporting and blocking do too, unless the owner set `actions.sure-spam: auto`
  ([Sure spam in secretary chats](#sure-spam-in-secretary-chats), decision 34), or the session
  holding the secretary role asks them ([Secretary sessions](#secretary-sessions), decision 35).

### Secretary sessions

The owner's decision (2026-12-28, decision 35): the session holding the secretary role reports a
secretary chat's other side as spam and blocks them with one tool call, no flag, press or
confirmation needed.

- **The tool:** the knowledge extension's `knowledge_spam_block_report` (`secretary: true`: the
  switchboard lists it only to sessions holding the bot's secretary role, a sandbox session
  holding it too, and refuses the others before the handler runs). Its input: `chat_id` (the
  other side's user id), `report` and `block` (both true by default), and optional `message_ids`
  of theirs to label.
- **The core's checks,** through `sdk.envoy.sessionAction(caller, { chatId, actions,
  messageIds })` (`messageIds`: the call's `message_ids`, for the envoy's lookup only): the
  caller is the tool call being handled (the host's own record of it, taken before the extension
  saw it) by a session holding the role; only `report-spam` and `block`; never the owner or the
  bot; the chat's other side wrote in it, as secretary mode's record keeps it; the login linked
  and logged in as the owner. Nothing about access or past labels: the session decides. The
  request's `by` is the owner with the press `session-<request>`; the admin record names the
  session (its name and identity).
- **What follows,** as the owner's press: a block is remembered as one through a flag (so `auto`
  and the past senders' list skip them, and ↩️ Unblock on the sender's flag undoes it); the
  sender's open flag is labelled spam as the owner's, edited to say which session did it, and its
  ⛔ goes; the messages named are labelled spam as the owner's. The answer says what was done,
  why not (`loginWhy` for the login), and when the sender was already blocked through the bot.

### Sure spam in secretary chats

The owner's decision (2026-12-28, decision 34): spam the filter and the model agree on, from a
secretary chat's other side, is handled under `actions.sure-spam`, `off` (the default),
`confirm` or `auto`. It needs `block-and-report: ask`.

- **The case:** the classifier's verdict `spam`, the model's `spam` at or above `ask-below`, a
  live label (never a backfill's). Never the owner, never anyone with access to the bot (asked of
  the core, `sdk.bot.hasAccess`; unknown counts as access), never a sender the owner labelled ham
  in that chat, never one blocked through a flag already (the extension's own record, kept until
  an Unblock). People with access stay as decision 32 has them.
- **`confirm`:** a flag with reason `agreement`, sent silently, one per sender and chat, saying
  the filter and the model agree; ⛔ Report and block and Block only are one press (the flag is
  the question), with ✅ Not spam. An open flag of the sender's for another reason takes the one
  press from then on, never an automatic block.
- **`auto`:** the notice is sent first (if it can't be, nothing is done); then
  `sdk.envoy.autoBlock` asks for `report-spam` and `block`, one request at a time per bot (the
  envoy waits flood limits out once, in turn); the outcome edits the notice as a press's does. It
  carries ↩️ Unblock (`unblock` on the owner's press) and ✅ Not spam (the owner's ham label, and
  an unblock with the same press). The model's labels stand: an automatic block adds no owner
  label. A block that didn't happen turns the notice into a `confirm` flag. `auto` asks with a
  `confirm` flag that says why when the login can't act (`sdk.envoy.status`), when the owner ever
  wrote in the chat (secretary mode's record: someone they talk with), or when the owner unblocked
  that sender before.
- **The switchboard's checks** for `autoBlock`, besides those of a press (the bot's screener, the
  chat a user's private chat with the owner, its messages the other side's in the record, the
  login linked and logged in as the owner): only `report-spam` and `block`; never the owner or the
  bot; never anyone with access (`store.accessOf`), refused when that can't be told. The request's
  `by` is the owner with the press `auto-<request>`; the admin record says it was automatic.
- **The past:** turning it on acts on nobody already marked. Senders marked spam before (the
  owner's spam label, or the verdict and the model's label both spam, and no ham label), not
  blocked through a flag, with the same exclusions, are listed on the owner's word: offered once
  when the setting goes from `off` to on, from the Spam page, or `/concerns spam past`; one
  `confirm` flag each, up to twenty a run, in `auto` too.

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

1. **Check and measure.** There are no test accounts: what the code can't answer is checked live,
   during rollout, either on the owner's own press behind the opt-in that turns the action on, or
   on the staging or test bot where the Bot API side allows it.
   - which senders reach `observe` and a project collecting `all` (bots, channel senders, people
     without access): **answered from the code** ([Coverage](#coverage)); confirmed live on the
     staging bot's group (a peer bot, a channel post, an anonymous administrator, an automatic
     forward);
   - that the helper path gives the side-work model no tools: **answered from the code** (one
     completion call, no tools);
   - whether a reply to a stranger's message carries the replied-to text to the session:
     **answered from the code** (no: only its id);
   - on a labelled sample the owner chooses, the combined pass's labels against a separate call's
     and against the owner's; the tokens a label adds per message; the share of `unsure`;
   - live during rollout, on the owner's press behind the opt-ins (steps 7 and 8): what
     `deleteBusinessMessages` deletes for the other side; what `messages.reportSpam` answers
     without `report_spam`; whether a block changes the peer settings; whether a running mtcute
     client keeps the peers of updates it receives.
2. **The classifier core** with its tests: tokenisation (Russian, English, mixed scripts, emoji,
   numbers), weighted counts, scores, overrides, relabelling, forgetting; its learning curve on
   the step 1 sample, prefixes, bigrams and a per-chat prior kept only where they help. As built,
   the core is `extensions/knowledge/spam/`, with no import from the rest of teleclaude and not
   yet wired to anything:
   - `tokens.ts` and `features.ts`: the tokeniser and the features of a message, from a typed
     input (`MessageInput`) that the caller fills from the update and the store; prefixes and
     bigrams are options (prefixes on, bigrams off). Beyond the design's list, currency signs are
     tokens of their own (`$`, `₽`), and the buckets the design leaves open are: `#short` at 3
     words or fewer, `#long` at 80 or more, `#caps` with at least 8 letters, 60% of them
     capitals, `#links:1|2|3+`, `#custom-emoji:25|50|75|100` (the share of the text), `#joined:`
     `minute|hour|day|week|older`. Features count once per message, as Graham's and Robinson's
     filters count them.
   - `hash.ts`: the keyed hashes; `score.ts`: Robinson's probabilities and Fisher's combining
     with SpamBayes's constants (strength 0.45, clues at least 0.1 from 0.5, at most 150).
   - `classifier.ts`: the classifier, its counts in memory and written through to its storage.
     The thresholds and `min-labels` come with each screening (they are per project); the
     weights and the sender bound are the classifier's (one per bot). An owner's label takes out
     the model's labels of the same sender in the chat that disagree with it (agreeing ones stay);
     the sender bound counts the model's and administrators' labels together, starting at 10 per
     sender and chat until step 2 measures it; `unsure` is never stored.
   - `storage.ts` and `sqlite.ts`: the storage interface, in memory and in `knowledge.sqlite`
     (`spam_meta` with the key and the tables' own schema version, since the registry owns
     `user_version`; `spam_features`; `spam_labels`).
   - `measure.ts`: `learningCurve`, for the measurement once the step 1 sample exists.
3. **Screening and marks:** the `screen` hook on both entry paths, the store's migration step
   (`messages` and `business_messages`), the mark on events, reads and deliveries, holding. As
   built:
   - **The SDK** (`src/extension-sdk/index.ts`): `sdk.screen.covers`, `sdk.screen.on` and
     `sdk.screen.mark`, one screener per bot (a second extension that registers one fails to
     start); `sdk.metrics` (counters and histograms named `teleclaude.<extension>.…`, attribute
     values outside the declared lists counted as `other`) and `sdk.trace.span`. The hook's input
     carries the message as `observe` gets it, whether the sender has access, whether they are a
     stranger, the hand-over it is on its way to (`addressed`, `tags`, `topic-watches`,
     `secretary-routes`), the sender's standing in a group (messages stored from them there, when
     they joined), and in secretary chats whether it is a first contact and whether the owner
     ever wrote. Observed messages now carry `senderChat`, `automaticForward`, the sender's
     username and Premium, `entities`, `forwardOrigin` and `viaBot`, which the features need.
   - **The store**, schema 82: `screen`, `screen_score`, `screen_model`, `screen_label` on
     `messages` and `business_messages`, as named above, plus `screen_held` (a held hand-over,
     as JSON, until it is released), and an index on `messages (chat_id, sender_id)` for the
     standing count.
   - **The knowledge screener** (`extensions/knowledge/screening.ts`): a project's `spam:` (only
     `thresholds`, `min-labels` and `hold: owner-confirmed` so far; the other keys are refused as
     not built) screens what the project collects, never the owner, never strangers (step 4),
     never automatic forwards, never what `exclude` keeps out. An untrained classifier gives no
     verdict, so the message stays unmarked. Marked spam (by the owner's label, else the model's,
     else the verdict) is kept out of extraction, live and by a backfill.
   - **Holding:** spam is held only on its way to a model (a hand-over), never from people with
     access, and only once the owner has labelled spam at least once (`hold: owner-confirmed`).
     A held message is recorded and marked; its delivery waits in `screen_held` until
     `sdk.screen.mark` gives a mark that no longer says spam, which delivers it as it would have
     gone. In this step nothing labels yet (step 5), so the release has no caller in knowledge.
     With strangers left to step 4, what can be held now is a routed secretary chat's message
     and a bot's message addressed to the bot.
   - **Edits:** a bot-chat message's edit is screened again when the message was screened; a
     held edit isn't passed on. Secretary edits are screened again likewise. Group edits still
     never reach extensions.
   - **No time budget:** the handler isn't cut off at a time no one has measured; its duration is
     a metric (`teleclaude.knowledge.spam.screen.duration`) instead.
   - **Reads and envelopes:** history, the secretary record's reads and `sdk.history` carry the
     mark; the session's envelope shows it as `screen`, `screen_score` and `screen_label`
     attributes, with a note that it is a guess, for `spam` and `unsure`.
4. **The strangers' screen:** the opt-in, the paths (tags, topic watches, secretary routes first),
   mark, hold and drop before the hand-over, and the access request's 🚫 Spam button. It needs only
   the local classifier and the owner's labels, so it comes before any model labels. As built:
   - **The opt-in** is `extensions.knowledge.spam.routing` (`extensions/knowledge/config.ts`):
     `true`, or the long form with the decided values; `label-unsure: model` and
     `access-requests: quiet` are refused as not built yet, `with-access` takes `mark` alone. The
     bot-wide `spam:` takes only `routing` so far. With the flag on, the screener covers every
     chat and secretary chat.
   - **Who and when:** a message is screened by the flag only on its way to a model (the hand-over
     the switchboard names: `tags`, `topic-watches`, `addressed`, `helpers`, `secretary-routes`;
     decision 2 for the rest, so a stranger's message that only raises an access request isn't
     screened), never the owner's, never a bot's (decision 31), never what knowledge's `exclude`
     keeps out. A stranger's is held, dropped or marked as `spam:` says (holding and dropping wait
     for the owner's first spam label, as `hold: owner-confirmed` does for projects); a person with
     access on a tag or topic watch is marked only (decision 33). A message a project's `spam:`
     screens is left to the project's rule. The automatic forward with a watched tag is a
     stranger's (its sender, 777000, has no access) and is screened like one; its labels go under
     the channel, as a project's do.
   - **The policy:** the flag has no thresholds of its own: it uses a project's defaults (spam 0.9,
     clean 0.2, 50 weighted labels of each class), since the design gives it none and no finer
     settings (decision 26).
   - **Secretary strangers:** secretary mode tells the screener a sender is a stranger when the
     chat is unlisted (taken by `secretary.default`) and they have no access to the bot; the
     switchboard adds that the record shows the owner never wrote there; the screener leaves out a
     sender the owner labelled ham in that chat.
   - **`helpers`:** a `dms:` triage or delegate route's message is on the `helpers` path (added to
     the paths the store's held hand-overs and the metrics take); the bot's delegation helpers and
     the front desk see a message on `addressed`, as the switchboard can't tell beforehand which
     will take it.
   - **Drop:** the screener's answer may say `drop` (a `hold` wins over it): the message is kept and
     marked, nothing is kept to hand over, and its edits aren't passed on. The `held` metric counts
     `dropped` as an outcome.
   - **🚫 Spam** on the access request (`src/switchboard/strangers.ts`), offered while the bot's
     screener takes labels (`sdk.screen.onLabel`, new) and covers the chat the request came from:
     the owner's press denies the stranger and labels their attempts spam, as the owner's label:
     the messages that addressed the bot (refused, or ignored as not allowed) and those a watched
     tag or topic took (`MessageStore.strangerAttempts`). The store keeps less than the update did
     (no entities, no `via_bot`, no `forward_origin` type), so these labels learn from the text,
     the kind, the sender's names and whether it was forwarded. The press edits the request to say
     so and offers ✅ Not spam, which labels them ham, releasing anything held; the request stays
     denied. The labels count as the owner's, so the first one starts holding. They are counted on
     `teleclaude.knowledge.spam.flags` with reason `access-request`.
   - **Still to come:** the flags (step 5) are the other way the owner labels a stranger's held
     message; until then a stranger who never addressed the bot has no button that releases it.
5. **Labels in the extraction pass:** the task's addition, the checker's, concerns from spam
   refused, the classifier trained, flags on unsure and disagreement, the `/concerns` Spam page,
   telemetry; the backfill's labels. As built:
   - **The labels are compact:** the task (`SPAM_TASK` in `extensions/knowledge/extractor.ts`,
     added only when the batch holds screened messages) asks for `spam: [[ref, label, confidence]]`,
     a fourth item, the reason, on spam; the data names the refs to label (`spamLabel`, right
     after the excluded categories, so it comes before the messages). Thirty labels are about
     750 characters of JSON (some 250 to 300 tokens), against some 2,100 in the object form; the
     checker takes either. The helper path's answer limit (2,000 tokens) is unchanged: the
     labels fit beside the extraction's own answer, though a full batch's worst case hasn't been
     measured. The data the helper shows is cut at 32 KiB, which a batch of 30 long messages
     would pass: the batch is sized to fit instead (see the extractor above), so every message
     asked about is shown in full. The task still says to label only the messages shown in full,
     and a ref never labelled is simply not trained.
   - **The checker** (`checkSpamLabel`) takes the answer as untrusted: a ref not asked for, an
     unknown label or reason, a confidence outside 0 to 1 and a second label for a ref are
     refused; spam with no reason is `other` (`extensions/knowledge/spam/reasons.ts`). A
     concern's `from` leaves out refs labelled spam, and one drawn only from them is refused; a
     batch labelled all spam moves no conversation end.
   - **Training** (`extensions/knowledge/spam-labels.ts`): spam and ham labels train at
     `model-weight` (0.5), `unsure` doesn't; the message's mark gains the model's label. The
     features are the ones the screener hashed for the message (kept for the last 500), so no
     text is kept for training. A label call is counted on `teleclaude.knowledge.spam.model.calls`
     (`combined`; `ok`, `refused`, `failed`), the labels on `.model.labels`, the agreement with
     the verdict on `.agreement`, the owner's and administrators' overrides on `.overrides`; the
     tokens go through the helpers' metering as before. There is no gauge in the extension SDK,
     so the classifier's label count is on the Spam page and in `/teleclaude status` only.
   - **The flag** (decision 7): an unsure label, one below `ask-below` (0.5 to start, a guess to
     be moved on the agreement the page shows), or a strong disagreement (a trained `clean`
     verdict against a spam label at or above `ask-below`, or `spam` against such a ham label).
     People with access are asked only on agreed spam (decision 32), and the extraction pass
     never reads a message the classifier marks spam; so until the drift sample (decision 3) the
     flags are about bots, channel posts and secretary chats' other side. A sender the owner
     labelled ham in that chat isn't asked about (decision 10, `trust-labelled-senders`). One flag
     per sender and chat, kept in the extension's storage with its messages' ids and hashed
     features (at most 100) and a 200-character excerpt while it is open; a later label edits
     the open flag. It is plain text, sent silently to the owner's private chat or to
     `flags.groups`' chat and topic. ✅ Not spam and 🚫 Spam are one row; the actions of steps 6
     to 8 go in a row of their own.
   - **A press** edits the flag to its outcome. The owner's label wins and withdraws the model's
     labels on that sender and chat that disagree; Not spam releases what the screener held
     (`sdk.screen.mark` with the owner's label), Spam ends the live concerns every message of
     which the owner labelled spam (decision 16, `Registry.liveFrom`). In a group, an
     administrator may press too (decision 12): `sdk.telegram.member` (new; the switchboard's
     `getChatMember`) is asked at the press, and the label counts at `admin-weight` (0.75), in
     that group. A press on a flag no longer stored says so.
   - **The backfill** labels as the live pass does and flags nothing: a disagreement is counted
     and the last 20 are listed on the Spam page.
   - **The Spam page:** a 🛡 Spam view in the `/concerns` dialogue, read-only, and
     `/concerns spam`, which also takes `label`, `forget` and `reset` (the last with a
     confirmation). The settings stay in the config.
   - **Config:** `ask-below`, `model-weight`, `admin-weight` (not below `model-weight`),
     `trust-labelled-senders` and `flags.groups` (a group's id to `{ chat, topic }`);
     `drift-sample`, `signals` and `actions` are still refused.
   - **Not built:** the classifier's explanation on the flag (only hashes are kept), and
     per-place label keys: a secretary chat and the bot's private chat with the same person share
     the chat id the labels are keyed by, as in step 3.
6. **Actions in the bot's chats:** delete, ban, mute, revoke access, with their rights checks. As
   built:
   - **The SDK** (`src/extension-sdk/index.ts`): `sdk.moderation.rights(chat)` (the bot's status,
     rights and the chat's type, asked of Telegram) and `sdk.moderation.act(press, action)`, the
     bot's screener's only. An action is `delete`, `ban`, `mute` or `revoke` on a sender in a chat,
     named by the flagged messages (1 to 100), or `undo` of an earlier ban or mute by its record's
     id. `act` takes only the press the extension is handling at that moment (the host keeps the
     presses it hands out, so one kept for later, or made up, is refused); refusals come back as
     answers (`refused`, with the right missing and whose), Telegram's errors as `failed`.
     `missingRight` is the one rule both sides use: delete needs `can_delete_messages` in a
     supergroup (any administrator of a basic group, nothing in a private chat), ban and mute
     `can_restrict_members`, mute a supergroup, the creator holds every right.
   - **The switchboard checks** (`src/switchboard/moderation.ts`): the presser (the owner; in a
     group its creator or an administrator with the action's right, `getChatMember` at the press,
     a failed lookup refusing; revoke and private chats the owner's only), the bot's right again
     (`getChat` and `getChatMember`, not the admin tools' minute-long cache), and the messages: at
     least one of them must be the named sender's in that chat as the store keeps it (a chat's
     posts, whose `from` is Telegram's stand-in account, for a channel's id), and delete touches
     only those. Never the owner, the bot, or a group in itself.
   - **The calls:** `deleteMessages`; `banChatMember`, or `banChatSenderChat` for a channel, then
     the delete where the bot and the presser may delete (else the ban stands and the outcome says
     why the messages stayed); `restrictChatMember` with every permission off, until undone, or
     for the action's `durationMs` (the project's `actions.mute-for`, the owner's choice; the
     switchboard sets `until_date` from its own clock, rounded up to the second, keeps it with the
     record's action and returns the end as the outcome's `until`, which the flag shows); `/revoke`'s effect through the access request's
     revoke (both scopes, or a peer bot); undo by `unbanChatMember` (`only_if_banned`),
     `unbanChatSenderChat`, or `restrictChatMember` with every permission on. Deleted messages are
     marked deleted in the store and kept until retention.
   - **Recorded** in `admin_actions`, as the admin tools record theirs, under three new admin kinds
     the switchboard alone builds (`ban-sender-chat`, `unban-sender-chat`, `revoke-access`; an
     admin request naming them is refused), `requested_by` naming the extension and the presser
     (`the owner`, or `administrator <id>`); logs `moderation.action` and `moderation.refused`, by
     ids only.
   - **The flag** (`extensions/knowledge/spam-labels.ts`): when it is sent, the bot's rights decide
     the row of actions (Delete, Ban, and Mute only with `actions.mute: ask`, in groups; Delete,
     and Revoke access for someone with access, in the bot's private chat; none in secretary
     chats yet), and a line names each the bot lacks the right for. The first press turns the flag
     into the question with ✅ Yes and ✖ Cancel; the second asks the switchboard. Done, the flag
     says what was done (and anything that couldn't be), the messages are labelled spam as 🚫
     would (an administrator's at `admin-weight`), and a ban or a mute leaves ↩️ Undo, one press,
     kept until pressed (no time limit was measured). A right the bot lost meanwhile drops the
     button and adds the line; a presser the switchboard refuses gets a toast and nothing changes.
     A Yes or Undo already answered is stale. The extension checks the presser too, so an
     administrator without the right is told at the first press.
   - **Telemetry:** `teleclaude.knowledge.spam.actions` (`action`: delete, ban, mute, revoke, undo;
     `outcome`: asked, cancelled, done, refused, failed), the log `knowledge.spam.action` (chat,
     action, outcome, owner or admin with the presser's id, the missing right) and the span
     `knowledge spam action` around the switchboard's call.
   - **Config:** `actions` with `delete`, `ban`, `mute` and `revoke`, each `ask` or `off` (Mute
     `off` by default, decision 20), and `mute-for`, `forever` by default or a duration from 1
     minute to 366 days (Telegram takes a mute of under 30 seconds or over 366 days from when it
     reads the call as forever: a value outside the range is refused, not clamped, and the minute
     keeps the call's transit from crossing Telegram's lower bound); `automatic` takes only `[]`
     (decision 19);
     `block-and-report` was refused until step 8.
7. **Secretary chats:** their signals and flags, delete through chat automation. As built:
   - **Signals:** `#first-contact` and `#owner-never-wrote` came with step 3 (the record's
     `screenFacts`, given to the hook as `secretary`), and a sender the owner labelled ham is no
     stranger and isn't flagged (steps 4 and 5, decision 10). This step adds the signals every
     message has that business messages lacked: the update's entities (links, mentions, …),
     `forward_origin`'s type, `via_bot` and the sender's Premium are read at the boundary
     (`src/switchboard/business-updates.ts`) and carried on the `business-message` event, and
     `#no-username` comes from the sender's or the chat's username. A message read back from the
     record carries fewer (no entities, no forward origin), as in the bot's chats. The envoy's
     `#contact:no` and `#registered:<recent>` stay out (decision 15).
   - **Config:** nothing new. `actions.delete` covers secretary chats' flags too; `signals` stays
     refused (its `prefixes` is step 2's measurement, its `envoy-peer-settings` decision 15's
     "maybe later"); `actions.block-and-report` waited for step 8.
   - **The SDK:** `sdk.moderation.rights(chat, { secretary: true })` answers the owner's
     connection as the record keeps it (type `secretary`, status `connected`, `paused` or
     `none`, the connection's rights), and an action with `secretary: true` is a secretary chat's.
     Only `delete` takes it. `missingRight` names `business-connection` (no connection, or
     paused) or `can_delete_all_messages`: the flagged messages are the other side's, which
     `can_delete_sent_messages` doesn't cover.
   - **The switchboard checks** (`src/switchboard/moderation.ts`): the owner's press only (no
     administrator, no one else); a person's chat (a user id) whose other side is the sender,
     never the owner or the bot; the connection there, on, with `can_delete_all_messages`, read
     again at the press; and the messages: only those the record keeps from the other side in
     that chat on the owner's connection, not deleted yet. It calls `deleteBusinessMessages`
     with them (1 to 100, one chat), records it in `admin_actions` under a new kind the
     switchboard alone builds (`delete-business-messages`, refused from admin requests), and
     marks the messages under 48 hours old deleted in the record; any older ones are left for
     Telegram's own `deleted_business_messages` to mark, if it did delete them.
   - **48 hours:** the switchboard doesn't filter by age; Telegram decides. A refusal comes back
     as `failed` with Telegram's words and how many of the messages the record dates over 48
     hours old, and the flag shows it as "⚠️ Delete failed: …", the button kept. A call Telegram
     takes with older messages in it says on the flag that those may still be there.
   - **The flag** (`extensions/knowledge/spam-labels.ts`): a secretary chat's flag offers 🗑
     Delete messages when `actions.delete` is `ask` and the connection allows it, else a line
     naming what is missing; two presses, the question saying it goes through chat automation,
     can't be undone, is limited to 48 hours, and that Telegram doesn't say whether the messages
     go for the other side too (still to be checked live, [Steps](#steps) 1). Done, the messages
     are labelled spam as the owner's, as 🚫 would. Everything else is step 6's: the outcome
     lines, a right lost meanwhile dropping the button, telemetry.
   - **Room for step 8:** ⛔ Block and report isn't a `sdk.moderation` action: it goes through
     the envoy (`sdk.envoy.peerAction`, [The request](#the-request)). The flag's offers keep a
     marked place for it beside Delete, behind `actions.block-and-report`.
8. **Block and report** through the envoy: the request, its checks, its audit, the button. As
   built:
   - **The request** is [The request](#the-request)'s, with `username` added to the push (the
     other side's username as secretary mode's record keeps it, for decision 23's one lookup) and
     `method` and `error` on each result (`messages.reportSpam` or `account.reportPeer`; an error's
     words, never a message's text). The envoy (`src/envoy/peer-action.ts`) runs the actions in
     the order report, block, delete, unblock, whatever order they were asked in. A report that
     fails doesn't stop the block; a code that means the login is gone (`AUTH_KEY_UNREGISTERED`
     and the backfill's others) stops the rest, marks the account revoked as the backfill does,
     and the steps not tried say so. `delete-history` and `unblock` are built in the envoy and the
     protocol but nothing offers them yet: the flag asks for `report-spam` and `block`, or `block`
     alone.
   - **The peer:** the session storage's peer; where it has none, one targeted lookup of that
     user. First the flagged message (the request's `messageId`: the newest of the flagged
     messages that are the other side's, as secretary mode's record keeps them; for a session's
     call, the newest of the `message_ids` it names that are theirs, else the record's latest of
     theirs), by `messages.getMessages` with that id alone, taken only when it is a message of
     that very chat; its users are stored as the library stores what it meets. Then, where that
     finds nobody or no message is known and the record gives a username,
     `contacts.resolveUsername` once, taken only when it resolves to the same user id. When
     neither finds them, the steps fail with `UNKNOWN_PEER` and what was tried, and the flag
     says the account hasn't met the chat and couldn't look it up, and that opening it in
     Telegram lets it.
   - **The record:** each MTProto call is a line in the envoy's `audit.jsonl` (the method, the
     chat, the outcome or the code, flood waits), by the bot and the press's id and presser; a
     refusal (not logged in, not the account's bot, the owner's own chat) is a line too. The
     switchboard records the request in `admin_actions` under a new kind it alone builds
     (`envoy-peer-action`, refused from admin requests, as `delete-business-messages` is), running
     when sent and finished with the results. That record stands in for user-login.md's
     `account-action`, which stays unbuilt.
   - **The core's checks** (`src/switchboard/envoy-peer-actions.ts`): the extension host records
     each callback query before the extension sees the press (its id, the presser, the time it
     came) and copies the presser, so an extension that changes the press can't change who
     pressed. `sdk.envoy.peerAction` is the screener's only, during that press's handling, once
     per press. The switchboard then refuses a presser who isn't the owner, a press older than
     five minutes (the design's "a few minutes"; a press is taken only while its handler runs, so
     this bounds a slow handler), a press id it has seen, the owner's or the bot's chat, a chat
     with no message of the other side's among the flagged ones in secretary mode's record, no
     account bound, a link down, and a login that isn't the owner's or isn't logged in (a flood
     wait already over passes). The envoy's own checks stay as they were.
   - **No timer:** the design's "the request times out" became: a link that closes before the
     answer fails the request (the flag says to press again), and a link that doesn't take the
     push fails it at once. The switchboard sets no time limit of its own: a flood wait the envoy
     waits out can be long, and no length was measured.
   - **The flag:** ⛔ Block and report on a secretary chat's flag when `actions.block-and-report`
     is `ask` (the default; `off` hides it), the owner's login standing (`sdk.envoy.status`:
     bound, linked, logged in as the owner); otherwise a line instead: "Block and report needs
     your own Telegram login through the envoy: /envoy.", or why the login can't act (revoked,
     flood-waiting, the envoy not linked). The first press asks; the second is [Report and block]
     or [Block only]. Because the bot answers updates one at a time, the press doesn't wait for
     the envoy: the flag turns to "⏳ Reporting and blocking through your login…" and the outcome
     edits it when the answer comes ("⛔ Reported as spam and blocked: …", "⛔ Blocked: …; not
     reported: …", "🚩 Reported as spam: …; not blocked: …", or "⚠️ … failed: …" with the button
     kept). A refusal for the login drops the button and adds the line. Anything done labels the
     messages spam as the owner's. Counted in `teleclaude.knowledge.spam.actions` as `block`.
   - **Telemetry:** the switchboard's span `envoy peer action` (producer) and the envoy's `peer
     action` (server, its child); the logs `envoy.peer_action` and `envoy.peer_action_refused`
     (chat, actions, outcome, codes; never a text).
   - **Still to check live**, on the owner's press with a real login ([Checks, not
questions](#checks-not-questions)): what `messages.reportSpam` answers for a chat without
     `report_spam` (the envoy asks `getPeerSettings` first and uses `account.reportPeer` then, so
     it isn't called that way, but the order assumes the setting is honest); whether a block
     changes the peer settings (report goes first on that inference); and whether the running
     client keeps the peers of the updates it receives: it runs with `disableUpdates`, so likely
     not, and a spammer's new chat is then known only after the owner opens it, or by the one
     username lookup.

## Decisions

The owner accepted every recommendation of the draft's open questions (2026-12-22:
"Recommendations lgtm"). Each keeps its number; a value a measurement sets says which step sets
it, and where the measurement starts.

1. **Which projects screen:** only projects with `spam:` set; `/concerns` offers it for projects
   that collect `all` or `secretary`.
2. **Chats knowledge doesn't collect:** no "screen without extracting" mode; out of scope.
3. **Which messages the model labels:** every message the extraction pass sends anyway; a drift
   sample of the classifier's spam is off by default, a share the owner may set.
4. **The combined pass or a separate call:** the combined pass, provided step 1 shows its labels
   agree with a separate call's; else a separate call per batch, still side work.
5. **Model labels' weight, and labels before verdicts count:** measured in step 2; the weight
   starts at 0.5 (an owner label is 1), the count at 50 weighted labels of each class.
6. **Holding on model-trained verdicts:** not until the owner has confirmed some of the model's
   spam labels and the agreement rate is shown (`hold: owner-confirmed`).
7. **When the owner is asked:** on the model's unsure labels and on strong disagreement, both
   values measured in step 1 from the share of unsure labels.
8. **Spam that would reach a session:** held, once holding has started (decision 6); `unsure`
   delivered marked.
9. **Thresholds:** `spam` 0.9 and `clean` 0.2 to start, per project, moved on the agreement the
   `/concerns` Spam page shows.
10. **Labelled senders:** the owner's ham label on a sender keeps their later messages in that chat
    from being flagged; the model still labels them; spam labels don't blocklist.
11. **Classifier scope:** one per bot, the context as features; a per-chat prior only if step 2
    shows groups differ enough.
12. **Who may label, and act, in a group:** the owner and that group's administrators (the
    owner's words, 2026-12-22: "Owner + group admins"). Administrators act only within the rights
    they hold there, checked at the press; their labels weigh less than the owner's (`admin-weight`,
    measured in step 2, starting at 0.75), and the owner's always win.
13. **Where a group's flag goes:** the owner's private chat by default; a chat and topic the owner
    names per group (its administrators' chat), where they label and act.
14. **One sender's model labels:** bounded per sender and chat, the bound measured in step 2.
15. **The envoy's peer settings as signals:** off; maybe later, on the owner's switch.
16. **Concerns from a message the owner later labels spam:** retracted where every message they came
    from is labelled spam; kept otherwise.
17. **Where marks live:** in the store, on `messages` and `business_messages`, one migration step.
18. **Agreed spam:** counted on the `/concerns` Spam page; a digest only if the owner asks.
19. **Automatic actions:** none by default. Later, on the owner's word, `automatic: [delete]` where
    the classifier and the model agree on spam; never automatic bans, never on a model label
    alone. Blocks and reports: as decisions 34 and 35 have them.
20. **What ⛔ does in a group:** Ban, deleting the flagged messages with it; Mute only if the owner
    asks.
21. **Reporting a group's spammer through the envoy:** not in this design.
22. **Block and report in secretary chats:** doesn't delete the chat; Delete is a separate press,
    `revoke` asked each time.
23. **An unknown peer:** the peer actions (block and report, the peer-settings check) make one
    targeted lookup of that single user: the flagged message by its id (`messages.getMessages`),
    else `contacts.resolveUsername` where the sender has a username; only then `UNKNOWN_PEER`.
    The backfill still fetches nothing to learn a peer.
24. **Labels' lifetime:** kept with the classifier, hashed, until forgotten or reset.
25. **What the routing flag does with a stranger's spam:** `hold`, one answer for every path;
    `unsure` handed over marked; nothing until the owner turns the flag on.
26. **Finer settings than the one flag:** none in the first version; per path or per chat only once
    the `path` metric shows a need.
27. **One classifier for both screens:** one per bot, owned by the knowledge extension; the
    strangers' screen needs the extension on, not a project collecting.
28. **Labels on strangers' paths:** the owner's (the access request's 🚫 Spam and the flags); a
    constrained model call on the unsure band as an opt-in; never the receiving helper's answer.
29. **Access requests and refusals for strangers marked spam:** as usual; `quiet` is an option the
    owner may turn on once the classifier is trained.
30. **The guard's and welcomes' paths:** the guard's use of the filter is designed separately, as
    the extension functionality the guard is (the owner's words, 2026-12-22: "The guard mode goes
    to a separate design as it is an extension functionality"), in
    [The guard and the spam filter](guard-spam.md); welcomes are not screened.
31. **Bots and channel posts on strangers' paths:** left to the projects' `spam:` and knowledge's
    bot exclude; revisited if step 1 shows a bot reaching a helper by a strangers' path.
32. **People with access under a project's `spam:`:** marked and kept out of knowledge, never
    held; flagged only when the classifier and the model agree on spam.
33. **People with access on `from: all` watch paths:** screened and marked, never held or dropped
    by the routing flag.
34. **Sure spam in secretary chats** (the owner's word, 2026-12-28): `actions.sure-spam`, `off` by
    default; `confirm` raises a one-press flag where the classifier and the model agree; `auto`
    reports and blocks through the envoy and tells the owner after, with Unblock and Not spam.
    Never the owner, anyone with access, a sender labelled ham, or (for `auto`) someone the owner
    wrote to or unblocked; the past only on the owner's press
    ([Sure spam in secretary chats](#sure-spam-in-secretary-chats)).
35. **The secretary session reports and blocks** (the owner's word, 2026-12-28): the session
    holding the secretary role has a tool that reports a secretary chat's sender as spam and
    blocks them through the envoy when it calls it: no flag, press, confirmation or other fence;
    labelled and recorded as the owner's press would be, the record naming the session
    ([Secretary sessions](#secretary-sessions)).

### Checks, not questions

What is found out rather than decided. Answered by step 1 from the code: which senders reach a
project collecting `all` ([Coverage](#coverage)); that the helper path gives the side-work model
no tools; that a reply to a stranger's message carries only its id, not its text, to the session.
Checked live during rollout (no test accounts: on the owner's press behind the opt-ins, or on the
staging or test bot where the Bot API side allows it): what `deleteBusinessMessages` deletes for
the other side; what `messages.reportSpam` answers without `report_spam`; whether a block changes
the peer settings; whether a running mtcute client keeps the peers of the updates it receives;
who an automatic forward's sender is on the live Bot API (777000 in the code's reading).

### Settled by the earlier revisions

- **Coverage** follows knowledge's collection, per project (decisions 1 and 2).
- **Cold start:** the model labels from the first batch (decision 5 sets when verdicts count).
- **Sessions never label:** the small model labels, as side work, and the owner corrects.
- **No extension of its own:** the filter is part of knowledge; `/spam` and `spam_status` are
  folded into `/concerns` and knowledge's status.
