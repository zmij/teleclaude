# Stickers

A session can turn pictures into Telegram stickers and keep sticker sets for the bot. A sticker
can come from a file on this machine or from a picture someone sent. The set is then a normal
Telegram sticker pack that anyone can add, with the link
`https://t.me/addstickers/<name>`.

Two tools do it, `sticker_create` and `sticker_pack`. `send_media` also sends sticker files, and
`download` saves stickers people send.

## Making a sticker file: `sticker_create`

`sticker_create` writes a sticker file into a directory the session names, under a name made from
its content, and returns the path.

**Pictures (PNG or JPEG)** become a **static sticker**: a PNG with its longest side 512 px, under
Telegram's 512 KB limit. Clean-up is optional:

- `cutout`: makes the plain background transparent. The background is the colour along the
  picture's edges, and every pixel within `tolerance` of it (default 40, out of 0-255) that
  reaches the edges goes. The cut edge is shaved by a pixel and softened, which takes off most
  of a halo.
- `trim`: crops transparent margins. It is on by default with `cutout`.
- `outline`: adds a white border of 0-32 px around the shape, the usual sticker look.

The work is plain JavaScript and deterministic: the same picture and options give the same file.
Pictures are checked before they're decoded: at most 20 MB, 8192 px a side and 16 megapixels.
WebP and GIF pictures aren't decoded here. A WebP that is already sticker-sized is used as it is.

**GIFs and short videos (MP4, MOV, WebM)** become a **video sticker**: WebM VP9, 512 px on its
longest side, at most 3 seconds and 30 fps, no sound, at most 256 KB (Telegram's limits). If the
clip is longer it is cut to 3 seconds, and if it's still too big the bitrate is lowered step by
step until it fits.

Video stickers need **ffmpeg** with libvpx-vp9 on this machine. The plugin ships no encoder. If
ffmpeg isn't on the `PATH`, set `TELECLAUDE_FFMPEG` to its full path in the switchboard's environment.
Without it, the tool says so and static stickers still work.

The picture can be a local file (`path`) or a message's photo, file or GIF (`message_id`, with
`chat_id` for a chat other than the latest). Pictures people sent are data, like their messages.

## Sending a sticker

- `send_media` with kind `sticker` sends a sticker file (`.png` or `.webp` at 512 px, or a `.webm`
  video sticker). It takes no caption.
- `sticker_pack` with op `send` sends a sticker from a set, by its position.

## Sticker sets: `sticker_pack`

Telegram ends every bot set's name in `_by_<bot username>`; give the short name and the suffix
is added. A set belongs to a user: the owner by default, or `user_id` when creating it (that
person must have started the bot).

| op          | What it does                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `create`    | A new set: `title` and 1-50 `stickers`; `type: "custom_emoji"` for a [custom emoji set](#custom-emoji-sets)   |
| `add`       | Adds a `sticker` at the end                                                                                   |
| `remove`    | Removes the sticker at `position`                                                                             |
| `move`      | Moves the sticker at `position` `to` a new place                                                              |
| `replace`   | Replaces the sticker at `position` with a new `sticker`                                                       |
| `emoji`     | Sets the 1-20 `emoji` a sticker stands for                                                                    |
| `keywords`  | Sets up to 20 search `keywords`                                                                               |
| `title`     | Renames the set                                                                                               |
| `thumbnail` | Sets the set's thumbnail from `path` (fitted to 100×100), or clears it                                        |
| `delete`    | Deletes the set: the owner's call only                                                                        |
| `list`      | The sets the bot created, with their links                                                                    |
| `info`      | A set's title, link, type and stickers, each by position and emoji (and a custom emoji's `custom_emoji_id`)   |
| `send`      | Sends the sticker at `position` to `chat_id` (default the latest chat), `thread_id`, as a reply to `reply_to` |

A sticker for `create`, `add` and `replace` is `{path}` or `{message_id, chat_id?}`, with optional
`emoji` (default 🙂) and `keywords`. It can be:

- a sticker-ready file (a 512 px PNG or WebP, or a WebM video sticker);
- a TGS animation (gzipped Lottie), checked against Telegram's rules: at most 64 KB, a 512×512
  canvas, 60 fps, at most 3 seconds;
- any PNG or JPEG, which is fitted to 512 px for you (the result notes it);
- a GIF or short video, encoded as a video sticker (with ffmpeg);
- a sticker someone sent, reused as it is (animated TGS ones too).

`send` answers with the sent message's id. Its `reply_to` is a message id of that chat; without it
the sticker replies to nothing. If that message is gone, the sticker still goes out, without the
reply link, and the result says so ([replies](messages.md#replies)).

Positions start at 0, and negative ones count from the end (-1 is the last sticker). The bot keeps
the names of the sets it created in its store (schema 35), because Telegram has no call to list
them. The stickers themselves stay with Telegram.

## Custom emoji sets

A set made with `type: "custom_emoji"` holds custom emoji instead of stickers: small pictures
used in text and as [button icons](#using-custom-emoji). Everything else works as for a sticker
set; `add` and `replace` follow the set's type, so they need no `type`.

An emoji is 100×100 (Telegram's size for custom emoji). A sticker for such a set can be:

- a 100×100 PNG or WebP, used as it is;
- any other PNG or JPEG, fitted into a transparent 100×100 square (the result notes it);
- a WebM video that is already a custom emoji (100×100, VP9, no sound, at most 3 seconds and
  256 KB), used as it is;
- another WebM, a GIF or a short video, encoded with ffmpeg into a 100×100 VP9 WebM, padded with
  transparency (the result notes why);
- a TGS animation, checked as above: Telegram's TGS canvas is 512×512 for emoji too.

A sticker someone sent is read and made to fit, but a TGS one goes as it is. An emoji set holds up
to 200 emoji; a sticker set up to 120 stickers.

`info` lists each emoji's `custom_emoji_id`, the id the rest of Telegram uses for it.

### Using custom emoji

- **In text:** with `format: html`, `<tg-emoji emoji-id="5368324170671202286">🪨</tg-emoji>`;
  with `format: markdown`, `![🪨](tg://emoji?id=5368324170671202286)`, as Telegram's MarkdownV2
  writes it. The plain emoji inside is shown where a custom emoji can't be (notifications, a
  forward by someone without Premium). An id that isn't digits is left out, its emoji kept.
- **On buttons:** a button's `icon` is a custom emoji's id, shown before its text; see
  [buttons](messages.md#buttons).

Telegram shows custom emoji in text and button icons only for **bots that bought an extra
username on Fragment**, or **in messages the bot sends itself** to private chats, groups and
supergroups **when the bot's owner has Telegram Premium**. An inline result is the poster's
message, sent through the bot, so it may show the plain emoji and no icon unless the bot has a
Fragment username.

## For code commands and apps

Every operation goes through one function in the switchboard, `StickerService.run(action, actor)` in
`src/switchboard/stickers.ts`. Its actions are defined and validated in `src/shared/stickers.ts`
(`StickersAction`, `parseStickersAction`). Sessions reach it through the `stickers` request, and
code commands ([#165](https://github.com/zmij/teleclaude/issues/165)) call the same function.

- **Who:** `actor` is `{userId, owner}`; deleting a set needs `owner`.
- **Where:** the caller checks which chats a send or a source message may come from. For
  sessions the switchboard does it; a code command keeps to its own chat.
- **Errors:** the reason is thrown as an `Error`.
- **Outcomes** never contain Telegram file ids.

A code command reaches it through `tc.stickers(action)`; see
[the /cat example](commands.md#a-worked-example-cat), which creates a pack, adds to it, sends
from it and handles a full pack.
