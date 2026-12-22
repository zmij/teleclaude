# The guard and the spam filter: design

Status: a draft; every choice that is policy is an [open question](#open-questions) with a
recommendation, none settled. It follows the owner's words (2026-12-22): "In a group the spam
filter can also be used for the guardian mode", and "The guard mode goes to a separate design as
it is an extension functionality." It depends on [the spam filter](spam-filter.md): its
classifier, its [screening hook](spam-filter.md#the-screening-hook) and its other kinds of input,
its [training](spam-filter.md#training), [flags](spam-filter.md#the-flag),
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

So this design is written for a **guard extension**: the guard's use of the filter is code of the
guard's, asking the knowledge extension's screener through the SDK
([Other kinds of input](spam-filter.md#the-screening-hook): `sdk.screen.ask`,
`sdk.screen.label`), never the classifier's internals. Whether the guard moves into an extension
before this is built, or this is built against the guard where it is, is
[open question 1](#open-questions).

What a guard extension needs from the SDK that it doesn't have (the extension SDK has no
join-request or membership events today):

- **Join requests** as an event with a deadline (a guard query's 10 seconds), and the answers:
  approve, decline, queue (`answerChatJoinRequestQuery`, or `approveChatJoinRequest` and
  `declineChatJoinRequest` with `can_invite_users`).
- **Membership changes** the switchboard sees (`chat_member` updates: who joined, left, was
  banned), for probation and outcomes.
- **Group messages from anyone**, strangers included, in the groups it guards: `observe` gives
  extensions only messages from people with access ([Observing what the bot sees](extensions.md#observing-what-the-bot-sees)).
  Telegram input is untrusted, and these events are marked as data like the others.
- **The owner's notices with buttons**, which the guard already sends.

## What the guard does today

Read from `src/switchboard/guard.ts` and [The guard](../guard.md):

- **Its powers:** approve, decline or queue a join request, through the guard query (the group
  made the bot its guard) or as an administrator with `can_invite_users`. Nothing else: it doesn't
  delete, restrict or ban, and it never sees the applicant's messages.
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
  `#mixed-script`. Whether profiles and messages share one set of counts is
  [open question 2](#open-questions).
- **What the verdict changes:** only the guard's answer, within its powers: approve, decline or
  queue. Which answer `spam` gets, and whether it decides before the triage model or only informs
  it, are [open questions 3 and 4](#open-questions). Recommended: `spam` queues for a person
  without asking the model; `unsure` goes the configured route; `clean` and `untrained` change
  nothing.
- **What the owner sees:** the queued-request notice gains the verdict and the score ("spam
  filter: spam, 0.97") and a 🚫 **Spam** button beside Approve and Decline
  ([Labels from the guard's outcomes](#labels-from-the-guards-outcomes)). The session's notice of
  the request carries the verdict too, marked as the filter's.
- **Recorded:** the `guard.decision` log and the stored request gain the verdict (`screen`,
  `screen_score`), so the decisions it changed can be counted.

## Probation

A member the bot saw join (by a request the guard decided, or by a `chat_member` update while the
bot is an administrator) is **on probation** in that group for a while: their first messages are
screened more strictly than a member's.

- **Coverage:** a probation screens the new member's messages in a guarded group whether or not a
  knowledge project collects it, and whether or not they reach a model: it is the guard's, not
  knowledge's or routing's ([open question 5](#open-questions)). Once it ends, their messages are
  screened only where [the spam filter's coverage](spam-filter.md#coverage) screens them.
- **How long:** a number of messages and a time, whichever ends first; both measured in step 1
  from how soon spam follows a join in the groups the owner chooses. No number is guessed here.
- **Stricter how:** a lower `spam` threshold, and every `spam` or `unsure` verdict flagged at once,
  without waiting for a model's label. The flag goes where the group's flags go
  ([decision 13](spam-filter.md#decisions)), to the owner and the group's administrators.
- **What happens to the message:** it is already in the group; the bot can't hold it, only delete
  it. Deleting a message, restricting or banning a member are beyond the guard's powers, so each
  needs the owner's or an administrator's press on the flag
  ([actions in groups](spam-filter.md#in-groups)), unless the owner turns an automatic action on
  ([open question 6](#open-questions)).
- **Rights:** the probation needs the bot to see the member's messages and their join (an
  administrator, for `chat_member` updates); acting needs the rights the filter's actions need.
  Without them it flags and does nothing else, and `info` for the group says what is missing.

## Labels from the guard's outcomes

Profiles train the classifier as messages do, through `sdk.screen.label`, with the filter's
weights and per-sender bound. What each outcome is worth as a label is
[open question 7](#open-questions); recommended:

| Outcome                                                                         | Label                                                                                  |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The owner's **🚫 Spam** on a queued request (declines it too)                   | the profile: spam, the owner's weight                                                  |
| The owner's **Approve**                                                         | the profile: ham, the owner's weight                                                   |
| The owner's **Decline**                                                         | none: people are declined for many reasons, as a deleted message isn't a spam label    |
| Approved in Telegram by someone else                                            | none: Telegram doesn't say who approved, so it can't count as an administrator's label |
| Declined elsewhere, or withdrawn                                                | none: the guard can't tell them apart                                                  |
| The triage model's answer                                                       | none, as on every receiving helper's path ([decision 28](spam-filter.md#decisions))    |
| A member banned later                                                           | none by itself; counted as an outcome (below)                                          |
| A probation message labelled spam (by the owner, an administrator or the model) | the member's join profile: spam, with that label's weight                              |

- **The join profile is kept** for the probation, as hashed features with the filter's labels
  ([Privacy](spam-filter.md#privacy)), so a later label on a message can reach it; it is dropped
  when the probation ends unlabelled.
- **Bans are an outcome, not a label:** a member banned within the probation, by anyone, is counted
  against the verdict their profile had (`guard.spam.outcomes`), which shows how well profile
  verdicts predict. It trains nothing, since bans have many reasons; a ban from a flag's ⛔ is
  already a spam label on the messages, and through them on the profile.
- **Administrators** label a probation's flags as any of their group's flags
  ([Group administrators](spam-filter.md#group-administrators)); the guard's queued-request notices
  stay the owner's, as today, unless the owner extends them ([open question 8](#open-questions)).

## Privacy

Join profiles (names, bio) go to no model for the filter; their features are kept hashed, only
through a probation unless a label keeps them; the bio is still not stored. The owner's notice
shows the start of the bio, as it does today, marked as the applicant's words.

## Telemetry

Under the guard's names, with the filter's attributes (no chat or user ids on metrics, no text
anywhere):

- **Logs:** `guard.decision` gains the verdict and the score; a probation's start and end are
  logged (`guard.probation`, debug: chat, member, how it ended).
- **Metrics:**

  | Metric                            | Type    | Attributes                  | What                                                                                                       |
  | --------------------------------- | ------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
  | `teleclaude.guard.spam.answers`   | counter | `verdict`, `decision`, `by` | Join requests screened: the profile's verdict against the guard's answer and who gave it                   |
  | `teleclaude.guard.spam.outcomes`  | counter | `verdict`, `outcome`        | Admitted members by their profile's verdict: `banned` or `labelled-spam` within the probation, or `passed` |
  | `teleclaude.guard.spam.probation` | counter | `verdict`                   | Probation messages screened                                                                                |

  The filter's own metrics count these screens with `path: guard` (and the context `join` for a
  profile, `group` for a probation's message).

- **Spans:** the filter's `knowledge spam screen`, under the guard's span for the request.

## Config

In the guard's settings, per group, falling back to the top-level keys as every guard key does;
it needs the knowledge extension on (the classifier is its), and is refused at load without it.
Where the guard's settings live is [open question 1](#open-questions); shown as they are today:

```yaml
telegram:
  my_bot:
    guard:
      stranger: { route: triage, model: haiku }
      spam: # opt-in: a verdict on strangers' join requests; absent: none
        spam: queue # what a spam verdict answers: queue (recommended) or decline (question 3)
        before-model: true # spam decides without the triage model; false: the model reads the verdict (question 4)
        probation: # absent: none (question 5)
          messages: <measured> # step 1
          time: <measured> # step 1
          threshold: <measured> # the stricter spam threshold, step 2
          automatic: [] # nothing without a press; delete only on the owner's word (question 6)
      groups:
        -1001234567890:
          spam: { probation: false } # this group: profiles only
```

## Steps

After the spam filter's classifier core and screening hook (its steps 2 and 3), with only the
local classifier and the owner's labels:

1. **Measure:** in guarded groups the owner chooses, how soon after a join spam follows, and how
   many messages come before it (the probation's length); the profiles' learning curve on the
   requests the owner decides.
2. **The guard as an extension,** if [open question 1](#open-questions) says so: its SDK needs
   (join requests with their deadline, membership changes, strangers' group messages), then the
   move, behaviour unchanged.
3. **Profiles:** the `profile` kind for the screener, the `guard.spam` settings, the answer to a
   spam verdict, the notice's verdict and 🚫 Spam button, the labels from the outcomes, telemetry.
4. **Probation** and its flags; its actions wait for the filter's actions in groups.

## Open questions

For the owner to answer; each has a recommendation, none is settled.

1. **Where the guard lives:** move it into an extension (`extensions/guard/`, its settings under
   `extensions.guard`) before this is built, or build this against the guard in the core and move
   both later. _Recommended:_ move it first, as its own change with its behaviour unchanged, since
   the owner counts it as extension functionality and the SDK gains join requests and membership
   events that other extensions (welcomes) can use too.
2. **Profiles and messages in one set of counts:** one classifier, profiles told apart by
   `#in:join` and sharing the bio's words with messages; or profiles in counts of their own.
   _Recommended:_ one, as the filter's decision 11 has for contexts; measured, and split only if
   profiles skew messages' verdicts.
3. **What a spam verdict answers:** `queue` (a person decides; with a guard query, "leave it to
   the other administrators"), or `decline`, which is within the guard's powers but turns a
   stranger away on the classifier's word. _Recommended:_ `queue`, with `decline` the owner's
   choice per group once the `answers` counts show the verdicts agree with the owner's.
4. **The verdict and the triage model:** `spam` answers without asking the model (cheaper, and the
   profile written to steer the model never reaches it), or the model reads the verdict and the
   score as data and decides. _Recommended:_ `spam` answers without the model; `unsure`, `clean`
   and `untrained` go the configured route, the model not told the verdict (so its answers stay
   comparable with the filter's).
5. **Probation:** on with the guard's `spam:`, off, or a separate switch; and whether it covers
   members who joined without the guard (a `chat_member` join while the bot is an administrator).
   _Recommended:_ a separate switch, off until the owner turns it on, covering every join the bot
   sees in a guarded group, since join-and-post spam needn't come through a request.
6. **Automatic actions in a probation:** none (every delete, restrict or ban needs a press), or an
   automatic delete of a probation message on the classifier's spam, or a restriction on admission
   until the probation ends. _Recommended:_ none; on the owner's word, `automatic: [delete]` for
   probation messages where the classifier says spam (the filter's decision 19 allows it elsewhere
   only where the model agrees too; a newcomer's first messages are the riskiest and the cheapest
   to lose); never an automatic ban or restriction.
7. **Labels from the guard's outcomes:** as the table in
   [Labels from the guard's outcomes](#labels-from-the-guards-outcomes). _Recommended:_ that
   table; a ban within the probation becomes a weak spam label only if the `outcomes` counts show
   bans there are almost always spam.
8. **Administrators and the guard's notices:** the queued-request notices stay the owner's (as the
   guard has them), or go to the group's admins' chat too (the filter's decision 13), where
   administrators with `can_invite_users` may Approve, Decline and 🚫 Spam. _Recommended:_ the
   owner's only for now; administrators already decide requests in Telegram's own list, and
   extending the notices changes the guard itself, better done as its own change.
