# Tenants: the router and the tenants' switchboards

Status: a design for discussion (24 December 2026); nothing is built. It is the implementation
design of track B of [trust](trust.md): the router, the tenants' switchboards, and how they talk.
The model itself (principals, tenancy kinds, keys, templates, accounting) is decided there and not
repeated; this document decides the mechanics. Track A (plan ownership, pairing, incoming
permissions) is designed separately.

## Goals and non-goals

Goals, in order:

1. **A tenant is a switchboard.** Its own process, its own database, its own sessions and
   programs; the same switchboard as a single-tenant bot's, with another source of updates and
   another address for its calls.
2. **Only the router holds the bot token.** No tenant process can act as the bot outside its tenant,
   by a bug or otherwise.
3. **The router stays small:** dispatch, check, limit, forward. No conversation, no store of
   messages, no model calls.
4. **A single-tenant bot is unchanged**, apart from being able to use a Telegram webhook instead of
   the long poll.
5. **Tenants see their own usage**, and the operator and plan owners see across tenants.

Not now: tenants on other hosts than the router's (the protocol allows it; supervision doesn't),
a router in another language (measured first), tenants moving between bots.

## Shape

```text
             Telegram
                │  updates (webhook or long poll)          ▲ Bot API calls, real token
                ▼                                          │
            ┌─────────────────── router ─────────────────────┐
            │ dispatch table · scope check · send limiter     │
            │ Mini App front · tenant supervisor · ledger     │
            └───┬───────────────┬───────────────┬────────────┘
     hook (signed)│               │               │   ▲ Bot API calls, tenant key
                ▼               ▼               ▼   │
         administration    self-service      tenant A, tenant B, …
          switchboard       switchboard       switchboards
```

Each box below the router is an ordinary switchboard, configured as a **tenant** (below), with its
sessions and programs attached as today.

## The switchboard's two ends

Two changes to the switchboard, both useful without any router; they are the first step to build.

### Where updates come from

`telegram.updates` (per bot): one of

- `poll`: the long poll, as today (the default);
- `webhook`: Telegram pushes to the switchboard's own webhook listener (the one that already takes
  GitHub's), at `<public-url>/telegram`, with a secret Telegram sends back in its header. The
  switchboard calls `setWebhook` at start and `deleteWebhook` when switched back to `poll`;
- `router`: the router pushes to the same path; nothing is set with Telegram (the router owns
  that).

The update handling behind them is one path: whatever the source, an update enters where grammY's
polling hands it in today. Webhook answers are immediate (`200` as soon as the update is queued),
so a slow handler never makes Telegram or the router retry.

### Where calls go

`telegram.api-root` (per bot): the Bot API's base URL, `https://api.telegram.org` by default.
grammY takes another one as a client option. A tenant's switchboard has the router's address here,
and **its key where the token would be**: every call is `<api-root>/bot<key>/<method>`, every file
`<api-root>/file/bot<key>/<path>`, so the switchboard's Telegram code doesn't change.

The key is kept as the token is (a `Secret`, never logged or shown).

## The router

A new process, `teleclaude router run`, in the runner's bundle, one per bot, supervised like a
switchboard (its own systemd scope where available). It holds the bot token, and nothing else of
the bot's state.

### Keys

- A key is a random 256-bit value, shown once, stored by the router only as a hash (as tokens for
  apps are). Its prefix names the tenant (`t_<tenant>_<random>`) for the logs; the random part is
  the secret.
- **Three levels**, from [trust](trust.md#creating-tenants): a tenant's own; the administration
  tenant's (also bot-wide methods, creating and ending tenants); the self-service tenant's (also
  creating tenants from its offers' templates).
- Rotation: the router issues a new key and keeps the old one valid for an overlap, measured, not
  guessed; the tenant's switchboard is restarted with the new one.

### The dispatch table

The router's own small SQLite database (`<bot>.router.sqlite`), holding no message contents:

- **tenants:** id, kind (administration, self-service, personal, group), key hash and level, the
  switchboard's hook address, state (running, stopped, ended), the template it came from;
- **routing keys** (from [trust](trust.md#a-switchboard-per-tenant-behind-a-router)):
  - person → tenant (personal tenancy, and the administration tenant's people);
  - person + private-chat topic → tenant (group tenancy: a topic per tenant);
  - chat → tenant (groups; a group belongs to the tenant of whoever added the bot);
  - business connection → tenant;
  - message → tenant, for buttons on messages the tenant sent (recorded from the answers to its
    `send…` calls; Telegram doesn't bound how old a message a button can be pressed on, so how long
    they are kept is an open question);
  - poll → tenant (recorded from `sendPoll`'s answer);
  - inline and guest queries, payments: by the person, as private messages.
- **What learns the table:** the router itself, from the calls it makes for tenants (a tenant's
  `sendMessage` answer tells the router the message is that tenant's), and from administration
  calls (creating a tenant, adding a person or a chat).

An update the table can't place goes to the **self-service tenant** if the sender is a person in a
private chat, and is dropped (and counted) otherwise.

### Updates in

The router takes Telegram's updates by webhook (or the long poll, for a router without a public
address), runs the guard and the spam filter (see below), finds the tenant, and posts the update to
that switchboard's hook:

- one `POST` per update, the body exactly Telegram's JSON;
- the header `X-Telegram-Bot-Api-Secret-Token` carrying the **tenant's key-derived secret**, as
  Telegram would carry the webhook's secret, so the switchboard checks it with the code it uses for
  a direct webhook;
- a switchboard that doesn't answer is retried with backoff, and its updates queue in the router (in
  memory, bounded by measured size); a tenant switchboard that's stopped is started (below).

Order: updates for one tenant are delivered in order, one at a time per chat, as grammY's polling
does today. Different tenants never wait for each other.

### Calls out

The router answers `<root>/bot<key>/<method>`:

1. find the tenant by the key (or `401`);
2. **check the scope**: the chat, user or message the call names belongs to the tenant (by the
   table), and the method is allowed at the key's level. Bot-wide methods (`setMyName`,
   `setMyDescription`, `setMyShortDescription`, profile photos, `setMyCommands` without a chat or
   user scope, `setMyDefaultAdministratorRights`, `setWebhook`, `deleteWebhook`, `getUpdates`,
   `logOut`, `close`, guest-mode and business settings) are the administration tenant's only. A call
   outside the tenant gets `403` with Telegram's error shape, so the switchboard's error handling
   applies as it is;
3. **the send limiter**: one per bot, with Telegram's limits per chat and overall; a tenant's share is
   a fair queue, so one tenant's burst delays only itself first;
4. make the call with the real token, and return Telegram's answer as it is;
5. **learn from the answer**: the message ids and polls the tenant now owns.

Files: `/file/bot<key>/<path>` is fetched by the router with the token and streamed through; a file
path is the tenant's if it came from a `getFile` the tenant made.

### Mini Apps

Pages and their requests come to the router's public address (the bot's `apps.public-url`); the
router owns the bot's HTTP front:

- a path prefix per tenant (`/t/<tenant>/…`), set as the apps' base URL in that tenant's switchboard,
  forwarded to the tenant's app listener;
- Telegram's launch data (`initData`), signed with the real token, is checked by the router and
  passed on **signed again with the tenant's key** (the same HMAC scheme, the key in place of the
  token), so the switchboard's existing check works unchanged;
- the router never reads the requests' bodies beyond what forwarding needs.

### Tenants' switchboards

The router **supervises** its tenants' switchboards: they must run when updates come, whether a
session is attached or not.

- **Each tenant is a bot entry of its own** in a configuration the router writes: its name
  (`<bot>~<tenant>`), `telegram: { updates: router, api-root: <router>, key: … }`, its folders
  (state, database, logs, the apps' and programs' state), and what its template sets (extensions,
  instructions, allowed plans, settings).
- The router starts a tenant's switchboard when it is created and when an update arrives for a
  stopped one; it restarts one that fails, with backoff; it stops idle ones after a while, measured
  before it is set.
- Sessions attach to a tenant's switchboard as to any bot's (`<bot>~<tenant>` is a bot name to the
  runner and the plugin); runners spawned by the tenant's template run on its allowed plans.

### Guard and spam

The guard and the spam filter run in the router, before an update is placed, with their state (the
classifier, its labels) **per tenant**, kept in the tenant's switchboard as today; the router asks
the tenant's switchboard for the verdict on borderline updates. A shared model trained from opted-in
tenants ([trust](trust.md#learning-across-tenants)) is the administration tenant's, served by the
router to the tenants that use it. To be detailed when the guard moves into an extension.

## Metering

Every tenant switchboard meters its own usage as switchboards do today (`docs/metering.md`): per
session, model, route, what started it, the person, the plan. So **a tenant's admin sees their own
breakdown** with `/usage` in their tenant, as the owner of a bot does now.

Across tenants:

- each tenant switchboard reports its **daily roll-ups** to the router (tokens per day, model,
  plan, route; no people, no chats, no contents);
- the router keeps them in a **ledger**: per tenant, plan, model and day;
- the administration tenant reads the ledger (`/usage` across tenants, by tenant or by plan); a
  plan's owner reads the rows of their own plans, across every tenant they ran in.

## Administration and self-service

- **The administration tenant** is the operator's switchboard: the bot's settings, the bot-wide
  methods, and the commands that manage tenants (`/tenants`: list, create from a template, end,
  rotate a key, add a person or chat to a tenant).
- **The self-service tenant** answers people who belong to no tenant yet. Its key may ask the router
  to create a tenant from one of its offers' templates; its own programs and sessions run the
  sign-up (with Telegram Payments where an offer asks for it). It is off unless the operator
  configures it.
- **Templates** live in the administration tenant's configuration, as YAML: the tenant kind, the
  extensions, the instructions, the settings, the allowed plans.

## Order of work

1. **The switchboard's two ends**: `telegram.updates` (`poll`, `webhook`, `router`) and
   `telegram.api-root` with a key. A single bot can run on a webhook after this.
2. **The router, with one tenant**: keys, the dispatch table, updates in, calls out with the scope
   check and the limiter, files. The administration tenant only, so it can be run in place of a
   bot's switchboard and compared.
3. **Tenants**: templates, creating and ending, supervision, the routing keys, the topic per tenant.
4. **Mini Apps through the router.**
5. **Metering across tenants**: roll-ups and the ledger.
6. **Self-service**, then the guard and the spam filter in the router.

## Open questions

1. **Hooks over HTTP or the Unix socket?** On one host, a tenant's switchboard could take updates and
   the router could take its calls over a Unix socket each, with no port per tenant. HTTP keeps the
   Bot API's shape end to end and works across hosts later. Proposed: HTTP on loopback, one port per
   tenant chosen by the router.
2. **Messages → tenant for buttons:** kept until the tenant ends, or bounded by age (Telegram doesn't
   bound how old a message a button can be pressed on)?
3. **Idle tenants:** stop a tenant's switchboard when idle and start it on the next update (cheaper,
   a delay on the first update), or keep every tenant running?
4. **Where a tenant's folders live:** under the bot's (`<bot>/tenants/<tenant>/…`), or a tree per
   tenant that a container could mount whole ([program isolation](program-isolation.md) puts a
   tenant's programs in its container one day)?
5. **The administration tenant and today's bot:** does a bot that grows tenants keep its current
   switchboard as the administration tenant (its database, sessions and settings as they are), or
   start the administration tenant fresh?
