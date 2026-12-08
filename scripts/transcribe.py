#!/usr/bin/env python3
"""Transcribes one voice note (or any audio or video file) and prints the text.

A command for teleclaude's `transcribe` setting, built on faster-whisper:

    python3 transcribe.py [--model large-v3-turbo] [--device auto] [--language ru] FILE
    python3 transcribe.py --download-only [--model large-v3-turbo] [--model-dir DIR]

The text goes to standard output; the detected language and timings to
standard error. Exits non-zero on failure. Uses the GPU when one is usable
(including NVIDIA libraries installed as pip wheels next to faster-whisper),
else the CPU. See docs/transcription.md.
"""

import argparse
import glob
import os
import sys
import time

REEXEC_MARK = "TELECLAUDE_TRANSCRIBE_REEXEC"


def pip_cuda_libs() -> list[str]:
    """NVIDIA library folders from pip wheels (nvidia-cublas-cu12, nvidia-cudnn-cu12)."""
    found = []
    for base in sys.path:
        found += glob.glob(os.path.join(base, "nvidia", "*", "lib"))
    return found


def ensure_cuda_libs_on_path() -> None:
    # The dynamic loader reads LD_LIBRARY_PATH only at start-up, so re-run once with it set.
    libs = pip_cuda_libs()
    current = os.environ.get("LD_LIBRARY_PATH", "")
    missing = [lib for lib in libs if lib not in current.split(":")]
    if missing and os.environ.get(REEXEC_MARK) != "1":
        env = dict(os.environ, LD_LIBRARY_PATH=":".join(missing + ([current] if current else [])))
        env[REEXEC_MARK] = "1"
        os.execve(sys.executable, [sys.executable, *sys.argv], env)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("file", nargs="?")
    parser.add_argument("--model", default="large-v3-turbo", help="model name or path")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    parser.add_argument("--compute-type", default=None, help="default: float16 on GPU, int8 on CPU")
    parser.add_argument("--language", default=None, help="e.g. ru, en; default: detect")
    parser.add_argument("--threads", type=int, default=0, help="CPU threads (0: automatic)")
    parser.add_argument("--model-dir", default=None, help="where models are stored and downloaded")
    parser.add_argument(
        "--download-only", action="store_true", help="download the model (if needed) and exit"
    )
    args = parser.parse_args()
    if args.file is None and not args.download_only:
        parser.error("a file to transcribe is required")

    if args.download_only:
        from faster_whisper import WhisperModel

        WhisperModel(args.model, device="cpu", compute_type="int8", download_root=args.model_dir)
        print(f"transcribe: {args.model} is ready", file=sys.stderr)
        return 0

    ensure_cuda_libs_on_path()
    import ctranslate2
    from faster_whisper import WhisperModel

    devices = [args.device] if args.device != "auto" else (
        ["cuda", "cpu"] if ctranslate2.get_cuda_device_count() > 0 else ["cpu"]
    )
    started = time.time()
    model = None
    for device in devices:
        compute = args.compute_type or ("float16" if device == "cuda" else "int8")
        try:
            model = WhisperModel(
                args.model,
                device=device,
                compute_type=compute,
                cpu_threads=args.threads,
                download_root=args.model_dir,
            )
            break
        except Exception as error:  # noqa: BLE001 - fall back to the next device
            print(f"transcribe: {device} unavailable ({error}); trying the next", file=sys.stderr)
    if model is None:
        print("transcribe: no usable device", file=sys.stderr)
        return 1
    loaded = time.time()
    segments, info = model.transcribe(args.file, language=args.language, beam_size=5, vad_filter=True)
    text = " ".join(segment.text.strip() for segment in segments).strip()
    print(text)
    print(
        f"transcribe: {info.language} ({info.language_probability:.2f}), {info.duration:.1f}s audio,"
        f" load {loaded - started:.1f}s, transcribe {time.time() - loaded:.1f}s on {device}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
