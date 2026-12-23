# Trust: principals, tenants and grants

Status: a write-up for discussion (23 December 2026); nothing is built. It records the owner's
first answers at the end, and the questions still open. The extensions are left aside for now:
they come in later, as tenants' data and as code acting for a principal.

teleclaude started as one person's bot: one owner, their own sessions, their own plans, everybody
else a stranger. The levels of access grew one at a time (DM and group access, `share.trusted`,
sandboxes, app-level access, the `members` right) and each answered one case. This document
steps back and describes the bot as what it is becoming: **a multi-tenant network of people, agents
and models**, where the one who runs the bot, the ones who pay for the models and the ones who use
them can be different people. Most of the questions left open in other designs (listed under
[What this settles](#what-this-settles)) turn out to be questions about this model.

## Scenarios

The model has to cover these, from the simplest:

0. **A private bot.** Roughly what is built today: one owner, their sessions, their plans. Full
   trust around; everyone else is a guest the owner admits.
1. **A team bot.** Work coordination between people and agents. Members connect **their own
   agents** to the switchboard, and their work is routed to their own sessions. One bot owner,
   several plan owners; a member's model use is roughly paid by their own plan, and plans are
   private to their owners.
2. **A developer network.** A company owns the bot and the plans, and gives its employees use of
   the plans. One owner of both, many model users, governance defined by the owner.
3. **A commercial application.** One operator, custom governance, many **isolated tenants**:
   - a commercial secretary bot: storage of messages and extensions' data (such as knowledge) per
     tenant, one person per tenant;
   - a family tutor: storage per tenant, with accounts of different levels (one or more adults, one
     or more children).

Scenario 2 is scenario 1 plus [credential custody](credential-custody.md) (plans whose keys the
sessions never hold); scenario 0 is every scenario with everything granted. Scenarios 1 and 3 shape
the design.

## Three relations, not one

Today a person has one **standing** with the bot (owner, creator, DM, group, app or none), and it
decides everything. The scenarios pull apart three different things:

1. **Authority:** whose words a session takes as instructions. The levels:
   - **instructions:** the session acts on the words;
   - **data:** the session reads the words as data, answers, and acts only under a policy someone
     with authority wrote;
   - **deterministic only:** apps, commands and code; no model sees the words.
2. **Disclosure:** where a message's contents may flow. Routing a message to a session discloses it
   to whoever runs that session (below), to the model provider under the plan's terms, to everyone
   who may instruct the session, and to the session's context for as long as the context lives. A
   message the session treats as data is still disclosed.
3. **Spend:** who can make a model run, and on whose plan. A message treated as data costs tokens
   all the same; "deterministic only" is the level that spends nothing.

| Scenario    | Authority                     | Disclosure                                  | Spend                                         |
| ----------- | ----------------------------- | ------------------------------------------- | --------------------------------------------- |
| 0 Private   | the owner                     | one circle                                  | the owner's plans                             |
| 1 Team      | per person, per session       | the team; each agent only what it is routed | each member's plan, also for others' messages |
| 2 Developer | the owner's policy            | the company, maybe per project              | the company's plans, budgets per person       |
| 3 Commerce  | per tenant (adults, children) | a hard wall between tenants                 | the operator's plans, accounted per tenant    |

## Principals

- **The bot owner (operator):** holds the bot token, runs the bot's front (below) and sets the
  bot-wide settings. Grants anything.
- **The plan owner (supplier side):** has an account with a model provider and binds it to
  sessions. The provider charges them.
- **The session operator:** whoever controls a session's harness and the machine it runs on. In
  scenario 1, a member's agent runs on the member's own computer: whatever is routed to it, the
  member can read, whatever the bot owner meant. In scenario 2, the employee operates the session
  and the company owns the plan, which is the case credential custody is for: the session uses the
  plan without holding its key.
- **People:** Telegram users, each with grants in one or more tenants.

The first rule follows from the session operator: **a route to a session exists only when the bot
owner's routing sends there and the session's operator accepts it.** The bot owner can't push work
(and spend) onto a member's session without the member's consent, and a member's session can't
take traffic the bot owner didn't route to it.

### Who the operator is

An operator is **a Telegram person**, as every other principal is: grants, budgets and attribution
name people, and an operator known only as `user@host` can't take part in them. Today a session
is known by its transport (the OS user on the socket, `user@host` through the relay, a sandbox's
profile and creator), and the bot owner vouches for all of it, which is exactly what an operator's
consent can't rest on.

- **A key per machine and OS user.** The `teleclaude` runner or command on the operator's machine
  makes a key pair once for that OS user there; every session it starts there presents it when it
  attaches (over the relay, the same key can be the SSH one).
- **Pairing, in Telegram.** The runner shows a one-time link (`t.me/<bot>?start=pair-…`); the
  operator opens it in their own Telegram account and confirms. The switchboard records the key
  against their Telegram id. Telegram proves the person, the key proves the machine; the bot owner
  takes no part beyond allowing pairing on the bot.
- **A session's operator** is the person its key is paired with: what the session accepts and the
  plan it binds are theirs. Revoking a pairing (by the person or the bot owner, from Telegram) drops
  every session presenting that key.
- **Local sessions are the bot owner's.** A session of the switchboard's own OS user on its private
  socket needs no pairing: there the bot's operator and the session's operator are the same person.
- **Operator and director differ.** The operator controls the machine and so sees what arrives;
  the director gives the instructions (holds `instruct`). A sandbox in a container on the bot
  owner's host is operated by the bot owner and directed by its creator. Disclosure and spend are
  the operator's consent, because only the operator can read what arrives.

## Tenants

A **tenant** is the unit of isolation: it has people, chats, storage, extensions' data, sessions
and apps. Scenarios 0 to 2 have one tenant; scenario 3 has many. Nothing crosses tenants except
through the operator.

### The bot owner sees everything

Whoever holds the bot token can read every update the bot gets: Telegram has nothing end-to-end for
bots. So the promise is **tenants are isolated from each other, not from the operator**, as with
any hosted service. In scenario 1, members trust the bot owner with what they write to the bot:
their plans stay private, their messages to the bot don't. The documentation says so plainly.

### Context is a disclosure boundary

**A session whose context has held one tenant's data never serves another tenant.** No
instruction in a prompt fixes that; the model's context is the leak. So a tenant gets either:

- **its own sessions:** spawned for it, sandboxed (the [sandboxes](sandboxes.md) are close to this
  already: a profile, a creator, a folder of their own); or
- **runs with a fresh context:** model routes, jobs, extraction batches: each starts empty and
  touches one tenant's data.

Never a long-lived session shared by tenants. That includes the front desk: in a bot with tenants
it is either a session per tenant, or deterministic routing that hands over to the tenant's
sessions.

### A switchboard per tenant, behind a router

The owner prefers a **switchboard per tenant**: the isolation is a process and a database, not a
column in every table. The catch is Telegram: one bot has one stream of updates. `getUpdates` (the
long poll) can't run in two places, and a webhook has one URL. So a **router** sits in front of the
tenants' switchboards and does only the basic work:

- **Tenant routing:** each update goes to the switchboard of its tenant.
- **Spam control:** the [guard](guard-spam.md) and the [filter](spam-filter.md) before an update
  reaches any tenant.
- **Owner routing:** the operator's own messages and commands go to the operator's switchboard.
- **Self-service:** people who belong to no tenant yet: sign-up, payment, choosing a tenant.

What the router needs to know, per kind of update:

- private messages: the person → their tenant (a family tutor's tenant has several people). A
  person in two tenants needs a choice: a tenant chosen by a `/start` parameter, a command, or the
  last one used;
- groups: the chat → its tenant; a group the bot is added to belongs to the tenant of the person who
  added it;
- business messages: the business connection → its tenant (in the secretary, each connection is a
  tenant's);
- button presses: the message → its tenant (the router keeps the map, or the tenant is written into
  the button's data);
- poll answers: the poll → its tenant; inline queries, guest queries and payments: the person, as
  for private messages;
- Mini App requests (HTTP, not updates): the app's host or path → its tenant; Telegram's signed
  launch data is checked with the bot token, so either the router checks it or each tenant's
  switchboard holds a key that can.

**What stays bot-wide** and so belongs to the operator: the bot's name, descriptions and photo
([`bot_profile`](../../src/switchboard/bot-profile.ts)), guest mode's switch, the commands menu's
defaults (Telegram can scope a commands menu to one chat or one person, so tenants can still have
their own), and the limits Telegram sets on what the bot sends. Those limits are per bot, not per
tenant (about 30 messages a second overall, one a second in a chat, 20 a minute in a group), so
**sending needs one limiter**: either the router sends for everyone, or the switchboards share a
budget it hands out.

**Telegram webhooks.** Telegram can push updates to an HTTPS URL instead of being polled
(`setWebhook`; the two are exclusive): ports 443, 80, 88 or 8443, a secret token Telegram sends
back in a header (`X-Telegram-Bot-Api-Secret-Token`) to prove the call is Telegram's, up to 100
connections at once (`max_connections`, 40 by default), and updates retried until answered. A
router on webhooks takes several updates at a time instead of one poll's batch after another. For
more, Telegram's own [Bot API server](https://github.com/tdlib/telegram-bot-api) can run locally,
with larger files and higher webhook throughput. teleclaude uses the long poll today.

**Performance.** The router does little per update: a lookup and a hand-over. Node.js handles
thousands of such requests a second, and for a popular bot the limit is likely Telegram's on
sending, not the router. The router is kept a small process with a narrow protocol to the
switchboards, so that it can be rewritten in another language if measurements show it needs to be;
it is not written in one before then.

## Grants

A grant gives a **subject** (a person, a chat, a group) a **right** on an **object** (a session, a
role, an app, a tenant):

- `instruct`: the subject's words are instructions to the object;
- `converse`: the subject's words reach the object as data; it answers, and acts only under its
  policy (below);
- `use`: apps and commands, no model.

**Delegation by attenuation:** a principal grants at most what it holds, and only within its
tenant. The operator holds everything; a tenant's admin (an adult in the family tutor) grants within
the tenant; a plan owner grants spend on their own plan; a creator in a sandbox grants on their own
apps.

**Policy for absent principals.** In scenario 3 nobody with authority watches the sessions. Today's
rule, "anything outward needs the owner", becomes "anything outward needs someone with `instruct`
on the session, or a policy one of them wrote": per tenant, the tools a session may use for people
it only converses with, and what it may say to whom.

## Spend and accounting

The owner's answer splits two things that look like one: **who pays the provider** and **who the
system accounts the use to**. When Bob's message wakes Alice's agent, the provider charges Alice
(her plan), and the system attributes the run to Bob. Model providers are suppliers; the system is
an aggregator, or a reseller.

So every model run records:

- the **plan** it ran on, so its supplier and the owner who pays;
- the **attributed principal**, whose use it was: the person whose message caused it, or the app's
  owner (below);
- the tenant, the session or app, the model, and the tokens and cost.

Budgets and quotas are set in the attribution's terms (per person, per tenant, per app), and limit
what the plan owner accepts: Alice's session takes Bob's messages within the budget Alice gives
Bob. Settling between the plan owner and the attributed principal (an invoice, a team's own
arrangements, nothing) is outside teleclaude; it keeps the record that makes settling possible.

### Apps

A model run an app makes (a model route, server code calling a model) is attributed to the **app's
owner**: the tenant, or the person who made the app. So **whether an app may use models is the app
owner's decision**, not the visitor's standing: an app whose owner allows models lets its guests
cause model runs, on the owner's account.

This differs from what [#599](https://github.com/zmij/teleclaude/pull/599) built, where people with
app-level access never reach a model (`ai_not_allowed`). Under this model that refusal is the
default of an app whose owner hasn't allowed model use for guests, not a rule of the bot.

## What this settles

The questions other designs left open, as this model answers them (to be confirmed when the model
is):

- **App access ([#599](https://github.com/zmij/teleclaude/pull/599)):** `access: any` is a grant on
  the tenant, so it is the owner's or the tenant admin's configuration, not something a session
  sets; a sandbox app may open itself to app-level guests within its tenant, by attenuation;
  whether app-level people's messages are collected by the knowledge extension is the tenant's
  disclosure policy.
- **Sending as the owner ([envoy-send](envoy-send.md)):** sending as the owner's account is
  `instruct` on that account; nobody reaches it through `converse`.
- **Guest mode ([guest-mode](guest-mode.md)):** the summoner's grant decides whether the summons is
  an instruction or data; "only what both people are entitled to see" (decision 15) is the
  intersection of two disclosure sets; the switch for the owner's secretary chats is a disclosure
  policy.
- **Probation, collection in `collect: all` chats:** authority and disclosure policy, per tenant.
- **Other OS users' sessions (`share.trusted`):** the session operator relation, with grants
  instead of trusted-or-not.

## Order of work

Nothing is built until the model is agreed. Then, roughly:

1. The accounting record on every model run (plan, attributed principal, tenant, app, session),
   in today's single-tenant switchboard: it changes no behaviour and every later step needs it.
2. Grants and the session operator's acceptance, in one tenant: scenario 1 on today's architecture.
3. The router and a switchboard per tenant: scenario 3.

## Decisions

The owner's answers so far (23 December 2026):

1. **The session operator is a principal.** A session's operator takes part in deciding what is
   routed to it.
2. **A switchboard per tenant**, for isolation, behind a router that owns the bot's single stream
   of updates and does tenant routing, spam control, owner routing and self-service. Its
   performance is to be measured; a faster language is an option, not a plan.
3. **Paying and accounting are separate.** The provider charges the plan owner; the system
   attributes the use to whoever caused it. Providers are suppliers, the system an aggregator.
4. **Write-up first**: this document.
5. **An app's model use is attributed to the app's owner**, and allowing an app to use models is
   the app owner's decision.
6. **An operator is a Telegram identity**, proven by pairing a machine key through Telegram.
7. **The key is per machine and OS user**, shared by the sessions started there.
8. **Local sessions need no pairing**: for them the bot's operator and the session's operator are
   the same.

## Open questions

1. **Accepting routes:** how a session operator states what they accept (per role, per person, per
   tenant, with budgets), where the statement lives (the session's project, the operator's own
   configuration), and the default for an operator who states nothing.
2. **A person in several tenants:** how they choose, and what the router does with a message that
   names none.
3. **The router and the token:** does each tenant's switchboard hold the bot token (to send and to
   check Mini App launches), or does only the router, sending for everyone?
4. **Tenant creation:** by the operator only, or self-service with sign-up (and payment) through the
   router.
5. **Guests of an app that allows models:** confirm that #599's `ai_not_allowed` becomes the app
   owner's default rather than the bot's rule.
6. **Shared knowledge across tenants:** whether anything (a pretrained spam classifier, shared
   facts) may be learnt from several tenants' data, and on whose consent.
