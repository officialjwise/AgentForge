"""Sound effects for the AgentForge product film (V2): the engine and the palette.

Reads the cue sheet audio/sfx.json and narration/timeline.json, and writes public/audio/sfx.wav:
48 kHz, stereo, 24-bit PCM, exactly as long as the video. audio/mix.py lays it under the narration
with the score. Editing the cue sheet needs only `pnpm audio:sfx` (this script, then the mix).

Every sound is synthesized here from oscillators and filtered noise: no samples, recordings or
third-party audio, so the effects are original work with no licence obligations. The output is
deterministic. Each sound's noise is seeded from its name and the frame it lands on, so editing
one cue never changes how another sounds.

THE CUE SHEET (audio/sfx.json)

A JSON list. Each object places one sound; a string is a comment. One cue per line reads best:

  { "sound": "tick", "scene": "plan", "line": "plan-2", "phrase": "milestones" }
  { "sound": "impact", "scene": "title", "frame": 30 }

When the sound plays (frames are video frames):

  scene, line           the frame that narration line starts
  scene, line, phrase   the frame the phrase is spoken, estimated exactly as cue() does in
                        src/timeline.ts: line start + round(line length x position of the phrase
                        in the caption text / length of the text). The phrase must match the
                        caption text exactly, capitals included; its first occurrence counts.
  scene, frame          a frame counted from the start of the scene (negative reaches back into
                        the scene before)
  scene                 the start of the scene
  frame                 without a scene: a frame of the whole film
  offset                frames added to any of the above; negative is earlier. Default 0.

  `scene` may be left out when `line` is given. Frames and offsets may be fractions.

How it plays:

  gain     level as a factor; 1.0 is the sound's designed level, 0.5 is 6 dB quieter. Default 1.0.
  pan      -1 (left) to 1 (right). Default 0.
  dur      length in seconds, for the sounds marked (dur) below. Other sounds ignore it.
  align    "start": the sound begins on the frame (the default). "end": it finishes on the frame.
           "center": its middle is on the frame. riser and swell default to "end", so they land.
  repeat   { "count": 5, "every": 4 } plays it 5 times, 4 frames apart. Optional "gain" (factor
           applied at each repeat) and "pan" (added at each repeat) make a run fade or travel.
  name     a label for the printout. Optional.
  off      true keeps the cue in the file but silences it.

The reader is forgiving: trailing commas, lines that start with //, and keys that start with $ or
// are accepted. An unknown key is reported and ignored. An unknown sound, scene, line or phrase
stops the run with every such mistake listed by line number, so nothing is silently dropped.

THE PALETTE (levels are designed against the finished film: narration at -16 LUFS)

  Movement   whoosh (dur 0.7)   soft pass-by, left to right          whoosh-long (dur 1.6)   deeper
             riser (dur 2.0)    noise and tone climbing to the frame  swell (dur 2.5)   low crescendo
             scan (dur 1.2)     narrow sweep travelling left to right
  Weight     impact   deep hit with a crisp edge and wide air       impact-soft   the same, smaller
             sub-drop falling sub tone                              pulse   soft low thump
             fail     low thud                                      stamp   heavy approval thunk
  Interface  tick     small bright tick                             click   lower button click
             type (dur 0.8)   burst of key presses                  blip    short data tone
             lock     two-part latch                                shutter camera shutter
             page     page turn                                     glitch  broken-data flicker
  Tone       chime    two-note success (F, C)                       alert   soft two-pulse warning
             seal     evidence stamp: thunk and a short shimmer     shimmer high sparkle
  Beds       stream (dur 4.0)   data-stream texture                 room (dur 6.0)   room tone

Run `.venv/bin/python audio/sfx.py --palette` to print each sound's measured peak and loudness.

Run from apps/explainer (after scripts/narrate.py):
  .venv/bin/python audio/sfx.py && .venv/bin/python audio/mix.py        (or `pnpm audio:sfx`)
"""

from __future__ import annotations

import difflib
import json
import math
import re
import sys
import time
import warnings
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf
from scipy.signal import butter, istft, oaconvolve, sosfilt, stft

from meter import block_power, clicks, lufs, onset_near, windowed

ROOT = Path(__file__).resolve().parent.parent
TIMELINE = ROOT / "narration" / "timeline.json"
SHEET = ROOT / "audio" / "sfx.json"
OUT = ROOT / "public" / "audio" / "sfx.wav"

SR = 48_000
SEED = 20_261_207
REVERB_LEVEL = 0.5  # level of the shared room reverb return
CUE_KEYS = {
    "sound", "scene", "line", "phrase", "frame", "offset", "gain", "pan", "dur", "align",
    "repeat", "name", "off",
}  # fmt: skip
REPEAT_KEYS = {"count", "every", "gain", "pan"}


# --- Building blocks --------------------------------------------------------------------------


def db(level: float) -> float:
    return 10 ** (level / 20)


def raised_cosine(n: int) -> np.ndarray:
    return 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, max(n, 1)))


def seconds(dur: float) -> np.ndarray:
    return np.arange(int(dur * SR)) / SR


def unit(x: np.ndarray) -> np.ndarray:
    return x / (np.max(np.abs(x)) + 1e-12)


def decay(t: np.ndarray, tau: float, attack: float = 0.001) -> np.ndarray:
    """Linear attack from zero, then an exponential decay with time constant tau."""
    return np.minimum(1.0, t / attack) * np.exp(-t / tau)


def glide(freq: np.ndarray) -> np.ndarray:
    """Sine whose frequency follows `freq` (Hz per sample), starting at zero phase."""
    return np.sin(2 * math.pi * np.cumsum(freq) / SR)


def tone(t: np.ndarray, freq: float, phase: float = 0.0) -> np.ndarray:
    return np.sin(2 * math.pi * freq * t + phase)


def band(x: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, [lo, hi], btype="bandpass", fs=SR, output="sos"), x, axis=-1)


def lowpass(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, fc, btype="lowpass", fs=SR, output="sos"), x, axis=-1)


def highpass(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, fc, btype="highpass", fs=SR, output="sos"), x, axis=-1)


def place(x: np.ndarray, pan: float) -> np.ndarray:
    """Mono to stereo at a fixed position; unity in both channels at the centre."""
    angle = (min(1.0, max(-1.0, pan)) + 1) * math.pi / 4
    return np.stack([x * math.sqrt(2) * math.cos(angle), x * math.sqrt(2) * math.sin(angle)])


def travel(x: np.ndarray, start: float, end: float) -> np.ndarray:
    """Mono to stereo, moving from one position to another over the length of the sound."""
    angle = (np.linspace(start, end, x.size) + 1) * math.pi / 4
    return np.stack([x * math.sqrt(2) * np.cos(angle), x * math.sqrt(2) * np.sin(angle)])


def add(out: np.ndarray, x: np.ndarray, at: float, gain: float = 1.0) -> None:
    """Add x into the stereo buffer `out` at `at` seconds, clipped to the buffer."""
    if x.ndim == 1:
        x = np.stack([x, x])
    a = int(at * SR)
    b = min(out.shape[1], a + x.shape[1])
    if b > a >= 0:
        out[:, a:b] += gain * x[:, : b - a]


def finish(
    x: np.ndarray, peak: float | None = None, rms: float | None = None, fade: float = 0.006
) -> np.ndarray:
    """Stereo float32 at its designed level, starting and ending on exactly zero."""
    x = np.array(x, dtype=np.float64)
    if x.ndim == 1:
        x = np.stack([x, x])
    n = x.shape[1]
    head, tail = min(14, n // 4), min(int(fade * SR), n // 4)
    x[:, :head] *= raised_cosine(head)
    x[:, n - tail :] *= raised_cosine(tail)[::-1]
    if peak is not None:
        x *= db(peak) / (np.max(np.abs(x)) + 1e-12)
    if rms is not None:
        x *= db(rms) / (math.sqrt(float(np.mean(x * x))) + 1e-12)
    return x.astype(np.float32)


NPER, HOP = 1024, 256


def shaped_noise(rng: np.random.Generator, n: int, mask: Callable, channels: int = 2) -> np.ndarray:
    """White noise through a spectral mask that changes over time; unit RMS per channel.

    `mask(f, u)` gets frequencies in Hz as a column and progress 0..1 through the sound as a row,
    and returns the gain for each bin of each frame. This is how the sweeps are made.
    """
    x = rng.standard_normal((channels, n + 2 * NPER))
    f, frames, z = stft(x, fs=SR, nperseg=NPER, noverlap=NPER - HOP, boundary=None, padded=True)
    u = np.clip((frames * SR - NPER) / max(n, 1), 0.0, 1.0)
    z = z * mask(f[:, None], u[None, :])[None]
    with warnings.catch_warnings():  # the unpadded edges it warns about are cut off below
        warnings.simplefilter("ignore", UserWarning)
        _, y = istft(z, fs=SR, nperseg=NPER, noverlap=NPER - HOP, boundary=False)
    y = y[:, NPER : NPER + n]
    return y / (np.sqrt(np.mean(y * y, axis=1, keepdims=True)) + 1e-12)


def moving_band(f: np.ndarray, centre: np.ndarray, width: float) -> np.ndarray:
    """Band `width` octaves wide around a moving centre, with the same energy wherever it is."""
    octaves = np.log2(np.maximum(f, 20.0)) - np.log2(centre)
    return np.exp(-0.5 * (octaves / width) ** 2) / np.sqrt(centre)


def widen(y: np.ndarray, env: np.ndarray, start: float, end: float, side: float) -> np.ndarray:
    """Two noise channels as a moving centre image plus a little uncorrelated width."""
    mid, diff = (y[0] + y[1]) / 2, (y[0] - y[1]) / 2
    return travel(mid * env, start, end) + side * np.stack([diff, -diff]) * env


# --- The palette ------------------------------------------------------------------------------


def whoosh(rng: np.random.Generator, dur: float, deep: bool = False) -> np.ndarray:
    n = int(dur * SR)
    lo, hi, end, width = (150.0, 1500.0, 240.0, 0.95) if deep else (300.0, 2600.0, 520.0, 0.8)

    def centre(u: np.ndarray) -> np.ndarray:
        up = lo * (hi / lo) ** (np.clip(u * 2, 0, 1) ** 0.85)
        down = hi * (end / hi) ** np.clip(u * 2 - 1, 0, 1)
        return np.where(u < 0.5, up, down)

    y = shaped_noise(rng, n, lambda f, u: moving_band(f, centre(u), width))
    u = np.linspace(0.0, 1.0, n)
    env = np.where(u < 0.5, (u * 2) ** 2.4, np.clip(2 - u * 2, 0, 1) ** 1.8)
    out = widen(y, env, -0.55, 0.55, 0.6)
    if deep:
        out += 0.7 * unit(lowpass(rng.standard_normal(n), 140)) * env
    return finish(out, peak=-19 if deep else -20, fade=0.02)


def whoosh_long(rng: np.random.Generator, dur: float) -> np.ndarray:
    return whoosh(rng, dur, deep=True)


def riser(rng: np.random.Generator, dur: float) -> np.ndarray:
    n = int(dur * SR)
    y = shaped_noise(
        rng, n, lambda f, u: moving_band(f, 240.0 * (5200.0 / 240.0) ** (u**1.15), 0.45)
    )
    u = np.linspace(0.0, 1.0, n)
    env = u**2.3
    out = 0.8 * y * env
    # A tone climbing an octave (A3 to A4) with a tremolo that quickens gives the rise a pitch.
    rise = glide(220.0 * 2.0 ** (u**1.5))
    tremolo = 1 + 0.25 * np.sin(2 * math.pi * np.cumsum(4.0 + 9.0 * u) / SR)
    out += 0.5 * rise * tremolo * u**2.0
    return finish(out, peak=-18, fade=0.012)


def swell(rng: np.random.Generator, dur: float) -> np.ndarray:
    release = 0.14  # the swell lets go just after the frame it lands on
    n = int(dur * SR)
    total = n + int(release * SR)

    def opening(f: np.ndarray, u: np.ndarray) -> np.ndarray:
        cutoff = 240.0 * (2400.0 / 240.0) ** u
        pink = 1 / np.sqrt(np.maximum(f, 40.0))
        return pink * (f * f / (f * f + 90.0**2)) / (1 + (f / cutoff) ** 4)

    y = shaped_noise(rng, total, lambda f, u: opening(f, np.clip(u * total / n, 0, 1)))
    t = np.arange(total) / SR
    u = np.clip(np.arange(total) / n, 0.0, 1.0)
    env = u**1.8
    env[n:] = raised_cosine(total - n)[::-1]
    # D and A under the noise, slightly detuned between the channels.
    drone = np.stack(
        [
            tone(t, 146.83 * (1 + cents)) + 0.7 * tone(t, 220.0 * (1 - cents), 1.3)
            for cents in (0.002, -0.002)
        ]
    )
    out = (0.9 * y + 0.5 * drone) * env
    return finish(out, peak=-20, fade=0.01)


def scan(rng: np.random.Generator, dur: float) -> np.ndarray:
    n = int(dur * SR)
    y = shaped_noise(rng, n, lambda f, u: moving_band(f, 500.0 * (5200.0 / 500.0) ** u, 0.2))
    u = np.linspace(0.0, 1.0, n)
    edge_in, edge_out = max(1, int(0.15 * n)), max(1, int(0.3 * n))
    env = np.ones(n)
    env[:edge_in] = raised_cosine(edge_in)
    env[n - edge_out :] = raised_cosine(edge_out)[::-1]
    out = widen(y, env, -0.7, 0.7, 0.35)
    out += travel(0.22 * glide(500.0 * (5200.0 / 500.0) ** u) * env, -0.7, 0.7)
    return finish(out, peak=-23, fade=0.02)


def impact(rng: np.random.Generator, dur: float, soft: bool = False) -> np.ndarray:
    t = seconds(1.8 if soft else 2.8)
    low = (46.0 + 60.0 * np.exp(-t / 0.06)) if soft else (40.0 + 75.0 * np.exp(-t / 0.07))
    boom = glide(low) * decay(t, 0.24 if soft else 0.42, 0.003)
    knock = lowpass(rng.standard_normal(t.size), 520.0) * decay(t, 0.06 if soft else 0.09, 0.0015)
    edge = band(rng.standard_normal(t.size), 1800.0, 6500.0) * decay(
        t, 0.008 if soft else 0.012, 0.0004
    )
    air = band(rng.standard_normal((2, t.size)), 1500.0, 6000.0) * decay(
        t, 0.25 if soft else 0.45, 0.004
    )
    centre = unit(boom) + 0.75 * unit(knock) + (0.25 if soft else 0.45) * unit(edge)
    out = np.stack([centre, centre]) + 0.14 * air / (np.max(np.abs(air)) + 1e-12)
    return finish(out, peak=-13 if soft else -7, fade=0.2)


def impact_soft(rng: np.random.Generator, dur: float) -> np.ndarray:
    return impact(rng, dur, soft=True)


def sub_drop(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(1.5)
    low = 30.0 + 62.0 * np.exp(-t / 0.28)
    attack = np.minimum(1.0, t / 0.02)
    x = glide(low) * attack * np.exp(-t / 0.5)
    x += 0.12 * np.sin(4 * math.pi * np.cumsum(low) / SR) * attack * np.exp(-t / 0.3)
    return finish(x, peak=-15, fade=0.2)


def pulse(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.55)
    low = 58.0 + 26.0 * np.exp(-t / 0.06)
    attack = np.minimum(1.0, t / 0.014)
    x = glide(low) * attack * np.exp(-t / 0.13)
    x += 0.2 * np.sin(4 * math.pi * np.cumsum(low) / SR) * attack * np.exp(-t / 0.08)
    return finish(x, peak=-21, fade=0.05)


def fail(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.55)
    low = 58.0 + 90.0 * np.exp(-t / 0.05)
    body = glide(low) * decay(t, 0.11, 0.003)
    overtone = np.sin(4 * math.pi * np.cumsum(low) / SR) * decay(t, 0.06, 0.003)
    thud = lowpass(rng.standard_normal(t.size), 380.0) * decay(t, 0.035, 0.002)
    return finish(unit(body) + 0.25 * unit(overtone) + 0.6 * unit(thud), peak=-18, fade=0.05)


def stamp(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.6)
    body = glide(66.0 + 95.0 * np.exp(-t / 0.035)) * decay(t, 0.075, 0.002)
    thud = lowpass(rng.standard_normal(t.size), 850.0) * decay(t, 0.022, 0.001)
    snap = band(rng.standard_normal(t.size), 1200.0, 4200.0) * decay(t, 0.003, 0.0003)
    return finish(unit(body) + 0.8 * unit(thud) + 0.3 * unit(snap), peak=-17, fade=0.05)


def tick(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.06)
    snap = band(rng.standard_normal(t.size), 2400.0, 6500.0) * decay(t, 0.0028, 0.0003)
    ping = tone(t, 3300.0 * (1 + rng.uniform(-0.03, 0.03))) * decay(t, 0.009, 0.0005)
    return finish(unit(snap) + 0.55 * unit(ping), peak=-22)


def click(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.08)
    body = tone(t, 1150.0) * decay(t, 0.006, 0.0004)
    snap = band(rng.standard_normal(t.size), 900.0, 4200.0) * decay(t, 0.002, 0.0003)
    low = tone(t, 320.0) * decay(t, 0.012, 0.001)
    return finish(unit(body) + 0.7 * unit(snap) + 0.35 * unit(low), peak=-21)


def typing(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int((dur + 0.08) * SR)))
    t = seconds(0.06)
    at = float(rng.uniform(0.0, 0.03))
    while at < dur - 0.03:
        lo = float(rng.uniform(1300.0, 2200.0))
        key = unit(band(rng.standard_normal(t.size), lo, lo * 2.6) * decay(t, 0.0022, 0.0003))
        key += 0.45 * tone(t, float(rng.uniform(240.0, 420.0))) * decay(t, 0.007, 0.0006)
        add(out, place(key, float(rng.uniform(-0.3, 0.3))), at, float(rng.uniform(0.55, 1.0)))
        at += float(rng.uniform(0.055, 0.12))
        if rng.random() < 0.12:  # a short hesitation now and then
            at += float(rng.uniform(0.08, 0.2))
    return finish(out, peak=-26)


def blip(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.1)
    pitch = float(rng.choice([1174.66, 1396.91, 1760.0, 2093.0]))  # D, F, A, C
    phase = 2 * math.pi * np.cumsum(pitch * (1 + 0.04 * np.exp(-t / 0.006))) / SR
    x = np.sin(phase) * decay(t, 0.016, 0.0008) + 0.18 * np.sin(2 * phase) * decay(t, 0.008, 0.0008)
    return finish(x, peak=-25)


def lock(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(0.42 * SR)))
    t = seconds(0.3)

    def latch(partials: list[float], tau: float) -> np.ndarray:
        ring = sum(
            tone(t, f, float(rng.uniform(0, 6.28))) * decay(t, tau * float(rng.uniform(0.8, 1.2)))
            / (i + 1)
            for i, f in enumerate(partials)
        )
        snap = band(rng.standard_normal(t.size), 2000.0, 6000.0) * decay(t, 0.0025, 0.0003)
        return unit(ring) + 0.8 * unit(snap)

    add(out, latch([2100.0, 3350.0, 4870.0], 0.022), 0.0, 0.7)
    second = latch([1480.0, 2630.0, 3920.0, 5200.0], 0.034)
    second += 0.4 * tone(t, 240.0) * decay(t, 0.012, 0.001)
    add(out, second, 0.075)
    return finish(out, peak=-20)


def shutter(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(0.22 * SR)))
    t = seconds(0.1)

    def clack(lo: float, hi: float, ring: float, tau: float) -> np.ndarray:
        snap = band(rng.standard_normal(t.size), lo, hi) * decay(t, tau, 0.0003)
        return unit(snap) + 0.5 * tone(t, ring) * decay(t, tau * 1.6, 0.0005)

    add(out, clack(1400.0, 4800.0, 640.0, 0.0035), 0.0)
    slide = seconds(0.05)
    blades = band(rng.standard_normal(slide.size), 2200.0, 5200.0) * np.sin(
        math.pi * slide / 0.05
    )
    add(out, 0.12 * unit(blades), 0.012)
    add(out, clack(2000.0, 6500.0, 880.0, 0.003), 0.062, 0.85)
    return finish(out, peak=-20)


def page(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(0.5)
    u = t / t[-1]
    noise = rng.standard_normal((2, t.size))
    paper = band(noise, 1300.0, 7000.0) * (1 - u) + 1.6 * band(noise, 700.0, 3500.0) * u
    flick = np.exp(-0.5 * ((t - 0.03) / 0.012) ** 2)
    swish = 0.8 * np.exp(-0.5 * ((t - 0.2) / 0.09) ** 2)
    flutter = np.clip(1 + 0.6 * unit(lowpass(rng.standard_normal(t.size), 70.0)), 0.2, None)
    return finish(paper * (flick + swish) * flutter, peak=-24, fade=0.03)


def glitch(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(0.34 * SR)))
    at = 0.0
    for _ in range(int(rng.integers(3, 6))):
        k = int(float(rng.uniform(0.006, 0.028)) * SR)
        if rng.random() < 0.5:  # held noise, like a stuck value
            hold = int(rng.integers(6, 40))
            piece = np.repeat(rng.uniform(-1.0, 1.0, k // hold + 1), hold)[:k]
        else:  # a hard-edged tone
            piece = 0.6 * np.sign(tone(np.arange(k) / SR, float(rng.uniform(300.0, 2600.0)), 0.1))
        edge = min(48, k // 3)
        piece[:edge] *= raised_cosine(edge)
        piece[k - edge :] *= raised_cosine(edge)[::-1]
        add(out, place(piece, float(rng.uniform(-0.6, 0.6))), at, float(rng.uniform(0.5, 1.0)))
        at += k / SR + float(rng.uniform(0.004, 0.03))
    out = highpass(lowpass(out, 5500.0), 180.0)[:, : int((at + 0.03) * SR)]
    return finish(out, peak=-22, fade=0.01)


def bell(t: np.ndarray, pitch: float, tau: float) -> np.ndarray:
    partials = ((1.0, 1.0, 1.0), (2.0, 0.28, 0.6), (3.01, 0.1, 0.4), (4.2, 0.05, 0.3))
    return sum(a * tone(t, pitch * r) * decay(t, tau * k, 0.003) for r, a, k in partials)


def chime(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(1.4 * SR)))
    t = seconds(1.3)
    add(out, place(bell(t, 698.46, 0.26), -0.2), 0.0, 0.9)  # F5
    add(out, place(bell(t, 1046.5, 0.34), 0.2), 0.085)  # C6
    return finish(out, peak=-24, fade=0.1)


def alert(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(0.42 * SR)))
    t = seconds(0.24)
    # D and E-flat together beat against each other: uneasy, never shrill.
    pair = tone(t, 587.33) + 0.8 * tone(t, 622.25) + 0.25 * tone(t, 1174.66)
    env = np.minimum(1.0, t / 0.006) * np.exp(-t / 0.05)
    add(out, pair * env, 0.0)
    add(out, pair * env, 0.15, 0.75)
    return finish(lowpass(out, 3000.0), peak=-21, fade=0.03)


def seal(rng: np.random.Generator, dur: float) -> np.ndarray:
    t = seconds(1.0)
    thunk = glide(88.0 + 100.0 * np.exp(-t / 0.03)) * decay(t, 0.055, 0.002)
    press = band(rng.standard_normal(t.size), 700.0, 3200.0) * decay(t, 0.0045, 0.0004)
    centre = unit(thunk) + 0.55 * unit(press)
    out = np.stack([centre, centre])
    # The shimmer: a few high partials (A, C, D, F, A) that ring for a quarter of a second.
    late = np.maximum(t - 0.018, 0.0)
    for i, pitch in enumerate((3520.0, 4186.0, 4698.6, 5587.7, 7040.0)):
        ring = tone(t, pitch * (1 + float(rng.uniform(-0.003, 0.003))), float(rng.uniform(0, 6.28)))
        ring *= np.minimum(1.0, late / 0.004) * np.exp(-late / float(rng.uniform(0.14, 0.26)))
        out += 0.2 / math.sqrt(i + 1) * place(ring, float(rng.uniform(-0.6, 0.6)))
    return finish(out, peak=-19, fade=0.1)


def shimmer(rng: np.random.Generator, dur: float) -> np.ndarray:
    out = np.zeros((2, int(1.6 * SR)))
    t = seconds(0.8)
    scale = (2349.3, 2793.8, 3136.0, 3520.0, 4186.0, 4698.6, 5587.7)  # D, F, G, A, C, D, F
    for _ in range(14):
        at = float(rng.uniform(0.0, 0.75)) ** 1.3
        pitch = float(rng.choice(scale)) * (1 + float(rng.uniform(-0.002, 0.002)))
        grain = tone(t, pitch, float(rng.uniform(0, 6.28)))
        grain *= decay(t, float(rng.uniform(0.12, 0.3)), 0.004)
        level = float(rng.uniform(0.4, 1.0)) * (1 - at)
        add(out, place(grain, float(rng.uniform(-0.8, 0.8))), at, level)
    n = out.shape[1]
    haze = band(rng.standard_normal((2, n)), 5000.0, 9000.0)
    out += 0.1 * unit(haze) * np.sin(math.pi * np.linspace(0.0, 1.0, n)) ** 2 * np.max(np.abs(out))
    return finish(out, peak=-24, fade=0.2)


def stream(rng: np.random.Generator, dur: float) -> np.ndarray:
    n = int(dur * SR)
    out = np.zeros((2, n))
    t = seconds(0.016)
    grains = [tone(t, f) * decay(t, 0.0035, 0.0004) for f in np.geomspace(2000.0, 6200.0, 8)]
    for at in np.sort(rng.uniform(0.0, max(dur - 0.02, 0.0), int(dur * 26))):
        grain = grains[int(rng.integers(len(grains)))]
        add(out, place(grain, float(rng.uniform(-0.9, 0.9))), float(at), float(rng.uniform(0.25, 1)) ** 2)
    out += 0.05 * unit(band(rng.standard_normal((2, n)), 3000.0, 7000.0))
    out *= 0.8 + 0.2 * np.sin(2 * math.pi * 0.7 * np.arange(n) / SR + float(rng.uniform(0, 6.28)))
    return finish(bed_fades(out, 0.5, 0.8), peak=-24)


def room(rng: np.random.Generator, dur: float) -> np.ndarray:
    n = int(dur * SR)
    noise = rng.standard_normal((2, n))
    low = lowpass(noise, 220.0)
    mid = band(noise, 300.0, 1400.0)
    out = low / np.sqrt(np.mean(low * low)) + 0.12 * mid / np.sqrt(np.mean(mid * mid))
    t = np.arange(n) / SR
    drift = 1 + 0.25 * np.sin(2 * math.pi * 0.09 * t + float(rng.uniform(0, 6.28)))
    drift += 0.12 * np.sin(2 * math.pi * 0.23 * t + float(rng.uniform(0, 6.28)))
    return finish(bed_fades(highpass(out, 35.0) * drift, 1.2, 1.2), rms=-46)


def bed_fades(x: np.ndarray, fade_in: float, fade_out: float) -> np.ndarray:
    n = x.shape[1]
    a, b = min(int(fade_in * SR), n // 3), min(int(fade_out * SR), n // 3)
    x[:, :a] *= raised_cosine(a)
    x[:, n - b :] *= raised_cosine(b)[::-1]
    return x


@dataclass(frozen=True)
class Sound:
    make: Callable[[np.random.Generator, float], np.ndarray]
    about: str
    dur: float | None = None  # default length in seconds if the sound stretches; None if fixed
    align: str = "start"
    send: float = 0.2  # how much goes to the shared reverb


PALETTE: dict[str, Sound] = {
    "whoosh": Sound(whoosh, "soft pass-by, left to right", 0.7, send=0.25),
    "whoosh-long": Sound(whoosh_long, "deeper, slower pass-by", 1.6, send=0.3),
    "riser": Sound(riser, "noise and tone climbing to the frame", 2.0, "end", 0.3),
    "swell": Sound(swell, "low crescendo to the frame", 2.5, "end", 0.3),
    "scan": Sound(scan, "narrow sweep travelling left to right", 1.2, send=0.2),
    "impact": Sound(impact, "deep hit with a crisp edge and wide air", send=0.5),
    "impact-soft": Sound(impact_soft, "smaller hit", send=0.45),
    "sub-drop": Sound(sub_drop, "falling sub tone", send=0.1),
    "pulse": Sound(pulse, "soft low thump", send=0.2),
    "fail": Sound(fail, "low thud", send=0.25),
    "stamp": Sound(stamp, "heavy approval thunk", send=0.25),
    "tick": Sound(tick, "small bright tick", send=0.12),
    "click": Sound(click, "lower button click", send=0.1),
    "type": Sound(typing, "burst of key presses", 0.8, send=0.06),
    "blip": Sound(blip, "short data tone", send=0.2),
    "lock": Sound(lock, "two-part latch", send=0.2),
    "shutter": Sound(shutter, "camera shutter", send=0.12),
    "page": Sound(page, "page turn", send=0.1),
    "glitch": Sound(glitch, "broken-data flicker", send=0.15),
    "chime": Sound(chime, "two-note success", send=0.4),
    "alert": Sound(alert, "soft two-pulse warning", send=0.3),
    "seal": Sound(seal, "evidence stamp: thunk and a short shimmer", send=0.3),
    "shimmer": Sound(shimmer, "high sparkle", send=0.5),
    "stream": Sound(stream, "data-stream texture", 4.0, send=0.15),
    "room": Sound(room, "room tone", 6.0, send=0.0),
}


# --- The cue sheet ----------------------------------------------------------------------------


@dataclass
class Hit:
    """One sound at one place in the film (a cue with `repeat` makes several)."""

    sound: str
    frame: float  # frame of the whole film that the cue points at
    gain: float
    pan: float
    dur: float | None
    align: str
    label: str
    line_no: int
    scene: str  # scene the frame falls in, for the printout
    local: float  # the frame counted from that scene's start


def js_round(x: float) -> int:
    """Math.round, as cue() in src/timeline.ts uses it (halves round up)."""
    return math.floor(x + 0.5)


def read_sheet(path: Path) -> list[tuple[int, dict]]:
    """Cue objects with their line numbers. Strings and // lines are comments."""
    if not path.exists():
        raise SystemExit(f"{path.relative_to(ROOT)} is missing: it is the cue sheet for the effects")
    text = re.sub(r"(?m)^[ \t]*//.*$", lambda m: " " * len(m.group()), path.read_text())
    where = path.relative_to(ROOT)
    pos = len(text) - len(text.lstrip())
    if text[pos : pos + 1] == "{":
        found = re.search(r'"cues"\s*:\s*\[', text)
        if not found:
            raise SystemExit(f'{where}: expected a list of cues, or an object with a "cues" list')
        pos = found.end()
    elif text[pos : pos + 1] == "[":
        pos += 1
    else:
        raise SystemExit(f"{where}: expected a JSON list of cues")
    decoder = json.JSONDecoder()
    cues: list[tuple[int, dict]] = []
    while True:
        while pos < len(text) and text[pos] in " \t\r\n,":
            pos += 1
        if pos >= len(text):
            raise SystemExit(f"{where}: the list of cues is never closed with ]")
        if text[pos] == "]":
            return cues
        line_no = text.count("\n", 0, pos) + 1
        try:
            item, pos = decoder.raw_decode(text, pos)
        except json.JSONDecodeError as err:
            near = text.splitlines()[err.lineno - 1].strip()[:90]
            raise SystemExit(f"{where} line {err.lineno}: {err.msg}, near: {near}") from None
        if isinstance(item, dict):
            cues.append((line_no, item))
        elif not isinstance(item, str):
            raise SystemExit(f"{where} line {line_no}: a cue is an object in braces, not {item!r}")


def number(cue: dict, key: str, default: float | None, problems: list[str]) -> float | None:
    value = cue.get(key, default)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        problems.append(f'"{key}" must be a number, not {value!r}')
        return default
    return float(value)


def suggest(word: str, known: list[str]) -> str:
    close = difflib.get_close_matches(str(word), known, n=1, cutoff=0.6)
    return f' Did you mean "{close[0]}"?' if close else ""


def resolve(sheet: list[tuple[int, dict]], tl: dict) -> tuple[list[Hit], list[str]]:
    """Every sound the sheet asks for, and notes about anything ignored. Mistakes stop the run."""
    scenes = {s["id"]: s for s in tl["scenes"]}
    owner = {line["id"]: s["id"] for s in tl["scenes"] for line in s["lines"]}
    total = tl["durationFrames"]
    hits: list[Hit] = []
    notes: list[str] = []
    errors: list[str] = []
    for line_no, cue in sheet:
        cue = {k: v for k, v in cue.items() if not k.startswith(("$", "//"))}
        problems: list[str] = []
        name = cue.get("sound")
        tag = f"line {line_no} ({cue.get('name') or name or 'no sound'})"
        for key in sorted(set(cue) - CUE_KEYS):
            notes.append(f'{tag}: unknown key "{key}" ignored.{suggest(key, sorted(CUE_KEYS))}')
        if cue.get("off") is True:
            continue
        if not isinstance(name, str) or name not in PALETTE:
            hint = suggest(name, list(PALETTE)) or f" The palette: {', '.join(PALETTE)}."
            problems.append(f'unknown sound "{name}".{hint}' if name else 'no "sound" given')
        sound = PALETTE.get(name) if isinstance(name, str) else None

        # When: mirror cue() in src/timeline.ts, in frames of the whole film.
        scene_id, line_id, phrase = cue.get("scene"), cue.get("line"), cue.get("phrase")
        frame = number(cue, "frame", None, problems)
        offset = number(cue, "offset", 0.0, problems) or 0.0
        base: float | None = None
        if scene_id is None and line_id in owner:
            scene_id = owner[line_id]
        if scene_id is not None and scene_id not in scenes:
            problems.append(f'unknown scene "{scene_id}".{suggest(scene_id, list(scenes))}')
        elif line_id is not None:
            if frame is not None:
                problems.append('give "line" or "frame", not both; use "offset" to nudge a line')
            lines = scenes[scene_id]["lines"] if scene_id else []
            line = next((item for item in lines if item["id"] == line_id), None)
            if line is None and line_id in owner:
                problems.append(f'line "{line_id}" is in scene "{owner[line_id]}", not "{scene_id}"')
            elif line is None:
                problems.append(f'unknown line "{line_id}".{suggest(line_id, list(owner))}')
            else:
                base = line["startFrame"]
                if phrase:
                    index = line["text"].find(phrase)
                    if index < 0:
                        low = line["text"].lower().find(str(phrase).lower())
                        hint = (
                            f' The text has "{line["text"][low : low + len(phrase)]}".'
                            if low >= 0
                            else f' The text is: "{line["text"]}"'
                        )
                        problems.append(f'"{phrase}" is not in line {line_id}.{hint}')
                    else:
                        span = line["endFrame"] - line["startFrame"]
                        base += js_round(span * index / len(line["text"]))
        elif phrase:
            problems.append('"phrase" needs the "line" it is spoken in')
        elif scene_id is not None:
            base = scenes[scene_id]["startFrame"] + (frame or 0.0)
        elif frame is not None:
            base = frame
        else:
            problems.append('no time given: add "scene" with "line" or "frame"')

        # How.
        gain = number(cue, "gain", 1.0, problems)
        pan = number(cue, "pan", 0.0, problems)
        dur = number(cue, "dur", None, problems)
        if gain is not None and gain < 0:
            problems.append('"gain" cannot be negative')
        if dur is not None and dur <= 0:
            problems.append('"dur" must be more than 0 seconds')
        if dur is not None and sound is not None and sound.dur is None:
            notes.append(f'{tag}: "{name}" has a fixed length; "dur" ignored.')
            dur = None
        if dur is not None and dur > 120:
            problems.append('"dur" is in seconds and cannot be more than 120')
        align = cue.get("align", sound.align if sound else "start")
        align = "center" if align == "centre" else align
        if align not in ("start", "end", "center"):
            problems.append(f'"align" must be "start", "end" or "center", not {align!r}')
        repeat = cue.get("repeat") or {}
        count, every, step_gain, step_pan = 1, 0.0, 1.0, 0.0
        if not isinstance(repeat, dict):
            problems.append('"repeat" must look like { "count": 5, "every": 4 }')
        elif repeat:
            for key in sorted(set(repeat) - REPEAT_KEYS):
                notes.append(f'{tag}: unknown key "{key}" in "repeat" ignored.')
            count_value = number(repeat, "count", 1.0, problems) or 1.0
            every = number(repeat, "every", None, problems) or 0.0
            step_gain = number(repeat, "gain", 1.0, problems) or 0.0
            step_pan = number(repeat, "pan", 0.0, problems) or 0.0
            count = int(count_value)
            if count < 1 or count != count_value or count > 200:
                problems.append('"repeat.count" must be a whole number from 1 to 200')
            if count > 1 and every <= 0:
                problems.append('"repeat.every" must be a number of frames above 0')

        if problems:
            errors += [f"{tag}: {problem}" for problem in problems]
            continue
        label = cue.get("name") or " ".join(
            str(x) for x in (line_id or scene_id or "film", f'"{phrase}"' if phrase else "") if x
        )
        for i in range(count):
            at = base + offset + i * every
            if not -total <= at <= 2 * total:
                errors.append(f"{tag}: frame {at:g} is far outside the film (0 to {total})")
                break
            inside = [s for s in tl["scenes"] if s["startFrame"] <= at]
            home = inside[-1] if inside else tl["scenes"][0]
            hits.append(
                Hit(
                    name, at, gain * step_gain**i, max(-1.0, min(1.0, pan + i * step_pan)), dur,
                    align, label, line_no, home["id"], at - home["startFrame"],
                )  # fmt: skip
            )
    if errors:
        listing = "\n  ".join(errors)
        raise SystemExit(f"{SHEET.relative_to(ROOT)} has {len(errors)} mistake(s):\n  {listing}")
    return hits, notes


# --- Rendering --------------------------------------------------------------------------------


def reverb_ir() -> np.ndarray:
    """A short, dark room: decorrelated stereo noise decaying over about a second, unit energy."""
    rng = np.random.default_rng([SEED, 7])
    n = int(1.5 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal((2, n))
    low = lowpass(noise, 2600.0)
    ir = low * np.exp(-6.91 * t / 1.2) + 0.5 * (noise - low) * np.exp(-6.91 * t / 0.5)
    fade = int(0.008 * SR)
    ir[:, :fade] *= raised_cosine(fade)
    ir /= np.sqrt(np.sum(ir * ir, axis=1, keepdims=True))
    return np.concatenate([np.zeros((2, int(0.012 * SR))), ir], axis=1).astype(np.float32)


def make(hit: Hit) -> np.ndarray:
    """The sound for one hit, seeded by what it is and where it lands."""
    sound = PALETTE[hit.sound]
    key = f"{hit.sound}|{hit.frame:.3f}|{hit.dur}"
    rng = np.random.default_rng([SEED, zlib.crc32(key.encode())])
    dur = hit.dur if hit.dur is not None else (sound.dur or 0.0)
    if sound.dur is not None:
        dur = max(dur, 0.12)
    return sound.make(rng, dur)


def render(hits: list[Hit], n: int, fps: float) -> tuple[np.ndarray, list[int], float]:
    """The stem, the first sample of each hit, and the largest edge value of any sound placed."""
    dry = np.zeros((2, n), dtype=np.float32)
    wet = np.zeros((2, n), dtype=np.float32)
    starts: list[int] = []
    worst_edge = 0.0
    for hit in hits:
        sound = PALETTE[hit.sound]
        x = make(hit)
        worst_edge = max(worst_edge, float(np.max(np.abs(x[:, [0, -1]]))))
        nominal = int((hit.dur or sound.dur or 0.0) * SR) if sound.dur else x.shape[1]
        lead = {"start": 0, "end": nominal, "center": nominal // 2}[hit.align]
        start = int(round(hit.frame * SR / fps)) - lead
        starts.append(start)
        angle = (hit.pan + 1) * math.pi / 4
        balance = np.array([[math.cos(angle)], [math.sin(angle)]], dtype=np.float32) * math.sqrt(2)
        x = x * balance * np.float32(hit.gain)
        a, b = max(0, start), min(n, start + x.shape[1])
        if b <= a:
            continue
        piece = x[:, a - start : b - start]
        dry[:, a:b] += piece
        if sound.send:
            wet[:, a:b] += sound.send * piece
    out = dry + REVERB_LEVEL * oaconvolve(wet, reverb_ir(), mode="full", axes=1)[:, :n].astype(
        np.float32
    )
    # The stem starts and ends in digital silence whatever the cues do.
    edge_in, edge_out = int(0.02 * SR), int(0.5 * SR)
    out[:, :edge_in] *= raised_cosine(edge_in).astype(np.float32)
    out[:, n - edge_out :] *= raised_cosine(edge_out)[::-1].astype(np.float32)
    out[:, n - int(0.005 * SR) :] = 0.0
    return out, starts, worst_edge


def print_palette() -> None:
    """Each sound alone at gain 1.0: length, peak and loudest 400 ms (momentary loudness)."""
    print(f"{'sound':<12} {'length':>7} {'peak dBFS':>10} {'momentary LUFS':>15}  about")
    for name, sound in PALETTE.items():
        x = make(Hit(name, 0.0, 1.0, 0.0, None, sound.align, name, 0, "", 0.0))
        padded = np.concatenate([np.zeros((2, SR // 2)), x, np.zeros((2, SR // 2))], axis=1)
        loud = float(np.max(lufs(windowed(block_power(padded), 4))))
        peak = 20 * math.log10(float(np.max(np.abs(x))))
        stretch = " (dur)" if sound.dur else ""
        print(f"{name:<12} {x.shape[1] / SR:6.2f}s {peak:10.1f} {loud:15.1f}  {sound.about}{stretch}")


def main() -> None:
    if "--palette" in sys.argv[1:]:
        print_palette()
        return
    began = time.perf_counter()
    tl = json.loads(TIMELINE.read_text())
    fps = tl["fps"]
    n = tl["durationFrames"] * SR // fps
    sheet = read_sheet(SHEET)
    hits, notes = resolve(sheet, tl)
    out, starts, worst_edge = render(hits, n, fps)
    peak = float(np.max(np.abs(out)))
    if peak > db(-1.0):
        notes.append(f"the stem peaked at {20 * math.log10(peak):.1f} dBFS; scaled to -1 dBFS.")
        out *= db(-1.0) / peak
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sf.write(OUT, out.T, SR, subtype="PCM_24")

    print(f"{len(sheet)} cues in {SHEET.relative_to(ROOT)}, {len(hits)} sounds placed:")
    print("  sheet  sound        film frame  scene       scene frame      time  gain   pan  where")
    for hit, start in zip(hits, starts):
        early = "" if hit.align == "start" else f"  ({hit.align}s here; begins {start / SR:.2f} s)"
        late = "  OUTSIDE THE FILM" if not 0 <= hit.frame < tl["durationFrames"] else ""
        print(
            f"  {hit.line_no:5d}  {hit.sound:<12} {hit.frame:10.1f}  {hit.scene:<11} "
            f"{hit.local:11.1f} {hit.frame / fps:8.2f}s {hit.gain:5.2f} {hit.pan:+5.2f}  "
            f"{hit.label}{early}{late}"
        )
    for note in notes:
        print(f"note: {note}")

    # Checks on the file as written.
    back, rate = sf.read(OUT, dtype="float32", always_2d=True)
    back = back.T
    assert rate == SR and back.shape[1] == n, "length or rate mismatch"
    assert np.isfinite(back).all()
    seconds_long = back.shape[1] / SR
    print(f"length {back.shape[1]} samples = {seconds_long:.4f} s ({tl['durationFrames']} frames)")
    print(f"peak {20 * math.log10(float(np.max(np.abs(back))) + 1e-12):.1f} dBFS; every sound "
          f"starts and ends within {20 * math.log10(worst_edge + 1e-12):.0f} dBFS of zero")  # fmt: skip
    found = clicks(back)
    print(f"largest sample-to-sample step {found['step']:.4f} of 2.0 at {found['step_at']:.2f} s; "
          f"loudest millisecond above 16 kHz {found['burst_db']:.0f} dBFS at "
          f"{found['burst_at']:.2f} s")  # fmt: skip
    mono = back.mean(axis=0)
    for hit in hits:
        if hit.sound == "impact":
            at, step = onset_near(mono, hit.frame / fps)
            late = at * fps - hit.frame
            verdict = "ok" if abs(late) <= 0.5 and step >= 10 else "CHECK"
            print(f"impact cued at frame {hit.frame:.1f} ({hit.label}): onset in the file at frame "
                  f"{at * fps:.2f} ({late:+.2f} frames, step {step:.1f} dB): {verdict}")  # fmt: skip
    print(f"wrote {OUT.relative_to(ROOT)} in {time.perf_counter() - began:.1f}s")


if __name__ == "__main__":
    main()
