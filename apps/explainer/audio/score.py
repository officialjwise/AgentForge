"""Original procedural score for the AgentForge product film (V2, "modern tech pulse").

Writes public/audio/music.wav: 48 kHz, stereo, 24-bit PCM, exactly as long as the video
(timeline durationFrames / fps, to the sample).

Every sound is synthesized here from numpy oscillators and filtered noise: no samples, loops,
presets or third-party recordings. The music is original work owned by J-Wise Tech Solutions, so
it carries no licence obligations. The output is deterministic: all noise and humanization come
from one seeded generator, so the same timeline always produces the same file.

The arrangement follows the scenes in narration/timeline.json: E minor / G major (the chord
names below are written in D minor / F major and sounded TRANSPOSE semitones up), on a 116 BPM
grid. A synthesized beat (kick, clap, hi-hats) and a pulsing eighth-note synth bass drive the
working scenes, with the pads side-chained to the kick; the quiet scenes keep only hi-hats or
nothing, so the energy follows the story (BEATS below).
Some scenes are split into segments at narration lines, so the music turns where the story does:

  open              low D drone and a muted clock tick, sparse
  open:tension      from open-4: heartbeat, G minor to A sus, a dissonant cluster that grows, then
                    a swell and riser that land on the title impact
  title             impact when the mark lands (title frame 30), warm Dm9 then Bbmaj7, with a short
                    dip under title-2
  lifecycle         F major; the arpeggio enters, light and forward
  plan, design, build, surfaces   steady forward motion; plucks and sub pulse grow scene by scene
  mcp               precise, technical: short sequenced plucks, quiet data ticks
  deploy            drive; deploy:rollout (from deploy-4) builds; deploy:settle resolves to F
  sensor            cooler and lower: sparse plucks, sub drone, data ticks; riser and soft hit in
  shield            tension: G minor to A sus, clock tick, soft heartbeat, cluster from shield-2
  forensics         investigative: sub drone, sparse plucks, data ticks, a deep soft hit to open
  forensics:warm    from forensics-4: Bb, F, Gm, Csus; brighter chord by chord, the arpeggio returns
  forensics:confident   from forensics-6: F major, full eighths, confident
  governance        suspension (Gm9, Csus) that resolves to C
  closing           Bb to Csus under the first two lines, riser
  closing:final     impact 3 frames before closing-3, wide Fmaj9, an upward flourish, reverb tail,
                    fade to digital silence

Scene and line times are read from the timeline, so the score re-fits if the narration changes.
An unknown scene id stops the run: give it an entry in STYLES and a place in the arrangement.

Run from apps/explainer (after scripts/narrate.py):
  .venv/bin/python audio/score.py        then audio/sfx.py and audio/mix.py (or `pnpm audio`)
"""

from __future__ import annotations

import json
import math
import time
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, istft, lfilter, oaconvolve, sosfilt, stft

from meter import onset_near

ROOT = Path(__file__).resolve().parent.parent
TIMELINE = ROOT / "narration" / "timeline.json"
OUT = ROOT / "public" / "audio" / "music.wav"

SR = 48_000
SEED = 20_261_207
BPM = 116
TRANSPOSE = 2  # semitones: the D minor / F major voicings sound in E minor / G major
BEAT = 60 / BPM
EIGHTH = BEAT / 2
SIXTEENTH = BEAT / 4
TITLE_IMPACT_FRAME = 30  # title-local frame at which the mark lands
CLOSING_IMPACT_LEAD_FRAMES = 3  # the closing impact lands this many frames before closing-3
IMPACT_LEAD = 0.45  # a segment that opens with an impact starts this early, so its level is up
IMPACT_BREATH = 0.05  # the swell into the title impact stops this long before it
FINAL_FADE = 2.2  # seconds of fade to digital silence at the very end

rng = np.random.default_rng(SEED)

# Chord voicings in MIDI notes: (bass root, pad notes). D minor / F major palette.
CHORDS: dict[str, tuple[int, list[int]]] = {
    "Dm9": (38, [50, 57, 60, 64, 65]),
    "Dm": (38, [50, 57, 62, 65]),
    "Bbmaj7": (46, [46, 53, 57, 62, 65]),
    "Gm9": (43, [50, 53, 57, 58, 62]),
    "Asus": (45, [52, 57, 62, 64]),
    "Fmaj9": (41, [53, 57, 60, 64, 67]),
    "Cadd9": (36, [52, 55, 60, 62, 67]),
    "Csus": (36, [53, 55, 60, 62, 67]),
    "Cmaj": (36, [52, 55, 60, 64, 67]),
    "Drone": (38, [38, 45, 50]),
}
CYCLES = {
    "bright": ["Fmaj9", "Cadd9", "Dm9", "Bbmaj7"],
    "dark": ["Dm9", "Bbmaj7", "Gm9", "Asus"],
    "tech": ["Dm9", "Bbmaj7", "Fmaj9", "Cadd9"],
}
# Harmony of a segment: a cycle (continues from the previous use; "!" restarts it) or an explicit
# progression of (chord, relative length).
HARMONY: dict[str, str | list[tuple[str, float]]] = {
    "bright": "bright",
    "dark": "dark",
    "dark!": "dark!",
    "tech": "tech!",
    "open": [("Drone", 1.0), ("Dm", 1.1)],
    "tension": [("Gm9", 1.0), ("Asus", 1.3)],
    "title": [("Dm9", 1.0), ("Bbmaj7", 0.9)],
    "lifecycle": [("Fmaj9", 1.0), ("Cadd9", 1.0), ("Dm9", 1.0), ("Bbmaj7", 1.0)],
    "rollout": [("Bbmaj7", 1.0), ("Cadd9", 1.0)],
    "settle": [("Fmaj9", 1.0)],
    "shield": [("Gm9", 1.0), ("Asus", 1.0)],
    "warming": [("Bbmaj7", 1.0), ("Fmaj9", 1.0), ("Gm9", 1.0), ("Csus", 1.0)],
    "confident": [("Fmaj9", 1.0), ("Cadd9", 0.8)],
    "suspend": [("Gm9", 1.0), ("Csus", 0.8), ("Cmaj", 0.35)],
    "lift": [("Bbmaj7", 1.0), ("Csus", 1.0)],
    "final": [("Fmaj9", 1.0)],
}


@dataclass(frozen=True)
class Style:
    level: float  # master level of the segment
    bright: float  # pad brightness 0..1 at the start of the segment
    harmony: str  # key of HARMONY
    pluck: str = "none"  # none | enter | eighths | drive | sparse | quarters | precise | cascade
    energy: float = 0.0  # pluck velocity and sub pulse depth 0..1 at the start of the segment
    pulse: str = "none"  # none | heart | quarter | drone
    tick: str = "none"  # none | clock | data
    air: float = 0.2  # airy noise texture level 0..1
    bright_to: float | None = None  # pad brightness at the end of the segment
    energy_to: float | None = None  # energy at the end of the segment
    tick_level: float = 1.0
    pulse_level: float = 1.0
    beat: str = "none"  # none | hats | half | four
    beat_level: float = 1.0


STYLES: dict[str, Style] = {
    "open": Style(0.6, 0.2, "open", tick="clock", air=0.2, tick_level=0.8),
    "open:tension": Style(0.76, 0.24, "tension", pulse="heart", tick="clock", air=0.26),
    "title": Style(1.0, 0.52, "title", air=0.5),
    "lifecycle": Style(0.78, 0.6, "lifecycle", "enter", 0.45, air=0.3),
    "plan": Style(0.8, 0.62, "bright", "eighths", 0.5, "quarter", air=0.22),
    "design": Style(0.83, 0.66, "bright", "eighths", 0.56, "quarter", air=0.22),
    "build": Style(0.86, 0.7, "bright", "eighths", 0.6, "quarter", air=0.22, energy_to=0.7),
    "surfaces": Style(0.88, 0.74, "bright", "eighths", 0.74, "quarter", air=0.24),
    "mcp": Style(0.84, 0.5, "tech", "precise", 0.6, "quarter", "data", 0.2, tick_level=0.45),
    "deploy": Style(0.88, 0.66, "bright", "drive", 0.62, "quarter", air=0.24, energy_to=0.78),
    "deploy:rollout": Style(
        0.96, 0.74, "rollout", "drive", 0.82, "quarter", air=0.28, bright_to=0.84, energy_to=1.0
    ),
    "deploy:settle": Style(0.82, 0.62, "settle", "quarters", 0.5, air=0.24),
    "sensor": Style(0.72, 0.28, "dark!", "sparse", 0.45, "drone", "data", 0.3),
    "shield": Style(
        0.74, 0.26, "shield", "sparse", 0.4, "heart", "clock", 0.24,
        tick_level=0.8, pulse_level=0.55,
    ),  # fmt: skip
    "forensics": Style(0.72, 0.28, "dark!", "sparse", 0.45, "drone", "data", 0.28, tick_level=0.7),
    "forensics:warm": Style(0.8, 0.36, "warming", "enter", 0.5, air=0.26, bright_to=0.66),
    "forensics:confident": Style(0.92, 0.72, "confident", "eighths", 0.72, "quarter", air=0.24),
    "governance": Style(0.78, 0.5, "suspend", "quarters", 0.55, air=0.3),
    "closing": Style(0.86, 0.56, "lift", "enter", 0.5, air=0.3, bright_to=0.7),
    "closing:final": Style(1.0, 0.85, "final", "cascade", 0.8, air=0.32),
}


# The beat per segment: (pattern, level). "four" is kick on every beat, clap on 2 and 4, sixteenth
# hats and the pulsing bass; "half" is kick on 1 and 3, eighth hats and the bass; "hats" is
# off-beat hats alone. Segments not listed (open, title, closing:final) have no beat.
BEATS: dict[str, tuple[str, float]] = {
    "open:tension": ("hats", 0.55),
    "lifecycle": ("half", 0.8),
    "plan": ("four", 0.8),
    "design": ("four", 0.85),
    "build": ("four", 0.95),
    "surfaces": ("four", 1.0),
    "mcp": ("four", 0.85),
    "deploy": ("four", 1.0),
    "deploy:rollout": ("four", 1.1),
    "deploy:settle": ("half", 0.8),
    "sensor": ("hats", 0.7),
    "shield": ("half", 0.75),
    "forensics": ("hats", 0.6),
    "forensics:warm": ("half", 0.8),
    "forensics:confident": ("four", 1.0),
    "governance": ("half", 0.8),
    "closing": ("four", 0.9),
}
for _id, (_beat, _level) in BEATS.items():
    STYLES[_id] = replace(STYLES[_id], beat=_beat, beat_level=_level)


def midi_hz(m: float) -> float:
    return 440.0 * 2 ** ((m + TRANSPOSE - 69) / 12)


def raised_cosine(n: int) -> np.ndarray:
    return (0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, max(n, 1)))).astype(np.float32)


def lerp(a: float, b: float, u: float) -> float:
    return a + (b - a) * u


class Bus:
    """A stereo float32 buffer the length of the video."""

    def __init__(self, n: int) -> None:
        self.x = np.zeros((2, n), dtype=np.float32)

    def add(self, sig: np.ndarray, start: int, gain: float = 1.0) -> None:
        if sig.ndim == 1:
            sig = np.stack([sig, sig])
        n = self.x.shape[1]
        a, b = start, start + sig.shape[1]
        sa = max(0, -a)
        a, b = max(0, a), min(n, b)
        if b <= a:
            return
        self.x[:, a:b] += gain * sig[:, sa : sa + (b - a)]


def pan(sig: np.ndarray, p: float) -> np.ndarray:
    """Equal-power pan, p in -1 (left) .. 1 (right)."""
    angle = (p + 1) * math.pi / 4
    return np.stack([sig * math.cos(angle), sig * math.sin(angle)]).astype(np.float32)


def one_pole_lowpass(x: np.ndarray, fc: float) -> np.ndarray:
    a = math.exp(-2 * math.pi * fc / SR)
    return lfilter([1 - a], [1, -a], x, axis=-1).astype(np.float32)


# --- Instruments ------------------------------------------------------------------------------


def pad(notes: list[int], dur: float, bright: float, attack: float, release: float) -> np.ndarray:
    """Warm detuned saw-like pad by additive synthesis; returns stereo, length dur + release."""
    n = int((dur + release) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    fc = 250.0 * 12.0**bright  # 250 Hz (dark) .. 3 kHz (open)
    out = np.zeros((2, n), dtype=np.float64)
    detune = ([-7.0, 4.0], [7.0, -4.0])  # cents per voice, left and right
    for note in notes:
        f0 = midi_hz(note)
        k_max = max(1, min(16, int(7000 / f0)))
        k = np.arange(1, k_max + 1)
        amps = (1.0 / k) / np.sqrt(1.0 + (k * f0 / fc) ** 4)
        for ch in range(2):
            for cents in detune[ch]:
                f = f0 * 2 ** (cents / 1200)
                phases = rng.uniform(0, 2 * math.pi, k_max)
                for kk, amp, ph in zip(k, amps, phases):
                    out[ch] += amp * np.sin(2 * math.pi * f * kk * t + ph)
    out *= 0.5 / len(notes)
    env = np.ones(n, dtype=np.float64)
    a = min(int(attack * SR), n)
    env[:a] = raised_cosine(a)
    r0 = min(int(dur * SR), n)
    env[r0:] = raised_cosine(n - r0)[::-1]
    shimmer = 1 + 0.05 * np.sin(2 * math.pi * 0.13 * t + rng.uniform(0, 6.28))
    return (out * env * shimmer).astype(np.float32)


def bass(root: int, dur: float, release: float = 0.6) -> np.ndarray:
    n = int((dur + release) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = midi_hz(root)
    y = 0.6 * np.sin(2 * math.pi * (f / 2) * t) + 0.4 * np.sin(2 * math.pi * f * t)
    y += 0.06 * np.sin(2 * math.pi * 2 * f * t)
    y = np.tanh(1.2 * y) / math.tanh(1.2)
    env = np.ones(n)
    a = min(int(0.25 * SR), n)
    env[:a] = raised_cosine(a)
    r0 = min(int(dur * SR), n)
    env[r0:] = raised_cosine(n - r0)[::-1]
    return (y * env).astype(np.float32)


PLUCK_PARTIALS = ((1.0, 1.0, 2.4), (2.0, 0.42, 4.2), (3.0, 0.16, 6.8), (4.02, 0.06, 9.5))


def pluck(note: int, vel: float, decay: float = 1.0, length: float = 1.6) -> np.ndarray:
    n = int(length * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = midi_hz(note)
    y = np.zeros(n)
    for mult, amp, d in PLUCK_PARTIALS:
        if f * mult < 7500:
            y += amp * np.exp(-d * t / decay) * np.sin(2 * math.pi * f * mult * t)
    y *= np.minimum(1.0, t / 0.003)
    tail = int(0.05 * SR)
    y[-tail:] *= raised_cosine(tail)[::-1]
    return one_pole_lowpass(vel * y, 5200.0)


def blip(freq: float, amp: float) -> np.ndarray:
    n = int(0.03 * SR)
    t = np.arange(n) / SR
    y = np.sin(2 * math.pi * freq * t) * np.exp(-t / 0.004)
    y += 0.22 * np.sin(2 * math.pi * 2 * freq * t) * np.exp(-t / 0.002)
    y *= np.minimum(1.0, t / 0.0006)
    return (amp * y).astype(np.float32)


def clock_tick(amp: float) -> np.ndarray:
    n = int(0.02 * SR)
    t = np.arange(n) / SR
    y = rng.standard_normal(n) * np.exp(-t / 0.0025)
    return one_pole_lowpass(amp * y, 1600.0)


def kick(amp: float) -> np.ndarray:
    """A tight synthesized kick: a sine swept from 140 to 44 Hz with a short click."""
    n = int(0.42 * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = 44.0 + 96.0 * np.exp(-t / 0.045)
    y = np.sin(2 * math.pi * np.cumsum(f) / SR) * np.exp(-t / 0.16)
    y += one_pole_lowpass(rng.standard_normal(n) * np.exp(-t / 0.0025) * 0.12, 3000.0)
    y *= np.minimum(1.0, t / 0.0015)
    y = np.tanh(1.4 * y) / math.tanh(1.4)
    tail = int(0.03 * SR)
    y[-tail:] *= raised_cosine(tail)[::-1]
    return (amp * y).astype(np.float32)


HAT_SOS = butter(2, [6500, 10_000], btype="bandpass", fs=SR, output="sos")
CLAP_SOS = butter(2, [900, 4200], btype="bandpass", fs=SR, output="sos")


def hat(amp: float, decay: float = 0.035) -> np.ndarray:
    n = int(0.16 * SR)
    t = np.arange(n, dtype=np.float64) / SR
    y = sosfilt(HAT_SOS, rng.standard_normal(n)) * np.exp(-t / decay)
    y *= np.minimum(1.0, t / 0.0008)
    return (amp * y).astype(np.float32)


def clap(amp: float) -> np.ndarray:
    """Three quick noise bursts and a short tail, band-limited to 0.9 to 4.2 kHz."""
    n = int(0.3 * SR)
    t = np.arange(n, dtype=np.float64) / SR
    env = np.zeros(n)
    for at in (0.0, 0.011, 0.022):
        tt = np.clip(t - at, 0, None)
        env += (t >= at) * np.exp(-tt / 0.006)
    env += (t >= 0.022) * 0.55 * np.exp(-np.clip(t - 0.022, 0, None) / 0.09)
    y = sosfilt(CLAP_SOS, rng.standard_normal(n)) * env
    y *= np.minimum(1.0, t / 0.0006)
    return (amp * y).astype(np.float32)


def synth_bass(note: int, dur: float, vel: float, cutoff: float) -> np.ndarray:
    """A short band-limited saw with a sub sine, two-pole low-passed: one note of the pulse bass."""
    n = int((dur + 0.03) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = midi_hz(note)
    y = 0.8 * np.sin(2 * math.pi * f * t)
    for k in range(1, max(2, min(12, int(4000 / f))) + 1):
        y += (0.55 / k) * np.sin(2 * math.pi * f * k * t)
    env = np.exp(-t / max(0.05, dur * 0.8)) * np.minimum(1.0, t / 0.003)
    r0 = min(int(dur * SR), n)
    env[r0:] *= raised_cosine(n - r0)[::-1]
    y = one_pole_lowpass(one_pole_lowpass(y * env, cutoff), cutoff * 1.4)
    return (vel * np.tanh(1.6 * y) / math.tanh(1.6)).astype(np.float32)


def thump(amp: float) -> np.ndarray:
    n = int(0.6 * SR)
    t = np.arange(n) / SR
    f = 48 + 30 * np.exp(-t / 0.05)
    phase = 2 * math.pi * np.cumsum(f) / SR
    y = np.sin(phase) * np.exp(-t / 0.16) * np.minimum(1.0, t / 0.004)
    return (amp * y).astype(np.float32)


def impact(size: float) -> np.ndarray:
    """Soft deep impact: sine pitch-drop boom, filtered noise thud and a little air."""
    n = int(3.0 * SR)
    t = np.arange(n) / SR
    f = 36 + 84 * np.exp(-t / 0.085)
    phase = 2 * math.pi * np.cumsum(f) / SR
    boom = np.sin(phase) * np.exp(-t / 0.95) * np.minimum(1.0, t / 0.004)
    soft = np.minimum(1.0, t / 0.002)  # 2 ms attack so the noise layers never click
    thud = one_pole_lowpass(rng.standard_normal(n) * np.exp(-t / 0.22) * soft, 700.0)
    sos = butter(2, [2000, 5200], btype="bandpass", fs=SR, output="sos")
    air = sosfilt(sos, rng.standard_normal(n)) * np.exp(-t / 0.55) * soft
    mono = 0.85 * boom + 0.9 * thud + 0.16 * air
    side = sosfilt(sos, rng.standard_normal(n)) * np.exp(-t / 0.5) * 0.1 * soft
    return (size * np.stack([mono + side, mono - side])).astype(np.float32)


def riser(dur: float, peak: float, f_lo: float = 260.0, f_hi: float = 6000.0) -> np.ndarray:
    """Filtered-noise riser: a band that sweeps up in log frequency while it swells."""
    n = int(dur * SR)
    noise = rng.standard_normal((2, n))
    nper = 2048
    f, frames, z = stft(noise, fs=SR, nperseg=nper, noverlap=nper - 512, boundary="even")
    u = np.clip(frames / dur, 0.0, 1.0)
    centre = np.log2(f_lo * (f_hi / f_lo) ** u)
    logf = np.log2(np.maximum(f, 20.0))[:, None]
    mask = np.exp(-0.5 * ((logf - centre[None, :]) / 0.42) ** 2) * (f[:, None] < 7500)
    _, y = istft(z * mask[None], fs=SR, nperseg=nper, noverlap=nper - 512, boundary=True)
    y = y[:, :n]
    y /= np.sqrt(np.mean(y**2)) + 1e-12
    env = (np.arange(n) / n) ** 2.4
    tail = int(0.015 * SR)
    env[-tail:] *= raised_cosine(tail)[::-1]
    return (peak * 0.12 * y * env).astype(np.float32)


def reverb_ir(rt60: float, seconds: float, predelay: float, hf_damp: float) -> np.ndarray:
    """Decorrelated stereo noise impulse response, highs decaying faster, unit energy."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.zeros((2, n))
    sos = butter(2, 3200, btype="lowpass", fs=SR, output="sos")
    for ch in range(2):
        noise = rng.standard_normal(n)
        low = sosfilt(sos, noise)
        high = noise - low
        out[ch] = low * np.exp(-6.91 * t / rt60) + 0.5 * high * np.exp(-6.91 * t / (rt60 * hf_damp))
    fade = int(0.01 * SR)
    out[:, :fade] *= raised_cosine(fade)
    out /= np.sqrt(np.sum(out**2, axis=1, keepdims=True))
    pre = int(predelay * SR)
    return np.concatenate([np.zeros((2, pre)), out], axis=1).astype(np.float32)


# --- Arrangement ------------------------------------------------------------------------------


@dataclass
class Seg:
    """One stretch of the arrangement: a scene, or part of a scene split at a narration line."""

    id: str
    start: float
    end: float
    style: Style

    @property
    def dur(self) -> float:
        return self.end - self.start


def js_round(x: float) -> int:
    """Math.round, as src/timeline.ts uses it (halves round up)."""
    return math.floor(x + 0.5)


def find_line(scene: dict, line_id: str) -> dict | None:
    return next((line for line in scene["lines"] if line["id"] == line_id), None)


def line_start(scene: dict, line_id: str, fallback: float, fps: int) -> float:
    """Start of a narration line in seconds; a share of the scene if the line no longer exists."""
    line = find_line(scene, line_id)
    if line is None:
        print(f"note: line {line_id} is not in the timeline; using {fallback:.0%} of {scene['id']}")
        return (scene["startFrame"] + fallback * scene["durationFrames"]) / fps
    return line["startFrame"] / fps


def phrase_start(scene: dict, line_id: str, phrase: str, fallback: float, fps: int) -> float:
    """Time a phrase is spoken, estimated exactly as cue() does in src/timeline.ts."""
    line = find_line(scene, line_id)
    index = -1 if line is None else line["text"].find(phrase)
    if line is None or index < 0:
        print(f'note: "{phrase}" is not in {line_id}; using {fallback:.0%} of {scene["id"]}')
        return (scene["startFrame"] + fallback * scene["durationFrames"]) / fps
    span = line["endFrame"] - line["startFrame"]
    return (line["startFrame"] + js_round(span * index / len(line["text"]))) / fps


def load_segments() -> tuple[list[Seg], dict[str, float], int, int]:
    """Segments in order, named moments in seconds, the sample count and the frame rate."""
    tl = json.loads(TIMELINE.read_text())
    fps = tl["fps"]
    total = tl["durationFrames"] * SR // fps  # exact: 48 000 / 30 = 1600 samples per frame
    starts: list[tuple[str, float]] = []
    marks: dict[str, float] = {}
    unknown = [s["id"] for s in tl["scenes"] if s["id"] not in STYLES]
    if unknown:
        raise SystemExit(
            f"audio/score.py has no arrangement for scene(s) {', '.join(unknown)}. "
            "Add a Style to STYLES (and a split in load_segments if the scene turns mid-way)."
        )
    for s in tl["scenes"]:
        sid = s["id"]
        a = s["startFrame"] / fps
        marks[f"{sid}_start"] = a
        marks[f"{sid}_end"] = (s["startFrame"] + s["durationFrames"]) / fps
        if sid == "open":
            starts += [("open", a), ("open:tension", line_start(s, "open-4", 0.58, fps))]
        elif sid == "title":
            marks["title_impact"] = a + TITLE_IMPACT_FRAME / fps
            marks["title_dip_start"] = line_start(s, "title-2", 0.34, fps)
            line = find_line(s, "title-2")
            marks["title_dip_end"] = (line["endFrame"] / fps) if line else marks["title_end"] - 1.0
            starts.append(("title", max(a, marks["title_impact"] - IMPACT_LEAD)))
        elif sid == "deploy":
            starts += [
                ("deploy", a),
                ("deploy:rollout", line_start(s, "deploy-4", 0.66, fps)),
                ("deploy:settle", phrase_start(s, "deploy-4", "with a rollback", 0.9, fps)),
            ]
        elif sid == "shield":
            marks["shield_finding"] = line_start(s, "shield-2", 0.66, fps)
            starts.append(("shield", a))
        elif sid == "forensics":
            starts += [
                ("forensics", a),
                ("forensics:warm", line_start(s, "forensics-4", 0.48, fps)),
                ("forensics:confident", line_start(s, "forensics-6", 0.85, fps)),
            ]
        elif sid == "closing":
            line = find_line(s, "closing-3")
            if line is None:
                print("note: closing-3 is not in the timeline; the impact lands a third of the way")
                impact_at = a + s["durationFrames"] / fps / 3
            else:
                impact_at = (line["startFrame"] - CLOSING_IMPACT_LEAD_FRAMES) / fps
            marks["closing_impact"] = impact_at
            starts += [("closing", a), ("closing:final", max(a + 0.5, impact_at - IMPACT_LEAD))]
        else:
            starts.append((sid, a))
    starts[0] = (starts[0][0], 0.0)
    ends = [t for _, t in starts[1:]] + [total / SR]
    segs = [Seg(sid, a, b, STYLES[sid]) for (sid, a), b in zip(starts, ends)]
    bad = [s.id for s in segs if s.dur <= 0.2]
    if bad:
        raise SystemExit(f"score segments too short or out of order: {', '.join(bad)}")
    return segs, marks, total, fps


def seg_at(segs: list[Seg], t: float) -> Seg:
    for s in segs:
        if s.start <= t < s.end:
            return s
    return segs[-1]


@dataclass
class Chord:
    start: float
    end: float
    name: str
    seg: Seg
    bright: float


def chord_plan(segs: list[Seg], marks: dict[str, float]) -> list[Chord]:
    """Chord changes line up with segment boundaries; impacts start their chord on the hit."""
    plan: list[Chord] = []
    position = {name: 0 for name in CYCLES}
    for s in segs:
        spec = HARMONY[s.style.harmony]
        start = s.start
        if s.id == "title":
            start = marks["title_impact"] - 0.05
        elif s.id == "closing:final":
            start = marks["closing_impact"] - 0.05
        span = s.end - start
        if isinstance(spec, str):
            name = spec.rstrip("!")
            if spec.endswith("!"):
                position[name] = 0
            count = max(1, round(span / 4.6))
            weights = []
            for _ in range(count):
                weights.append((CYCLES[name][position[name] % 4], 1.0))
                position[name] += 1
        else:
            weights = spec
        total_w = sum(w for _, w in weights)
        t = start
        for name, w in weights:
            d = span * w / total_w
            u = ((t + d / 2) - s.start) / s.dur
            target = s.style.bright if s.style.bright_to is None else s.style.bright_to
            bright = lerp(s.style.bright, target, min(1.0, max(0.0, u)))
            plan.append(Chord(t, t + d, name, s, bright))
            t += d
    return plan


def chord_at(plan: list[Chord], t: float) -> Chord:
    current = plan[0]
    for c in plan:
        if c.start <= t + 1e-9:
            current = c
        else:
            break
    return current


def automation(points: list[tuple[float, float]], n: int) -> np.ndarray:
    times = np.array([p[0] for p in points]) * SR
    values = np.array([p[1] for p in points])
    return np.interp(np.arange(n), times, values).astype(np.float32)


def seg_curve(segs: list[Seg], value, n: int, ramp: float = 0.4) -> np.ndarray:
    """Per-segment value with linear crossfades of 2 * ramp seconds centred on boundaries."""
    pts: list[tuple[float, float]] = []
    for s in segs:
        v = value(s)
        r = min(ramp, s.dur / 2 - 0.01)
        pts += [(s.start + r, v), (s.end - r, v)]
    pts = [(0.0, pts[0][1])] + pts + [(n / SR, pts[-1][1])]
    return automation(pts, n)


def compose() -> tuple[np.ndarray, list[Seg], dict[str, float], dict[str, float], int]:
    segs, marks, n, fps = load_segments()
    timings: dict[str, float] = {}
    by_id = {s.id: s for s in segs}
    # Pads and bass sit on their own bus so the soft beat pulse never ducks plucks or impacts.
    dry, pads, hall, long_send = Bus(n), Bus(n), Bus(n), Bus(n)
    beat = Bus(n)  # drums and the pulse bass: never ducked by the side-chain
    clock = time.perf_counter()
    end_time = n / SR

    def s2i(t: float) -> int:
        return int(round(t * SR))

    # Pads and bass follow the chord plan.
    plan = chord_plan(segs, marks)
    for c in plan:
        root, notes = CHORDS[c.name]
        h = c.seg.style.harmony
        on_hit = c.seg.id in ("title", "closing:final") and c is next(
            x for x in plan if x.seg is c.seg
        )
        attack = 0.35 if on_hit and h == "title" else (0.5 if h == "final" else 0.9)
        release = 2.6 if h == "final" else 1.4
        dur = c.end - c.start
        if h == "final":
            dur = max(1.0, (end_time - FINAL_FADE - 1.6) - c.start)
        sig = pad(notes, dur, c.bright, attack, release)
        gain = 0.55 if h == "final" else 0.42
        pads.add(sig, s2i(c.start), gain)
        hall.add(sig, s2i(c.start), gain * 0.32)
        bass_gain = {
            "dark": 0.2, "dark!": 0.2, "open": 0.22, "tension": 0.22, "shield": 0.2,
            "suspend": 0.16, "final": 0.24,
        }.get(h, 0.18)  # fmt: skip
        if c.seg.style.pulse == "drone":
            bass_gain = 0.24
        if c.seg.style.beat in ("four", "half"):
            bass_gain *= 0.4  # the pulse bass carries the low end here
        pads.add(bass(root, dur), s2i(c.start), bass_gain)
        del sig
        if h == "final":  # an octave-up shimmer layer widens the final chord
            hi = pad([x + 12 for x in notes[1:]], dur, 0.55, 1.2, release)
            pads.add(hi, s2i(c.start + 0.3), 0.16)
            hall.add(hi, s2i(c.start + 0.3), 0.12)
            del hi
    timings["pads"] = time.perf_counter() - clock

    # Impacts and risers at the story's turning points.
    hits: list[tuple[str, float]] = []

    def hit(name: str, at: float, size: float) -> None:
        sig = impact(size)
        dry.add(sig, s2i(at), 1.0)
        long_send.add(sig, s2i(at), 0.55)
        hits.append((name, at))

    def rise(end: float, dur: float, peak: float, f_lo=260.0, f_hi=6000.0) -> None:
        dur = min(dur, end)
        sig = riser(dur, peak, f_lo, f_hi)
        dry.add(sig, s2i(end - dur), 1.0)
        long_send.add(sig, s2i(end - dur), 0.4)

    def cluster(a: float, b: float, gain: float, grow: float) -> None:
        """Dissonant A, D, E-flat with a slow tremolo; `grow` shapes the crescendo."""
        sig = pad([69, 74, 75], b - a, 0.2, min(1.5, (b - a) / 2), 0.3)
        k = sig.shape[1]
        t = np.arange(k) / SR
        trem = 1 + 0.18 * np.sin(2 * math.pi * 5.5 * t)
        swell = 0.35 + 0.65 * np.clip(t / max(b - a, 1e-6), 0, 1) ** grow
        shaped = (sig * trem * swell).astype(np.float32)
        dry.add(shaped, s2i(a), gain)
        hall.add(shaped, s2i(a), gain * 0.9)

    if "title_impact" in marks:
        at = marks["title_impact"]
        # Low swell from the drone into the impact, with a riser on top.
        # It stops 50 ms short: a breath of air before the hit makes the hit read as a hit.
        swell_len = min(3.4, at)
        swell = pad(CHORDS["Drone"][1], swell_len, 0.24, 0.01, 0.0)[:, : int(swell_len * SR)]
        shape = np.linspace(0.0, 1.0, swell.shape[1]) ** 2.6
        breath = int(IMPACT_BREATH * SR)
        shape[-breath:] *= raised_cosine(breath)[::-1]
        dry.add(swell * shape, s2i(at - swell_len), 0.7)
        hall.add(swell * shape, s2i(at - swell_len), 0.3)
        rise(at, 2.6, 0.85, 200.0, 4600.0)
        hit("title", at, 0.62)
        if "open:tension" in by_id:
            cluster(by_id["open:tension"].start, at - IMPACT_BREATH, 0.22, 1.6)
    if "sensor" in by_id:
        rise(by_id["sensor"].start, 1.8, 0.7)
        hit("sensor", by_id["sensor"].start, 0.22)
    if "deploy:rollout" in by_id:
        rise(by_id["deploy:rollout"].start, 1.4, 0.45)
    if "shield" in by_id and "shield_finding" in marks:
        cluster(marks["shield_finding"], by_id["shield"].end, 0.13, 1.0)
    if "forensics" in by_id:
        hit("forensics", by_id["forensics"].start, 0.3)
    if "forensics:confident" in by_id:
        rise(by_id["forensics:confident"].start, 1.3, 0.42)
    if "closing_impact" in marks:
        rise(marks["closing_impact"], 2.8, 1.0)
        hit("closing", marks["closing_impact"], 0.7)
    timings["fx"] = time.perf_counter() - clock

    # Closing flourish: the final chord climbs two octaves from the impact.
    if "closing_impact" in marks:
        final_notes = sorted(CHORDS["Fmaj9"][1])
        ladder = [x + 12 for x in final_notes] + [x + 24 for x in final_notes[:4]]
        for i, note in enumerate(ladder):
            at = marks["closing_impact"] + 0.03 + i * 0.092
            sig = pluck(note, 0.5 - 0.02 * i + rng.normal(0, 0.02), 1.5)
            stereo = pan(sig, 0.4 if i % 2 else -0.4)
            dry.add(stereo, s2i(at), 0.5)
            hall.add(stereo, s2i(at), 0.3)
            for tap, g in ((1, 0.3), (2, 0.17)):
                dry.add(pan(sig, -0.4 if i % 2 else 0.4), s2i(at + tap * 0.75 * BEAT), 0.5 * g)

    # Rhythm: plucks, ticks, pulses and the beat on one global grid (BPM).
    pulse_env = np.ones(n, dtype=np.float32)
    precise_steps = [0, 0, 2, 0, 3, 0, 2, 1]
    k = 0
    while True:
        t0 = k * SIXTEENTH
        if t0 >= end_time - FINAL_FADE:
            break
        s = seg_at(segs, t0)
        st = s.style
        u = (t0 - s.start) / max(s.dur, 1e-6)  # progress through the segment
        energy = lerp(st.energy, st.energy if st.energy_to is None else st.energy_to, u)
        step16 = k % 16
        on_eighth = k % 2 == 0
        eighth = k // 2
        notes = CHORDS[chord_at(plan, t0).name][1]
        arp = [x + 12 for x in sorted(notes)]
        arp = [x for x in arp if x <= 84] or arp
        pattern = [0, 2, 4, 1, 3, 2, 4, 3]
        jitter = rng.normal(0, 0.003)
        vel_h = rng.normal(0, 0.05)
        note = arp[pattern[eighth % 8] % len(arp)]
        accent = 0.14 if step16 == 0 else (0.0 if k % 4 == 0 else -0.08)
        play, vel, decay, length = False, 0.0, 1.0, 1.6
        if st.pluck == "enter" and on_eighth:
            play = (u > 0.5) or (k % 4 == 0)
            vel = 0.32 + 0.3 * u
        elif st.pluck == "eighths" and on_eighth:
            play, vel = True, 0.36 + 0.34 * energy
        elif st.pluck == "drive":
            play = on_eighth or (k % 4 == 3)
            vel = (0.38 + 0.32 * energy) * (1.0 if on_eighth else 0.5)
        elif st.pluck == "sparse" and on_eighth and eighth % 8 in (0, 3, 6):
            play, vel, decay = True, 0.42, 1.7
            note = sorted(notes)[(eighth // 8) % len(notes)] + 12
        elif st.pluck == "quarters" and k % 4 == 0 and u < 0.7:
            play, vel = True, 0.42 * (1 - u / 0.7)
        elif st.pluck == "precise":
            # A short, even sequence: the same figure every bar, with quiet off-beat ghosts.
            if on_eighth:
                play, vel, decay, length = True, 0.34 + 0.3 * energy, 0.42, 0.7
                note = arp[precise_steps[eighth % 8] % len(arp)]
                accent *= 0.6
                vel_h *= 0.4
                jitter *= 0.3
            elif k % 4 == 3:
                play, vel, decay, length = True, (0.34 + 0.3 * energy) * 0.42, 0.3, 0.5
                note = arp[min(4, len(arp) - 1)]
                accent, vel_h, jitter = 0.0, 0.0, jitter * 0.3
        elif st.pluck == "cascade" and k % 8 == 0 and 0.12 < u < 0.62:
            play, vel, decay = True, 0.36 * (1 - (u - 0.12) / 0.5), 1.9
            note = arp[(eighth // 4) % len(arp)] + 12
            accent = 0.0
        if play and vel > 0.02:
            sig = pluck(note, max(0.0, vel + accent + vel_h), decay, length)
            pl = 0.32 if eighth % 2 == 0 else -0.32
            start = s2i(t0 + jitter)
            stereo = pan(sig, pl)
            dry.add(stereo, start, 0.5)
            hall.add(stereo, start, 0.2)
            for tap, g in ((1, 0.3), (2, 0.17), (3, 0.09)):  # dotted-eighth ping-pong delay
                dly = s2i(t0 + jitter + tap * 0.75 * BEAT)
                dry.add(pan(sig, -pl if tap % 2 else pl), dly, 0.5 * g)
        # Ticks.
        if st.tick == "clock" and k % 4 == 0:
            dry.add(pan(clock_tick((0.05 + 0.03 * u) * st.tick_level), 0.15), s2i(t0), 1.0)
        if st.tick == "data":
            accents = [1, 0, 0.45, 0, 0.7, 0, 0.35, 0.25, 0.9, 0, 0.45, 0, 0.75, 0.3, 0.4, 0]
            amp = accents[step16] * 0.05 * st.tick_level
            if amp > 0:
                sig = pan(blip(2600.0 if step16 % 4 == 0 else 3100.0, amp), 0.5 if k % 2 else -0.5)
                dry.add(sig, s2i(t0), 1.0)
                hall.add(sig, s2i(t0), 0.2)
        # Heartbeat: lub-dub every half note, stronger toward the end of the segment.
        if st.pulse == "heart" and k % 8 == 0:
            amp = (0.32 + 0.22 * u) * st.pulse_level
            dry.add(thump(amp), s2i(t0), 1.0)
            dry.add(thump(amp * 0.62), s2i(t0 + 0.21), 1.0)
        # Sub pulse: duck the pads' sustain on every beat like a soft sidechain.
        if st.pulse == "quarter" and k % 4 == 0:
            a = s2i(t0)
            m = min(int(BEAT * SR), n - a)
            if m > 0:
                depth = 0.12 + 0.16 * energy
                tt = np.arange(m) / SR
                pulse_env[a : a + m] = 1 - depth * np.exp(-tt / 0.14) * np.minimum(1, tt / 0.012)
        # Beat: kick, clap, hats and the pulse bass.
        bt = st.beat
        if bt != "none":
            lvl = st.beat_level * (0.8 + 0.2 * energy)
            kick_on = (bt == "four" and k % 4 == 0) or (bt == "half" and k % 8 == 0)
            if kick_on:
                beat.add(kick(0.62 * lvl), s2i(t0))
                a = s2i(t0)
                m = min(int(BEAT * SR), n - a)
                if m > 0:  # side-chain: the pads breathe with the kick
                    tt = np.arange(m) / SR
                    duck = 1 - 0.42 * lvl * np.exp(-tt / 0.18) * np.minimum(1, tt / 0.004)
                    pulse_env[a : a + m] = np.minimum(pulse_env[a : a + m], duck)
            if bt == "four" and k % 8 == 4:
                sig = pan(clap(0.2 * lvl), 0.06)
                beat.add(sig, s2i(t0))
                hall.add(sig, s2i(t0), 0.14)
            hat_amp = 0.0
            if bt == "hats":
                hat_amp = (0.05 + 0.03 * u) if k % 4 == 2 else (0.018 * u if k % 2 else 0.0)
            elif bt == "half" and k % 2 == 0:
                hat_amp = 0.06 if k % 4 == 2 else 0.035
            elif bt == "four":
                hat_amp = (0.03, 0.02, 0.075, 0.025)[k % 4]
            if hat_amp > 0:
                open_hat = bt == "four" and k % 16 == 14
                sig = hat(hat_amp * lvl * (1.3 if open_hat else 1.0), 0.12 if open_hat else 0.03)
                beat.add(pan(sig, 0.28 if k % 2 else -0.22), s2i(t0 + rng.normal(0, 0.002)))
            if bt in ("four", "half") and on_eighth:
                root = CHORDS[chord_at(plan, t0).name][0]
                while root < 36:
                    root += 12
                note = root + (12 if eighth % 2 else 0)
                vel = (0.5 if k % 4 == 0 else 0.85) * lvl  # pushed off the kick, side-chain style
                cutoff = 380.0 + 900.0 * energy + (280.0 if eighth % 2 else 0.0)
                beat.add(synth_bass(note, EIGHTH * 0.82, vel, cutoff), s2i(t0), 0.3)
        k += 1
    timings["rhythm"] = time.perf_counter() - clock

    # Air: decorrelated band noise, level by segment with a slow drift.
    sos = butter(2, [1200, 5200], btype="bandpass", fs=SR, output="sos")
    air_level = seg_curve(segs, lambda s: s.style.air, n, 0.6)
    drift = np.sin(2 * math.pi * 0.07 * np.arange(n, dtype=np.float32) / SR)
    air_level *= 0.018 * (1 + 0.25 * drift)
    del drift
    for ch in range(2):
        dry.x[ch] += sosfilt(sos, rng.standard_normal(n)).astype(np.float32) * air_level
    del air_level
    timings["air"] = time.perf_counter() - clock

    # Reverbs.
    hall_ir = reverb_ir(2.4, 2.9, 0.022, 0.45)
    long_ir = reverb_ir(4.2, 5.0, 0.03, 0.35)
    mix = dry.x + beat.x + pads.x * pulse_env
    del dry, beat, pads, pulse_env
    mix += 0.55 * oaconvolve(hall.x, hall_ir, mode="full", axes=1)[:, :n].astype(np.float32)
    del hall
    mix += 0.6 * oaconvolve(long_send.x, long_ir, mode="full", axes=1)[:, :n].astype(np.float32)
    del long_send
    timings["reverb"] = time.perf_counter() - clock

    # Segment levels, the dip under the title's second line and the final fade.
    level = seg_curve(segs, lambda s: s.style.level, n, 0.45)
    if "title_dip_start" in marks:
        a, b = marks["title_dip_start"], marks["title_dip_end"]
        level *= automation(
            [(0, 1.0), (a - 0.45, 1.0), (a, 0.72), (b, 0.72), (b + 0.6, 1.0), (end_time, 1.0)], n
        )
    mix *= level
    del level
    fade = int(FINAL_FADE * SR)
    mix[:, -fade:] *= raised_cosine(fade)[::-1]
    start_fade = int(0.02 * SR)
    mix[:, :start_fade] *= raised_cosine(start_fade)

    # Master: remove DC and rumble, keep the top gentle, then peak-normalize to -3 dBFS.
    hp = butter(2, 28, btype="highpass", fs=SR, output="sos")
    lp = butter(2, 11_000, btype="lowpass", fs=SR, output="sos")
    for ch in range(2):
        mix[ch] = sosfilt(lp, sosfilt(hp, mix[ch])).astype(np.float32)
    mix[:, -int(0.005 * SR) :] = 0.0
    mix *= 10 ** (-3 / 20) / np.max(np.abs(mix))
    timings["master"] = time.perf_counter() - clock
    return mix.astype(np.float32), segs, dict(hits), timings, fps


def report(mix: np.ndarray, segs: list[Seg], hits: dict[str, float], fps: int) -> None:
    n = mix.shape[1]
    assert np.isfinite(mix).all(), "NaN or infinity in the score"
    peak = float(np.max(np.abs(mix)))
    dc = np.mean(mix, axis=1)
    mono = mix.mean(axis=0).astype(np.float64)
    spec = np.abs(np.fft.rfft(mono)) ** 2
    freqs = np.fft.rfftfreq(n, 1 / SR)
    above8k = float(spec[freqs > 8000].sum() / spec.sum())
    centroid = float((freqs * spec).sum() / spec.sum())
    del spec, freqs
    print(f"length {n} samples ({n / SR:.3f} s), peak {20 * math.log10(peak):.2f} dBFS")
    print(f"DC offset L {dc[0]:+.2e} R {dc[1]:+.2e}; centroid {centroid:.0f} Hz; "
          f"energy above 8 kHz {above8k:.4%}")  # fmt: skip
    # Click check: broadband energy above 9 kHz in 2 ms windows. A click at a section boundary
    # would stand out against the rest of the track; risers and plucks stay below 7.5 kHz.
    hp = butter(4, 9000, btype="highpass", fs=SR, output="sos")
    hf = sosfilt(hp, mono)
    win = int(0.002 * SR)
    frames = hf[: n // win * win].reshape(-1, win)
    hf_rms = np.sqrt(np.mean(frames**2, axis=1))
    typical = float(np.percentile(hf_rms, 99.9))
    worst, where = 0.0, ""
    for s in segs[1:]:
        b = int(s.start * SR) // win
        local = float(hf_rms[max(0, b - 10) : b + 10].max())
        if local > worst:
            worst, where = local, s.id
    print(f"HF (>9 kHz) burst at boundaries: worst {worst / typical:.2f}x the 99.9th pct ({where})")
    jump = float(np.max(np.abs(np.diff(mono))))
    print(f"largest sample-to-sample step {jump:.4f} (full scale 2.0)")
    print("impacts (where each was placed, and where the energy below 700 Hz steps up most):")
    for name, at in hits.items():
        placed = f"  {name:<10} placed {at:8.4f} s = frame {at * fps:8.2f}"
        if name not in ("title", "closing"):
            print(f"{placed}; a soft hit under a riser, not located")
            continue
        found, step = onset_near(mono, at)
        late = (found - at) * fps
        verdict = "ok" if abs(late) <= 0.5 else "CHECK"
        print(f"{placed}; onset {found:8.4f} s = frame {found * fps:8.2f} "
              f"({late:+.2f} frames, step {step:.1f} dB): {verdict}")  # fmt: skip
    print("music RMS per segment (dBFS):")
    for s in segs:
        seg = mix[:, int(s.start * SR) : int(s.end * SR)]
        rms = math.sqrt(float(np.mean(seg.astype(np.float64) ** 2))) + 1e-12
        print(f"  {s.id:<20} {s.start:7.2f}-{s.end:7.2f} s  {20 * math.log10(rms):6.1f}")


def main() -> None:
    began = time.perf_counter()
    mix, segs, hits, timings, fps = compose()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sf.write(OUT, mix.T, SR, subtype="PCM_24")
    report(mix, segs, hits, fps)
    stages = ", ".join(f"{k} {v:.1f}s" for k, v in timings.items())
    print(f"wrote {OUT.relative_to(ROOT)} in {time.perf_counter() - began:.1f}s ({stages})")


if __name__ == "__main__":
    main()
