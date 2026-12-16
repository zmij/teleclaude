# Transcribing voice notes

teleclaude can turn Telegram voice notes (and, if you want, round video notes) into text, so
Claude can read them. Transcription is **opt-in**: nothing is installed or transcribed until you add
a `transcribe` section to the config. The speech-to-text runs on your machine, so the audio never
leaves it.

There are two ways to set it up:

- **Managed, per user** (recommended): teleclaude installs
  [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and a model into a folder of yours,
  keeps track of it, and can remove it again. You only need Python's `venv` module.
- **Your own command**: you install a speech-to-text tool yourself (for example system-wide) and
  tell teleclaude how to run it.

## Choosing a model

Whisper understands about 100 languages, Russian included. Use the multilingual models (not the
`.en` ones). Bigger models are more accurate, which matters most for languages other than English.

Measured on a laptop (Intel i7-12700H, NVIDIA RTX 3060 Laptop GPU with 6 GB), for one minute of
speech:

| Model            | Download | CPU (int8, 8 threads) | NVIDIA GPU (float16) | Good for                             |
| ---------------- | -------- | --------------------- | -------------------- | ------------------------------------ |
| `tiny`           | 75 MB    | ~5 s                  | ~2 s                 | quick English notes                  |
| `base`           | 150 MB   | ~7 s                  | ~2 s                 | English                              |
| `small`          | 500 MB   | ~17 s                 | ~4 s                 | most languages on a CPU-only machine |
| `large-v3-turbo` | 1.6 GB   | ~30 s                 | ~4 s                 | best quality; the default            |

Loading a model adds about a second per voice note once it is downloaded. With an NVIDIA GPU, keep
`large-v3-turbo`; on a CPU only, `small` is the usual compromise.

## Managed install (per user)

You need Python 3 with the `venv` module. On Debian and Ubuntu:

```sh
sudo apt install python3-venv
```

Add a `transcribe` section to `~/.config/teleclaude/config.yaml`, at the top level for every bot or
under a bot for that bot only (a bot's own section replaces the top-level one; `transcribe: false`
turns it off for that bot). Every setting is optional; `transcribe: {}` uses the defaults:

```yaml
transcribe:
  # The environment's folder: teleclaude creates it, or uses it while it is empty.
  venv: ~/.local/share/teleclaude/whisper
  model: large-v3-turbo # see the table above
  device: auto # auto (GPU when usable), cuda or cpu
  gpu-libraries: auto # NVIDIA's CUDA libraries (about 2.5 GB): auto (when a GPU is found), true, false
  language: ru # skip language detection; leave out to detect it
```

Then install it from a Claude Code session:

```text
/teleclaude transcription install
```

or just let the bot's switchboard do it: when it starts and the folder is missing or empty, it installs
in the background (polling Telegram meanwhile) and logs each step. A failed install is not retried
until the switchboard starts again or you run the install command.

The install creates a Python virtual environment in the folder, installs faster-whisper (with
`av<16`, as PyAV 16 breaks its audio decoding), the CUDA libraries if wanted, and downloads the
model into `models/` inside the folder. Expect a few hundred MB with a small model on a CPU, and
about 4.5 GB for `large-v3-turbo` with the GPU libraries.

```text
/teleclaude transcription status      # installed? which model, versions, size
/teleclaude transcription uninstall   # removes the folder
```

`/status` in Telegram and `/teleclaude status` show whether transcription is ready.

### Other models

The install downloads the configured model only. To try another one, download it next to it, then
switch the config:

```text
/teleclaude transcription models                # downloaded models with sizes, and the names available
/teleclaude transcription download small        # in the background; progress shows as notifications
/teleclaude transcription remove-model small    # delete one you no longer use
```

A download only fetches the model: set `transcribe.model` in the config to use it, and restart the
bot's switchboard (`/teleclaude restart`). The names are the ones faster-whisper knows (`tiny`, `base`,
`small`, `medium`, `large-v1`, `large-v2`, `large-v3` and `large`, `large-v3-turbo` and `turbo`,
the `.en` and `distil-` variants). `remove-model` never deletes the configured model; aliases
(`turbo` and `large-v3-turbo`) share one download. Both need the environment installed. While an
install or download runs, another one is refused until it ends.

**Safety:** teleclaude only installs into a missing or empty folder, and marks the folders it
creates with a `.teleclaude-whisper` file. It refuses to install into or remove a folder without
that marker, so pointing `venv` at an existing folder by mistake cannot delete anything. Programs
run with argument lists, never through a shell, and only one install runs at a time.

## Your own command (system-wide install)

For a machine where the bot runs as a service, or for several users, install the tools once and
point teleclaude at them with `command`. For example, faster-whisper in a shared environment:

```sh
sudo apt install python3-venv
sudo python3 -m venv /opt/teleclaude-whisper
sudo /opt/teleclaude-whisper/bin/pip install faster-whisper "av<16"
# NVIDIA GPU (optional): CUDA 12 cuBLAS and cuDNN 9, from your distribution or as pip wheels
sudo /opt/teleclaude-whisper/bin/pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
# Download the model once, into a shared folder
sudo /opt/teleclaude-whisper/bin/python /path/to/teleclaude/scripts/transcribe.py \
  --download-only --model large-v3-turbo --model-dir /opt/teleclaude-whisper/models
```

`/path/to/teleclaude` is your checkout or the installed plugin's folder (the release includes
`scripts/transcribe.py`). Then, in the config:

```yaml
transcribe:
  # The program and its arguments, as a list: no shell is involved. {input} is replaced by the
  # path of the audio file; the command prints the text.
  command:
    - /opt/teleclaude-whisper/bin/python
    - /path/to/teleclaude/scripts/transcribe.py
    - --model-dir=/opt/teleclaude-whisper/models
    - "{input}"
```

`command` replaces the managed settings (`venv`, `model`, `device`, `gpu-libraries`, `language`);
teleclaude never installs or removes anything for it.

Check it by hand with a voice note saved from Telegram (_Save As_ gives an `.ogg` file):

```sh
/opt/teleclaude-whisper/bin/python /path/to/teleclaude/scripts/transcribe.py note.ogg
```

It prints the text, and on standard error the language, the audio length, how long loading and
transcribing took, and whether it ran on the GPU or the CPU:

```text
transcribe: ru (0.98), 23.4s audio, load 0.9s, transcribe 1.1s on cuda
```

The script's options: `--model` (default `large-v3-turbo`), `--language ru`, `--device cpu|cuda`,
`--threads N`, `--model-dir DIR`, `--download-only`.

Any other program that takes an audio file and prints its text works as the command too
(whisper.cpp, a script calling a cloud service, and so on): it gets the file path for `{input}` (an
`.ogg` voice note, or an `.mp4` video note), its standard output is the text, and a non-zero exit is
a failure. Keep in mind that a cloud service receives the audio, and that any API key belongs in
that program's own configuration, not in teleclaude's.

## How transcription behaves

How transcripts are made and used is set in the same `transcribe` section (all optional):

```yaml
transcribe:
  # Transcribe voice notes that reach the session, up to this long, as they arrive, so the session
  # gets the text right away. Default: off; everything is transcribed on request only.
  auto: 2m
  video-notes: true # also transcribe round video notes (their sound track); default false
  max-duration: 10m # longer notes are never transcribed
  timeout: 5m # the command is stopped after this long
```

- **On request** by default: Claude (the main session or the delegate agent) asks for a voice
  note's text with the `transcribe` tool, by message id, for example for a forwarded voice note an
  instruction refers to. The text is stored with the message, so a note is never transcribed twice;
  later requests and history get the stored text. A failed attempt is stored too, and is retried
  only when Claude asks again with `retry`.
- **Automatically** with `auto`: voice notes up to that length that reach the session (your DM,
  allowed users, replies to the bot in groups) arrive already transcribed. Forwarded and
  history-only notes still wait for a request.
- While it transcribes, the chat shows the bot _recording a voice message_ (or _recording a video
  message_ for video notes) instead of _typing_.
- Transcripts are marked as such (`[voice message 0:12, transcribed] …`). Machine transcription
  makes mistakes, so Claude should check with you before acting on a transcript in ways that are
  hard to undo.
- A voice note from you is an instruction like a typed one; from anyone else, the usual access
  rules apply. Forwarded voice notes are someone else's words, like any forwarded message.
- Video notes are transcribed only with `video-notes: true`; notes longer than `max-duration` never
  are, and the command is stopped after `timeout`.
- One transcription runs at a time. If it fails, the note is marked
  `[voice message 0:12, transcription failed]`; the audio can still be downloaded.
- The audio is written to a private temporary folder for the command and deleted right after.
- Nothing is transcribed while the managed environment is still installing or not ready; the tool
  says so (see `/teleclaude transcription status`).
