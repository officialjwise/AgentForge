"""Intelligibility check: transcribe every narration clip and compare it with the script.

Nobody can review synthetic speech by reading code, and the person running a render may not be
able to listen to every take. This transcribes each clip with faster-whisper (MIT, base.en model,
MIT weights) and reports the word error rate against the caption text, after normalizing case,
punctuation and the product-name spellings below. A high rate flags a line to listen to; a low
rate is evidence the words are intelligible, not proof that the delivery sounds right.

Run from apps/explainer:  .venv/bin/python scripts/check_narration.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMELINE = ROOT / "narration" / "timeline.json"
REPORT = ROOT / "narration" / "asr-report.json"

# Spoken forms that a general ASR model writes differently from our product spellings.
EQUIV = [
    (r"\bagent ?forge\b", "agentforge"),
    (
        r"\bforged? ?(core|corps|harness|sensor|forensics|shield|runtime|terminal|deploy|observe"
        r"|index|memory|test|browser|artifacts|identity)\b",
        r"forge\1",
    ),
    (r"\bforgecorps\b", "forgecore"),
    (r"\bforge extension\b", "forge extension"),
    (r"\b(jy's|j wise|jay wise|jwise)\b", "j wise"),
    (r"\bplainview\b", "plain view"),
    (r"\bwire frames\b", "wireframes"),
    (r"\blife cycle\b", "lifecycle"),
    (r"\bforge ?m ?c ?p\b", "forgemcp"),
    (r"\bforge ?i ?d ?e\b", "forge ide"),
    (r"\bforge ?c ?l ?i\b", "forge cli"),
    (r"\bv ?s ?code\b", "vs code"),
    (r"\bc ?\+\+|\bc plus plus\b", "cplusplus"),
    (r"\be ?b ?p ?f\b", "ebpf"),
    (r"\ba ?i\b", "ai"),
    (r"\bhash ?chained\b", "hashchained"),
]


def normalize(text: str) -> list[str]:
    t = text.lower().replace("-", " ").replace("’", "'")
    t = re.sub(r"c\+\+", " cplusplus ", t)
    t = re.sub(r"[^a-z0-9' ]+", " ", t)
    for pattern, repl in EQUIV:
        t = re.sub(pattern, repl, t)
    return t.split()


def wer(ref: list[str], hyp: list[str]) -> float:
    d = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        prev, d[0] = d[0], i
        for j, h in enumerate(hyp, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (r != h))
    return d[len(hyp)] / max(1, len(ref))


def main() -> None:
    import soundfile as sf
    from faster_whisper import WhisperModel
    from scipy.signal import resample_poly

    model = WhisperModel(
        "base.en", device="cpu", compute_type="int8", download_root=str(ROOT / ".cache" / "whisper")
    )
    timeline = json.loads(TIMELINE.read_text())
    rows = []
    for scene in timeline["scenes"]:
        for line in scene["lines"]:
            samples, sample_rate = sf.read(ROOT / line["clip"], dtype="float32")
            audio = resample_poly(samples, 16_000, sample_rate).astype("float32")  # Whisper expects 16 kHz
            segments, _ = model.transcribe(audio, language="en", beam_size=5)
            heard = " ".join(s.text.strip() for s in segments)
            rate = wer(normalize(line["text"]), normalize(heard))
            rows.append(
                {"id": line["id"], "wer": round(rate, 3), "expected": line["text"], "heard": heard}
            )
            flag = "CHECK" if rate > 0.12 else "ok"
            print(f"{flag:<5} {line['id']:<14} WER {rate:5.1%}  heard: {heard}")
    REPORT.write_text(json.dumps({"model": "faster-whisper base.en int8", "lines": rows}, indent=2) + "\n")
    mean = sum(r["wer"] for r in rows) / len(rows)
    print(f"mean WER {mean:.1%} over {len(rows)} lines")
    sys.exit(0)


if __name__ == "__main__":
    main()
