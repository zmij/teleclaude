# Trust: principals, tenants and grants

Status: designed, nothing built; the owner's decisions are recorded at the end (23 and 24
December 2026), with one question left open. The extensions are left aside for now:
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

Scenario 2 is one plan owner with many directors (below); scenario 0 is every scenario with everything granted. Scenarios 1 and 3 shape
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
   who may direct the session, and to the session's context for as long as the context lives. A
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
  bot-wide settings. Grants anything on the bot. They are the principal only for what is theirs:
  the bot, the router, the bot's settings.
- **The plan owner:** has an account with a model provider, and the plan is in some
  [custodian](credential-custody.md)'s custody. The provider charges them. **Ownership is per
  plan**: one custodian may hold plans of several owners, and none of them need be the bot owner.
- **People:** Telegram users, each with grants in one or more tenants. A person who gives a session
  instructions without running it (a sandbox's creator, a company's employee) is a **director**:
  they hold a grant on the session, not the session itself.

Every principal is **a Telegram identity**: grants, budgets and attribution name people, and a
principal known only as `user@host` can't take part in them. Machines are authenticated, not
principals.

### A session's principal

- **A headless session** (a runner's) runs on a plan; its principal is **the plan's owner**. The
  session's incoming permissions (below) are theirs, so whoever pays decides who may cause spend.
- **An interactive session** has no plan of teleclaude's (its harness's own login); its principal
  is the person its key is paired with, recorded in that user's configuration per connected bot.
- **The rule:** a route to a session exists only when the bot owner's routing sends there and the
  session's principal permits it. The bot owner can't push work (and spend) onto someone's plan
  without their consent, and a session can't take traffic the bot owner didn't route to it.

**Incoming permissions** are kept simple: per person, role or tenant, one of

- `direct`: their words are instructions to the session;
- `converse`: their words reach the session as data; it answers within its policy;
- `triage`: a small model answers them, and the session sees only what it escalates.

Delegation is not a permission of its own: it is `direct` or `converse` work the session hands to a
sub-agent.

Capabilities such as images aren't among them: people don't call them; a session or a program uses
them for someone, and the use is attributed to that person.

The company of scenario 2 fits without more: its plans are in its own custody and run on its own
machines, so the company is the plan owner and runs the sessions; its employees get a Telegram
interface to them as directors, as a sandbox's creators do. Even where an employee drives a
session on their own machine, what that session sees is no disclosure beyond what the company
trusts them with.

### Pairing

A person proves they hold a key by pairing it in Telegram; the key proves the machine.

- **Keys belong to a person**, and a person may hold several. A key is made per machine and OS user
  by the `teleclaude` runner or command there; every session started there presents it when it
  attaches (over the relay, the same key can be the SSH one).
- **Pair:** the runner shows a one-time link (`t.me/<bot>?start=pair-…`); the person opens it in
  their own Telegram account and confirms. The switchboard records the key against their Telegram
  id. The bot owner takes no part beyond allowing pairing on the bot.
- **Plans:** a plan's owner is confirmed in Telegram the same way when the plan is added to custody;
  the custodian then vouches which plan a session runs on.
- **Enrol another machine** without pairing it by hand: from an already-paired machine
  (`teleclaude pair add`) or a pairing link, approved with one tap in Telegram.
- **Share:** an owner may put the same key on several machines (a fleet); that is their choice, and
  the switchboard sees the person either way.
- **Rotate:** `teleclaude pair rotate` makes a new key, registers it with the old one, and revokes
  the old one after an overlap (its length to be measured, not guessed).
- **Revoke:** from Telegram, by the person, or by the bot owner for their bot; every session
  presenting the key drops off.
- **Local sessions** of the switchboard's own OS user on its private socket need no pairing when
  the bot owner is also their principal (the plan's owner, or the person at the terminal).

## Tenants

A **tenant** is the unit of isolation: it has people, chats, storage, extensions' data, sessions
and apps. Scenarios 0 to 2 have one tenant; scenario 3 has many. Nothing crosses tenants except
through the operator.

Tenancy comes in two kinds, and a bot is one or the other (a bot that is at once a secretary and a
tutor is an odd design, not a case to build for):

- **Personal tenancy:** a tenant is one person: the commercial secretary (one-to-one chats and the
  person's business connection), whether it acts as a secretary or not. A person has exactly one
  tenant on such a bot, so their messages are never ambiguous.
- **Group tenancy:** a tenant is a group of people (a family, a team, a class), reached in groups
  and in each member's private chat with the bot. A person may belong to several such tenants.
  **They get a topic per tenant** in their private chat with the bot, and the topic decides which
  tenant a private message is for.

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
- **Owner routing:** the operator's own messages and commands go to the **administration
  tenant**.
- **Self-service:** people who belong to no tenant yet go to the **self-service tenant**: sign-up,
  payment, choosing a tenant.

Both are tenants like the others, each with its own switchboard, so the router stays a dispatcher
and nothing more. They differ only in what their keys allow (below).

What the router needs to know, per kind of update:

- private messages: the person → their tenant under personal tenancy; under group tenancy, the
  topic of the private chat it was written in (a topic per tenant the person belongs to);
- groups: the chat → its tenant; a group the bot is added to belongs to the tenant of the person who
  added it;
- business messages: the business connection → its tenant (in the secretary, each connection is a
  tenant's);
- button presses: the message → its tenant (the router keeps the map, or the tenant is written into
  the button's data);
- poll answers: the poll → its tenant; inline queries, guest queries and payments: the person, as
  for private messages;
- Mini App requests (HTTP, not updates): the app's host or path → its tenant; Telegram's signed
  launch data is checked by the router (below).

**What stays bot-wide** and so belongs to the operator: the bot's name, descriptions and photo
([`bot_profile`](../../src/switchboard/bot-profile.ts)), guest mode's switch, the commands menu's
defaults (Telegram can scope a commands menu to one chat or one person, so tenants can still have
their own), and the limits Telegram sets on what the bot sends. Those limits are per bot, not per
tenant (about 30 messages a second overall, one a second in a chat, 20 a minute in a group), so
**sending needs one limiter**, and the router is where it lives (below).

### The router and the token

Only the router holds the bot token (decided). The shape:

- **A switchboard takes its updates from one of two sources:** Telegram itself (the long poll, or a
  webhook of its own) when it is the bot's only switchboard, as today; or **the router**, which
  pushes updates to it as webhooks. It is the same switchboard either way.
- **The router issues each tenant an API key.** The keys make its dispatch table: which tenant's
  switchboard each key belongs to, and where its hook is. The router takes Telegram's updates (by
  its own webhook or poll), finds the tenant, and forwards them to that switchboard's hook, signed
  with the tenant's key so the switchboard knows they are the router's.
- **Outgoing calls go through the router**, with the tenant's key. The router checks each call is
  within the tenant (its own chats and people; no bot-wide methods such as the profile, the
  default commands menu, the webhook or the poll, except for the administration tenant), applies the bot's one send limiter, and makes
  the call with the real token. File downloads and uploads go the same way.

To make that cheap (decided), the router speaks **the Bot API's own shape**, with the tenant's key
in place of the token (`https://<router>/bot<key>/sendMessage`, `/file/bot<key>/…`). A switchboard
then needs only another API root and its key, not a second Telegram adapter. Mini App launch data,
signed by Telegram with the real token, is checked by the router and passed on **signed again with
the tenant's key**, so the switchboard's existing check works with the key as if it were the token;
the webhook's secret header likewise.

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

### Creating tenants

Both ways (decided):

- **By the operator**, from the administration tenant: a tenant is created from a template, with its
  admin named.
- **By self-service**: the self-service tenant's key may ask the router to create a tenant. A
  stranger who signs up there (paying through Telegram if the offer asks for it) gets a tenant made
  from the offer's template, and is its admin: under personal tenancy the tenant is them; under
  group tenancy they invite the others. Self-service is on only where the operator sets it up.

**Templates** (one or several, in the operator's configuration): what a new tenant starts with
(its kind, the extensions on, default instructions and settings) and **the plans its sessions may
use**. An offer of the self-service tenant names a template.

So the keys carry three levels: a tenant's own (its chats and people); the administration
tenant's (also the bot-wide methods, and creating and ending tenants); the self-service tenant's
(also creating tenants from its offers' templates). Ending a tenant stops its switchboard and keeps
its data for a while before deleting it; how long is to be decided.

## Grants

A grant gives a **subject** (a person, a chat, a group) a **right** on an **object** (a session, a
role, an app, a tenant):

- `direct`, `converse`, `triage`: as a session's [incoming permissions](#a-sessions-principal);
- `use`: apps and commands, no model.

**Delegation by attenuation:** a principal grants at most what it holds, and only within its
tenant. The operator holds everything; a tenant's admin (an adult in the family tutor) grants within
the tenant; a plan owner grants spend on their own plan; a creator in a sandbox grants on their own
apps.

**Policy for absent principals.** In scenario 3 nobody with authority watches the sessions. Today's
rule, "anything outward needs the owner", becomes "anything outward needs someone with `direct`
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
app-level access never reach a model (`ai_not_allowed`). Under this model (decided) that refusal
is the default of an app whose owner hasn't allowed model use for guests, not a rule of the bot:

- an app is closed to models for app-only guests unless its manifest opens it (`models: guests`,
  say), on its owner's account;
- people with DM or group access keep model access as now;
- an app published by someone other than the operator may open it only as far as its tenant's
  template allows, as with `env`: an app's owner never spends a plan that isn't theirs.

## Learning across tenants

Learning from several tenants' data at once is a flow across the wall, so (decided):

- **Nothing is shared by default.** A tenant's classifier and knowledge are its own, trained on its
  own data only.
- **A shared model learns only from tenants that opt in.** A tenant's admin may opt in to
  contributing to a named shared model (the spam classifier, say). Only derived signals leave the
  tenant (token counts with their spam or ham labels), never messages. The operator trains it; any
  tenant may use it, whether it contributed or not.
- **Pretrained and open-source models** are outside data: any tenant may use them, with no consent.
- **Knowledge facts are never shared** across tenants, opted in or not: they are about people.

## What this settles

The questions other designs left open, as this model answers them (to be confirmed when the model
is):

- **App access ([#599](https://github.com/zmij/teleclaude/pull/599)):** `access: any` is a grant on
  the tenant, so it is the owner's or the tenant admin's configuration, not something a session
  sets; a sandbox app may open itself to app-level guests within its tenant, by attenuation;
  whether app-level people's messages are collected by the knowledge extension is the tenant's
  disclosure policy.
- **Sending as the owner ([envoy-send](envoy-send.md)):** sending as the owner's account is
  `direct` on that account; nobody reaches it through `converse`.
- **Guest mode ([guest-mode](guest-mode.md)):** the summoner's grant decides whether the summons is
  an instruction or data; "only what both people are entitled to see" (decision 15) is the
  intersection of two disclosure sets; the switch for the owner's secretary chats is a disclosure
  policy.
- **Probation, collection in `collect: all` chats:** authority and disclosure policy, per tenant.
- **Other OS users' sessions (`share.trusted`):** sessions with a paired principal and incoming
  permissions, instead of trusted-or-not.

## Order of work

Nothing is built until the model is agreed. Then, roughly:

1. The accounting record on every model run (plan, attributed principal, tenant, app, session),
   in today's single-tenant switchboard: it changes no behaviour and every later step needs it.
2. Pairing, grants and sessions' incoming permissions, in one tenant: scenario 1 on today's architecture.
3. The router and a switchboard per tenant: scenario 3 ([tenants](tenants.md)).

## Decisions

The owner's answers so far (23 December 2026):

1. **A session's principal takes part in deciding what is routed to it** (first framed as the
   session operator; refined by decisions 6 to 9).
2. **A switchboard per tenant**, for isolation, behind a router that owns the bot's single stream
   of updates and does tenant routing, spam control, owner routing and self-service. Its
   performance is to be measured; a faster language is an option, not a plan.
3. **Paying and accounting are separate.** The provider charges the plan owner; the system
   attributes the use to whoever caused it. Providers are suppliers, the system an aggregator.
4. **Write-up first**: this document.
5. **An app's model use is attributed to the app's owner**, and allowing an app to use models is
   the app owner's decision.
6. **Every principal is a Telegram identity**, proven by pairing keys through Telegram; machines
   are authenticated, not principals.
7. **A key is per machine and OS user**; a person may hold several, with enrolment, sharing,
   rotation and revocation.
8. **Ownership is per plan.** A headless session's principal is its plan's owner; an interactive
   session's is the person paired in the user's configuration, per connected bot. The bot owner
   and a plan's owner may differ, and one custodian may hold plans of several owners.
9. **Incoming permissions are `direct`, `converse` and `triage`** (delegation is `direct` or
   `converse` work handled by a sub-agent, not a permission); capabilities are
   used by sessions and programs, not called by people. In scenario 2 the company is the plan
   owner and runs the sessions; employees are directors, and what they see is no disclosure issue.
10. **Two kinds of tenancy**: personal (a tenant is one person) and group (a tenant is a group of
    people); a bot is one or the other. Under group tenancy a person in several tenants gets a
    topic per tenant in their private chat with the bot.
11. **Only the router holds the bot token.** A switchboard takes updates from Telegram directly (a
    single-tenant bot) or from the router as webhooks; the router issues tenants API keys, builds
    its dispatch table from them and forwards updates to the tenants' hooks; outgoing calls go
    through the router.
12. **The router speaks the Bot API's shape** with the tenant's key in place of the token, and
    passes Mini App launch data and webhook secrets on signed again with the key.
13. **Tenants are created both by the operator and by self-service.** The bot's own administration
    and self-service are special kinds of tenants. New tenants come from templates (one or several),
    each with the plans its sessions may use.
14. **Model use for an app's guests is the app owner's choice**, off by default, declared in the
    manifest and charged to the owner, within what the tenant's template allows; #599's
    `ai_not_allowed` becomes that default.
15. **Learning across tenants is opt-in, of derived signals only**; nothing is shared by default,
    pretrained models need no consent, and knowledge facts are never shared.

## Open questions

1. **Ending a tenant:** how long its data is kept after it ends, and whether it can be exported
   first.
