# Media

Photos, files, videos, audio, voice messages and GIFs follow the same rules as text: delivered when
text would be, otherwise only stored. Claude sees a description such as `[photo 1280×720, 210 KB]`
with the caption, and the message id. Nothing is downloaded unless Claude asks.

## Receiving files

- `download` writes a message's file into a directory **the session chooses** (it must exist), under
  a generated name, never the sender's file name, and returns the path, type and size.
- The file belongs to the session, which deletes it when done; the switchboard keeps no files.
- Telegram lets bots download at most 20 MB. For a larger file the session sends the person an
  [upload link](one-shot-links.md) instead (`upload_link`); `download`'s refusal suggests it.
- Video notes are only described; stickers download as `.webp`, `.tgs` or `.webm` (see
  [Stickers](stickers.md) for making and sending them). Voice messages can be downloaded, and turned into
  text with `transcribe` once [transcription](transcription.md) is set up.

## Sending files

- `send_media` sends one file or an album of 2 to 10 (photos and videos mixed, or only documents, or
  only audio), with an optional caption, silently, or with a spoiler blur.
- The kind is guessed from the extension (images as photos, mp4 as video, gif as GIF, mp3 and m4a
  as audio, ogg as a voice message, anything else as a document) unless given.
- The switchboard reads the files once while sending (up to 50 MB each, Telegram's limit for bots) and
  keeps only Telegram's file ids. Once the tool returns, the session may delete its copies.

Both are for the main session only: the delegate agent cannot touch files. It sees media as a
description and passes on what it cannot answer from the caption.
