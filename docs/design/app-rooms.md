# App rooms: exact membership and a page-to-page relay

Status: a design for discussion (24 December 2026); nothing is built. It adds **rooms** to
[Mini Apps](../apps.md): a set of people the app's code names, the pages they have open, and a
WebSocket relay that carries messages between those pages. Rooms are a feature of the Mini App
SDK (the page library and the server code's SDK); the switchboard adds one small, generic piece,
the relay. It builds on the apps' serving, sessions and live events ([the user guide](../apps.md),
[the SDK design](apps-sdk.md)), and fits the [trust](trust.md) and [tenants](tenants.md) designs.
The owner's words are in [Decisions](#decisions).

## Why

Pages can't talk to each other today. A page hears the switchboard over server-sent events
(`<mount>_tc/events`, one-way) and speaks to it through routes; a page-to-page message has to go
through the app's server code, one Node.js run per message, and out again with `tc.app.push`. That
is fine for a turn-based game and useless for a realtime one.

The case behind this design is **a two-player realtime game**: two phones, a small message about
30 times a second in each direction. It connected the phones directly with WebRTC, finding a path
with a public STUN server, and some pairs never connected (mobile networks, symmetric NAT, some
in-Telegram WebViews). And with nothing holding a game together, anyone who opens the app joins
whatever is going on. In the owner's words:

> game rooms are needed anyway, otherwise a crowd piles into a two-player game and nobody knows who
> is where.

and, on how the data travels:

> nope. websocket it is. the rooms go to mini app sdk

So: rooms for every app that brings people together, a WebSocket relay as the transport for
page-to-page realtime, both in the Mini App SDK, with the switchboard doing only what it must to
stay safe.

## Goals and non-goals

Goals, in order:

1. **Rooms with exact membership.** The app's code opens a room naming its participants; nobody
   else gets in. A duel room admits exactly its two players.
2. **Presence.** A room's pages see who is in it and who is connected right now; the app's code can
   list rooms and who is connected (a lobby: who is where).
3. **The relay is the transport.** Page to page, at a game's rate, over a WebSocket: memory only,
   never logged or stored, no Node.js run per message.
4. **Rooms live in the SDK, not the switchboard.** Room semantics (members, meta, lifetime, the
   lobby, signalling helpers) are the SDK's, kept in the app's own data; the switchboard's relay is
   generic and knows nothing game-shaped.
5. **No new dependency**: the WebSocket server is the switchboard's own, on Node.js's HTTP server.

Not now: TURN ([not planned](#turn-not-planned)); rooms across apps, bots or tenants; recording or
replaying a room; spectators and binary messages ([open questions](#open-questions)).

## Two layers

| Layer                           | What it knows                                                                                                                                               | Where its state is                                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Rooms** (the Mini App SDK)    | rooms, their members, `meta`, lifetime, who may join, the lobby, signalling helpers                                                                         | the app's own database (`tc.db()`), through the server code's SDK; the page library holds the socket |
| **The relay** (the switchboard) | connections, each admitted to **groups** (opaque names) for one person by a ticket the app's code minted; relays between connections of the same group only | the switchboard's memory: connections and their groups. Nothing persisted, no app data               |

The switchboard never holds a room's members. It learns, connection by connection, that **the app's
code admitted this person to this group**: that is what it checks every message against.

```text
   page (player A)                     switchboard                      page (player B)
   ───────────────                     ───────────                      ───────────────
        │ 1. code route "start": the SDK's rooms.create("duel-7f3a", [A]) in tc.db()
        │                                                                     │
        │                          2. code route "accept": rooms.add(B) ◄─────┤
        │                                                                     │
        ├─ 3. code route "join": the SDK checks tc.db(), asks the relay for a ticket
        │                                         (and so does B)             │
        ├── 4. WebSocket at <mount>_tc/relay, ticket ──► group "duel-7f3a" ◄──┤
        │◄────────────── presence: A connected, B connected ────────────────►│
        │                                                                     │
        │◄════════════ 5. game messages through the relay (memory only) ══════►│
```

## The relay (switchboard)

The switchboard's whole part. It is generic: an app's code admits a person's connection to a
group, and the switchboard carries messages between connections of the same group.

### Admission: tickets from the app's code

- The app's server code asks the switchboard for a **ticket**: `tc.app.relay.admit({ user, group
  })`, for the person of the run (`tc.invocation.user`, the switchboard's verified person, never
  one the page names) and a group name (a-z, 0-9, `-`). The switchboard checks only that the person
  may open the app, and answers a ticket: random, single use, bound to the app, the person, their
  app session and the group, valid for a few seconds (measured with the tunnel's connect time),
  kept in memory only.
- The code returns the ticket to its page in the route's answer. The page sends it on its socket
  (below). **One run per join, not per message.**
- **The code is the authority**: the switchboard admits whoever the code admits, as long as they may
  open the app. It never decides a room's membership.
- **Eviction**: `tc.app.relay.evict({ group, user? })` closes that person's connections to the group
  (or all of the group's) at once, with `evicted`: the SDK calls it when a member is removed or a
  room closed.
- **Who is connected**: `tc.app.relay.connections({ group? })` lists the app's connections (person,
  connection id, group, since), for a lobby. That is presence, and it is the switchboard's because
  only it knows; it is memory only.

### The socket

A page opens one WebSocket at `<mount>_tc/relay`. The webhook listener's Node.js HTTP server takes
the `upgrade` event, checks the path and the app as for any `_tc/` request, and hands the socket to
the relay.

- A WebSocket can't carry `X-Teleclaude` or a bearer token, and a sandboxed page's origin is `null`;
  so the socket signs itself in with its **first message**, a ticket, never in the URL (no proxy or
  tunnel log has it). A socket that sends no valid ticket in time is closed.
- `Origin` is still checked on the upgrade (the app's own origin, or `null` for a sandboxed app),
  against cross-site WebSocket hijacking; the ticket is what authorises.
- The CSP's `connect-src` of every app gains its own `wss://` URL at `<mount>_tc/relay`: `'self'`
  doesn't cover `wss:` in every WebView, and a sandboxed page's opaque origin matches nothing.
- One socket carries every group the page is admitted to: a further ticket on the open socket adds
  one. A two-player game needs one; a lobby page watching several groups shares the socket.

### What travels

Text frames, each a JSON envelope. From a page:

- `{"t": "admit", "ticket": ...}`, `{"t": "leave", "group": ...}`;
- `{"t": "send", "group": ..., "to": <user id>?, "conn": <connection id>?, "d": <any JSON>}`: to the
  group's other connections, one person's, or one connection.

To a page:

- `{"t": "admitted", "group": ..., "conn": <its own id>, "connections": [...]}`, then
  `{"t": "presence", ...}` as connections come and go;
- `{"t": "msg", "group": ..., "from": {"user": ..., "conn": ...}, "d": ...}`: `from` is the
  switchboard's, never the sender's say; `from: {"app": true}` for the code's own
  `tc.app.relay.send`;
- `{"t": "error", "code": ..., "group": ...}`: `too_large`, `rate_limited`, `not_admitted`;
  `{"t": "closed", "group": ..., "reason": ...}`: `evicted`, `access`, `slow`, `restart`.

**Checked per message, and nothing else**: the sending connection is admitted to the group; a `to`
or `conn` is a connection of that group; the envelope parses; the size and the rate are within the
limits. **`d` is relayed as is**, never looked into. What pages receive from each other is another
person's input: pages validate it and show it as text, never as HTML.

**Delivery** is ordered and lossless while a connection lasts, as a WebSocket is. A receiver that
can't keep up (its socket's unsent buffer past a cap) is **closed** with `slow`, not fed with gaps,
so a game never sees silent holes; it rejoins and resyncs. Whether games want a "latest only" mode
is an [open question](#open-questions).

### The WebSocket server, in-house

No dependency: the switchboard's own RFC 6455 server, small and server-side only. Its scope:

- the handshake: `Sec-WebSocket-Key` → `Sec-WebSocket-Accept` (SHA-1 from `node:crypto`), version
  13 only, no subprotocols, **no extensions** (permessage-deflate declined by not answering it);
- frames: client frames must be masked (unmasked ones close the socket); text; binary (refused:
  JSON only for now); continuation (reassembled up to the message cap); close (with its code and
  reason); ping and pong; the 7-, 16- and 64-bit lengths, the cap checked from the header before the
  payload is read; text checked as UTF-8;
- keep-alive: a ping at the event stream's interval; a socket that answers no pong is closed, and
  each keep-alive checks again that the person may open the app;
- back-pressure: what a socket hasn't sent yet is counted, and past the cap it is closed (`slow`);
- tests: unit tests against frames a browser sends, a fuzz test of the parser (truncated, oversized,
  unmasked, bad UTF-8, control frames between fragments), and integration tests with Node.js 24's
  own `WebSocket` client.

Server only: the switchboard never opens a WebSocket of its own.

### Restarts, republishing, removal

The relay's state is **memory only**: connections, their groups, tickets. A switchboard restart
closes every socket (`restart`); the page library rejoins by asking the app's code for new tickets,
and the code admits again from its own database. So rooms survive a restart with nothing persisted
in the switchboard, because they never lived there; messages in flight are lost, and pages resync.

A **republish** leaves open sockets alone (closing a game because the app was published again would
end it mid-play); a page that reloads for the new version rejoins with its new session, through the
new version's code. **Discarding** or moving the app, or a person losing access to it, closes their
sockets, as it ends their event streams.

## Rooms (the Mini App SDK)

Rooms are the SDK's, on top of the relay: the server code's SDK keeps them in the app's own
database, and the page library joins them. Nothing about a room is in the switchboard but the
group name of its connections.

### On the server

`tc.rooms`, a helper of the server code's SDK (`src/command-sdk/`), keeping its tables in
`tc.db()` (its own, as `tc.kv` keeps its table):

```js
// In the app's code routes (each a run of its own); tc is the run's SDK.
const me = tc.invocation.user.id;
tc.rooms.create("duel-7f3a", { members: [me], meta: { mode: "blitz" }, expires: "2h" });
await tc.rooms.add("duel-7f3a", [opponent]); // remove(name, users) also evicts their connections
await tc.rooms.get("duel-7f3a"); // { name, members, meta, expires, connected }: connected from the relay
await tc.rooms.list(); // every room, with who is connected: a lobby
tc.rooms.update("duel-7f3a", { meta, expires });
await tc.rooms.send("duel-7f3a", { round: 2 }, { to }); // as the app: a referee's verdict
await tc.rooms.close("duel-7f3a"); // evicts everyone
return tc.rooms.join("duel-7f3a"); // the join route: checks membership, answers { room, members, ticket }
```

- **Exact membership**: `join` answers a ticket only for a member (`not_member` otherwise), so a
  third person who opens a duel gets "A and B are playing", from the app's own code.
- Members are Telegram user ids; the SDK doesn't check them against the app's `access` (the
  switchboard does, at admission and at every keep-alive).
- `expires`: the SDK sweeps expired rooms when it next runs, and refuses joins to them; the
  switchboard knows nothing of it. Its default and maximum are the app's.
- An app that wants rooms without writing the routes declares the SDK's ready-made ones
  (`rooms: true` in the manifest gives `join` and `mine` code routes run by the SDK's own handler);
  the app's code still creates rooms and names members.

### On the page

```js
const app = await connect({ reload: "auto" });

const duel = await app.rooms.join("duel-7f3a"); // asks the join route, opens or reuses the socket
duel.self; // { user, conn }
duel.members; // from the join route's answer
duel.connected; // [{ user, conns, since }]: presence, from the relay
duel.send(data); // to everyone else in the room
duel.send(data, { to: user }); // to one member's pages
duel.send(data, { conn }); // to one connection
duel.onMessage((data, from) => {}); // from: { user, conn } or { app: true }
duel.onPresence((connected) => {});
duel.onState((state) => {}); // open, reconnecting, rejoined (resync), closed (with a reason)
duel.close(); // leave; the room stays

const rooms = await app.rooms.mine(); // after a reload: the rooms this person is in
```

The library reconnects by itself (with backoff) and rejoins through the join route after a restart
or a dropped connection. `send` never throws for a full buffer: `rate_limited` and `too_large` come
on `onState` as errors the page can show.

**Signalling helpers.** An app that still wants a direct WebRTC connection (with STUN servers of its
own choosing) can use a room for the offer, answer and ICE candidates: `duel.signal(peer)` wraps
`RTCPeerConnection` setup over `send` with `conn`. Whether to try that, and when to stay on the
relay, is the app's; the relay is the transport the SDK relies on.

### Room events for the app's code

Presence reaches pages at once. The app's code may want it too (a forfeit when a player leaves), but
a run per event costs a Node.js process, so it is opt-in and later: the manifest names a program,
and the switchboard runs it with `kind` `relay-event` for a group's first connection of a person
and their last one gone (after a grace period, so a phone switching networks isn't a departure). The
SDK turns those into room events (`joined`, `left`, `empty`). The grace period and the events' rate
are measured; the runs count against the bot's runs at once like any other.

## Access and trust

- **Who may join**: whoever the app's code admits, if they may open the app; checked at admission
  and at every keep-alive. The person is always the switchboard's verified one: the entry link's
  signed session, Telegram's launch data, or a sandboxed app's token. Public visitors (no person)
  can't be admitted. App-level guests and `access: "any"` strangers can: the relay carries no model
  calls.
- **The app's code is the authority on membership**; the switchboard holds no room, no member list,
  no app data. App data stays in the app's own database
  ([Your app's data](../apps.md#your-apps-data)).
- **Contents are never logged, stored or shown to a model.** The log and the metrics have counts:
  connections, admissions, evictions, messages and bytes per group and app, refusals and closures
  by reason. Spans cover admissions and the code's relay calls, not messages.
- **The app's code** is as trusted as the session that published it
  ([server code](../apps.md#server-code)); its relay calls reach its own app's connections only.
- **Sandboxed apps** work the same: the ticket comes from a code route through the bearer token, the
  socket accepts the `null` origin, and the CSP names the `wss:` URL. Groups don't cross apps.
- **The trust model** ([trust](trust.md)): the relay belongs to the app and its owner; it spends
  bandwidth, not a plan, so it isn't attributed as model use, but its counts are metered per app
  (and per tenant) like the rest.

### Tenants

Under [tenants](tenants.md) an app is its tenant's, so its relay is the tenant's switchboard's,
with its limits; nothing crosses tenants. Mini App requests to a tenant travel through the router
([Mini Apps](tenants.md#mini-apps), its open question 2). The relay adds a requirement to that
choice: **a long-lived, two-way stream per page**, which a long poll of requests carries poorly, and
which the router would have to carry to tenants that dial in. That favours one long-lived stream
between a tenant and the router for requests and updates both.

## Limits

**No number without a measurement.** This design says what is limited; the values are set from the
load test below, with room to spare, and written into the user guide when the feature ships.
Limited:

- a message's size (the envelope with `d`);
- messages per second per connection (a burst and a rate); over the rate, `rate_limited` to the
  sender, nothing relayed;
- a connection's unsent buffer (past it, `slow`);
- sockets per person per app (beside the event streams' own cap), groups per socket, connections
  per group;
- a ticket's lifetime; admissions per person per minute;
- the relay's total bytes per second per app and per bot, so one game can't starve the switchboard's
  other work.

### The load test

A script (not a unit test: it needs the real tunnel) that drives the switchboard with Node.js's own
`WebSocket` client:

- **groups of two connections, 30 messages a second each way**, through the tunnel and on loopback;
- **1, 5, 20 and 50 groups** at once;
- **message sizes** of 64 bytes, 512 bytes and 4KiB;
- **measured**: delivery latency (median, p95, p99), the switchboard's CPU, event-loop delay and
  memory, the tunnel's added latency, and how other apps' requests and Telegram traffic fare
  meanwhile;
- then **real phones** on mobile networks, inside Telegram on iOS and Android, live (no test
  accounts): that the socket opens through the tunnel, how it rides out network changes, how the
  game feels.

The results go in the pull request that sets the limits.

## TURN: not planned

The relay replaces it. Recorded so the reason isn't lost: a TURN server relays UDP (and TCP or TLS
on their own ports) on a public address, with a range of relay ports open to the internet. The
switchboard listens on loopback behind an HTTP tunnel, which carries HTTP only: no UDP, no public
ports, no public address; and a TURN relay's volumes don't belong on the switchboard's event loop.
An app that wants TURN anyway can run its own (coturn) and hand out its own credentials; the
switchboard won't. The WebSocket relay is the fallback that fits behind the tunnel.

## Order of work

1. **The relay**: the WebSocket server (handshake, frames, keep-alive, back-pressure, the fuzz
   test), tickets, `admit`, `evict`, `connections` and `send` on the server code's wire protocol,
   presence frames.
2. **Rooms in the SDK**: `tc.rooms` in the server code's SDK on `tc.db()`, `app.rooms` in the page
   library, the ready-made `join` and `mine` routes.
3. **The load test**; the limits set from it; the user guide's section on rooms. Nothing ships
   before the limits.
4. **The example**: a two-player realtime game in the examples repository, on rooms and the relay,
   tried on real phones.
5. **Relay events for the app's code**, and the SDK's room events on them.
6. **The relay through the tenants' router**, with its Mini Apps step.

## Decisions

From the owner:

1. **Rooms are needed anyway**: they say who is where, and keep a crowd out of a two-player game.
2. **Exact membership**: the app's code names who is in a room; nobody else gets in.
3. **WebSocket it is**: the relay is the transport for page-to-page realtime. TURN is not planned.
4. **Rooms go to the Mini App SDK**: room semantics live in the SDK and the app's own data; apps get
   no access into the switchboard's storage, and the switchboard keeps nothing game-shaped.

Made in this design, for review:

5. **The switchboard's part is the relay only**: a generic WebSocket endpoint, connections admitted
   to opaque groups by tickets the app's code mints, a per-message check of admission, target, size
   and rate.
6. **Membership lives in the app's database** (`tc.rooms` on `tc.db()`); the switchboard learns it
   one admission at a time, through a ticket, and never holds a member list.
7. **The relay's state is memory only**; rooms survive a restart because the app's database keeps
   them, and pages rejoin through the app's code.
8. **A WebSocket written in-house**; JSON envelopes only; the ticket as the first message, never in
   a URL.
9. **A slow receiver is closed, not skipped**: no silent gaps.
10. **A republish leaves open sockets alone**; discarding the app, or a person losing access, ends
    theirs.
11. **Contents are never logged, stored or shown to a model**; counts are.

## Open questions

1. **A fallback where WebSockets fail** (a POST and the existing event stream): not in the first
   version; added only if the live test finds networks or WebViews where the upgrade through the
   tunnel fails.
2. **Spectators**: watchers who receive but don't send (a crowd watching a duel): a second group the
   SDK admits as receive-only, or something the app mirrors?
3. **Binary messages**: wanted for games that pack their state, or is JSON enough at 30 a second?
   Measured in the load test.
4. **A "latest only" mode** that drops a slow receiver's stale messages instead of closing it.
5. **The relay through the router**: one long-lived stream between a tenant and the router would
   carry sockets; decided with the router's Mini Apps step.
6. **Session tools**: whether a session needs more than the `apps` tool's view of an app's rooms and
   connection counts.
