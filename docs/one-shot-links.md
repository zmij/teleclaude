# One-shot links

Telegram lets a bot download at most 20 MB, so a session can't receive a bigger file that someone
sends in a chat. A **one-shot upload link** takes it another way: the bot sends the person a button
to a small upload page on the bot's own web address, they pick the file there, and it streams
straight to the bot's machine. The session is told where the file is.

The design, and the routes it is built on, are in
[design/one-shot-links.md](design/one-shot-links.md).

- [Setting it up](#setting-it-up)
- [Upload links](#upload-links)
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
        upload-max-size: 2GiB # the largest file a link takes; default 2GiB, at most 20GiB
        keep-uploads: 14d # uploaded files are deleted this long after they came; default 14d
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

## Who can use a link

A link is for one person, as an [entry link](apps.md#opening-an-app-entry-links) to a Mini App is:

- it is sent only to them: their private chat, or ephemerally in a group, where only they see it;
- it works **once**: the upload uses it up, and after that the page and any upload answer 409;
- it **expires** (default an hour): then it answers 410;
- the person must still have access to the bot, checked as for a Mini App made for them alone:
  when the page opens, and again when the file comes. Someone whose access was taken away is
  refused (403).

An upload that fails (too large, cut off) leaves the link usable for another try. One sent while the
switchboard restarts can be tried again too.

## Where files go

Each upload gets a folder of its own in the bot's uploads folder,
`~/.local/share/teleclaude/uploads/<bot>/<date>-<id>/` (`$XDG_DATA_HOME` if set), named as the
person's browser named the file, made safe: only its last part, letters, digits and a few
punctuation marks, at most 200 bytes, no leading dot. Folders are `0700` and files `0600`: the
bot's own user, and so the owner's sessions, can read them.

The file is written to `<name>.part` while it comes, and renamed when it is complete; a cut-off
upload leaves nothing behind. Uploads are deleted `keep-uploads` (default 14 days) after they came:
a session that needs a file longer copies it elsewhere.

Upload links are for the owner's own sessions. Sessions of other OS users (a shared switchboard) and
sandbox sessions are refused: the files land in the owner's folders, which they can't read.

## Limits

| What                        | Default                                   |
| --------------------------- | ----------------------------------------- |
| The largest file            | 2 GiB (`upload-max-size`, at most 20 GiB) |
| A link's lifetime           | 1 hour (5 minutes to 7 days)              |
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
- `return_url: true` hands the URL to the session, which then passes it on. Whoever has a URL can
  use it, so the session should send it only privately; the message the session gets then says
  that who sent the file is not known.
