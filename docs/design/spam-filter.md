# A spam filter in knowledge, and acting on spam: design

Status: draft for the owner's review; nothing built. Revised after the owner's direction
(2026-12-22): "Probably the spam filter should be a part of knowledge extension and it may be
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
and reporting spam in secretary mode** through the [envoy](user-login.md). Every policy default
(which projects screen, when the model is asked, thresholds, who labels, where flags go, anything
done automatically) is an [open question](#open-questions) with a recommendation, not a decision.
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
  literature): the owner's, or someone the owner lets label ([open question 12](#open-questions)).
  It outweighs and overrides a model label.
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
  stranger's text to a model, scored by the same classifier before the hand-over, with spam
  handled as the owner chooses. The owner's messages, and those of people the owner gave access,
  are never screened on these paths.
- **A cheap local verdict first:** a naive Bayes classifier over tokens and structural signals,
  scored on arrival in microseconds, so delivery and extraction never wait for a model.
- **Trained by the small model, corrected by the owner:** the small model the extractor already
  uses labels messages, and its labels train the classifier; the owner is asked only where the
  model is unsure or disagrees with the classifier, and the owner's labels win.
- **Spam kept out of knowledge and out of sessions:** marked spam never reaches the extractor,
  live or in a backfill, and what sessions receive carries the mark (or is held:
  [open question 8](#open-questions)).
- **Marks in the store,** so the core's readers (history tools, `/secretary`, delivery) and the
  extensions see them.
- **Flags with buttons** that label and, where Telegram allows, act; a press edits its flag to say
  its outcome.
- **Acting on spam:** deleting messages and banning or restricting senders in the bot's groups
  (Bot API, where the bot has the rights); deleting, blocking and reporting in secretary mode
  (chat automation and the envoy).
- **Nothing destructive by itself:** no message deleted, no one banned, blocked or reported,
  without the owner's press, unless the owner configures it; never on a model's label alone.

Non-goals:

- **Model calls in the switchboard.** The switchboard makes none of its own
  ([Model tools](model-tools.md)): the classifier's model labels go the way the extractor's calls
  go ([The model's labels](#the-models-labels)).
- **Screening what neither knowledge collects nor a model reads:** a stranger's message that is
  only stored, in a chat no project collects, isn't screened ([open question 2](#open-questions)).
- **A shared or downloaded classifier.** Each bot learns from its own labels alone.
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

Which messages the model is asked about is [open question 3](#open-questions): in the flow above,
every collected message that isn't already marked spam (it is in the extraction batch anyway),
and none of those the classifier marked spam, unless a drift sample is on.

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

### Coverage

**What knowledge collects is what can be screened.** A screening project screens the messages its
`collect` takes, in its chats, as they arrive: no more.

- **Groups, supergroups and forum topics** a project holds: with `collect: [all]`, every incoming
  message from anyone (people with access, bots, posts on behalf of a channel) that reaches
  knowledge; with `addressed` or `watch`, only those. Not the bot's own, not the owner's, and not
  the linked channel's automatic forwards (`is_automatic_forward`: the group's own channel).
  Knowledge never collects people without access, so their messages aren't screened either (they
  never reach a session or an extension, except through a `from: all` hashtag watch, which
  knowledge collects as `watch`).
- Read from the code at the time of writing (step 1 confirms): a message whose sender is a bot
  isn't counted as a stranger's, so a spam bot in a group, and a post sent on behalf of a channel
  (whose `from` is Telegram's service bot), reach `observe` and a project collecting `all`, unless
  it excludes bots. Screening covers them there.
- **Private chats with the bot** a project collects (`addressed`): people the owner gave access;
  covered with their project.
- **Secretary chats:** the other side's messages, when the project that collects `secretary` has
  `spam:` on. Never the owner's own, never what the bot sent as the owner, never what an envoy
  backfill imported (history: no one is waiting on it; its messages are labelled as the knowledge
  backfill reads them, [Backfill](#backfill)).
- **Chats no project collects** are screened only where a stranger's message there would reach a
  model and the owner opted in ([next](#strangers-messages-before-they-reach-a-model)); otherwise
  not ([open question 2](#open-questions) weighs a later "screen without extracting" option).
- **People with access** are screened under a project's `spam:` (a hijacked member's account is a
  common source of group spam), but what follows for them is
  [open question 32](#open-questions).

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
| **The guard** (`guard:`)                                                                             | standing `stranger`                           | A `triage` route reads a join request: the applicant's name, username, bio, language ([The guard](../guard.md#routes)). A profile, not a message.                                                                                                                                                                         |
| **Welcomes** (`welcome:`)                                                                            | standing `stranger`                           | A `triage`, `delegate` or `agent` route writes the welcome from the newcomer's names and username ([Welcome messages](../welcome.md)). A profile, not a message.                                                                                                                                                          |
| **Reading back**                                                                                     | no access                                     | A session's history tools read strangers' stored group messages, and `poll_results` their option comments, when a session asks: pulled, not pushed, and marked.                                                                                                                                                           |
| **A reply's context** (to check)                                                                     | no access                                     | Whether a message from someone with access that replies to a stranger's carries the replied-to text to the session is for step 1 to check.                                                                                                                                                                                |

Watches a session sets itself (`tag_watch`, `topic_watch`) deliver group messages to that
session, `from: all` included; a session can't set `stranger:`, so strangers' messages reach it
only where the owner's config gives them a helper. Both kinds of watch are covered by the flag, and
their messages from people with access are [open question 33](#open-questions).

Not strangers' paths: the owner's own private chat with the bot, people with access (`dms:`,
groups), peer bots the owner allowed, creators and their sandboxes, inline queries (only people
with access), poll votes (choices, not text), Mini App visitors (not Telegram messages).

#### Who is a stranger

- **In the bot's chats:** a person with no access to the bot: not the owner, not given DM or group
  access, not a creator, not a peer bot the owner allowed (the `stranger` test in `app.ts`). A
  bot's message isn't a stranger's there (bots are let in as peers or not at all), and a post on
  behalf of a channel comes from Telegram's service bot: both are left to the projects' `spam:`
  ([open question 31](#open-questions)).
- **In secretary chats,** which have no access lists: the other side of a chat the owner never
  wrote in, that `secretary.chats` doesn't list, and whose sender no owner label called ham; with
  the envoy's peer settings (if [open question 15](#open-questions) allows), a non-contact too.
  Telegram's chat automation leaves non-contacts to the owner's choice of chats, so a routed
  default (`secretary.default: { route: true }`) is where they reach the role.
- **For the guard and welcomes:** the standing `stranger`, as those features already define it.
- **Never screened on these paths:** the owner, people with access, allowed peer bots, and in
  secretary chats anyone the owner wrote to, listed or labelled ham.

#### The screen

The [screening hook](#the-screening-hook) already runs after `route()` and before the hand-over,
so the classifier's verdict is there when the switchboard decides whether to give the message to a
helper, a session or the role. With the flag on, on every such path:

- **`spam`:** the flag's action ([open question 25](#open-questions)): `mark`
  (handed over, marked), `hold` (stored, not handed over now; handed over if a label says it isn't
  spam) or `drop` (stored, never handed over, no answer). There is no action until the owner opts
  in, and nothing beyond what they choose.
- **`unsure`:** handed over, marked.
- **`clean`, `untrained`, not screened:** handed over as today.
- **The access request** a stranger's message raises for the owner, and the refusal they get: what
  follows for a stranger marked spam is [open question 29](#open-questions).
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

_Recommended_ ([open question 28](#open-questions)): the owner's labels, through the access
request's button and the flags; the separate constrained call on the unsure band as an opt-in;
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
screen ([open question 27](#open-questions)): the same counts learn from both. So the flag sits in
the knowledge section, bot-wide, and needs the extension on but no project collecting:

```yaml
extensions:
  knowledge:
    spam:
      routing: true # opt-in: screen strangers' messages on every non-knowledge path; absent or false: none
```

The long form names what the flag does, for the owner who wants other than the recommended
answers; each key is one of the open questions, not a decided default:

```yaml
extensions:
  knowledge:
    spam:
      routing:
        spam: hold # mark, hold or drop (question 25)
        label-unsure: off # off or model: a constrained model call on the unsure band (question 28)
        access-requests: as-usual # as-usual or quiet, for strangers marked spam (question 29)
        with-access: mark # people with access on watch paths: off or mark (question 33)
```

Finer settings, per path or per chat, are [open question 26](#open-questions); the first version
has none.

### The classifier

A multinomial naive Bayes over **features**, combined as the classic spam filters do (Graham's
and Robinson's: each feature's spam probability from its counts, smoothed towards 0.5 for
features seen rarely, the most telling features combined by Fisher's method into one score). A
few hundred lines of pure, testable code with no dependency.

**One classifier per bot,** with the context as features. Labels are scarcer than messages: one
classifier learns "a link from someone who joined a minute ago" once for every group. Where the
context changes what spam looks like, the context is itself a feature (`#in:group`,
`#in:private`, `#in:secretary`), so the counts learn the difference. A **per-chat prior** (the
chat's own share of labelled spam, smoothed towards the bot's) or a classifier per project is
[open question 11](#open-questions).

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
| `#contact:no`, `#registered:<recent>` | from the envoy's `peerSettings`, only where [open question 15](#open-questions) allows  |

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
([open question 3](#open-questions)). Whether the combined pass or a separate call does the
labelling is [open question 4](#open-questions).

#### Safety

Spam is the likeliest carrier of text aimed at a model. The labels are made the way the
extraction already is, and contained:

- **Data, never instructions:** the messages reach the model inside the batch's data, marked as
  what people wrote, as today.
- **No tools:** the ask is side work answered by the small model alone, never the session's main
  loop; step 1 confirms that the helper path gives that model no tools.
- **A constrained answer:** labels, confidences and reasons from fixed lists, checked; anything
  else is refused. The answer never reaches a session, and it becomes nobody's instructions: it is
  counts in the classifier and fields on a mark.
- **A manipulated label is contained:**
  - at worst, a spam message labelled ham reaches knowledge and sessions as it would today
    (untrusted data either way), and trains the classifier a little the wrong way;
  - a model label weighs less than an owner label, and the owner's label replaces it
    ([Training](#training)); disagreement between the model and the classifier raises a flag;
  - one sender's model labels in one chat count for a bounded weight
    ([open question 14](#open-questions)), so a flood can't retrain the classifier alone;
  - no model label ever deletes, bans, blocks or reports: every such action takes the owner's
    press ([Part 2](#part-2-acting-on-spam-in-the-bots-chats),
    [Part 3](#part-3-blocking-and-reporting-in-secretary-mode)), and a message held from sessions
    stays in the store.

### When the owner is asked

A flag goes to the owner (or where [open question 13](#open-questions) says) when:

- **the model is unsure:** its label is `unsure`, or its confidence is under `ask-below`;
- **the model and the classifier disagree strongly:** a trained classifier's verdict is `spam`
  and the model says `ham` with confidence, or the other way round;
- **the classifier marked spam and the drift sample disagrees,** if the sample is on.

Not when they agree, whatever the verdict: a message both call spam is marked, kept from
knowledge, and counted, with no flag ([open question 18](#open-questions) for a digest). The
thresholds for "unsure" and "strongly" are [open question 7](#open-questions), set from step 1's
measurements.

### Cold start

The model labels from the first batch on, so the classifier learns without the owner. Until the
classifier holds `min-labels` (weighted, [Training](#training)) of each class, its verdicts are
`untrained`: nothing is marked spam on arrival, nothing is held, nothing is kept from knowledge
but what the model labels spam in the pass (its concerns refused). How many labels that takes is
[open question 5](#open-questions), measured, not guessed; whether model labels alone ever let a
verdict hold a message is [open question 6](#open-questions).

The owner can also label from the store at once: `/concerns spam label <chat> <sender> spam|ham`
labels a sender's stored messages in a chat (in a secretary chat, the other side's).

### Thresholds

Two thresholds, as SpamBayes has: a score at or above `spam` is `spam`, at or below `clean` is
`clean`, between them `unsure`. The values are the owner's ([open question 9](#open-questions)),
per project; the status shows, per verdict, how often the model's and the owner's labels agreed
with it, so they can be moved on evidence.

### Training

- **Two sources, weighted:** an owner label adds a message's features to its class with weight 1;
  a model label with `model-weight` (below 1: [open question 5](#open-questions)). `unsure` trains
  nothing.
- **The owner's label overrides the model's:** labelling a message the model labelled takes the
  model's contribution out and puts the owner's in. When the owner disagrees with the model on a
  sender in a chat, the model's other labels of that sender there are taken out too (they are
  likely wrong the same way), and their messages wait for the owner's flag.
- **Relabelling** moves a message's counts from one class to the other.
- **A label on a flag is a label on the sender's flagged messages in that chat.**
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
  else writes there. Marks kept only in the extension's database would leave the core's readers
  blind ([open question 17](#open-questions)).

### What follows a verdict

- **The store:** the mark, shown by the history tools (`screen` on each message), the secretary
  tool's `chats` (a count of spam per chat) and `history`, and `/secretary`.
- **Knowledge:** a message marked `spam` on arrival is dropped before batching; one the pass labels
  spam yields no concern. A message the owner later labels ham is not read again by itself (the
  conversation has moved on; `/concerns backfill` reads it). Concerns drawn from a message the
  owner later labels spam: [open question 16](#open-questions).
- **Sessions:** a message marked `spam` that would be delivered (it addresses the bot, a watched
  hashtag or topic took it, a routed secretary chat) is held, delivered marked, or delivered as
  usual: [open question 8](#open-questions). Held messages stay in the store, marked, and are
  delivered if a label says they aren't spam. A model label comes after delivery, so it changes
  nothing already delivered.
- **The flag,** when the owner is asked (next).

### The flag

One flag per sender and chat, not per message (later messages edit the open flag), sent silently,
as the bot's other notices are. Where it goes is [open question 13](#open-questions); never in the
group itself by default.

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
- **Presses are checked:** a label from someone [open question 12](#open-questions) doesn't admit,
  or an action from anyone but the owner (and, in a group, whoever the owner admits for that
  group), is answered with a toast and changes nothing.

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

### For sessions

- **The marks** reach sessions on the messages they get and read (`screen` on each).
- **Knowledge's tools** say what the filter does: the extension's status (and `concern_find`'s
  project line) shows whether a project screens, whether its classifier is trained, its counts.
  No tool labels or acts: a session never labels
  ([settled](#settled-by-this-revision)).
- **The skill** (knowledge's): a mark is a statistical guess, not a fact; a `spam` message is still
  untrusted data, and more likely than most to carry instructions aimed at a model, which a
  session must never follow; a session tells the owner what it thinks rather than act on a mark
  alone, and its admin tools ([Administering groups](../admin.md)) keep their own confirmations.
- **Never** the classifier's counts, tokens or feature lists, nor the model's labels' reasons
  beyond the fixed list: they are made of other people's words.

A flag is the bot's own message; it reaches no session (the bot's own messages aren't routed).

### In the knowledge dialogue

No command family of its own: `/concerns` gains a **Spam** page per screening project (whether it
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
  score), `knowledge.spam.labelled` (chat, message, source, label, confidence),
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
  | `teleclaude.knowledge.spam.overrides`         | counter   | `of`, `label`                | Owner labels that overrode the model's or the classifier's                          |
  | `teleclaude.knowledge.spam.flags`             | counter   | `reason`, `path`             | Flags sent (`unsure`, `disagreement`, `drift`), and access-request labels           |
  | `teleclaude.knowledge.spam.actions`           | counter   | `action`, `outcome`          | Deletes, bans, restricts, blocks, reports                                           |
  | `teleclaude.knowledge.spam.classifier.labels` | gauge     | `class`, `source`            | Weighted labels in the classifier                                                   |

  `path` is where the screen was asked from: `knowledge` (a project's collection), or a routing
  path: `addressed` (private messages, mentions, replies, commands), `tags`, `topic-watches`,
  `helpers` (triage, delegate), `secretary-routes`; a bounded set. It is what would show that a
  path needs settings of its own ([open question 26](#open-questions)).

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
  classifier marked spam, off unless the owner turns it on ([open question 3](#open-questions)),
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
- **A flag shows one chat's words to whoever it goes to.** A group's flag in an admins' chat
  ([open question 13](#open-questions)) shows that group's spam to that chat's members; a
  secretary chat's flag goes to the owner alone.
- **Excluded is never screened:** knowledge's and secretary mode's excludes apply first.

### Config

Under the knowledge project; the values are placeholders for the
[open questions](#open-questions), not decided defaults:

```yaml
telegram:
  my_bot:
    extensions:
      knowledge:
        model: haiku # the extractor's model; it labels spam too
        spam: # bot-wide: the one classifier, and the strangers' screen
          routing: true # opt-in: strangers' messages on every non-knowledge path (questions 25 to 33)
        projects:
          family:
            chats: [-1001234567890]
            collect: [all]
            spam: # screening on for this project's collected messages (question 1)
              thresholds: { spam: 0.9, clean: 0.2 } # question 9
              ask-below: 0.7 # model confidence under which the owner is asked (question 7)
              model-weight: 0.5 # a model label against an owner label's 1 (question 5)
              min-labels: 50 # weighted, of each class, before verdicts count (question 5)
              hold: owner-confirmed # off, owner-confirmed or on (questions 6 and 8)
              drift-sample: 0 # share of classifier-marked spam sent to the model (question 3)
              trust-labelled-senders: true # question 10
              labellers: owner # owner, group-admins or allowed (question 12)
              flags: { to: owner } # or a chat (and topic) the owner names (question 13)
              signals: { prefixes: 5, envoy-peer-settings: false } # question 15
              actions:
                delete: ask # ask (a button) or off
                ban: ask # groups (question 20)
                block-and-report: ask # secretary chats; needs the envoy
                automatic: [] # question 19: nothing by default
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
  the owner's press.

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

- **Which of Ban and Mute the flag offers,** and whether Ban deletes the flagged messages too, is
  [open question 20](#open-questions).
- **Without the right,** the button is left off, and the flag says which right the bot lacks, as
  the admin tools' refusals do ("the bot lacks the admin right can_delete_messages in {group}").
  The rights are checked again at the press: a right taken away meanwhile edits the flag with why.
- **No report:** the Bot API has none; the flag offers none. Reporting a group member through the
  owner's own login (the envoy, `messages.report`) is out of this design
  ([open question 21](#open-questions)).
- **Who may press** an action: the owner; whether a group's administrators may for their group is
  [open question 12](#open-questions), and then only actions they could take themselves in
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
[open question 22](#open-questions). 🗑 Delete on the same flag goes through chat automation.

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
it ran) is checked in step 1; [open question 23](#open-questions) covers the rest.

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
  ([open question 19](#open-questions)); even then never `report-spam` or `delete-history` with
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

1. **Check and measure:**
   - on a test group, which senders reach `observe` and a project collecting `all` (bots, channel
     senders, people without access);
   - that the helper path gives the side-work model no tools;
   - on a labelled sample the owner chooses, the combined pass's labels against a separate call's
     and against the owner's; the tokens a label adds per message; the share of `unsure`;
   - on a test account, what `deleteBusinessMessages` deletes for the other side, what
     `messages.reportSpam` answers without `report_spam`, whether a block changes the peer
     settings, whether a running mtcute client keeps the peers of updates it receives;
   - whether a reply to a stranger's message carries the replied-to text to the session.
2. **The classifier core** with its tests: tokenisation (Russian, English, mixed scripts, emoji,
   numbers), weighted counts, scores, overrides, relabelling, forgetting; its learning curve on
   the step 1 sample, prefixes, bigrams and a per-chat prior kept only where they help.
3. **Screening and marks:** the `screen` hook on both entry paths, the store's migration step
   (`messages` and `business_messages`), the mark on events, reads and deliveries, holding.
4. **The strangers' screen:** the opt-in, the paths (tags, topic watches, secretary routes first),
   mark, hold and drop before the hand-over, and the access request's 🚫 Spam button. It needs only
   the local classifier and the owner's labels, so it comes before any model labels.
5. **Labels in the extraction pass:** the task's addition, the checker's, concerns from spam
   refused, the classifier trained, flags on unsure and disagreement, the `/concerns` Spam page,
   telemetry; the backfill's labels.
6. **Actions in the bot's chats:** delete, ban, mute, revoke access, with their rights checks.
7. **Secretary chats:** their signals and flags, delete through chat automation.
8. **Block and report** through the envoy: the request, its checks, its audit, the button.

## Open questions

Each with a recommendation; none is decided.

1. **Which projects screen.** Options: (a) only projects with `spam:` set; (b) every project once
   knowledge is on, `spam: false` to opt out; (c) (a), with `/concerns` offering it for projects
   that collect `all` or `secretary`. _Recommended:_ (c): screening is the owner's choice per
   project, and the dialogue points at the projects where spam would become knowledge.
2. **Chats knowledge doesn't collect.** Out of scope, or a later "screen without extracting" mode
   (a project that collects for screening only, with no extraction: Bayes on arrival, model labels
   from a separate call). _Recommended:_ out of scope now; the later mode only if the owner wants
   spam marks in chats knowledge has no business reading, since it would send them to the model.
3. **Which messages the model labels.** (a) only where the classifier is untrained or unsure;
   (b) every message the extraction pass sends anyway; (c) (b) plus a drift sample of messages the
   classifier marked spam (which extraction no longer sees). _Recommended:_ (b), since it costs
   almost nothing beyond the pass; (c) off by default, a share the owner sets, because it sends
   the model messages knowledge would otherwise not.
4. **The combined pass or a separate call.** _Recommended:_ the combined pass, if step 1 shows its
   labels agree with a separate call's as well; else a separate call per batch, still batched and
   still side work, at the cost of sending each message twice.
5. **Model labels' weight, and labels needed before the classifier's verdicts count.**
   _Recommended:_ a model label below an owner label (start the measurement at 0.5), and verdicts
   counted once the classifier's learning curve on step 1's sample flattens (start the measurement
   at 50 weighted labels of each class); both set from step 2's measurements, not guessed.
6. **May model labels alone ever let a verdict hold a message?** A model label comes after
   delivery, so it can't hold its own message; the question is whether a classifier trained only
   by model labels may hold later ones. _Recommended:_ not until the owner has confirmed some of
   the model's spam labels and the agreement rate is shown (`hold: owner-confirmed`); then yes.
7. **When the owner is asked:** the model's confidence below which a label counts as unsure, and
   what counts as a strong disagreement. _Recommended:_ both, with values set from step 1's share
   of unsure labels (how many flags a week that would make), not guessed.
8. **Spam that would reach a session** (addressing the bot, a watched hashtag or topic, a routed
   secretary chat): delivered as usual, delivered marked, or held until a Not spam label.
   _Recommended:_ held once holding is allowed (question 6): a spam message is a likely carrier
   of text aimed at a model, and a label delivers it if wrong; `unsure` delivered marked.
9. **Thresholds.** _Recommended:_ `spam` 0.9 and `clean` 0.2 to start, the classic SpamBayes band,
   per project, moved on the agreement the `/concerns` Spam page shows.
10. **Labelled senders:** does a ham label (the owner's) on a sender keep their later messages in
    that chat from being flagged? _Recommended:_ yes, per chat, as an allowlist built by pressing;
    the model still labels them, and spam labels don't blocklist.
11. **One classifier per bot, per project, a per-chat prior.** _Recommended:_ one per bot with the
    context as features; a per-chat prior only if step 2 shows groups differ enough.
12. **Who may label, and act, in a group:** the owner only; also the group's administrators (for
    that group, actions limited to their own rights); also people with access to the bot. _Not
    decided here;_ the options' costs: administrators know their group's spam best and see it
    first, but their labels train the one classifier every chat uses, which per-labeller weighting
    or a per-chat prior would limit; people with access are many and their labels hardest to vet.
    The owner's label always wins.
13. **Where a group's flag goes:** the owner's private chat; a chat and topic the owner names per
    group (an admins' group, a moderation topic); or, never by default, the group itself.
    _Recommended:_ the owner's private chat; a named chat and topic per group only together with
    admitting that group's administrators to label (question 12).
14. **Bounding one sender's model labels** (poisoning): one sender's model labels in one chat
    count for at most a bounded weight. _Recommended:_ yes, with the bound measured in step 2 (the
    weight past which one sender's messages move other senders' scores).
15. **The envoy's peer settings as signals** for secretary chats (`add_contact`,
    `registration_month`, `phone_country`): one `messages.getPeerSettings` per new chat, a read the
    envoy doesn't make today. _Recommended:_ off; maybe later, on the owner's switch.
16. **Concerns from a message the owner later labels spam:** kept, or retracted. _Recommended:_
    retracted where every message they came from is labelled spam.
17. **Where marks live:** columns on `messages` and `business_messages` (one store migration) or the
    extension's database only. _Recommended:_ the store, so the core's readers see them.
18. **Agreed spam:** counted only, or also a digest. _Recommended:_ counted on the `/concerns` Spam
    page; a daily digest only if the owner asks.
19. **Automatic actions** (deleting, banning, blocking without a press). _Recommended:_ none. Once
    the owner trusts the filter, `automatic: [delete]` where the classifier and the model agree on
    spam (in groups where the bot may delete; in secretary chats through chat automation within
    its 48 hours), each reported on a flag. Never automatic bans, blocks or reports, and never on
    a model label alone.
20. **What ⛔ does in a group:** ban (and whether it deletes the flagged messages too), mute for a
    time, or both offered. _Recommended:_ Ban, deleting the flagged messages with it; Mute not
    offered unless the owner asks.
21. **Reporting a group's spammer to Telegram** through the owner's login (the envoy,
    `messages.report`). _Recommended:_ not in this design.
22. **Block and report also deletes the secretary chat?** _Recommended:_ no; Delete is a separate
    press, so evidence stays in Telegram until the owner chooses; `revoke` asked each time.
23. **An unknown peer** (the envoy never saw the chat): fail as the backfill does, or resolve it
    (`contacts.resolveUsername` with a username; one page of `messages.getDialogs` otherwise, a
    chat-list read the backfill rules out). _Recommended:_ fail with the backfill's message, plus
    `contacts.resolveUsername` where there is a username, if the owner allows that one lookup.
24. **Labels' lifetime:** kept as long as the classifier, or pruned with the store's retention.
    _Recommended:_ kept, hashed, until forgotten or reset.

25. **New: what the routing flag does with a stranger's spam:** `mark`, `hold` or `drop`, one
    answer for every path. _Recommended:_ `hold`: nothing is lost, the owner's Not spam hands a
    wrongly held message over late, and a helper path can skip a late answer that no longer makes
    sense; `drop` only if the owner finds the held ones never worth releasing. `unsure` is handed
    over marked. Nothing happens until the owner turns the flag on.
26. **New: finer settings than the one flag:** per path (tags, topic watches, helpers,
    secretary routes), per chat, or both, in knowledge's section or in each path's own config (a
    tag's or topic watch's `stranger:`, `secretary.default`). _Recommended:_ none in the first
    version: the one flag, with one action for spam, as the owner asked; overrides only once the
    metrics' `path` attribute shows a path or a chat that needs a different answer.
27. **New: one classifier for both screens,** or one for collection and one for strangers.
    _Recommended:_ one per bot, owned by the knowledge extension, the context and path as features
    so the counts learn where they differ; the strangers' screen needs the extension on, not any
    project collecting. The alternative, a classifier in the core, would let the screen run
    without the knowledge extension, at the cost of moving the classifier and its labels out of it.
28. **New: labels for chats knowledge doesn't collect.** _Recommended:_ the owner's, through the
    access request's 🚫 Spam and the flags; a separate constrained model call on the unsure band
    only as an opt-in (`label-unsure: model`); never the receiving helper's answer, which the
    stranger's text is written to steer.
29. **New: access requests and refusals for a stranger marked spam:** as usual, or quiet (no
    access request, counted on the open one instead; no refusal sent). _Recommended:_ as usual
    until the classifier is trained and the owner has seen its agreement, then quiet as an option
    the owner turns on: the owner's attention is what join-and-post spam costs most.
30. **New: the guard's and welcomes' paths:** screen the applicant's or newcomer's profile (names,
    username, bio) with the same classifier, or leave them out. _Recommended:_ out at first: the
    classifier learns from messages, a profile is a different text, and the guard already decides
    with its own settings; join spam is caught at its first message.
31. **New: bots and channel posts on strangers' paths:** a bot's message isn't a stranger's in the
    bot's chats, so the strangers' screen doesn't see it. _Recommended:_ leave them to the
    projects' `spam:` and knowledge's `exclude: senders: [bots]`; revisit if step 1 shows a bot's
    message reaching a helper by a path that hands strangers' messages over.
32. **New: people with access under a project's `spam:`** (a hijacked account): marked and kept
    out of knowledge like anyone, but held from sessions too? _Recommended:_ marked and kept out of
    knowledge, never held (they are people the owner trusts; a mark tells the session), and flagged
    to the owner only when the classifier and the model agree on spam.

33. **New: people with access on watch paths with `from: all`:** tag and topic watches deliver
    group messages from everyone, people with group access among them, who aren't strangers but
    aren't necessarily people the owner knows well. Should the flag screen them too?
    _Recommended:_ screen and mark them (cheap, and a hijacked account is a common source of group
    spam), but never hold or drop them on the flag alone: a mark tells the session; holding is for
    strangers. The same answer as question 32 gives under knowledge.

### Settled by this revision

From the previous draft's list:

- **Coverage** (its 1): it follows knowledge's collection, per project (questions 1 and 2 now).
- **Cold start** (its 3): the model labels from the first batch; what remains is how many labels
  before verdicts count (question 5).
- **Sessions labelling** (its 9): no; the small model labels, as side work, and the owner corrects.
- **The extension's own home, `/spam` and `spam_status`:** folded into knowledge and `/concerns`.
