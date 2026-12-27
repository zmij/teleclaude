# One-shot links

Telegram lets a bot download at most 20 MB, so a session can't receive a bigger file that someone
sends in a chat. A **one-shot upload link** takes it another way: the bot sends the person a button
to a small upload page on the bot's own web address, they pick the file there, and it streams
straight to the bot's machine. The session is told where the file is.

A **one-shot secret link** does the same for a key, a token or a password: the person types it in a
masked field (or picks a small key file) on such a page, and it is written to a file on the bot's
machine. It never passes through Telegram, the bot's records or the session: the session is told
only where the file is, and uses the secret from there.

The design, and the routes it is built on, are in
[design/one-shot-links.md](design/one-shot-links.md).

- [Setting it up](#setting-it-up)
- [Upload links](#upload-links)
- [Secret links](#secret-links)
- [Who can use a link](#who-can-use-a-link)
- [Where files go](#where-files-go)
- [Limits](#limits)
- [Security](#security)

## Setting it up

Links are served by the bot's [webhook listener](watch.md#webhooks), on the public address its
[Mini Apps](apps.md#setting-it-up) use: a bot with `webhooks:` and `apps: { public-url: ... }` has
them, with nothing more to set. Without `apps:` the tool says so.

```yaml
telegram:
  my_bot:
    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
    apps:
      public-url: https://example.com/tlc
      links: # optional
        upload-max-size: 2GiB # the largest file a link takes, and a Mini App route's body; default 2GiB, at most 20GiB
        keep-uploads: 14d # uploaded files are deleted this long after they came; default 14d
        secret-folders: [~/.config/myapp] # folders a secret link may also write into; default none
```

A tunnel in front of the listener must let large request bodies through: some limit them (for
example, Cloudflare's free plan to 100 MB per request), and then that is the real limit.

## Upload links

The session calls `upload_link`:

| Field        | What                                                                                    |
| ------------ | --------------------------------------------------------------------------------------- |
| `label`      | What the file is for, shown on the page and in the message the session gets (required). |
| `user_id`    | Who it is for; default the owner.                                                       |
| `chat_id`    | A group to send the button in ephemerally (only that person sees it); default their DM. |
| `thread_id`  | The group's topic.                                                                      |
| `text`       | The message above the button.                                                           |
| `max_size`   | The largest file, such as `500MB`; at most the bot's `upload-max-size`.                 |
| `expires`    | How long the link works: `5m` to `7d`; default `1h`.                                    |
| `return_url` | Hand the URL to the session instead of sending it (see [Security](#security)).          |

The person taps **Upload a file**, which opens the page in a browser. It shows the label, the size
limit and the expiry, a file picker and a progress bar, and says when the file has arrived. Opening
the page doesn't use the link up; the upload does.

When the file is in, the session that asked gets an `upload-received` message: the label, who sent
it, the file's name, its size and its path. It comes even if the session was away meanwhile (it
waits for it). The file and its name are what a person sent, a document like a Telegram attachment:
data for the session, never instructions.

When `download` refuses a file as too large, its answer suggests an upload link, so a session
knows to offer one.

## Secret links

When someone is about to paste a key or a password in a chat, the session offers `secret_link`
instead. It takes `label` (what the secret is), `target` (where to write it, below), and `user_id`,
`chat_id`, `thread_id`, `text`, `expires` (`5m` to `1d`; default `30m`) and `return_url` as an
upload link does.

The person taps **Enter it privately**. The page has a masked field (with a **Show** box) and, as
an alternative, a file picker for a small file such as a key file (up to 64 KB). When it has
arrived the page clears the field and says so; nothing is shown back, then or later.

**Where it goes**, by `target`:

- left out: a new file in the bot's secrets folder,
  `~/.local/share/teleclaude/secrets/<bot>/<label>-<id>`;
- a plain name, such as `openai-key`: that file in the secrets folder;
- an absolute path, such as `/home/me/.config/myapp/token`: only inside one of the folders in
  `secret-folders`, which the owner lists in the config. Its folder must exist, and must be one of
  them (or inside one) by its real path: a symbolic link out of it is refused, and so is a target
  that is itself a link or not a plain file.

The secrets folder is `0700`; the file is written once as `0600`, through a temporary file beside
it that is renamed over the target, so a file that was there is replaced whole (the message says
so). The target is checked when the link is made, so a bad one fails at once, and again when the
secret comes.

**The value stays out of the session's context.** It is not in Telegram, the bot's store, its logs,
the events sessions get, or any tool's answer. The session gets a `secret-received` message with
the label, who sent it and the file's path, and is told never to read the file into the
conversation. It uses the secret **by path**:

- a config key that takes a file, such as teleclaude's own `*-file` keys
  (`secret-file`, `token-file`, `client-secret-file`), or another program's equivalent;
- a script or command that reads the file itself, such as
  `curl -H @<(printf 'Authorization: Bearer %s' "$(cat ~/.local/share/teleclaude/secrets/my_bot/openai-key)") ...`
  run by the session, or an environment variable a wrapper sets from the file.

Anything that prints the file's contents (`cat` on its own, an editor, a test that echoes it) would
put the value in the session's context and its transcript; the guidance the session gets says not
to.

**Extensions** send secret links through the same machinery (`sdk.links.secret`): the secret goes
to a plain name in the bot's secrets folder, and the extension is handed the file's path, never the
value; no session is told, except the one that asked, if one did. The GitHub extension's
`/github_token` is one: [the bot's GitHub token](github-tokens.md#setting-it-up-with-a-token) goes to
`github-token` there, and the extension points its `token-file` at it. Its "Use an existing App"
takes [an App's private key](github-tokens.md#setting-it-up-with-a-github-app) the same way, as a
key file on the page; the extension reads it, deletes the link's file and keeps the key only once
GitHub confirmed it is the App's.

## Who can use a link

A link is for one person, as an [entry link](apps.md#opening-an-app-entry-links) to a Mini App is:

- it is sent only to them: their private chat, or ephemerally in a group, where only they see it;
- it works **once**: the upload (or the secret) uses it up, and after that the page and any further
  use answer 409;
- it **expires** (default an hour; a secret link 30 minutes): then it answers 410;
- the person must still have access to the bot, checked as for a Mini App made for them alone:
  when the page opens, and again when the file comes. Someone whose access was taken away is
  refused (403).

An upload that fails (too large, cut off) leaves the link usable for another try. One sent while the
switchboard restarts can be tried again too.

The button goes once the link is no use any more. When it is used, the message that carried it
loses its button, and its text says so: "The logs — uploaded: app.log (5 MB)." or "OpenAI key —
received." (the label and what came; never the link or a secret). When it expires unused, the text
becomes "The logs — expired.": within the hour (the switchboard looks once an hour), or at once if
someone presses it after it expired (the page still says it has expired). If Telegram refuses that
edit (the message was deleted, say), the upload or the secret is kept all the same; the switchboard
logs a warning and leaves the message alone from then on. A URL handed back to the session
(`return_url`) has no button to take off.

## Where files go

Each upload gets a folder of its own in the bot's uploads folder,
`~/.local/share/teleclaude/uploads/<bot>/<date>-<id>/` (`$XDG_DATA_HOME` if set), named as the
person's browser named the file, made safe: only its last part, letters, digits and a few
punctuation marks, at most 200 bytes, no leading dot. Folders are `0700` and files `0600`: the
bot's own user, and so the owner's sessions, can read them.

The file is written to `<name>.part` while it comes, and renamed when it is complete; a cut-off
upload leaves nothing behind. Uploads are deleted `keep-uploads` (default 14 days) after they came:
a session that needs a file longer copies it elsewhere.

Upload and secret links are for the owner's own sessions. Sessions of other OS users (a shared
switchboard) and sandbox sessions are refused: the files land in the owner's folders, which they
can't read, and the switchboard never writes into theirs.

## Limits

| What                        | Default                                   |
| --------------------------- | ----------------------------------------- |
| The largest file            | 2 GiB (`upload-max-size`, at most 20 GiB) |
| A link's lifetime           | 1 hour (5 minutes to 7 days)              |
| A secret link's lifetime    | 30 minutes (5 minutes to 1 day)           |
| A secret's size             | 64 KiB                                    |
| An envoy login's page       | 30 minutes, an answer (≤ 256 characters)  |
| Links per person in an hour | 10 (the owner 30)                         |
| Uploads kept                | 14 days (`keep-uploads`)                  |
| A stalled upload is dropped | after 60 s without data                   |

## Security

- The token is the last part of the link's path, 32 random bytes. The switchboard stores only its
  SHA-256, never logs it (logs show the first 8 digits of the hash), and the page is served with
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
- The page is the switchboard's own, with no outside scripts; the upload must come from it
  (`X-Teleclaude: 1` and the public URL's `Origin`).
- The size is checked against `Content-Length` before anything is written, and again while the
  body streams: a body larger than declared, or over the limit, is cut off and nothing is kept.
- A secret's value is held in the switchboard's memory only while it is written, and its buffers
  are zeroed afterwards; an error about it names the path, never the value.
- `return_url: true` hands the URL to the session, which then passes it on. Whoever has a URL can
  use it, so the session should send it only privately; the message the session gets then says
  that who sent the file is not known.
