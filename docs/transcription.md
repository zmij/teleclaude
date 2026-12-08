# Transcribing voice notes

teleclaude can turn Telegram voice notes (and, if you want, round video notes) into text, so
Claude can read them. Transcription is **opt-in**: nothing is transcribed until you install a
speech-to-text tool and tell the bot which command to run. The sidecar runs that command on your
machine; with the setup below the audio never leaves it.

You need three things: a transcription tool, a model, and a section in the bot's config. This guide
uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper) through the small script that
ships with teleclaude, `scripts/transcribe.py`. Any other command works too, as long as it takes a
file and prints the text (see [Using another tool](#using-another-tool)).

> **Status:** sections 1 and 2 work today. Section 3 describes the planned `transcribe` setting;
> it takes effect once transcription lands in teleclaude.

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
| `large-v3-turbo` | 1.6 GB   | ~30 s                 | ~4 s                 | best quality; the default with a GPU |

Loading a model adds about a second per voice note once it is downloaded. With an NVIDIA GPU, use
`large-v3-turbo`; on a CPU only, `small` is the usual compromise.

## 1. System-wide install

For a machine where the bot runs as a service, or for several users. These steps are for Debian
and Ubuntu; other systems need the same pieces under their own package names.

```sh
sudo apt install python3-venv
sudo python3 -m venv /opt/teleclaude-whisper
sudo /opt/teleclaude-whisper/bin/pip install faster-whisper "av<16"
```

`av<16` keeps faster-whisper's audio decoder working (it breaks with PyAV 16). No ffmpeg is
needed: the decoder reads Telegram's OGG/Opus voice notes and MP4 video notes itself.

**NVIDIA GPU (optional).** Either install the CUDA 12 cuBLAS and cuDNN 9 libraries from your
distribution or NVIDIA's repository, or let pip fetch them into the same environment (about
2.5 GB):

```sh
sudo /opt/teleclaude-whisper/bin/pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
```

The script finds libraries installed this way by itself. Without a usable GPU it uses the CPU.

**Download the model once** into a shared folder, so the bot does not download it on first use:

```sh
sudo mkdir -p /opt/teleclaude-whisper/models
sudo /opt/teleclaude-whisper/bin/python /path/to/teleclaude/scripts/transcribe.py \
  --model large-v3-turbo --model-dir /opt/teleclaude-whisper/models some-voice-note.ogg
```

Any short audio file will do; the first run downloads the model. Pass the same `--model-dir` in the
bot's command (section 3).

## 2. Install for your user only

No root needed (except for `python3-venv`, if your system lacks it).

```sh
python3 -m venv ~/.local/share/teleclaude/whisper
~/.local/share/teleclaude/whisper/bin/pip install faster-whisper "av<16"
# NVIDIA GPU (optional):
~/.local/share/teleclaude/whisper/bin/pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
```

Models are downloaded on first use to `~/.cache/huggingface` (or pass `--model-dir`).

### Check that it works

Save a voice note from Telegram (_Save As_ gives an `.ogg` file) and run:

```sh
~/.local/share/teleclaude/whisper/bin/python /path/to/teleclaude/scripts/transcribe.py note.ogg
```

It prints the text, and on standard error the language, the audio length, how long loading and
transcribing took, and whether it ran on the GPU or the CPU:

```text
transcribe: ru (0.98), 23.4s audio, load 0.9s, transcribe 1.1s on cuda
```

Options: `--model` (default `large-v3-turbo`), `--language ru` to skip detection,
`--device cpu|cuda`, `--threads N`, `--model-dir DIR`.

`/path/to/teleclaude` is your checkout, or the installed plugin's folder (the release includes
`scripts/transcribe.py`).

## 3. Set up the bot (planned)

Add a `transcribe` section to `~/.config/teleclaude/config.yaml`, at the top level for every bot,
or under a bot to override it:

```yaml
transcribe:
  # The program and its arguments, as a list: no shell is involved. {input} is replaced by the
  # path of the downloaded audio; the command prints the text.
  command:
    - /opt/teleclaude-whisper/bin/python
    - /path/to/teleclaude/scripts/transcribe.py
    - --model-dir=/opt/teleclaude-whisper/models
    - "{input}"
  # Optional. Transcribe voice notes that reach the session, up to this long, as they arrive, so
  # the session gets the text right away. Default: off; everything is transcribed on request only.
  auto: 2m
  # Optional. Also transcribe round video notes (their sound track). Default: false.
  video-notes: true
  # Optional. Longer notes are never transcribed; the command is stopped after the timeout.
  max-duration: 10m
  timeout: 5m
```

How it behaves:

- **On request** by default: the session asks for a voice note's text with the transcribe tool.
  The text is stored with the message, so a note is never transcribed twice, and history shows it.
- **Automatically** with `auto`: voice notes up to that length that reach the session (your DM,
  allowed users, replies to the bot in groups) arrive already transcribed. Forwarded and
  history-only notes still wait for a request.
- While it transcribes, the chat shows the bot _recording a voice message_ (or _recording a video
  message_ for video notes) instead of _typing_.
- Transcripts are marked as such (`[voice 0:12, transcribed] …`). Machine transcription makes
  mistakes, so Claude should check with you before acting on a transcript in ways that are hard to
  undo.
- A voice note from you is an instruction like a typed one; from anyone else, the usual access
  rules apply.
- One transcription runs at a time. If the command fails, the note is marked
  `[voice 0:12, transcription failed]`; the audio can still be downloaded.

The audio is written to a private temporary file for the command and deleted afterwards.

## Using another tool

Any program that takes an audio file and prints its text can be the command: whisper.cpp, a script
calling a cloud service, and so on. The sidecar runs it with `{input}` replaced by the file path (an
`.ogg` voice note, or an `.mp4` video note), reads standard output as the text, and treats a
non-zero exit as a failure. Keep in mind that a cloud service receives the audio, and that any API
key belongs in that program's own configuration, not in teleclaude's.
