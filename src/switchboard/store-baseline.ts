/**
 * The baseline: the bot store's whole schema at BASELINE_VERSION, as one
 * definition. A new store is created from it directly, then takes only the
 * migration steps added after it (store.ts); a store older than the baseline
 * upgrades through the old steps up to it.
 *
 * Never edit it: a change to the tables is a new migration step after the
 * baseline. It is regenerated only when the steps are compacted (AGENTS.md),
 * from what the steps build, and a test checks that a new store and one
 * upgraded through every step have the same tables.
 */
export const BASELINE_VERSION = 50;

export const BASELINE_SCHEMA = `
CREATE TABLE messages (
    id              INTEGER PRIMARY KEY,
    received_at     INTEGER NOT NULL,  -- when the switchboard got it, ms since epoch
    sent_at         INTEGER NOT NULL,  -- Telegram's message date, ms since epoch
    chat_id         INTEGER NOT NULL,
    chat_type       TEXT    NOT NULL,
    chat_title      TEXT,
    message_id      INTEGER NOT NULL,
    sender_id       INTEGER,
    sender_username TEXT,
    sender_name     TEXT,
    text            TEXT,
    action          TEXT    NOT NULL,  -- forward | tagged | stale | collect | respond | command | refuse | ignore | sent
    reason          TEXT,              -- why it was ignored
    thread_id       INTEGER,           -- schema 2: topic or thread, when in one
    forward_from    TEXT,              -- schema 2: who a forwarded message came from
    reply_to        INTEGER            -- schema 2: message_id it replies to
  , read_at INTEGER, sent_by TEXT, bot_reaction TEXT, bot_reaction_auto INTEGER, reply_to_option TEXT, ephemeral_id INTEGER, receiver_id INTEGER, edited_at INTEGER, deleted_at INTEGER, keep_until INTEGER, keep_reason TEXT, pinned_at INTEGER, pinned_by INTEGER, pinned_by_username TEXT, pin_source TEXT, tags TEXT);

CREATE TABLE access (
    user_id    INTEGER PRIMARY KEY,
    name       TEXT,
    username   TEXT,
    dm         INTEGER NOT NULL DEFAULT 0,  -- private messages reach the session
    grp        INTEGER NOT NULL DEFAULT 0,  -- group mentions reach the session
    updated_at INTEGER NOT NULL             -- ms since epoch
  );

CREATE TABLE polls (
    id            TEXT    PRIMARY KEY,   -- Telegram's poll id
    chat_id       INTEGER NOT NULL,
    thread_id     INTEGER,
    message_id    INTEGER NOT NULL,
    question      TEXT    NOT NULL,
    type          TEXT    NOT NULL,      -- regular | quiz
    anonymous     INTEGER NOT NULL,
    multiple      INTEGER NOT NULL,
    correct       TEXT,                  -- JSON: quiz's correct option indexes
    options       TEXT    NOT NULL,      -- JSON: PollOptionState[]
    total_voters  INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,      -- ms since epoch
    closes_at     INTEGER,
    min_answers   INTEGER,
    notify_votes  INTEGER NOT NULL,
    closed_at     INTEGER,
    closed_by     TEXT                   -- timer | min-answers | session | telegram
  );

CREATE TABLE poll_votes (
    id             INTEGER PRIMARY KEY,
    poll_id        TEXT    NOT NULL,
    voter_id       INTEGER NOT NULL,     -- user id, or the chat id of a voter voting as a chat
    voter_name     TEXT,
    voter_username TEXT,
    allowed        INTEGER NOT NULL,     -- whether the voter had access when voting
    option_ids     TEXT    NOT NULL,     -- JSON: chosen option indexes; [] is a retraction
    at             INTEGER NOT NULL
  );

CREATE TABLE media (
    message_row    INTEGER PRIMARY KEY,  -- messages.id
    kind           TEXT    NOT NULL,     -- photo | document | video | audio | voice | animation | sticker | video_note
    file_id        TEXT    NOT NULL,
    file_unique_id TEXT    NOT NULL,
    mime           TEXT,
    size           INTEGER,
    file_name      TEXT,                 -- as reported by the sender: display only
    width          INTEGER,
    height         INTEGER,
    duration       INTEGER,
    emoji          TEXT
  , transcript TEXT, transcript_status TEXT, transcribed_at INTEGER);

CREATE TABLE reactions (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    user_id     INTEGER,            -- absent for anonymous reactions
    user_name   TEXT,
    username    TEXT,
    actor       TEXT,               -- the chat an anonymous reaction was made on behalf of
    old         TEXT    NOT NULL,   -- JSON list of reactions before the change
    new         TEXT    NOT NULL,   -- and after
    at          INTEGER NOT NULL    -- ms since epoch
  );

CREATE TABLE reaction_counts (
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    counts      TEXT    NOT NULL,   -- JSON [{reaction, count}]
    at          INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );

CREATE TABLE reaction_subscriptions (
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,   -- 0: every message in the chat
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );

CREATE TABLE custom_emoji (
    id           TEXT    PRIMARY KEY,
    emoji        TEXT,
    set_name     TEXT,
    format       TEXT    NOT NULL,  -- static | animated | video
    looked_up_at INTEGER NOT NULL
  );

CREATE TABLE topics (
    chat_id              INTEGER NOT NULL,
    thread_id            INTEGER NOT NULL,
    name                 TEXT,
    icon_color           INTEGER,
    icon_custom_emoji_id TEXT,
    closed               INTEGER NOT NULL DEFAULT 0,
    hidden               INTEGER NOT NULL DEFAULT 0,
    created_at           INTEGER,
    updated_at           INTEGER NOT NULL,
    last_activity        INTEGER,
    PRIMARY KEY (chat_id, thread_id)
  );

CREATE TABLE buttons (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER,            -- set once sent: the Telegram id, or the ephemeral id
    ephemeral   INTEGER NOT NULL DEFAULT 0,
    position    INTEGER NOT NULL,   -- row * 100 + column
    kind        TEXT    NOT NULL,   -- callback | url | copy | app | approve
    text        TEXT    NOT NULL,
    label       TEXT,               -- callback buttons: what the session gets back
    toast       TEXT,
    once        INTEGER NOT NULL DEFAULT 0,
    removed_at  INTEGER,            -- the buttons were taken off the message
    created_at  INTEGER NOT NULL
  , private_reply TEXT, who TEXT);

CREATE TABLE button_presses (
    id          INTEGER PRIMARY KEY,
    button_id   INTEGER NOT NULL,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    user_name   TEXT,
    username    TEXT,
    allowed     INTEGER NOT NULL,
    at          INTEGER NOT NULL
  , refused TEXT);

CREATE TABLE bot_membership (
    chat_id     INTEGER PRIMARY KEY,
    chat_type   TEXT    NOT NULL,
    title       TEXT,
    status      TEXT    NOT NULL,      -- creator | administrator | member | restricted | left | kicked
    rights      TEXT,                  -- JSON: the can_* rights it holds, when an administrator
    by_id       INTEGER,               -- who changed it
    updated_at  INTEGER NOT NULL
  );

CREATE TABLE member_events (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    kind        TEXT    NOT NULL,      -- change | join-request
    user_id     INTEGER NOT NULL,
    user_name   TEXT,
    username    TEXT,
    old_status  TEXT,
    status      TEXT,
    by_id       INTEGER,
    detail      TEXT,                  -- join requests: the invite link used
    at          INTEGER NOT NULL
    -- source TEXT (JSON JoinSource, how a join happened) is added by the 27 → 28 step
  , source TEXT);

CREATE TABLE member_watches (
    chat_id     INTEGER PRIMARY KEY,
    created_at  INTEGER NOT NULL
  );

CREATE TABLE admin_actions (
    id            INTEGER PRIMARY KEY,
    chat_id       INTEGER,
    kind          TEXT    NOT NULL,
    action        TEXT    NOT NULL,    -- JSON: the validated action
    summary       TEXT    NOT NULL,
    requested_by  TEXT    NOT NULL,    -- the session's label
    status        TEXT    NOT NULL,    -- pending | done | cancelled | expired | failed | refused
    detail        TEXT,
    confirm_chat  INTEGER,             -- the owner's message asking for confirmation
    confirm_msg   INTEGER,
    created_at    INTEGER NOT NULL,
    finished_at   INTEGER
  );

CREATE TABLE message_edits (
    id          INTEGER PRIMARY KEY,
    message_row INTEGER NOT NULL,   -- the bot's message (messages.id)
    at          INTEGER NOT NULL,
    by          TEXT    NOT NULL,
    old_text    TEXT,
    new_text    TEXT
  );

CREATE TABLE widgets (
    id           INTEGER PRIMARY KEY,
    chat_id      INTEGER NOT NULL,
    thread_id    INTEGER,
    message_id   INTEGER NOT NULL,
    layout_path  TEXT    NOT NULL,
    html         TEXT    NOT NULL,
    width        INTEGER,
    height       INTEGER,
    caption      TEXT,
    public_data  TEXT    NOT NULL DEFAULT '',
    chat_data    TEXT    NOT NULL DEFAULT '',
    inert_data   TEXT,                 -- what the widget shows with nobody driving it (public_data)
    inert        INTEGER NOT NULL DEFAULT 0,
    sent_at      INTEGER NOT NULL,     -- when its current message was sent (deleting: 48 h)
    subscribed   INTEGER NOT NULL DEFAULT 1,
    created_by   TEXT    NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    last_query_at INTEGER,
    removed_at   INTEGER
  , widget_type TEXT NOT NULL DEFAULT 'widget', interactive INTEGER NOT NULL DEFAULT 1, owner TEXT);

CREATE TABLE sessions (
    session_id  TEXT    PRIMARY KEY,
    label       TEXT    NOT NULL,
    attached_at INTEGER NOT NULL,
    ended       TEXT,                 -- NULL while attached; disconnected, taken-over, dropped
    ended_at    INTEGER
  , identity TEXT);

CREATE TABLE peers (
    bot_id     INTEGER PRIMARY KEY,
    name       TEXT,
    username   TEXT,
    updated_at INTEGER NOT NULL             -- ms since epoch
  );

CREATE TABLE managed_bots (
    bot_id     INTEGER PRIMARY KEY,
    username   TEXT,
    name       TEXT,
    created_by INTEGER,
    created_at INTEGER NOT NULL,            -- ms since epoch
    updated_at INTEGER NOT NULL             -- ms since epoch
  );

CREATE TABLE access_requests (
    user_id          INTEGER PRIMARY KEY,
    name             TEXT,
    username         TEXT,
    status           TEXT NOT NULL,         -- pending | denied
    count            INTEGER NOT NULL,
    first_at         INTEGER NOT NULL,      -- ms since epoch
    last_at          INTEGER NOT NULL,      -- ms since epoch
    last_chat_id     INTEGER NOT NULL,
    last_chat_type   TEXT NOT NULL,
    last_chat_title  TEXT,
    last_thread_id   INTEGER,
    last_message_id  INTEGER,
    owner_message_id INTEGER,
    decided_at       INTEGER                -- ms since epoch, when denied
  );

CREATE TABLE welcomes (
    chat_id   INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    count     INTEGER NOT NULL,
    first_at  INTEGER NOT NULL,      -- ms since epoch
    last_at   INTEGER NOT NULL,      -- ms since epoch
    PRIMARY KEY (chat_id, user_id)
  );

CREATE TABLE welcome_messages (
    chat_id    INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    delete_at  INTEGER NOT NULL,     -- ms since epoch
    PRIMARY KEY (chat_id, message_id)
  );

CREATE TABLE usage_daily (
    day           TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    session_id    TEXT    NOT NULL,
    session_label TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    route         TEXT    NOT NULL,     -- agent, triage, delegate
    input         INTEGER NOT NULL DEFAULT 0,
    output        INTEGER NOT NULL DEFAULT 0,
    cache_read    INTEGER NOT NULL DEFAULT 0,
    cache_write   INTEGER NOT NULL DEFAULT 0,
    messages      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, session_id, model, route)
  );

CREATE TABLE moved_messages (
    chat_id     INTEGER NOT NULL,
    old_id      INTEGER NOT NULL,
    new_id      INTEGER NOT NULL,
    thread_id   INTEGER NOT NULL,          -- the topic it was moved to
    tag         TEXT NOT NULL,
    moved_at    INTEGER NOT NULL,          -- ms since epoch
    PRIMARY KEY (chat_id, old_id)
  );

CREATE TABLE boosts (
    chat_id     INTEGER NOT NULL,
    boost_id    TEXT NOT NULL,
    user_id     INTEGER,             -- absent for unclaimed giveaways
    username    TEXT,
    source      TEXT NOT NULL,       -- premium, gift_code, giveaway (or unknown)
    added_at    INTEGER,             -- ms since epoch
    expires_at  INTEGER,             -- ms since epoch
    removed_at  INTEGER,             -- ms since epoch
    PRIMARY KEY (chat_id, boost_id)
  );

CREATE TABLE join_requests (
    chat_id          INTEGER NOT NULL,
    user_id          INTEGER NOT NULL,
    username         TEXT,
    name             TEXT,
    chat_title       TEXT,
    requested_at     INTEGER NOT NULL,  -- ms since epoch
    query            INTEGER NOT NULL DEFAULT 0, -- 1: a guard query (the group made the bot its guard)
    decision         TEXT,              -- approve, decline, queue; absent while undecided
    decided_by       TEXT,              -- settings, triage, fallback, default, owner
    reason           TEXT,
    decided_at       INTEGER,           -- ms since epoch
    status           TEXT NOT NULL,     -- pending, approved, declined, queued, closed
    owner_message_id INTEGER,
    PRIMARY KEY (chat_id, user_id)
  );

CREATE TABLE watch_queue (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    source     TEXT NOT NULL,
    target     TEXT NOT NULL,
    event      TEXT NOT NULL,       -- the event as JSON
    queued_at  INTEGER NOT NULL
  );

CREATE TABLE dm_topics (
    chat_id     INTEGER NOT NULL,
    role        TEXT    NOT NULL,   -- general | status | topic:<name> | session:<identity>
    thread_id   INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (chat_id, role)
  );

CREATE TABLE apps (
    id            TEXT    PRIMARY KEY,
    kind          TEXT    NOT NULL,     -- scratch | config
    mount         TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    version       INTEGER NOT NULL,
    spec          TEXT    NOT NULL,     -- JSON AppSpec as validated
    files         TEXT    NOT NULL,     -- JSON {path: {size, sha256}} of the current version
    digest        TEXT    NOT NULL,     -- of the current version's files and spec
    source_dir    TEXT    NOT NULL,
    command       TEXT,                 -- a scratch app's bot command, and its description
    command_description TEXT,
    created_by    TEXT,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    last_used_at  INTEGER,
    warned_at     INTEGER,              -- the owner was told it will be discarded unused
    discarded_at  INTEGER,
    discard_reason TEXT
  );

CREATE TABLE app_sessions (
    token_hash  TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    user_id     INTEGER NOT NULL,
    param       TEXT,
    created_at  INTEGER NOT NULL,
    last_at     INTEGER NOT NULL,
    via         TEXT                  -- 'telegram': started from a Mini App launch (initData)
  );

CREATE TABLE app_tickets (
    ticket_hash TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    user_id     INTEGER NOT NULL,
    mount       TEXT    NOT NULL,
    param       TEXT,
    expires_at  INTEGER NOT NULL
  );

CREATE TABLE app_storage (
    app         TEXT    NOT NULL,
    ns          TEXT    NOT NULL,
    scope_key   TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    value       TEXT    NOT NULL,
    bytes       INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (app, ns, scope_key, key)
  );

CREATE TABLE sticker_sets (
    name        TEXT PRIMARY KEY,   -- the full name, <name>_by_<bot>
    title       TEXT NOT NULL,
    owner_id    INTEGER NOT NULL,   -- the user Telegram ties the set to
    created_at  INTEGER NOT NULL    -- ms since epoch
  );

CREATE TABLE app_channels (
    app         TEXT    NOT NULL,
    channel     TEXT    NOT NULL,
    access      TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (app, channel)
  );

CREATE TABLE app_direct_links (
    name        TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    created_at  INTEGER NOT NULL
  );

CREATE TABLE sticker_stash (
    id          TEXT PRIMARY KEY,   -- opaque, random
    command     TEXT NOT NULL,      -- the code command that stashed it
    file_id     TEXT NOT NULL,      -- Telegram's file id of the sticker (or photo)
    format      TEXT NOT NULL,      -- static or video (stickers), or photo
    created_at  INTEGER NOT NULL    -- ms since epoch
  );

CREATE TABLE session_identities (
    id           TEXT    PRIMARY KEY,  -- UUIDv7
    name         TEXT    NOT NULL,
    project      TEXT,
    host         TEXT,
    os_user      TEXT,
    role         TEXT,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    named_at     INTEGER,             -- set when the session was named on purpose (schema 45)
    front_desk_at INTEGER,            -- the owner's latest /frontdesk chose it (schema 46)
    roles        TEXT,                -- JSON array of the roles set for it; NULL: none (schema 47)
    roles_by_command INTEGER          -- 1: set by a person's command, not at launch (schema 47)
  );

CREATE TABLE identity_settings (
    identity   TEXT    PRIMARY KEY,   -- session_identities.id
    settings   TEXT    NOT NULL,      -- JSON object, opaque to the switchboard
    updated_at INTEGER NOT NULL
  );

CREATE TABLE made_by (
    key      TEXT    PRIMARY KEY,  -- 'chat:message' or 'poll:<id>'
    identity TEXT    NOT NULL,     -- session_identities.id
    made_at  INTEGER NOT NULL
  );

CREATE TABLE held_messages (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    identity TEXT    NOT NULL,     -- session_identities.id
    message  TEXT    NOT NULL,     -- the message event, JSON
    held_at  INTEGER NOT NULL
  );

CREATE TABLE role_leads (
    role       TEXT    PRIMARY KEY,
    identity   TEXT    NOT NULL,      -- session_identities.id
    chosen_at  INTEGER NOT NULL
  );

CREATE TABLE roles_held (
    role      TEXT    PRIMARY KEY,
    first_at  INTEGER NOT NULL
  );

CREATE TABLE watch_dropped (
    source   TEXT NOT NULL,
    target   TEXT NOT NULL,
    dropped  INTEGER NOT NULL,
    PRIMARY KEY (source, target)
  );

CREATE INDEX messages_by_chat ON messages (chat_id, action);

CREATE INDEX poll_votes_by_poll ON poll_votes (poll_id, id);

CREATE INDEX reactions_by_message ON reactions (chat_id, message_id);

CREATE INDEX buttons_by_message ON buttons (chat_id, message_id);

CREATE INDEX presses_by_message ON button_presses (chat_id, message_id);

CREATE INDEX member_events_by_chat ON member_events (chat_id, at);

CREATE INDEX edits_by_message ON message_edits (message_row);

CREATE INDEX widgets_by_message ON widgets (chat_id, message_id);

CREATE INDEX sessions_by_attached ON sessions (attached_at);

CREATE INDEX welcome_messages_due ON welcome_messages (delete_at);

CREATE INDEX moved_messages_new ON moved_messages (chat_id, new_id);

CREATE INDEX boosts_by_chat ON boosts (chat_id, expires_at);

CREATE INDEX watch_queue_target ON watch_queue (source, target, id);

CREATE INDEX app_sessions_by_app ON app_sessions (app);

CREATE INDEX sticker_stash_command ON sticker_stash (command, created_at);

CREATE INDEX made_by_made_at ON made_by (made_at);

CREATE INDEX made_by_identity ON made_by (identity);

CREATE INDEX held_messages_identity ON held_messages (identity, id);
`;
