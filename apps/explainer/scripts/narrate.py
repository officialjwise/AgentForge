"""Generate the explainer narration, the scene timeline and the WebVTT captions.

Reads narration/script.json and writes:
  narration/clips/<line-id>.flac   one trimmed clip per narration line (24 kHz mono)
  narration/timeline.json          scene and line timings (seconds and frames) for the video
  narration/captions.en.vtt        captions synchronized to the clips

Speech: Kokoro-82M (Apache-2.0 weights) through kokoro-onnx (MIT). Model files live in
.cache/kokoro/ and are verified against the SHA-256 values below. Synthesis is cached by a hash
of the model, voice, speed and text, so unchanged lines are not regenerated.

Run from apps/explainer:  .venv/bin/python scripts/narrate.py
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "narration" / "script.json"
CLIPS = ROOT / "narration" / "clips"
TIMELINE = ROOT / "narration" / "timeline.json"
CAPTIONS = ROOT / "narration" / "captions.en.vtt"
CACHE = ROOT / ".cache"
MODEL = CACHE / "kokoro" / "kokoro-v1.0.onnx"
VOICES = CACHE / "kokoro" / "voices-v1.0.bin"

# Release assets of github.com/thewh1teagle/kokoro-onnx, tag model-files-v1.0 (hashed 2026-12-07).
MODEL_SHA256 = "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5"
VOICES_SHA256 = "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"

# CPU only: the CoreML provider recompiles for every new input length (about 3x slower here) and
# may round differently; pinning the provider keeps takes reproducible on this machine.
PROVIDER = "CPUExecutionProvider"
SAMPLE_RATE = 24_000
SILENCE_DB = -48.0  # trim threshold relative to full scale
PAD_BEFORE = 0.03  # seconds kept before the first audible sample
PAD_AFTER = 0.08  # seconds kept after the last audible sample
CUE_MAX_CHARS = 86  # longer lines are split into several caption cues
CUE_LINE_CHARS = 44  # a cue wraps onto two lines above this length


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_models() -> None:
    for path, expected in ((MODEL, MODEL_SHA256), (VOICES, VOICES_SHA256)):
        if not path.exists():
            sys.exit(f"Missing {path}. See apps/explainer/README.md (audio toolchain).")
        actual = sha256(path)
        if actual != expected:
            sys.exit(f"{path.name}: SHA-256 {actual} does not match the pinned {expected}.")


def trim(samples: np.ndarray) -> np.ndarray:
    threshold = 10 ** (SILENCE_DB / 20)
    audible = np.flatnonzero(np.abs(samples) > threshold)
    if audible.size == 0:
        raise ValueError("synthesized clip is silent")
    start = max(0, audible[0] - int(PAD_BEFORE * SAMPLE_RATE))
    end = min(samples.size, audible[-1] + int(PAD_AFTER * SAMPLE_RATE))
    out = samples[start:end].astype(np.float32)
    # 6 ms fades so trimmed edges never click.
    fade = int(0.006 * SAMPLE_RATE)
    ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
    out[:fade] *= ramp
    out[-fade:] *= ramp[::-1]
    return out


def synthesize(
    kokoro, text: str, voice: str, speed: float, lang: str, fixes: list[list[str]]
) -> np.ndarray:
    phonemes = kokoro.tokenizer.phonemize(text, lang)
    for old, new in fixes:
        phonemes = phonemes.replace(old, new)
    key = hashlib.sha256(
        json.dumps([MODEL_SHA256, VOICES_SHA256, PROVIDER, voice, speed, lang, phonemes]).encode()
    ).hexdigest()[:24]
    cached = CACHE / "tts" / f"{key}.npy"
    if cached.exists():
        return np.load(cached)
    samples, rate = kokoro.create(phonemes, voice=voice, speed=speed, lang=lang, is_phonemes=True)
    if rate != SAMPLE_RATE:
        raise ValueError(f"unexpected sample rate {rate}")
    cached.parent.mkdir(parents=True, exist_ok=True)
    np.save(cached, samples)
    return samples


def split_cues(text: str) -> list[str]:
    """Split a narration line into caption cues of at most CUE_MAX_CHARS characters."""
    if len(text) <= CUE_MAX_CHARS:
        return [text]
    # Prefer sentence and clause boundaries, then fall back to words.
    parts = re.split(r"(?<=[.?!:])\s+|(?<=,)\s+", text)
    cues: list[str] = []
    current = ""
    for part in parts:
        candidate = f"{current} {part}".strip()
        if len(candidate) <= CUE_MAX_CHARS:
            current = candidate
            continue
        if current:
            cues.append(current)
        current = part
    if current:
        cues.append(current)
    # Merge a very short trailing cue into its predecessor when it still fits.
    if len(cues) > 1 and len(cues[-1]) < 18 and len(cues[-2]) + len(cues[-1]) + 1 <= 100:
        last = cues.pop()
        cues[-1] = f"{cues[-1]} {last}"
    return cues


def wrap_cue(text: str) -> str:
    if len(text) <= CUE_LINE_CHARS:
        return text
    words = text.split()
    best, best_diff = text, math.inf
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        diff = abs(len(a) - len(b)) + (0 if len(a) <= len(b) + 8 else 4)
        if diff < best_diff:
            best, best_diff = f"{a}\n{b}", diff
    return best


def vtt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def main() -> None:
    script = json.loads(SCRIPT.read_text())
    fps: int = script["fps"]
    voice, speed, lang = script["voice"], float(script["speed"]), script["lang"]
    gap = float(script["lineGapSeconds"])

    fixes: list[list[str]] = script.get("phonemeFixes", [])

    verify_models()
    import onnxruntime  # imported late so a missing model fails fast
    from kokoro_onnx import Kokoro

    session = onnxruntime.InferenceSession(str(MODEL), providers=[PROVIDER])
    kokoro = Kokoro.from_session(session, str(VOICES))
    CLIPS.mkdir(parents=True, exist_ok=True)

    scenes_out = []
    cues: list[tuple[float, float, str]] = []
    clock = 0.0  # seconds; scenes start on whole frames
    expected_clips = set()
    for scene in script["scenes"]:
        start_frame = round(clock * fps)
        clock = start_frame / fps
        cursor = clock + float(scene["lead"])
        lines_out = []
        for i, line in enumerate(scene["lines"]):
            spoken = line.get("tts", line["text"])
            # Pacing: a line or a scene can set its own speed and the pause that follows it.
            line_speed = float(line.get("speed", scene.get("speed", speed)))
            samples = trim(synthesize(kokoro, spoken, voice, line_speed, lang, fixes))
            clip = CLIPS / f"{line['id']}.flac"
            sf.write(clip, samples, SAMPLE_RATE, subtype="PCM_16")
            expected_clips.add(clip.name)
            duration = samples.size / SAMPLE_RATE
            peak = float(np.max(np.abs(samples)))
            rms_db = 20 * math.log10(float(np.sqrt(np.mean(samples**2))) + 1e-12)
            lines_out.append(
                {
                    "id": line["id"],
                    "text": line["text"],
                    "clip": f"narration/clips/{clip.name}",
                    "start": round(cursor, 4),
                    "end": round(cursor + duration, 4),
                    "startFrame": round(cursor * fps),
                    "endFrame": round((cursor + duration) * fps),
                    "peak": round(peak, 4),
                    "rmsDb": round(rms_db, 2),
                }
            )
            # Captions: split long lines and share the clip's time by character count.
            parts = split_cues(line["text"])
            total_chars = sum(len(p) for p in parts)
            t = cursor
            for part in parts:
                span = duration * len(part) / total_chars
                cues.append((t, t + span, part))
                t += span
            cursor += duration
            if i < len(scene["lines"]) - 1:
                cursor += float(line.get("gap", scene.get("gap", gap)))
        end = max(cursor + float(scene["tail"]), clock + float(scene.get("minSeconds", 0)))
        duration_frames = math.ceil((end - clock) * fps)
        scenes_out.append(
            {
                "id": scene["id"],
                "startFrame": start_frame,
                "durationFrames": duration_frames,
                "start": round(clock, 4),
                "lines": lines_out,
            }
        )
        clock = (start_frame + duration_frames) / fps

    # Remove clips of lines that no longer exist.
    for stale in CLIPS.glob("*.flac"):
        if stale.name not in expected_clips:
            stale.unlink()

    total_frames = scenes_out[-1]["startFrame"] + scenes_out[-1]["durationFrames"]
    timeline = {
        "$comment": "Generated by scripts/narrate.py from narration/script.json. Do not edit.",
        "fps": fps,
        "width": 1920,
        "height": 1080,
        "durationFrames": total_frames,
        "durationSeconds": round(total_frames / fps, 3),
        "voice": voice,
        "speed": speed,
        "model": {"name": "Kokoro-82M v1.0 (ONNX)", "sha256": MODEL_SHA256},
        "scenes": scenes_out,
    }
    TIMELINE.write_text(json.dumps(timeline, indent=2) + "\n")

    vtt = ["WEBVTT", "", "NOTE AgentForge explainer captions, generated from narration/script.json.", ""]
    for n, (a, b, text) in enumerate(cues, start=1):
        # Leave a hair of space between consecutive cues so players never stack them.
        vtt += [str(n), f"{vtt_time(a)} --> {vtt_time(b - 0.02)}", wrap_cue(text), ""]
    CAPTIONS.write_text("\n".join(vtt))

    words = sum(len(l["text"].split()) for s in script["scenes"] for l in s["lines"])
    speech = sum(l["end"] - l["start"] for s in scenes_out for l in s["lines"])
    print(f"{len(cues)} cues, {words} words, speech {speech:.1f}s, video {total_frames / fps:.1f}s")
    for s in scenes_out:
        print(f"  {s['id']:<11} start {s['start']:7.2f}s  {s['durationFrames'] / fps:6.2f}s")


if __name__ == "__main__":
    main()
