# The guard and the spam filter: design

Status: the owner's decisions are in (2026-12-22), recorded under [Decisions](#decisions); not
built. Still open: whether a probation covers joins the guard didn't decide (decision 5,
recommended yes), and the values the steps measure or the owner sets. It follows the owner's words
(2026-12-22): "In a group the spam filter can also be used for the guardian mode", and "The guard
mode goes to a separate design as it is an extension functionality." It depends on
[the spam filter](spam-filter.md): its classifier, its
[screening hook](spam-filter.md#the-screening-hook) and its other kinds of input, its
[training](spam-filter.md#training), [flags](spam-filter.md#the-flag),
[group administrators](spam-filter.md#group-administrators) and
[actions in groups](spam-filter.md#in-groups). The words are used as defined there, in
[Extensions](extensions.md) and in [The guard](../guard.md).

The filter gives the guard two things: a **verdict on a stranger's profile** before the guard
answers their join request, and a **probation** for the first messages of a member who just
joined. Both are opt-in per group.

## Where the guard lives

Today the guard is in the core: `src/switchboard/guard.ts` and `guard-store.ts`, the bot's
`guard:` section, its notices and buttons, its triage requests to the attached session's helpers.
The owner counts it as extension functionality, as GitHub support was before it became the first
[extension](extensions.md): something a bot may or may not want, which the core needn't carry.

So the guard **moves into an extension first** (`extensions/guard/`, its settings under
`extensions.guard`), as its own change with its behaviour unchanged, and this design is built on
it ([decision 1](#decisions)). The guard's use of the filter is then code of the guard's, asking
the knowledge extension's screener through the SDK
([Other kinds of input](spam-filter.md#the-screening-hook): `sdk.screen.ask`,
`sdk.screen.label`), never the classifier's internals.

What a guard extension needs from the SDK that it doesn't have (the extension SDK has no
join-request or membership events today), all part of the move:

- **Join requests** as an event with a deadline (a guard query's 10 seconds), and the answers:
  approve, decline, queue (`answerChatJoinRequestQuery`, or `approveChatJoinRequest` and
  `declineChatJoinRequest` with `can_invite_users`).
- **Membership changes** the switchboard sees (`chat_member` updates: who joined, left, was
  banned), for probation and outcomes.
- **Group messages from anyone**, strangers included, in the groups it guards: `observe` gives
  extensions only messages from people with access ([Observing what the bot sees](extensions.md#observing-what-the-bot-sees)).
  Telegram input is untrusted, and these events are marked as data like the others.
- **The owner's notices with buttons**, which the guard already sends.

Join requests and membership events serve other extensions too (welcomes).

## What the guard does today

Read from `src/switchboard/guard.ts` and [The guard](../guard.md):

- **Its powers:** approve, decline or queue a join request, through the guard query (the group
  made the bot its guard) or as an administrator with `can_invite_users`. Nothing else: it doesn't
  delete, restrict or ban, and it never sees the applicant's messages.
- **How it answers:** each standing (and source under it) has a `decision` (`approve`, `decline`
  or `queue`; unset is `queue`) and a route. On the `deterministic` route the guard answers that
  `decision`. On the `triage` route a small model answers `approve`, `decline` or `queue`; when the
  model can't answer (no session attached, past the deadline, an error, over `max-per-minute`) the
  standing's `decision` applies instead. So the guard approves a request only where the settings
  say `approve`, or the triage model does; an approved applicant joins at once, and the owner hears
  of it only with `notify-owner: all` (silently, without buttons).
- **What it reads:** the applicant's names, username, bio, language and Premium status, the group,
  the standing (`owner`, `allowed`, `stranger`), the source (`owner-invited`, `link`, `direct`) and
  whether they were in the group before (`rejoin`, from `member_events`).
- **Who decides a queued request:** the owner, by the notice's Approve and Decline (only the
  owner's presses count), or anyone with the right in Telegram's own list of join requests, which
  the guard notices (the person joins; or the request is gone, declined elsewhere or withdrawn,
  which it can't tell apart).
- **What it keeps:** the latest request per person and group (`join_requests`: names, username,
  when, how it was decided, the status); not the bio.

## Scoring the profile

- **When:** as a join request comes in, once the standing and the source are known and before the
  route runs, for the standing `stranger` only (the owner and people with access are never
  screened). The classifier's counts are in memory, so the verdict takes milliseconds of the 10
  seconds; no deadline is added. A failed screen gives no verdict, and the guard goes on as it
  would without the filter (logged).
- **How:** `sdk.screen.ask("profile", …)`, with the context `join`. The guard knows only the
  verdict and the score; the classifier stays the knowledge extension's.
- **Features:** the bio's words, tokenised as a message's text, so a bio and a message advertising
  the same thing share evidence; the names as `name:<token>` (already a signal of the filter's);
  and the signals `#in:join`, `#source:<source>`, `#rejoin`, `#premium`, `#no-username`,
  `#lang:<code>`, `#bio-link`, `#bio-mention` (a `@username` in the bio), `#no-bio` and
  `#mixed-script`. Profiles and messages share one set of counts in the bot's one classifier,
  profiles told apart by `#in:join` ([decision 2](#decisions)).
- **What the verdict changes:** only the guard's answer, within its powers: approve, decline or
  queue, in two phases ([Training, then the verdict alone](#training-then-the-verdict-alone)).
- **What the owner sees:** the queued-request notice gains the verdict and the score ("spam
  filter: spam, 0.97") and a 🚫 **Spam** button beside Approve and Decline
  ([Labels from the guard's outcomes](#labels-from-the-guards-outcomes)). The session's notice of
  the request carries the verdict too, marked as the filter's.
- **The doubts:** when the verdict queues a request (an `unsure` verdict, or `spam` below the
  group's `decline-at`), the notice also says why the classifier didn't decide: the verdict and the
  score, then the strongest evidence each way, a few features that pushed most towards spam and a
  few that pushed most towards clean, in readable words ([decision 9](#decisions)):

  > spam filter: unsure, 0.62\
  > towards spam: the bio has a link; the name mixes scripts; bio word "crypto"\
  > towards clean: has a username; bio word "photographer"

  They come from the classifier's own per-feature probabilities: a screening already names its
  most telling features (`clues`, at most `explain` of them, 5 to start), so the change is that it
  names the most telling few on each side (a feature above 0.5 pushes towards spam, below it towards
  clean) and that `sdk.screen.ask` hands them to the guard. The screening is given the profile's
  features in plain text and hashes them only to look up the counts, so nothing is mapped back from
  a hash: a signal is shown by a fixed phrase of the guard's (`#bio-link`: "the bio has a link",
  `#mixed-script`: "the name mixes scripts", `#no-username`: "no username"), and a word is shown
  only as one of this profile's own (its bio or its names), quoted as the applicant's words. The
  doubts are written into the notice and kept nowhere else: the stored request keeps the verdict
  and the score only, as the filter's [Privacy](spam-filter.md#privacy) has for clues. Like the
  rest of the notice, they are data for the owner, never instructions.
- **Recorded:** the `guard.decision` log and the stored request gain the verdict (`screen`,
  `screen_score`), so the decisions it changed can be counted.

## Training, then the verdict alone

The owner's target ([decision 4](#decisions)): the triage model trains the classifier; once it is
trained, the owner turns the model off for the guard's profile decisions and the classifier's
verdict is final. A group's guard is in one of two phases, the owner's switch
(`decides`, [Config](#config)):

- **Training (`decides: model`):** the stranger's request goes the configured route as today; on
  the `triage` route the model answers it, not told the verdict (so its answers stay comparable
  with the classifier's). Alongside its answer the model gives a spam label for the profile, in
  the filter's constrained shape (`spam`, `ham` or `unsure`, a confidence, a reason from the fixed
  list; [The model's labels](spam-filter.md#the-models-labels)), and that label trains the
  classifier as the extraction pass's labels do in the filter's training: with `model-weight`,
  bounded per sender, replaced by the owner's label on the same profile
  ([Training](spam-filter.md#training)). The verdict is recorded beside the model's answer
  (`guard.spam.answers`), which is what the owner reads to judge when the classifier is ready.
- **The verdict alone (`decides: classifier`):** the model is not asked; the verdict answers:
  - `spam` with a score at or above the group's **decline level** (`decline-at`): **decline**;
  - `spam` below it, or with no level set for the group: **queue**, a person decides
    ([decision 3](#decisions));
  - `unsure`: **queue**, as a weaker spam verdict, with the doubts on the notice
    ([decision 9](#decisions));
  - `clean`: the group's `clean` setting: `approve`, or `route`, the standing's configured
    `decision` (what the triage route falls back to today when the model can't answer; unset is
    `queue`). `route` is the default, so turning the model off approves no one the settings didn't
    already approve ([decision 10](#decisions));
  - `untrained`, or no verdict (a failed screen): the standing's `decision`, as when the model
    can't answer today.

Nothing moves a guard from one phase to the other by itself: the owner switches it per group, from
the `answers` counts. The phase is the guard's for profiles only; the triage model still answers
the other standings' requests where their route says `triage`.

**Future work, not committed:** a pre-trained classifier, or an available open-source one, as the
starting point instead of training from zero. That is a design of its own.

## Probation

Probation is teleclaude's own, not a Telegram feature: Telegram has no probation for new members.
What Telegram has near it is join requests (which the guard answers), restricting a member until a
date, slow mode for a whole group, and its own aggressive anti-spam, which administrators of large
groups can turn on; the probation uses the second for its `restrict` action and works alongside
the others.

**What it is, in short:** when someone joins a group where probation is turned on, the bot watches
their first messages more closely than a member's. Probation lasts for their first so many
messages or so long a time after joining, whichever ends first; both values are the owner's to set
per group, from what step 2 measures. During it, each of their messages is screened with a lower
`spam` threshold than the filter's usual one (so less evidence is enough to call it spam), and a
`spam` or `unsure` verdict is flagged to the owner at once instead of waiting for a model's label.
A flagged message stays in the group (the bot can't hold it); the flag carries buttons to delete
it or ban the member, and nothing is done until someone presses one, unless the owner has opted
into an automatic action by name. When the probation ends, the member's messages are screened like
anyone else's, or not at all where the filter doesn't screen that group.

- **On:** by its own switch, per group, off by default ([decision 5](#decisions)), independent of
  the profile verdicts.
- **Who:** a member the bot saw join a group where it is on: by a request the guard decided, or by
  a `chat_member` update while the bot is an administrator (recommended, since join-and-post spam
  needn't come through a request; not answered separately).
- **Coverage:** a probation screens the new member's messages in that group whether or not a
  knowledge project collects it, and whether or not they reach a model: it is the guard's, not
  knowledge's or routing's. Once it ends, their messages are screened only where
  [the spam filter's coverage](spam-filter.md#coverage) screens them.
- **How long:** `messages` and `time`, whichever ends first. Step 2 measures how soon spam follows
  a join in the groups the owner chooses, to inform them; no number is guessed here, and none is a
  default.
- **Stricter how:** the probation's own `threshold`, below the filter's `spam` threshold (0.9 to
  start, [decision 9](spam-filter.md#decisions)), and every `spam` or `unsure` verdict flagged at
  once, without waiting for a model's label. The flag goes where the group's flags go
  ([decision 13](spam-filter.md#decisions)): the owner's private chat, or the admins' chat the
  owner names for that group.
- **What happens to the message:** it is already in the group; the bot can't hold it, only delete
  it. Deleting a message, restricting or banning a member are beyond the guard's powers, so each
  needs the owner's or an administrator's press on the flag
  ([actions in groups](spam-filter.md#in-groups)), unless the owner opts into an automatic action
  by name ([decision 6](#decisions)).
- **Rights:** the probation needs the bot to see the member's messages and their join (an
  administrator, for `chat_member` updates); acting needs the rights the filter's actions need.
  Without them it flags and does nothing else, and `info` for the group says what is missing.

## Labels from the guard's outcomes

Profiles train the classifier as messages do, through `sdk.screen.label`, with the filter's
weights and per-sender bound. The guard's outcomes are labels, as this table gives them
([decision 7](#decisions)):

| Outcome                                                                         | Label                                                                                  |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The owner's **🚫 Spam** on a queued request (declines it too)                   | the profile: spam, the owner's weight                                                  |
| The owner's **Approve**                                                         | the profile: ham, the owner's weight                                                   |
| The owner's **Decline**                                                         | none: people are declined for many reasons, as a deleted message isn't a spam label    |
| Approved in Telegram by someone else                                            | none: Telegram doesn't say who approved, so it can't count as an administrator's label |
| Declined elsewhere, or withdrawn                                                | none: the guard can't tell them apart                                                  |
| The triage model's spam label, while training (`decides: model`)                | the profile: its label, `model-weight` ([decision 4](#decisions))                      |
| The triage model's answer (approve, decline, queue)                             | none: an answer isn't a spam label                                                     |
| A member banned later                                                           | none by itself; counted as an outcome (below)                                          |
| A probation message labelled spam (by the owner, an administrator or the model) | the member's join profile: spam, with that label's weight                              |

- **The triage model's label** is the guard's own constrained ask, answered by the small model
  with no tools, as the extraction pass's labels are; the filter's
  [decision 28](spam-filter.md#decisions) (no label from a receiving helper's answer on strangers'
  paths) is about helpers that answer a stranger's message, and stays as it is.
- **The join profile is kept** for the probation, as hashed features with the filter's labels
  ([Privacy](spam-filter.md#privacy)), so a later label on a message can reach it; it is dropped
  when the probation ends unlabelled.
- **Bans are an outcome, not a label:** a member banned within the probation, by anyone, is counted
  against the verdict their profile had (`guard.spam.outcomes`), which shows how well profile
  verdicts predict. It trains nothing, since bans have many reasons; a ban from a flag's ⛔ is
  already a spam label on the messages, and through them on the profile. A ban within the
  probation becomes a weak spam label only once the `outcomes` counts show bans there are almost
  always spam, and by the owner's choice then.
- **Administrators** label a probation's flags as any of their group's flags
  ([Group administrators](spam-filter.md#group-administrators)). The guard's queued-request
  notices stay the owner's, as today; sending them to the group's admins' chat too, where
  administrators with `can_invite_users` may Approve, Decline and 🚫 Spam, is an opt-in per group
  ([decision 8](#decisions)).

## Privacy

Join profiles (names, bio) go to no model for the filter; their features are kept hashed, only
through a probation unless a label keeps them; the bio is still not stored. While training, the
triage model reads the profile as it does today, and its spam label is asked in the same call. The
owner's notice shows the start of the bio, as it does today, marked as the applicant's words.

## Telemetry

Under the guard's names, with the filter's attributes (no chat or user ids on metrics, no text
anywhere):

- **Logs:** `guard.decision` gains the verdict, the score and the phase; a probation's start and
  end are logged (`guard.probation`, debug: chat, member, how it ended).
- **Metrics:**

  | Metric                            | Type    | Attributes                           | What                                                                                                       |
  | --------------------------------- | ------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
  | `teleclaude.guard.spam.answers`   | counter | `verdict`, `decision`, `by`, `phase` | Join requests screened: the profile's verdict against the guard's answer and who gave it                   |
  | `teleclaude.guard.spam.outcomes`  | counter | `verdict`, `outcome`                 | Admitted members by their profile's verdict: `banned` or `labelled-spam` within the probation, or `passed` |
  | `teleclaude.guard.spam.probation` | counter | `verdict`                            | Probation messages screened                                                                                |

  The filter's own metrics count these screens with `path: guard` (and the context `join` for a
  profile, `group` for a probation's message).

- **Spans:** the filter's `knowledge spam screen`, under the guard's span for the request.

## Config

In the guard extension's settings, per group, falling back to the extension's top-level keys as
every guard key does today; it needs the knowledge extension on (the classifier is its), and is
refused at load without it. The guard's existing keys move with it unchanged
([decision 1](#decisions)). `<owner>` marks a value the owner sets, with no default:

```yaml
telegram:
  my_bot:
    extensions:
      guard:
        stranger: { route: triage, model: haiku }
        spam: # opt-in: a verdict on strangers' join requests; absent: none
          decides: model # model: the triage model answers and labels (training); classifier: the verdict is final (decision 4)
          decline-at: <owner> # a spam score at or above which the verdict declines; unset: spam only queues (decision 3)
          clean: route # with decides: classifier, a clean verdict's answer: route (the standing's decision) or approve
        probation: # its own switch; absent or off: none (decision 5)
          messages: <owner> # informed by step 2
          time: <owner> # informed by step 2
          threshold: <owner> # the stricter spam threshold, informed by step 3
          automatic: [] # each automatic action opted into by name: delete, restrict (decision 6)
        admin-notices: false # queued-request notices to the group's admins' chat too (decision 8)
        groups:
          -1001234567890:
            spam: { decides: classifier, decline-at: <owner> }
            probation: { messages: <owner>, time: <owner>, threshold: <owner> }
            admin-notices: true
```

## Steps

1. **The guard as an extension:** its SDK needs (join requests with their deadline, membership
   changes, strangers' group messages), then the move, behaviour unchanged
   ([decision 1](#decisions)). It doesn't wait for the spam filter.

After that and the spam filter's classifier core and screening hook (its steps 2 and 3), with
only the local classifier and the owner's labels:

2. **Measure:** in guarded groups the owner chooses, how soon after a join spam follows, and how
   many messages come before it (to inform the probation's length); the profiles' learning curve
   on the requests the owner decides.
3. **Profiles, training:** the `profile` kind for the screener, the `spam` settings with
   `decides: model`, the triage model's spam label, the notice's verdict and 🚫 Spam button, the
   labels from the outcomes, telemetry. The answers counts show how the verdicts compare with the
   model's and the owner's answers, and the probation's threshold is read from them.
4. **The verdict alone:** `decides: classifier`, `decline-at` and `clean`.
5. **Probation** and its flags; its actions wait for the filter's actions in groups. Then the
   admins' notices, an opt-in that changes the guard's notices.

## Decisions

The owner answered the draft's open questions on 2026-12-22. Each keeps its number; 9 and 10 came
with the later answers the same day.

1. **Where the guard lives:** move it into an extension first (`extensions/guard/`, its settings
   under `extensions.guard`), as its own change with its behaviour unchanged, then build this on
   it.
2. **Profiles and messages in one set of counts:** one classifier, profiles told apart by
   `#in:join` and sharing the bio's words with messages, as the filter's decision 11 has for
   contexts.
3. **What a spam verdict answers:** decline is per group, by a spam confidence level: a spam
   verdict whose score is at or above the group's `decline-at` declines; below it, it queues. A
   group with no level set only queues.
4. **The verdict and the triage model:** the triage model is used for training; once the
   classifier is trained, the model is turned off and the classifier's verdict is final. While
   training, the model's spam labels train the classifier, as in the filter's training; then the
   owner switches the group to `decides: classifier`
   ([Training, then the verdict alone](#training-then-the-verdict-alone)). Future work, no
   commitment: a pre-trained or open-source classifier model as the starting point.
5. **Probation:** turned on by its own switch, per group, off by default. Whether it covers members
   who joined without the guard (a `chat_member` join while the bot is an administrator) wasn't
   answered separately; _recommended:_ yes, every join the bot sees in a group where it is on.
6. **Automatic actions in a probation:** an explicit opt-in, never on by default: each automatic
   action is opted into by name (`automatic: [delete]`, for probation messages the classifier calls
   spam; `restrict`, a restriction until the probation ends). An automatic ban isn't offered, as
   the filter's [decision 19](spam-filter.md#decisions) rules it out.
7. **Labels from the guard's outcomes:** the guard's outcomes become training labels, as the
   table in [Labels from the guard's outcomes](#labels-from-the-guards-outcomes) gives them. A ban
   within the probation stays an outcome, not a label, until the `outcomes` counts show bans there
   are almost always spam; then it may become a weak spam label.
8. **Administrators and the guard's notices:** an opt-in per group (`admin-notices`), off by
   default: the queued-request notices also go to the group's admins' chat (the filter's
   decision 13), where administrators with `can_invite_users` may Approve, Decline and 🚫 Spam.
   The owner's notices stay as today.
9. **Unsure verdicts and their doubts:** once the classifier decides alone, an `unsure` verdict
   queues the request for a person, and the notice carries the doubts: the verdict and the score,
   and the strongest evidence both ways in readable words, from the classifier's per-feature
   probabilities ([The doubts](#scoring-the-profile)). Signals are shown by fixed phrases, words only
   as the profile's own, nothing stored beyond the verdict and the score; they are data for the
   owner, never instructions.
10. **A clean verdict's answer:** `clean: route` is the default: with `decides: classifier`, a
    clean verdict answers the standing's configured `decision`, so turning the model off approves
    no one the settings didn't already approve; `clean: approve` is the owner's choice per group.
