"""Measurement helpers shared by audio/score.py, audio/sfx.py and audio/mix.py.

A loudness meter after ITU-R BS.1770 (K-weighting, 400 ms momentary and 3 s short-term windows,
gated integrated loudness), an onset finder for impacts and a click detector. The film's official
loudness and true-peak numbers still come from ffmpeg in audio/mix.py, which also prints this
meter's reading of the same file next to ffmpeg's, so the two can be compared on every run.
"""

from __future__ import annotations

import math

import numpy as np
from scipy.signal import butter, sosfilt

SR = 48_000
BLOCK = SR // 10  # loudness is tracked in 100 ms steps

# BS.1770 K-weighting at 48 kHz: a high shelf, then the RLB high-pass (second-order sections).
K_WEIGHTING = np.array(
    [
        [1.53512485958697, -2.69169618940638, 1.19839281085285, 1.0, -1.69065929318241,
         0.73248077421585],
        [1.0, -2.0, 1.0, 1.0, -1.99004745483398, 0.99007225036621],
    ]
)  # fmt: skip


def block_power(x: np.ndarray) -> np.ndarray:
    """K-weighted power of a (channels, samples) signal in 100 ms blocks, channels summed."""
    x = np.atleast_2d(x)
    blocks = x.shape[1] // BLOCK
    total = np.zeros(blocks)
    for channel in x:
        y = sosfilt(K_WEIGHTING, channel[: blocks * BLOCK].astype(np.float64))
        total += (y * y).reshape(blocks, BLOCK).mean(axis=1)
    return total


def windowed(power: np.ndarray, blocks: int) -> np.ndarray:
    """Mean power over each run of `blocks` 100 ms blocks (4 is momentary, 30 short-term)."""
    if power.size < blocks:
        return np.array([power.mean()]) if power.size else np.array([0.0])
    total = np.concatenate([[0.0], np.cumsum(power)])
    return (total[blocks:] - total[:-blocks]) / blocks


def lufs(power: np.ndarray | float) -> np.ndarray | float:
    return -0.691 + 10 * np.log10(np.maximum(power, 1e-12))


def integrated(power: np.ndarray) -> float:
    """Gated integrated loudness in LUFS from block_power(): -70 LUFS and -10 LU relative gates."""
    momentary = windowed(power, 4)
    kept = momentary[lufs(momentary) > -70.0]
    if kept.size == 0:
        return -math.inf
    kept = kept[lufs(kept) > float(lufs(kept.mean())) - 10.0]
    return float(lufs(kept.mean())) if kept.size else -math.inf


def onset_near(mono: np.ndarray, at: float, span: float = 0.4) -> tuple[float, float]:
    """Where an impact begins near `at` seconds: the largest step in energy below 700 Hz.

    Compares the energy of each 40 ms window with the 40 ms before it and returns the time of the
    largest ratio within `span` seconds of `at`, and that ratio in dB. A real hit steps up by
    10 dB or more; the window is long enough to hold a full cycle of an impact's low boom.
    """
    a, b = max(0, int((at - span) * SR)), min(mono.size, int((at + span) * SR))
    lead = min(a, SR // 5)  # run-in, so the filter has settled by the first sample compared
    sos = butter(4, 700, btype="lowpass", fs=SR, output="sos")
    y = sosfilt(sos, mono[a - lead : b].astype(np.float64))[lead:]
    energy = np.concatenate([[0.0], np.cumsum(y * y)])
    w = int(0.04 * SR)
    before = energy[w:-w] - energy[: -2 * w]
    after = energy[2 * w :] - energy[w:-w]
    floor = w * 10 ** (-70 / 10)
    ratio = (after + floor) / (before + floor)
    j = int(np.argmax(ratio))
    return (a + j + w) / SR, 10 * math.log10(float(ratio[j]))


def clicks(x: np.ndarray) -> dict[str, float]:
    """Numbers that expose a discontinuity in a (channels, samples) signal.

    `step` is the largest jump between two neighbouring samples (full scale is 2.0) and `step_at`
    its time. A discontinuity is broadband, and nothing in this film is meant to be loud above
    16 kHz, so `burst` compares the loudest millisecond above 16 kHz with the 99.9th percentile of
    all milliseconds; `burst_at` is its time. Sharp designed transients (ticks, clicks) score a few
    times the percentile; an edit click scores far higher.
    """
    mono = np.atleast_2d(x).mean(axis=0).astype(np.float64)
    diff = np.abs(np.diff(mono))
    i = int(np.argmax(diff))
    high = sosfilt(butter(8, 16_000, btype="highpass", fs=SR, output="sos"), mono)
    win = SR // 1000
    frames = high[: mono.size // win * win].reshape(-1, win)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    j = int(np.argmax(rms))
    typical = float(np.percentile(rms, 99.9)) + 1e-12
    return {
        "step": float(diff[i]),
        "step_at": i / SR,
        "burst": float(rms[j]) / typical,
        "burst_at": j * win / SR,
        "burst_db": 20 * math.log10(float(rms[j]) + 1e-12),
    }
