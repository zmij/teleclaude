# Tenants: the router and the tenants' switchboards

Status: a design for discussion (24 December 2026); nothing is built. It is the implementation
design of track B of [trust](trust.md): the router, the tenants' switchboards, and how they talk.
The model itself (principals, tenancy kinds, keys, templates, accounting) is decided there and not
repeated; this document decides the mechanics. Track A (plan ownership, pairing, incoming
permissions) is designed separately. The owner's first review is in [Decisions](#decisions).

## Goals and non-goals

Goals, in order:

1. **A tenant is a switchboard.** A regular switchboard, in the regular folders, with its own
   database, sessions and programs; it differs from a single-tenant bot's only in where its Bot API
   calls go and the key it uses for them.
2. **Only the router holds the bot token.** No tenant can act as the bot outside its tenant, by a
   bug or otherwise.
3. **The router stays small:** dispatch, check, limit, forward. No conversation, no store of
   messages, no model calls, no supervision of the tenants' processes.
4. **Tenants may run anywhere**: on the router's host or on other machines, with or without a public
   address.
5. **A single-tenant bot is unchanged**; it may use a Telegram webhook when it is reachable from the
   internet.
6. **Tenants see their own usage**, and the operator and plan owners see across tenants.

Not now: a router in another language (measured first), tenants moving between bots, stopping idle
tenants (below).

## Shape

```text
              Telegram
                 │ updates (long poll, or webhook when public)   ▲ Bot API calls, real token
                 ▼                                               │
          ┌───────────────────────── router ───────────────────────────┐
          │ dispatch table · per-tenant update queues · scope check    │
          │ send limiter · Mini App front · ledger                     │
          └───────▲───────────────────▲────────────────────▲───────────┘
                  │ Bot API calls with the tenant's key, getUpdates included
                  │ (HTTPS, or HTTP through an SSH tunnel)
          administration        self-service          tenant A, tenant B, …
           switchboard          switchboard           switchboards
```

**Tenants dial in.** Every connection is opened by a tenant's switchboard to the router, never the
other way, so a tenant behind NAT or on a laptop works, and the router needs no address book of its
tenants.

## A bot is configured to have tenants

A bot doesn't grow tenants by itself. A bot is either:

- **single-tenant**: as today, one switchboard holding the token; or
- **multi-tenant**: configured so from the start: a router holding the token, an administration
  tenant, and the tenants. The router's own configuration names it so; the administration tenant
  and every other tenant are switchboards configured with the router's address and their key.

## The switchboard's one new end

A switchboard gets **`telegram.api-root`** (per bot): the Bot API's base URL,
`https://api.telegram.org` by default; grammY takes another as a client option. A tenant's
switchboard has the router's address there, and **its key where the token would be**: every call
is `<api-root>/bot<key>/<method>`, every file `<api-root>/file/bot<key>/<path>`. The key is kept as
the token is (a `Secret`, never logged or shown).

**Its updates come the way they do today**: the long poll, `getUpdates`, now answered by the router
from the tenant's own queue (below). So a tenant's switchboard needs no new code to receive
anything, and needs no address of its own.

**A Telegram webhook** is an option for a switchboard (or a router) that is reachable from the
internet: `telegram.updates: webhook`, with Telegram pushing to the switchboard's webhook listener
(the one that already takes GitHub's) at `<public-url>/telegram`, a secret checked in Telegram's
header, `setWebhook` at start and `deleteWebhook` when switched back. The long poll stays the
default, because most machines aren't reachable from the internet.

## Transport

Both ends speak HTTP in the Bot API's shape. How the bytes travel, for the router and for each
tenant, is one of:

- **HTTPS** to a public endpoint of the router (its own certificate, or behind the tunnel the bot's
  apps already use); or
- **an SSH tunnel**: the tenant's machine forwards a local port to the router's loopback listener
  over SSH, as sessions on other hosts already reach a switchboard through `teleclaude relay`.

gRPC over HTTPS was considered: it would mean a second protocol beside the Bot API's, while the Bot
API's own shape lets the switchboard's Telegram code stay as it is. HTTP in that shape is the
protocol; gRPC is not planned unless measurements ask for it.

## The router

A new process, `teleclaude router run`, in the runner's bundle, one per multi-tenant bot. It holds
the bot token, and nothing else of the bot's state. It does **not** start, stop or watch the
tenants' switchboards: they are deployed and kept running like any switchboard (a service, a
systemd scope, a cloud machine).

### Keys

- A key is a random 256-bit value, shown once, stored by the router only as a hash. Its prefix names
  the tenant (`t_<tenant>_<random>`) for the logs; the random part is the secret.
- **Three levels**, from [trust](trust.md#creating-tenants): a tenant's own; the administration
  tenant's (also the bot-wide methods, and creating and ending tenants); the self-service tenant's
  (also creating tenants from its offers' templates).
- A tenant's key is given to whoever deploys its switchboard (the administration tenant shows it
  once when the tenant is created). Rotation: a new key, the old one kept valid for an overlap,
  measured, not guessed.

### The dispatch table

The router's own small SQLite database (`<bot>.router.sqlite`), with no message contents:

- **tenants:** id, kind (administration, self-service, personal, group), key hash and level, state
  (active, ended), the template it came from;
- **routing keys**, by what an update carries:
  - **a chat** (messages, edits, button presses on messages in a chat, member changes, reactions,
    business messages by their connection): a group → its tenant; a private chat → the person's
    tenant, or under group tenancy the tenant of the topic it's in. A button press is no different
    from any other update in that chat; what it means is the switchboard's business, not the
    router's;
  - **no chat, a person** (inline queries and chosen results, guest queries, presses on inline
    messages, payments, poll answers in private chats): the person's tenant, as their private chat;
  - **a business connection** → its tenant;
  - **a poll answer in a group**: Telegram sends it with the poll's id and no chat, so the router
    keeps the polls tenants sent (learnt from `sendPoll`'s answers) to place their answers.
- **What fills it:** the administration tenant's calls (creating a tenant, adding a person or a
  chat), and the router's own observation of the calls it makes for tenants (a group a tenant's
  person added the bot to; a poll a tenant sent).

An update the table can't place goes to the **self-service tenant** if it comes from a person in a
private chat, and is dropped (and counted) otherwise.

### Updates in

The router takes Telegram's updates by its long poll, or by webhook when it is reachable from the
internet. Each update is placed (after the guard and the spam filter, below) and appended to **its
tenant's queue**. A tenant's switchboard takes them with `getUpdates` on its key, exactly as it would
from Telegram: the router answers with the queued updates (or waits, for a long poll), and an
`offset` confirms what was taken, as Telegram's does. A tenant that's offline finds its updates
waiting when it comes back, as a bot does with Telegram's queue; how long and how many the router
keeps for an offline tenant is to be measured.

Updates are never shared or copied between queues. Order within a tenant's queue is Telegram's.

### Calls out

The router answers `<root>/bot<key>/<method>`:

1. find the tenant by the key (or `401`);
2. **check the scope**: the chat or person the call names belongs to the tenant, and the method is
   allowed at the key's level. Bot-wide methods (`setMyName`, `setMyDescription`,
   `setMyShortDescription`, profile photos, `setMyCommands` without a chat or person scope,
   `setMyDefaultAdministratorRights`, `setWebhook`, `deleteWebhook`, `logOut`, `close`, guest-mode
   and business settings) are the administration tenant's only. A call outside the tenant gets
   `403` in Telegram's error shape, so the switchboard's error handling applies as it is;
3. **the send limiter**: one per bot, with Telegram's limits per chat and overall; tenants share it
   by a fair queue, so a tenant's burst delays itself first;
4. make the call with the real token, and return Telegram's answer as it is;
5. note what the answer teaches the table (a poll sent in a group).

`getUpdates` is the one method answered from the router's own queue rather than passed on.

Files: `/file/bot<key>/<path>` is fetched by the router with the token and streamed through; a
path is the tenant's if it came from a `getFile` the tenant made.

### Mini Apps

Pages and their requests come to the router's public address (the bot's `apps.public-url`); the
router owns the bot's HTTP front and forwards a path prefix per tenant (`/t/<tenant>/…`) to that
tenant. Since tenants dial in and may have no address of their own, these requests travel the same
way updates do: the router holds them, and the tenant's switchboard takes them over its connection
to the router. The exact framing (a long poll of requests beside `getUpdates`, or one long-lived
stream for both) is decided when Mini Apps are built through the router (step 4).

Telegram's launch data (`initData`), signed with the real token, is checked by the router and
passed on **signed again with the tenant's key** (the same HMAC scheme, the key in place of the
token), so the switchboard's existing check works unchanged.

### Guard and spam

The guard and the spam filter run before an update is placed, with their state (the classifier and
its labels) **per tenant**, kept in the tenant's switchboard as today. Their split between the
router and the tenants is decided when the guard becomes an extension. A shared model trained from
opted-in tenants ([trust](trust.md#learning-across-tenants)) is the administration tenant's.

## Metering

Every tenant switchboard meters its own usage as switchboards do today (`docs/metering.md`): per
session, model, route, what started it, the person, the plan. So **a tenant's admin sees their own
breakdown** with `/usage` in their tenant, as a bot's owner does now.

Across tenants:

- each tenant's switchboard reports its **daily roll-ups** to the router over its connection
  (tokens per day, model, plan and route; no people, no chats, no contents);
- the router keeps them in a **ledger**: per tenant, plan, model and day;
- the administration tenant reads the ledger (`/usage` across tenants, by tenant or by plan); a
  plan's owner reads the rows of their own plans, across every tenant they ran in.

## Administration and self-service

- **The administration tenant** is the operator's switchboard: the bot's settings, the bot-wide
  methods, and the commands that manage tenants (`/tenants`: list, create from a template, end,
  rotate a key, add a person or a chat to a tenant).
- **The self-service tenant** answers people who belong to no tenant yet. Its key may ask the router
  to create a tenant from one of its offers' templates; its own programs and sessions run the
  sign-up (with Telegram Payments where an offer asks for it). It is off unless the operator
  configures it.
- **Templates** live in the administration tenant's configuration, as YAML: the tenant kind, the
  extensions, the instructions, the settings, the allowed plans. Where the new tenant's switchboard
  then runs (this host, another machine, a cloud machine) is the deployment's, not the router's.

## Order of work

1. **`telegram.api-root` and the key**, and the optional **Telegram webhook** for a switchboard
   reachable from the internet.
2. **The router, with the administration tenant only**: keys, `getUpdates` from a queue, calls out
   with the scope check and the limiter, files; run in place of a bot's switchboard and compared.
3. **Tenants**: templates, creating and ending, the routing keys, the topic per tenant.
4. **Mini Apps through the router.**
5. **Metering across tenants**: roll-ups and the ledger.
6. **Self-service**, then the guard and the spam filter.

## Decisions

From the owner's review (24 December 2026):

1. **A webhook needs a public address**, for a switchboard or the router; the long poll stays the
   default.
2. **Tenants dial in to the router**, so they work from machines with no public address; the
   router answers `getUpdates` per tenant from its queue.
3. **Tenants may run on other machines**; the transport is HTTPS to the router or an SSH tunnel.
4. **Buttons aren't special**: updates are routed by their chat (or person); what they mean is the
   switchboard's business.
5. **No stopping idle tenants now** (it would need waking them too); a cloud deployment can scale
   its machines itself. The router doesn't supervise tenants' processes at all.
6. **A tenant is a regular switchboard in the regular folders.**
7. **A bot is configured to have tenants**; it doesn't grow them.

## Open questions

1. **An offline tenant's queue:** how long and how many updates the router keeps for a tenant that
   isn't connected (Telegram keeps a bot's for 24 hours); to be measured.
2. **Mini App requests to tenants without an address:** a long poll of requests beside
   `getUpdates`, or one stream for both; decided at step 4.
