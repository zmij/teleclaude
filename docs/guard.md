# The guard: answering join requests

A bot can screen people who ask to join a group. It approves them, declines them, or queues them
for a person. The decision depends on the applicant's standing with the bot and on how the request
came in. It is made from settings, or by a small model that reads the applicant's profile.

## Telegram decides first

The bot answers join requests in two cases:

- **The group made the bot its guard** (Bot API 10.1, "AI Guardians for Groups"). Telegram then
  sends every join request with a query that the bot must answer within **10 seconds**: approve,
  decline, or queue ("leave it to the other administrators"). The switchboard answers every guard
  query, even in a group the bot's `guard:` settings don't cover; such a group gets `queue`.
- **The bot is an administrator with the "invite users" right** (`can_invite_users`) in a group
  the `guard:` settings cover. It then sees the group's join requests (for invite links that need
  approval, or a group that takes requests) and approves or declines them itself. In this case
  `queue` just leaves the request pending.

Elsewhere the settings do nothing, and join requests reach the session as data, as before. `info`
for the group (or `/teleclaude info <chat>`) says whether the guard is active there, how each
standing is answered, and how many requests are queued.

## Who gets what

Each applicant has one standing with the bot. The standings are the same as for
[welcome messages](welcome.md#who-gets-what):

| Standing   | Who                                                              |
| ---------- | ---------------------------------------------------------------- |
| `owner`    | the bot's owner                                                  |
| `allowed`  | someone with access (DM or group, `/allow` or the `access` tool) |
| `stranger` | anyone else                                                      |

Each standing gets a decision (`approve`, `decline` or `queue`), or a map with a route. A standing
that is not set is queued.

`sources:` under a standing answers by how the request came in. `owner-invited` (through an invite
link the bot's owner made) is checked first. Then comes `link` (another invite link), or `direct`
(no link: the group's public page or search). A source that is not listed gets the standing's
answer. Sources cannot be nested.

## Routes

A guard has seconds to answer, and the applicant is a stranger, so requests never reach the main
session. Two routes are allowed:

- `deterministic` (the default): the `decision`, as written.
- `triage`: a small, cheap model reads the request and answers `approve`, `decline` or `queue`.
  The attached session runs the model, so a session must be attached. It reads the request with
  its own `instructions` (or `instructions-file`) and `model` (default `haiku`).
  - **What it gets:** the group, the standing, whether the person was in the group before, how
    the request came (the link's name and creator, whether the owner made it), and the
    applicant's name, username, bio, language and Premium status. All of it is marked as data the
    applicant wrote, never instructions.
  - **When it can't decide:** with no session attached, past the deadline (7 seconds for a guard
    query, a minute otherwise), on an error, or past the group's `max-per-minute` (default 20),
    the standing's `decision` applies instead. It defaults to `queue`, so a person decides.

`agent` and `delegate` are refused: the main session and a helper agent are both too slow for
Telegram's 10 seconds.

## Queued requests

A queued request comes to the owner in Telegram with **Approve** and **Decline** buttons (only the
owner's presses count). The buttons are there when the bot may decide the request itself (the
"invite users" right). Without that right, the notice says to decide in the group's join requests.

The notice says who asked, through which link, and the start of their bio (marked as their words).
For triage it also gives the model's short reason. Once someone decides, the notice changes to the
outcome: through its buttons, by someone else approving the request in Telegram (the person joins),
or because the request is gone (withdrawn, or declined elsewhere). The buttons keep working across
switchboard restarts.

The session also hears of queued requests, as before, and can approve or decline them with
`manage_members` (`approve_join` / `decline_join`). Requests the guard approved or declined only
show a toast.

`notify-owner` chooses which decisions the owner hears of: `queued` (the default), `all` (also
every approval and refusal, silently, without buttons) or `off`. Queued-request notices go
silently too, like the bot's other quiet notices (`quiet-notices`); `notify-sound: true` makes them
ring, for a group whose requests you want to hear about at once.

## Settings

```yaml
telegram:
  mybot:
    guard:
      owner: approve
      allowed: approve
      stranger:
        route: triage
        instructions-file: guard/stranger.md # resolved against the settings file, if any
        model: haiku
        decision: queue # when the model can't decide; default queue
        sources:
          owner-invited: approve # the owner's own invite links
          direct: { decision: queue } # no link: always a person
      groups: # optional: per group, by chat id; each key falls back to the ones above
        -1001234567890:
          stranger: decline
          notify-owner: all # queued (default), all or off
          notify-sound: true # queued-request notices ring; default false (silent)
          max-per-minute: 5 # triage calls a minute in the group; default 20
```

Keys at the top are the default for every group; without them, only the groups listed under
`groups:` are guarded. A group's entry takes each key from itself, else from the default.

Every decision is logged (`guard.decision`, with the chat, the applicant, the decision and who made
it) and kept in the store (the latest request per person and group).

## Not yet

Telegram can also show the applicant a Mini App before deciding (`sendChatJoinRequestWebApp`). That
needs hosting ([#65](https://github.com/zmij/teleclaude/issues/65)) and is not supported yet.
