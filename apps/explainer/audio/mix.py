"""Mix the narration over the score and the sound effects, and master the film soundtrack.

Reads narration/timeline.json, the narration clips it lists (24 kHz mono FLAC),
public/audio/music.wav (from audio/score.py) and public/audio/sfx.wav (from audio/sfx.py), and
writes public/audio/mix.wav: 48 kHz, stereo, 24-bit PCM, exactly the video length to the sample.

Steps:
  1. Place every narration clip at its exact `start` second (resampled 24 kHz -> 48 kHz with a
     polyphase filter, high-passed at 60 Hz to remove DC, centred in stereo).
  2. Duck the music under speech with a smooth envelope driven by the timeline (not by audio
     detection): about -9 dB, a 120 ms raised-cosine attack that finishes 30 ms before each line
     starts (look-ahead) and a 450 ms release. Gaps shorter than the release stay ducked, so the
     music never pumps between sentences. The effects follow the same envelope, but only -3 dB.
  3. Set the music bed so that, under speech, it sits MUSIC_UNDER_SPEECH_DB below the narration
     (both measured with ffmpeg's EBU R128 meter). In the gaps it lifts by the 9 dB of the duck.
  4. Add the effects. Their levels are designed in audio/sfx.py against narration at the target
     loudness, so that interface sounds sit just under the music bed and only the impacts rise
     above it; SFX_TRIM_DB moves all of them together.
  5. Normalize the sum to -16 LUFS integrated with a static gain. If the true peak would exceed
     -1.5 dBTP, a look-ahead peak limiter (15 ms look-ahead and hold, Hann-smoothed, no makeup
     gain) catches only the overshooting peaks; loudness is re-measured and re-trimmed.

The official loudness numbers come from ffmpeg 7 (`loudnorm` with print_format=json, `ebur128`).
The report then lists, per scene, the short-term loudness of the narration, the music and the
effects as they sit in the mix (audio/meter.py), checks the file for clicks, and locates the
impacts cued in audio/sfx.json in both stems. The mix is deterministic.

Run from apps/explainer (after scripts/narrate.py, audio/score.py and audio/sfx.py):
  .venv/bin/python audio/mix.py        (`pnpm audio` runs all three; `pnpm audio:sfx` the last two)
"""

from __future__ import annotations

import json
import math
import re
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.ndimage import minimum_filter1d
from scipy.signal import butter, resample_poly, sosfilt

import sfx as effects
from meter import BLOCK, block_power, clicks, integrated, lufs, onset_near, windowed

ROOT = Path(__file__).resolve().parent.parent
TIMELINE = ROOT / "narration" / "timeline.json"
MUSIC = ROOT / "public" / "audio" / "music.wav"
SFX = ROOT / "public" / "audio" / "sfx.wav"
OUT = ROOT / "public" / "audio" / "mix.wav"
CACHE = ROOT / ".cache"

SR = 48_000
TARGET_LUFS = -16.0
TARGET_TP = -1.5  # dBTP ceiling
DUCK_DB = -9.0
ATTACK = 0.12  # seconds
LOOKAHEAD = 0.03  # the attack finishes this long before speech starts
RELEASE = 0.45
MUSIC_UNDER_SPEECH_DB = 15.0  # ducked music sits this far below the narration, in LU
SFX_DUCK_DB = -3.0  # the effects dip this much under speech, on the music's envelope
SFX_TRIM_DB = 0.0  # moves every effect together; 0 keeps the levels designed in audio/sfx.py
LIMIT_WINDOW = 0.015  # seconds of limiter look-ahead and hold


def loudness(path: Path) -> dict[str, float]:
    """Integrated loudness, true peak and loudness range from ffmpeg's loudnorm analysis."""
    cmd = [
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-",
    ]  # fmt: skip
    err = subprocess.run(cmd, capture_output=True, text=True, check=True).stderr
    data = json.loads(err[err.rindex("{") : err.rindex("}") + 1])
    return {
        "I": float(data["input_i"]),
        "TP": float(data["input_tp"]),
        "LRA": float(data["input_lra"]),
    }


def ebur128(path: Path) -> str:
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true",
           "-f", "null", "-"]  # fmt: skip
    err = subprocess.run(cmd, capture_output=True, text=True, check=True).stderr
    summary = err[err.rindex("Summary:") :]
    keys = ("I:", "LRA:", "Peak:")
    rows = [" ".join(l.split()) for l in summary.splitlines() if l.strip().startswith(keys)]
    return " | ".join(rows)


def write(path: Path, x: np.ndarray) -> Path:
    sf.write(path, x.T, SR, subtype="FLOAT")
    return path


def raised_cosine(n: int) -> np.ndarray:
    return 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, max(n, 1)))


def duck_envelope(lines: list[dict], n: int) -> np.ndarray:
    """Gain in dB (0 or DUCK_DB with smooth ramps), driven by the narration timings."""
    db = np.zeros(n)
    atk, rel = int(ATTACK * SR), int(RELEASE * SR)
    ramp_down = DUCK_DB * raised_cosine(atk)
    ramp_up = DUCK_DB * raised_cosine(rel)[::-1]
    for line in lines:
        s = int(round(line["start"] * SR))
        e = int(round(line["end"] * SR))
        a = s - int(LOOKAHEAD * SR) - atk
        env = np.concatenate([ramp_down, np.full(max(0, e - (a + atk)), DUCK_DB), ramp_up])
        lo, hi = max(0, a), min(n, a + env.size)
        db[lo:hi] = np.minimum(db[lo:hi], env[lo - a : hi - a])
    return db


def limit(x: np.ndarray, ceiling: float) -> tuple[np.ndarray, float, float]:
    """Look-ahead peak limiter on sample peaks.

    Returns the limited signal, the maximum reduction in dB and the share of samples reduced by
    more than 0.1 dB.

    The gain is the minimum required gain over a window reaching WINDOW seconds ahead and behind
    (look-ahead and hold), smoothed by a Hann kernel half that wide. Every sample of the kernel
    around a peak lies inside that peak's window, so the smoothed gain never exceeds the gain the
    peak needs: nothing overshoots the ceiling, and the gain ramps down before the peak arrives.
    """
    peak = np.max(np.abs(x), axis=0)
    gain = np.minimum(1.0, ceiling / np.maximum(peak, 1e-12))
    half = int(LIMIT_WINDOW * SR)
    g = minimum_filter1d(gain, size=2 * half + 1, mode="nearest")
    kernel = np.hanning(half + 2)[1:-1]
    g = np.minimum(np.convolve(g, kernel / kernel.sum(), mode="same"), 1.0)
    max_red = float(-20 * np.log10(g.min()))
    share = float(np.mean(g < 10 ** (-0.1 / 20)))
    return x * g, max_red, share


def read_stem(path: Path, n: int, script: str) -> np.ndarray:
    if not path.exists():
        raise SystemExit(f"{path.relative_to(ROOT)} is missing; run audio/{script} first")
    x, rate = sf.read(path, dtype="float32", always_2d=True)
    if rate != SR or x.shape[0] != n:
        raise SystemExit(
            f"{path.relative_to(ROOT)} is {x.shape[0]} samples at {rate} Hz, but the timeline "
            f"needs {n} at {SR} Hz; run audio/{script} again"
        )
    return x.T


def scene_table(tl: dict, voice: np.ndarray, music: np.ndarray, fx: np.ndarray) -> None:
    """Short-term (3 s) and momentary (400 ms) loudness of each stem as it sits in the mix."""
    power = {"voice": 2 * block_power(voice), "music": block_power(music), "fx": block_power(fx)}

    def stat(name: str, a: int, b: int, blocks: int, pick: str) -> float:
        run = windowed(power[name][a:b], blocks)
        return float(lufs(run.max() if pick == "max" else run.mean()))

    print("per scene, LUFS as mixed (ST = 3 s short-term, M = 400 ms momentary):")
    print("  scene        narration ST mean   music ST mean / max   effects ST max / M max")
    for scene in tl["scenes"]:
        a = scene["startFrame"] * SR // tl["fps"] // BLOCK
        b = (scene["startFrame"] + scene["durationFrames"]) * SR // tl["fps"] // BLOCK
        print(
            f"  {scene['id']:<11} {stat('voice', a, b, 30, 'mean'):18.1f} "
            f"{stat('music', a, b, 30, 'mean'):15.1f} / {stat('music', a, b, 30, 'max'):5.1f} "
            f"{stat('fx', a, b, 30, 'max'):16.1f} / {stat('fx', a, b, 4, 'max'):5.1f}"
        )


def main() -> None:
    began = time.perf_counter()
    tl = json.loads(TIMELINE.read_text())
    n = tl["durationFrames"] * SR // tl["fps"]
    music = read_stem(MUSIC, n, "score.py")
    fx = read_stem(SFX, n, "sfx.py")

    lines = [line for scene in tl["scenes"] for line in scene["lines"]]
    voice = np.zeros(n)
    clip_edge = 0.0
    for line in lines:
        clip, rate = sf.read(ROOT / line["clip"], dtype="float64")
        up = resample_poly(clip, SR, rate)
        clip_edge = max(clip_edge, abs(float(up[0])), abs(float(up[-1])))
        s = int(round(line["start"] * SR))
        voice[s : s + up.size] += up[: max(0, n - s)]
    # The synthetic voice carries a little DC and sub-80 Hz noise; a 60 Hz high-pass removes both.
    voice = sosfilt(butter(2, 60, btype="highpass", fs=SR, output="sos"), voice)

    speech = np.zeros(n, dtype=bool)
    for line in lines:
        speech[int(round(line["start"] * SR)) : int(round(line["end"] * SR))] = True

    duck_db = duck_envelope(lines, n)
    music = music * (10 ** (duck_db / 20)).astype(np.float32)
    fx = fx * (10 ** (duck_db * (SFX_DUCK_DB / DUCK_DB) / 20)).astype(np.float32)
    del duck_db

    # Stem levels are set with audio/meter.py; ffmpeg then measures every candidate master.
    voice_lufs = integrated(2 * block_power(voice))
    under = integrated(block_power(music[:, speech]))
    music_db = (voice_lufs - MUSIC_UNDER_SPEECH_DB) - under
    fx_db = voice_lufs - TARGET_LUFS + SFX_TRIM_DB
    mix = voice + music.astype(np.float64) * 10 ** (music_db / 20)
    mix += fx * 10 ** (fx_db / 20)

    CACHE.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        d = Path(tmp)
        # Static gain to the target, then limit only if the true peak overshoots.
        master_db = TARGET_LUFS - integrated(block_power(mix))
        mix *= 10 ** (master_db / 20)
        loudest = int(np.argmax(np.max(np.abs(mix), axis=0)))
        before = (20 * math.log10(float(np.max(np.abs(mix[:, loudest])))), loudest / SR)
        limiter = (0.0, 0.0)
        ceiling_db = TARGET_TP - 0.4  # sample-peak ceiling; margin for inter-sample peaks
        for _ in range(6):
            stats = loudness(write(d / "check.wav", mix))
            if stats["TP"] <= TARGET_TP and abs(stats["I"] - TARGET_LUFS) <= 0.1:
                break
            if stats["TP"] > TARGET_TP:
                mix, mx, share = limit(mix, 10 ** (ceiling_db / 20))
                limiter = (max(limiter[0], mx), limiter[1] + share)
                ceiling_db -= 0.2
                stats = loudness(write(d / "check.wav", mix))
            trim = TARGET_LUFS - stats["I"]
            mix *= 10 ** (trim / 20)
            master_db += trim

        sf.write(OUT, mix.astype(np.float32).T, SR, subtype="PCM_24")
        del mix
        final = loudness(OUT)
    # The music bed against the narration under speech, on the final (pre-limiter) scale.
    bed = integrated(block_power(music[:, speech])) + music_db + master_db
    voc = integrated(2 * block_power(voice[speech])) + master_db

    out, rate = sf.read(OUT, dtype="float32", always_2d=True)
    out = out.T
    assert rate == SR and out.shape[1] == n, "length or rate mismatch"
    assert np.isfinite(out).all()
    frames = f"{tl['durationFrames']} frames at {tl['fps']} fps"
    print(f"length {out.shape[1]} samples = {out.shape[1] / SR:.4f} s (video {frames}): match")
    print(f"integrated {final['I']:.1f} LUFS, true peak {final['TP']:.1f} dBTP, "
          f"LRA {final['LRA']:.1f} LU")  # fmt: skip
    print(f"ffmpeg ebur128: {ebur128(OUT)}")
    print(f"audio/meter.py reads the same file as {integrated(block_power(out)):.1f} LUFS")
    print(f"narration under speech {voc:.1f} LUFS; ducked music under speech {bed:.1f} LUFS "
          f"({voc - bed:.1f} LU below)")  # fmt: skip
    print(f"music gain {music_db:+.1f} dB, effects gain {fx_db:+.1f} dB, master gain "
          f"{master_db:+.1f} dB; peak limiter max {limiter[0]:.1f} dB, active on "
          f"{limiter[1]:.2%} of the runtime (loudest peak before it: {before[0]:+.1f} dBFS at "
          f"{before[1]:.2f} s)")  # fmt: skip
    scene_table(
        tl,
        voice * 10 ** (master_db / 20),
        music * np.float32(10 ** ((music_db + master_db) / 20)),
        fx * np.float32(10 ** ((fx_db + master_db) / 20)),
    )

    # Clicks: clip edges, the largest step, the loudest burst above 16 kHz, and the ends.
    found = clicks(out)
    ends = max(float(np.max(np.abs(out[:, :240]))), float(np.max(np.abs(out[:, -240:]))))
    print(f"clicks: narration clips start and end within {20 * math.log10(clip_edge + 1e-12):.0f} "
          f"dBFS of zero; largest sample-to-sample step {found['step']:.4f} of 2.0 at "
          f"{found['step_at']:.2f} s; loudest millisecond above 16 kHz {found['burst_db']:.0f} "
          f"dBFS at {found['burst_at']:.2f} s ({found['burst']:.1f}x the 99.9th percentile); "
          f"first and last 5 ms peak {20 * math.log10(ends + 1e-12):.0f} dBFS")  # fmt: skip

    # The impacts the cue sheet asks for, located in the two stems on disk.
    hits, _ = effects.resolve(effects.read_sheet(effects.SHEET), tl)
    stems = {"sfx.wav": read_stem(SFX, n, "sfx.py").mean(axis=0)}
    stems["music.wav"] = read_stem(MUSIC, n, "score.py").mean(axis=0)
    for hit in (h for h in hits if h.sound == "impact"):
        for name, mono in stems.items():
            at, step = onset_near(mono, hit.frame / tl["fps"])
            late = at * tl["fps"] - hit.frame
            verdict = "ok" if abs(late) <= 0.5 and step >= 6 else "no hit found here"
            print(f"impact at frame {hit.frame:.0f} ({hit.label}) in {name}: onset at frame "
                  f"{at * tl['fps']:.2f} ({late:+.2f} frames, step {step:.1f} dB): {verdict}")  # fmt: skip
    print(f"wrote {OUT.relative_to(ROOT)} in {time.perf_counter() - began:.1f}s")


if __name__ == "__main__":
    main()
