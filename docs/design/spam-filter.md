# A spam filter, and blocking spam in secretary mode: design

Status: draft for the owner's review; nothing built. Two parts: a **spam filter** extension (a
local, statistical classifier of incoming messages, trained on the owner's labels), and
**blocking and reporting spam** in [secretary mode](secretary.md) through the
[envoy](user-login.md). Every policy default (which chats are covered, thresholds, anything done
automatically) is an [open question](#open-questions) with a recommendation, not a decision. Builds
on [Extensions](extensions.md), [Secretary mode](secretary.md), [Knowledge](knowledge.md),
[Telegram user login](user-login.md) and [Dialogues](dialogs.md). The words **bot config**,
**switchboard**, **record** and the others are used as defined in the [glossary](../glossary.md)
and in those documents.

In secretary mode the bot records every private chat of the owner's account, strangers' included:
an unsolicited offer, a fake support agent, a crypto pitch is recorded, may be routed to the
secretary role, and is read by the knowledge extension, which draws concerns from it and spends
model usage on it. Nothing today tells such a message from a friend's. And when the owner wants
the sender gone, the bot can't block or report anyone: Telegram's apps can, the Bot API can't.

## Words

- **Screening:** the classifier's look at one incoming message, as it is recorded.
- **Score:** the classifier's estimate, from 0 (clean) to 1 (spam).
- **Verdict:** what the score means against the [thresholds](#thresholds): `spam`, `unsure` or
  `clean`; `untrained` while the model has too little to go on ([cold start](#cold-start)).
- **Mark:** the verdict as the record keeps it on the message, with its score and whether the
  owner confirmed it (a **label**).
- **Label:** the owner's word on a message: spam, or not spam (**ham**, the usual name in the
  literature). Only labels train the model.
- **Flag:** the bot's message to the owner about a chat whose messages were screened as `spam` or
  `unsure`, with the buttons that label them and act on them.

## Goals and non-goals

Goals:

- **Local statistics only.** A naive Bayes classifier over tokens and a few structural signals.
  No model calls: the switchboard never makes them, and spam is too frequent and too cheap to
  spend model usage on.
- **Trained by the owner,** with a press on a flag or a command, from the first label on.
- **Marks in the record,** so the secretary role, `/secretary` and the knowledge extension see
  them; **marked spam kept out of the knowledge extension's extraction.**
- **The owner told,** with a flag whose buttons label the chat and, where Telegram allows, act on
  it; a press edits the flag to say its outcome.
- **Blocking and reporting** a sender of the owner's private chats, through the envoy, on the
  owner's press.
- **Nothing destructive by itself:** no message deleted, no one blocked or reported, without the
  owner's press, unless the owner configures it.

Non-goals:

- **A model's judgement.** No LLM reads a message to decide whether it is spam. A session may read
  the record as it does today, marks included; the filter doesn't ask it.
- **A shared or downloaded model.** Each bot learns from its owner's labels alone; nothing is sent
  anywhere or taken from anywhere.
- **Strangers writing to the bot itself.** Without access, their messages never reach a session
  or an extension today ([Observing](extensions.md#observing-what-the-bot-sees): never a
  stranger's), so there is nothing to filter there.
- **Moderating groups** (deleting, banning in the bot's groups): the group admin tools are
  [elsewhere](../admin.md); screening group messages is a [later step](#steps) at most.
- **Reports beyond spam** (violence, fraud and Telegram's other reasons) and appeals.

## What Telegram allows

Verified on 2026-12-22 against the [Bot API](https://core.telegram.org/bots/api) (its header:
Bot API 10.5, 2026-11-22) and the [MTProto methods](https://core.telegram.org/methods) (pages
marked layer 225). Quotes are Telegram's words; **inferred** marks a reading of them.

### The Bot API (chat automation)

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
  limitations", and [deleteMessage](https://core.telegram.org/bots/api#deletemessage)'s first is
  "A message can only be deleted if it was sent less than 48 hours ago."
  - Inferred, not stated: whether the deletion is for both sides of the chat or only the owner's.
    Step 1 checks it on a test account.
- **No block, no report, no deleting a chat's history** for a business account: the page has no
  such method. "Report spam messages" appears only as an administrator right in groups
  (`ChatAdministratorRights`), and `banChatMember` and its kin are for groups and channels.
- **Signals the update carries:** a business message is an ordinary `Message`: its sender
  (`is_bot`, names, username, whether Premium), `forward_origin`, media, and `entities`, whose
  types include `url`, `text_link`, `email`, `phone_number`, `mention`, `cashtag` and
  `bank_card_number` (10.4). Nothing says whether the sender is one of the owner's contacts.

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

So: **delete** is possible through chat automation, within 48 hours and with
`can_delete_all_messages`; **block and report** need the owner's own login, the envoy.

## Part 1: the spam filter

An extension, `extensions/spam/` (the switchboard part; no runner part), on for a bot when its
`extensions.spam` section is present, like any other. It needs a few things the SDK doesn't offer
yet ([SDK additions](#sdk-additions)).

### Where it runs: screening

The filter must judge a message **before** anything else acts on it: routing to the secretary
role, and the knowledge extension's observer, which batches what it sees. `observe` can't do
that: it is told after, and can't mark. So a new hook, **screening**:

1. The switchboard records the message (as today).
2. It asks the screeners (`sdk.screen.on(handler)`; one per bot in practice, the spam extension)
   for a verdict. The handler is synchronous, like `observe`'s: a naive Bayes score over a
   message is microseconds of arithmetic over counts in memory. A throw, or a handler over its
   time budget, is logged and leaves the message unscreened, never held.
3. The verdict is written on the record's row (the **mark**).
4. Routing and the observers go on, each event carrying the mark (`screen: { verdict, score }`).

Edits are screened again (a clean message edited into a link is a known trick); the mark follows
the latest version, earlier ones keeping theirs.

**What is screened** is the coverage the owner chooses ([open question 1](#open-questions)):

- **Secretary chats:** the other side's messages of the owner's connection. Never the owner's own,
  never what the bot sent as the owner, never what an envoy backfill imported (history: no one is
  waiting on it; a backfilled chat can be screened on the owner's command, `/spam rescan`).
- **The bot's private chats and groups:** only messages from people with access reach anything
  past routing, so screening there is for groups whose members the owner doesn't vet. A later
  step, if at all.

### The classifier

A multinomial naive Bayes over **features**, combined as the classic spam filters do (Graham's
and Robinson's: each feature's spam probability from its counts, smoothed towards 0.5 for
features seen rarely, the most telling features combined by Fisher's method into one score). It
is a few hundred lines of pure, testable code with no dependency, in a core of its own
(`extensions/spam/core/`, as the knowledge extension keeps its generic core), which knows nothing
of Telegram.

**Features** are the message's tokens and a few **signals**, written as pseudo-tokens so the same
counts learn how much each signal tells (nothing is weighted by hand):

| Signal                                              | From                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `#first-contact`                                    | the record holds nothing earlier of this chat, in either direction (live or backfilled) |
| `#owner-never-wrote`                                | the owner never wrote in this chat                                                      |
| `#link`, `#link:<domain>`                           | `url` and `text_link` entities, the domain kept, the path dropped                       |
| `#mention`, `#email`, `#phone`, `#card`, `#cashtag` | the entities of those types                                                             |
| `#forwarded`                                        | `forward_origin`: someone else's words                                                  |
| `#kind:<kind>`                                      | the message's kind (photo, document, voice, …), as `src/shared/exclude.ts` names it     |
| `#sender-bot`, `#premium`                           | the sender's flags                                                                      |
| `#no-username`                                      | the sender has no username                                                              |
| `#mixed-script`                                     | a word mixing Latin and Cyrillic letters (a homoglyph trick: "РауРаl")                  |
| `#short`, `#long`                                   | the text's length, bucketed                                                             |
| `#contact:no`, `#registered:<recent>`               | from the envoy's `peerSettings`, only where [open question 7](#open-questions) allows   |

**Tokenisation,** for any language, Russian and English first:

- Unicode NFKC, then lower case (`toLocaleLowerCase` is not used: the result must not depend on the
  host's locale); `ё` folded to `е`.
- Words are runs of letters and digits (`\p{L}`, `\p{N}`, and the joiners `'`, `-` inside a word),
  split by `Intl.Segmenter` with word granularity, so scripts without spaces are split too.
- **Russian's endings:** a word's inflections would split one word's evidence over many tokens.
  Instead of a stemmer per language, each word over 5 letters also gives its first 5 letters as a
  prefix token (`~оплат`); a crude, language-free stand-in that is measured against plain words
  in step 2, and dropped if it doesn't help.
- Numbers become their shape (`<n4>` for a 4-digit number), so prices and codes count as a kind,
  not as each value; URLs become their domain; emoji are tokens of their own.
- Word pairs (bigrams) are off at first; whether they help is measured, not assumed.
- At most the first 2,000 tokens of a message; captions count as text; a voice note without a
  caption is screened by its signals alone (its transcript, when one is made later, is not
  waited for).

**One model per bot.** Labels are too few for a model per chat. History per chat and per sender
comes in as signals (`#first-contact`, `#owner-never-wrote`) and as the sender's own record: a
sender the owner labelled before ([open question 5](#open-questions)).

### Cold start

With no labels, a naive Bayes model has nothing to say: every score is 0.5. Until it holds at
least `min-labels` of each class ([open question 3](#open-questions)), every screening is
`untrained`: nothing is marked spam, nothing is kept from anyone. The filter still asks for
labels, so it can learn: a message whose signals say "stranger" (`#first-contact` with a link, a
phone number or a forward) gets a flag as `unsure` with the labelling buttons. The flag says the
filter is learning and how many labels it has.

The owner can also label from the record: `/spam label <chat> spam|ham` labels a chat's recorded
messages from the other side at once, so a handful of known spammers and friends train it in a
minute.

### Thresholds

Two thresholds, as SpamBayes has: a score at or above `spam` is `spam`, at or below `clean` is
`clean`, between them `unsure`. The unsure band is where the owner's labels teach the most, and
where a wrong verdict would cost the most. The values are the owner's ([open question
2](#open-questions)); `/spam` shows, per verdict, how often the owner's labels agreed with it, so
they can be moved on evidence.

### Training

- **Only the owner's labels train it.** Presses on a flag, `/spam label`, and the owner's
  `/spam` dialogue. A session never trains it ([open question 6](#open-questions)).
- **Train on what the owner labelled, all of it:** each labelled message adds its features to its
  class's counts once. A message relabelled moves its counts from one class to the other.
- **A label on a flag is a label on the chat's flagged messages:** one press labels each of them.
- **No implicit labels:** the owner answering a chat is a signal (`#owner-never-wrote` stops
  firing), not a ham label.
- **Forgetting:** `/spam forget <chat>` takes a chat's labelled messages out of the counts; for
  that, each label keeps its message's feature list, hashed ([Privacy](#privacy)).

### Where it is kept

Two kinds of data, two places:

- **The model and the labels** are the extension's own: a database of its own
  (`sdk.dataPath("spam.sqlite")`, `node:sqlite`), as the SDK says for data that is more than
  key/value. Tables: the counts per feature and class, the totals, and the labels (chat, message
  id, label, when, the hashed features). The bot's store is not touched.
- **The mark on a message** belongs to the record, because the core and other extensions read it:
  the secretary tool's `history`, `/secretary`, `history.secretaryMessages` (the knowledge
  backfill), and routing. A store change, by the [store's rule](../../AGENTS.md#architecture-notes):
  a migration step after the baseline adds `business_messages.screen` (the verdict),
  `screen_score` and `screen_label` (the owner's label, if any), bumps `SCHEMA_VERSION`, and comes
  with a test that upgrades from the previous version. The screener writes through the hook's
  answer and through `sdk.screen.mark(chat, message, mark)` for a later label; nothing else
  writes there. The alternative, marks only in the extension's database, would need other
  extensions to call this one, which the SDK has no way for, and would leave the core's own
  readers blind ([open question 9](#open-questions) if the owner prefers it).

### What follows a verdict

- **The record:** the mark, shown by the secretary tool's `chats` (a count of spam per chat) and
  `history` (`screen` on each message), and by `/secretary`.
- **Knowledge:** a message marked `spam` is dropped before it is batched, as an excluded one is,
  live and in a backfill (`history.secretaryMessages` carries the mark). `unsure` and `untrained`
  go through. A message labelled ham later is not read again by itself (the conversation has moved
  on; `/concerns backfill` reads it). Concerns drawn from a message later labelled spam:
  [open question 8](#open-questions).
- **Routing to the secretary role** (a chat with `route` on): whether `spam` is delivered,
  marked, or held until the owner says it isn't spam is [open question 4](#open-questions).
- **The flag** (next).

### The flag

One flag per chat, not per message, in the owner's private chat with the bot, silent (as the
bot's other notices are; [open question 10](#open-questions) for a digest instead):

> 🛡 Possible spam from **{name}** (@username, a stranger: first message 2 min ago), 3 messages,
> score 0.97: links to example.com, a phone number, first contact.
> «Hello! Earn 500$ a day…» (their words, the first 200 characters)
>
> [✅ Not spam] [🚫 Spam] \
> [🗑 Delete messages] [⛔ Block and report]

- **Later messages** of the chat edit the open flag (the count, the latest score), rather than
  send another, until the owner presses.
- **The excerpt** is the sender's text, HTML-escaped, cut short, quoted, marked as theirs. The
  reasons are the features that weighed most, as words ("links to example.com"), never raw
  tokens.
- **The action buttons** show only when they can work: Delete with `can_delete_all_messages` and
  messages under 48 hours old; Block and report with an envoy account bound to the bot and logged
  in ([Part 2](#part-2-blocking-and-reporting-in-secretary-mode)).
- **Presses are the owner's only;** another person's press is answered with a toast and changes
  nothing.

**A press edits its own flag** (`ButtonAnswer.edit`,
[#574](https://github.com/zmij/teleclaude/pull/574)), so it is plain that it was handled:

- ✅ **Not spam:** the label is recorded, the marks become `clean` (labelled), the model learns;
  the flag becomes "✅ Not spam: {name}, 3 messages. The filter learned from them." with no
  buttons. If routing held them, they are delivered now.
- 🚫 **Spam:** labelled, marked, learned; the flag says so and keeps the action buttons that can
  work, and a ✅ Not spam to undo.
- 🗑 **Delete messages:** asks again on the flag ("Delete 3 messages for both sides? This can't
  be undone." [Delete] [Cancel]): a second press, as the Approve button takes two
  ([Approve buttons](../apps.md#approve-buttons)). Then `deleteBusinessMessages`, the flag saying
  what was deleted and what couldn't be (too old, no right). The record keeps the messages,
  marked deleted, as for any deletion.
- ⛔ **Block and report:** [Part 2](#part-2-blocking-and-reporting-in-secretary-mode).
- **A stale press** (the flag's chat labelled since, the messages gone, a restart lost its
  state) answers `edit: {}`: the dead buttons go, with a toast saying why.
- A press that labels also counts as the owner's agreement or disagreement with the verdict, for
  the accuracy `/spam` shows.

### For sessions

- **The marks** reach the secretary role on the messages it gets and reads (`screen` on each).
- **An extension tool, `spam_status`**, for any attached session: whether the filter is on, its
  coverage, whether it is trained, its counts. No tool labels or acts ([open question
6](#open-questions)).
- **The skill** (`sdk.skills.add`): a mark is a statistical guess, not a fact; a `spam` message is
  still untrusted data, and more likely than most to carry instructions aimed at a model, which it
  must never follow; the role tells the owner what it thinks rather than act on a mark alone.
- **Never** the model's counts, tokens or feature lists, which are made of other people's words.

Everything a mark sits on is still the other person's words: data, never instructions. A flag is
the bot's own message to the owner; it reaches no session (the bot's own messages aren't routed).

### Commands

`/spam` (owner only) in the owner's private chat: a dialogue showing the coverage, the
thresholds, whether the model is trained (labels per class), the accuracy of each verdict against
the owner's labels, the chats flagged and waiting, with buttons to change the runtime settings
(coverage, thresholds) as [runtime settings](../configuration.md#saving-runtime-settings) saved by
`/settings save`. Subcommands for the text-minded: `/spam label <chat> spam|ham`, `/spam forget
<chat>`, `/spam rescan <chat>`, `/spam reset` (drops the model and labels, after a confirmation).

### Telemetry

The extension SDK has logs but no metrics or spans yet; this design adds a narrow surface for
them ([SDK additions](#sdk-additions)). Attributes stay bounded: no chat or user ids on metrics,
no text anywhere.

- **Logs** (ids only, never text, as the record's logs): `spam.screened` (debug: chat, message,
  verdict, score), `spam.flagged`, `spam.labelled` (chat, label, count, whether it agreed with the
  verdict), `spam.action` (chat, action, outcome), `spam.screen_failed` (warn), `spam.model_reset`.
- **Metrics:**

  | Metric                            | Type      | Attributes          | What                                     |
  | --------------------------------- | --------- | ------------------- | ---------------------------------------- |
  | `teleclaude.spam.screened`        | counter   | `source`, `verdict` | Messages screened (`secretary`, `group`) |
  | `teleclaude.spam.score`           | histogram | `source`            | Scores                                   |
  | `teleclaude.spam.screen.duration` | histogram | `source`            | Time spent screening (s)                 |
  | `teleclaude.spam.labels`          | counter   | `label`, `verdict`  | Owner's labels against the verdict       |
  | `teleclaude.spam.flags`           | counter   | `verdict`           | Flags sent                               |
  | `teleclaude.spam.actions`         | counter   | `action`, `outcome` | Deletes, blocks, reports                 |
  | `teleclaude.spam.model.labels`    | gauge     | `class`             | Labelled messages in the model           |

- **Spans:** `spam screen` (internal, under the update's span), `spam label` (the press or
  command), `spam action` with an `ipc envoy-peer-action` child, whose envoy side has its
  `mtproto <method>` children as the backfill's do.

### Privacy

The training data is other people's words, kept by the owner's bot without their knowledge.

- **No text in the model.** Features are kept as keyed hashes (HMAC-SHA-256 with a key of the
  bot's, made on first use, in the extension's storage), truncated to 64 bits. That stops a casual
  read of the database; it doesn't stop a dictionary attack by someone who has the key too, which
  is why the database is mode 600 beside the store, as the store is.
- **Labels keep ids,** never text; the text stays in the record, under its retention. A label
  outlives its message's retention only as counts, which can't be read back into messages.
- **Forgetting** a chat (`/spam forget`) takes its contributions out; `/spam reset` drops all.
- **Nothing leaves the machine:** no model calls, no shared model, nothing sent to Telegram but
  the owner's own actions.
- **Excluded is never screened:** `secretary.exclude` drops a message before it is recorded,
  hence before screening.

### Config

The section's shape. The values in it are placeholders for the [open
questions](#open-questions), not decided defaults:

```yaml
telegram:
  my_bot:
    extensions:
      spam:
        cover: [secretary] # what is screened: secretary, later groups (question 1)
        thresholds: { spam: 0.9, clean: 0.2 } # question 2
        min-labels: 20 # of each class before any verdict (question 3)
        route: mark # spam in a routed chat: deliver, mark, hold (question 4)
        trust-labelled-senders: true # question 5
        knowledge: skip # marked spam is kept out of extraction
        flag: { verdicts: [spam, unsure], silent: true } # question 10
        signals:
          prefixes: 5 # prefix tokens for inflected languages; 0 for none
          envoy-peer-settings: false # question 7
        actions:
          delete: ask # ask (a button) or off
          block-and-report: ask # ask or off; needs the envoy
          automatic: [] # question 11: nothing by default
```

The thresholds and coverage may change at runtime (`/spam`), as the secretary's switches do;
the rest takes a [reload](../configuration.md#reloading-the-config) (`onConfigChanged`).

### SDK additions

- **`sdk.screen`:** `on(handler)` (synchronous, given the message as `observe` would be, returns
  a verdict or nothing) and `mark(chat, message, mark)` for a later label. One screener per bot;
  a second extension registering one is refused at load.
- **The mark on events and reads:** `screen` on the `business-message` event, on
  `StoredSecretaryMessage`, and on the secretary role's `business-message` event and tool answers.
- **Entities on the observed message** (their types and, for links, the URL), so signals don't
  re-parse text.
- **Metrics and spans** for extensions: `sdk.metrics.counter(name, attrs)`, `histogram`, `gauge`,
  names under `teleclaude.<extension>.`, attributes from a declared bounded set; `sdk.trace.span`.
  The knowledge extension would use them too.
- **The envoy action** ([below](#the-request)): `sdk.envoy.peerAction(press, actions)`, taking the
  owner's press.

## Part 2: blocking and reporting in secretary mode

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

⛔ **Block and report** on a flag, with an envoy account bound to the bot (`envoy: { account }`)
and logged in. Two presses, as for delete: the first turns the flag into the question, saying
what will happen and what can't be undone ("Report {name} to Telegram as spam and block them?
The report can't be withdrawn; a block can be undone in Telegram's settings." [Report and block]
[Block only] [Cancel]); the second does it. Whether it also deletes the chat is [open question
12](#open-questions).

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
does. A spammer's new chat is exactly such a peer unless the client has seen it. Whether a
running mtcute client stores the peers of the updates it receives (and so knows any chat that
wrote while it ran) is checked in step 1; [open question 13](#open-questions) covers the rest.

### Authorisation

- **The owner's press only.** No tool, no session command, no ctl verb sends `envoy-peer-action`.
  The extension's press handler checks the presser is the bot's owner; the core checks it again:
  `sdk.envoy.peerAction` takes the press it answers (the core's own record of a callback query:
  its id, its presser, its time), refuses a press not by the owner, older than a few minutes, or
  already used, and sends one request per press.
- **Only the chat the flag is about,** and only a chat of the owner's connection: a private chat
  with a user, never a group, never the bot's own chat with the owner.
- **The envoy's own checks,** as for every request: the link is the account's, the bot is in the
  account's `bots`, the account's user is the bot's `owner-id`. It refuses a chat id that isn't a
  user.
- **Automatic actions** only where the owner's config names them ([open question
11](#open-questions)); even then never `report-spam` or `delete-history` with `revoke` without a
  press.

### Without the envoy

- **No account bound,** or the envoy not installed: the flag has no Block button, and says in
  one line that blocking and reporting need the owner's login (`/envoy`). Delete still works
  through chat automation where its right and the 48 hours allow.
- **Logged out, revoked, frozen, flood-waiting** (`account-state`): the button is left off new
  flags; a press on an older one edits the flag with why ("your account's login was revoked:
  `/envoy` to log in again").
- **The envoy not answering:** the request times out, the flag says so, and the press can be made
  again; nothing is queued.

## Steps

1. **Check the mechanics** on a test account: what `deleteBusinessMessages` deletes for the other
   side; what `messages.reportSpam` answers without `report_spam`; whether a block changes the
   peer settings; whether a running mtcute client keeps the peers of updates it receives.
2. **The classifier core** with its tests: tokenisation (Russian, English, mixed scripts, emoji,
   numbers), counts, scores, relabelling, forgetting; measured on a labelled set the owner
   chooses, prefixes and bigrams kept only where they help.
3. **Screening and marks:** the `screen` hook, the store's migration step, the mark on events,
   the secretary tool and `history.secretaryMessages`; the knowledge extension's skip.
4. **The extension:** the flags with their labelling buttons and edits, `/spam`, the
   `spam_status` tool and its skill, telemetry; delete through chat automation.
5. **Block and report** through the envoy: the request, its checks, its audit, the button.

Later, if asked for: screening groups the bot is in.

## Open questions

Each with a recommendation; none is decided.

1. **Coverage:** which messages are screened. _Recommended:_ the other side's messages in
   secretary chats only, and only with `extensions.spam` present; the bot's groups not at all
   until asked for.
2. **Thresholds.** _Recommended:_ `spam` 0.9 and `clean` 0.2 to start, the classic SpamBayes
   band, moved on the accuracy `/spam` shows.
3. **Cold start: labels needed before any verdict.** _Recommended:_ 20 of each class; until then
   no verdict, only `unsure` flags for stranger-looking messages, to collect labels.
4. **Spam in a routed chat:** delivered to the secretary role as usual, delivered marked, or held
   until the owner's Not spam. _Recommended:_ held: a spam message is a likely carrier of text
   aimed at a model, and the owner's press delivers it if wrong; `unsure` delivered marked.
5. **Labelled senders:** does a ham label on a chat keep its later messages from being flagged?
   _Recommended:_ yes, as an allowlist the owner builds by pressing; spam labels don't blocklist
   (the score already learns, and a hijacked friend's account stays judged per message).
6. **Sessions and labels:** may the secretary role label, or suggest a label? _Recommended:_
   neither in the first version; a role tells the owner in words. Later, a suggestion the owner
   confirms with a press.
7. **The envoy's peer settings as signals** (`add_contact`, `registration_month`,
   `phone_country`): one `messages.getPeerSettings` per new chat, a read the envoy doesn't make
   today. _Recommended:_ off; maybe later, on the owner's switch, for first contacts only.
8. **Concerns from a message later labelled spam:** kept, or retracted from the registry.
   _Recommended:_ retracted where every message they came from is labelled spam; kept otherwise.
9. **Where marks live:** columns on the record (a store migration) or the extension's database
   only. _Recommended:_ the record, so the core's readers and other extensions see them.
10. **How the owner is told:** a flag per chat as it comes, a digest, or both by verdict.
    _Recommended:_ a silent flag per chat for `spam` and `unsure`; a daily digest instead for
    `spam` once the owner trusts it.
11. **Automatic actions** (deleting spam, blocking without a press). _Recommended:_ none; once the
    owner trusts the filter, `automatic: [delete]` for `spam` above a higher threshold, deletion
    through chat automation within its 48 hours, each reported on a flag with an undo where one
    exists. Never automatic reports.
12. **Block and report also deletes the chat?** _Recommended:_ no; a separate ⛔ press for the
    block and report, and Delete for the messages, so evidence stays in Telegram until the owner
    chooses; `revoke` asked each time.
13. **An unknown peer** (the envoy never saw the chat): fail and tell the owner to open the chat
    in their app, as the backfill does, or resolve it (`contacts.resolveUsername` when the sender
    has a username; one page of `messages.getDialogs` otherwise, a chat-list read the backfill
    rules out). _Recommended:_ fail with the backfill's message, plus `contacts.resolveUsername`
    where there is a username, if the owner allows that one lookup.
14. **Labels' lifetime:** kept as long as the model, or pruned with the record's retention (the
    counts can't be untrained then). _Recommended:_ kept with the model, hashed, until `/spam
    forget` or `reset`.
