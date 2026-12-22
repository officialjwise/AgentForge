"use client";

import {
  AudioLines,
  Check,
  Download,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  SquarePen,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  classifyRecognitionError,
  createOnDeviceRecognizer,
  installOnDevice,
  isPermissionError,
  localVoice,
  onDeviceAvailability,
  openLevelMeter,
  readResults,
  sampleReply,
  type LevelMeter,
  type RecognizerLike,
} from "./voice";

/* Dictation ---------------------------------------------------------------------------------- */

export type DictationState =
  | "idle"
  | "checking"
  | "unsupported"
  | "needs-download"
  | "downloading"
  | "requesting"
  | "recording"
  | "processing"
  | "denied"
  | "no-microphone"
  | "error";

/** Longest single dictation; recognition stops by itself after this. */
export const DICTATION_LIMIT_S = 120;

export const DICTATION_MESSAGES: Partial<Record<DictationState, string>> = {
  checking: "Checking on-device speech recognition…",
  unsupported:
    "This browser cannot recognise speech on your device, and the preview never sends audio to an online service. Type instead, or try a browser with on-device recognition.",
  "needs-download":
    "On-device recognition needs the browser's English speech pack. The browser downloads it once; no audio is sent.",
  downloading: "Downloading the speech pack…",
  requesting: "Allow microphone access in your browser to dictate.",
  processing: "Finishing the transcript…",
  denied: "Microphone access is blocked. Allow it in your browser's site settings, then try again.",
  "no-microphone": "No microphone was found. Connect one and try again.",
  error: "Dictation stopped unexpectedly. Your text is kept; try again.",
};

export interface Dictation {
  state: DictationState;
  interim: string;
  level: number;
  seconds: number;
  start: () => void;
  stop: () => void;
  cancel: () => void;
  download: () => void;
  dismiss: () => void;
}

/**
 * Speech to text into the task box. Final phrases are added to the draft as they are recognised, so
 * the text is always editable before you start the task; the phrase in progress is shown separately
 * and is not part of the draft until it is final.
 */
export function useDictation(onText: (text: string) => void): Dictation {
  const [state, setState] = useState<DictationState>("idle");
  const [interim, setInterim] = useState("");
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const recognizer = useRef<RecognizerLike | null>(null);
  const meter = useRef<LevelMeter | null>(null);
  const timer = useRef<number | null>(null);
  const cancelled = useRef(false);
  // Each start or cancel takes a new number; a start that was cancelled while it waited for the
  // availability check or the microphone prompt sees a newer number and gives up.
  const attempt = useRef(0);
  const textRef = useRef(onText);
  useEffect(() => {
    textRef.current = onText;
  }, [onText]);

  const release = useCallback(() => {
    meter.current?.stop();
    meter.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    recognizer.current = null;
    setInterim("");
  }, []);

  useEffect(
    () => () => {
      // Leaving the page also ends a start that is still waiting for the microphone prompt, so the
      // microphone is not opened after the composer has gone.
      attempt.current++;
      cancelled.current = true;
      recognizer.current?.abort();
      release();
    },
    [release],
  );

  const begin = useCallback(
    async (run: number) => {
      setState("requesting");
      let opened: LevelMeter;
      try {
        opened = await openLevelMeter(setLevel);
      } catch (err) {
        if (run === attempt.current) setState(isPermissionError(err) ? "denied" : "no-microphone");
        return;
      }
      if (run !== attempt.current) {
        opened.stop();
        return;
      }
      meter.current = opened;
      const r = createOnDeviceRecognizer();
      if (!r) {
        release();
        setState("unsupported");
        return;
      }
      cancelled.current = false;
      r.continuous = true;
      r.interimResults = true;
      r.onresult = (e) => {
        const { final, interim: next } = readResults(e);
        if (final) textRef.current(final);
        setInterim(next);
      };
      r.onerror = (e) => {
        const kind = classifyRecognitionError(e.error);
        if (kind === "no-speech" || cancelled.current) return;
        setState(kind === "no-microphone" ? "no-microphone" : kind);
      };
      r.onend = () => {
        release();
        setState((s) => (s === "recording" || s === "processing" ? "idle" : s));
      };
      recognizer.current = r;
      try {
        r.start();
      } catch {
        release();
        setState("error");
        return;
      }
      setSeconds(0);
      const started = Date.now();
      timer.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        setSeconds(s);
        if (s >= DICTATION_LIMIT_S) recognizer.current?.stop();
      }, 250);
      setState("recording");
    },
    [release],
  );

  const start = useCallback(async () => {
    const run = ++attempt.current;
    setState("checking");
    const availability = await onDeviceAvailability();
    if (run !== attempt.current) return;
    if (availability === "available") await begin(run);
    else if (availability === "downloadable") setState("needs-download");
    else if (availability === "downloading") setState("downloading");
    else setState("unsupported");
  }, [begin]);

  return {
    state,
    interim,
    level,
    seconds,
    start: () => void start(),
    stop: () => {
      setState("processing");
      recognizer.current?.stop();
    },
    cancel: () => {
      attempt.current++;
      cancelled.current = true;
      const r = recognizer.current;
      if (r) {
        // A late end event from this recognizer must not release a dictation started after it.
        r.onend = null;
        r.onresult = null;
        r.onerror = null;
        r.abort();
      }
      release();
      setState("idle");
    },
    download: () => {
      const run = ++attempt.current;
      setState("downloading");
      void installOnDevice().then((ok) => {
        if (run !== attempt.current) return;
        if (ok) void begin(run);
        else setState("error");
      });
    },
    dismiss: () => setState("idle"),
  };
}

export function formatSeconds(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Five bars that follow the microphone level. */
function LevelBars({ level }: { level: number }) {
  return (
    <span
      className="level-bars"
      aria-hidden="true"
      style={{ "--level": level.toFixed(2) } as CSSProperties}
    >
      {[0.55, 0.85, 1, 0.8, 0.5].map((w, i) => (
        <span key={i} style={{ "--w": w } as CSSProperties} />
      ))}
    </span>
  );
}

export function DictationButton({
  dictation,
  disabled,
}: {
  dictation: Dictation;
  disabled?: boolean;
}) {
  const active =
    dictation.state === "recording" ||
    dictation.state === "requesting" ||
    dictation.state === "checking";
  return (
    <button
      type="button"
      className="composer-icon"
      data-state={dictation.state}
      aria-pressed={active}
      aria-label={active ? "Stop dictation" : "Dictate"}
      data-tip={active ? "Stop dictation" : "Dictate (on device)"}
      disabled={disabled || dictation.state === "processing" || dictation.state === "downloading"}
      onClick={() =>
        dictation.state === "recording"
          ? dictation.stop()
          : active
            ? dictation.cancel()
            : dictation.start()
      }
    >
      {dictation.state === "recording" ? (
        <LevelBars level={dictation.level} />
      ) : (
        <Mic size={18} aria-hidden="true" />
      )}
    </button>
  );
}

/** The strip above the composer controls while dictating, or the reason dictation cannot run. */
export function DictationStrip({ dictation }: { dictation: Dictation }) {
  const { state } = dictation;
  const announce =
    state === "recording"
      ? "Listening. Speak, then choose Done."
      : (DICTATION_MESSAGES[state] ?? "");
  return (
    <>
      <span className="af-sr-only" aria-live="polite">
        {announce}
      </span>
      {state === "idle" ? null : state === "recording" || state === "processing" ? (
        <div className="dictation-strip" data-state={state}>
          <span className="rec-dot" aria-hidden="true" />
          <span className="dictation-label">
            {state === "recording" ? "Listening" : "Finishing"}
          </span>
          <span className="tabular subtle">{formatSeconds(dictation.seconds)}</span>
          <span className="dictation-interim">
            {dictation.interim ||
              (state === "recording"
                ? "Speak; words appear in the task box as they are recognised."
                : "")}
          </span>
          <button type="button" className="dictation-action" onClick={dictation.cancel}>
            <X size={14} aria-hidden="true" /> Cancel
          </button>
          <button
            type="button"
            className="dictation-action"
            data-primary
            onClick={dictation.stop}
            disabled={state !== "recording"}
          >
            <Check size={14} aria-hidden="true" /> Done
          </button>
        </div>
      ) : (
        <div
          className="dictation-strip"
          data-state={state}
          role={
            state === "denied" ||
            state === "error" ||
            state === "no-microphone" ||
            state === "unsupported"
              ? "alert"
              : undefined
          }
        >
          {state === "denied" || state === "no-microphone" ? (
            <MicOff size={15} aria-hidden="true" className="flex-none" />
          ) : (
            <Mic size={15} aria-hidden="true" className="flex-none" />
          )}
          <span className="dictation-message">{DICTATION_MESSAGES[state]}</span>
          {state === "needs-download" ? (
            <button
              type="button"
              className="dictation-action"
              data-primary
              onClick={dictation.download}
            >
              <Download size={14} aria-hidden="true" /> Download speech pack
            </button>
          ) : null}
          {state === "denied" || state === "no-microphone" || state === "error" ? (
            <button type="button" className="dictation-action" onClick={dictation.start}>
              <RotateCcw size={14} aria-hidden="true" /> Try again
            </button>
          ) : null}
          {state !== "checking" && state !== "requesting" && state !== "downloading" ? (
            <button
              type="button"
              className="dictation-action"
              aria-label="Dismiss"
              onClick={dictation.dismiss}
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

/* Talk to AgentForge -------------------------------------------------------------------------- */

export type TalkPhase =
  | "connecting"
  | "needs-download"
  | "listening"
  | "processing"
  | "speaking"
  | "muted"
  | "denied"
  | "unsupported"
  | "error";

export const TALK_LABELS: Record<TalkPhase, string> = {
  connecting: "Getting ready…",
  "needs-download": "Speech pack needed",
  listening: "Listening",
  processing: "Thinking…",
  speaking: "Speaking",
  muted: "Muted",
  denied: "Microphone blocked",
  unsupported: "Not available in this browser",
  error: "Something went wrong",
};

const TALK_HELP: Partial<Record<TalkPhase, string>> = {
  connecting: "Checking on-device recognition and your microphone.",
  "needs-download": "The browser downloads its English speech pack once. No audio is sent.",
  listening: "Say what you want to work on.",
  processing: "Preparing a sample reply.",
  muted: "Your microphone is off. Unmute to keep talking.",
  denied: "Allow microphone access in your browser's site settings, then try again.",
  unsupported:
    "This browser cannot recognise speech on your device, and the preview never sends audio to an online service.",
  error: "Voice stopped unexpectedly. What was said so far is kept.",
};

export interface TalkTurn {
  who: "you" | "agentforge";
  text: string;
}

export interface TalkView {
  phase: (p: TalkPhase) => void;
  turn: (t: TalkTurn) => void;
  interim: (text: string) => void;
  level: (level: number) => void;
  spokenAloud: (aloud: boolean) => void;
}

/**
 * One voice conversation, outside React so the listen, reply and listen-again loop can call itself.
 * It reports to the dialog through the view callbacks; stop() releases the microphone, recognition,
 * speech and timers.
 */
export class TalkSession {
  private live = false;
  private muted = false;
  private recognizer: RecognizerLike | null = null;
  private meter: LevelMeter | null = null;
  private timer: number | null = null;
  /** Whether a reply is being prepared or spoken; listening resumes only when it has finished. */
  private replying: "no" | "processing" | "speaking" = "no";
  /**
   * Raised by stop, mute and unmute. A step that awaited something (the availability check, the speech
   * pack download, the microphone prompt) carries on only if no such change happened meanwhile.
   */
  private epoch = 0;

  constructor(private readonly view: TalkView) {}

  /** Opens the microphone for this epoch; a stale or failed open leaves it closed. */
  private async openMicrophone(epoch: number): Promise<boolean> {
    let opened: LevelMeter;
    try {
      opened = await openLevelMeter(this.view.level);
    } catch (err) {
      if (epoch !== this.epoch) return false;
      this.live = false;
      this.view.phase(isPermissionError(err) ? "denied" : "error");
      return false;
    }
    if (epoch !== this.epoch || !this.live) {
      opened.stop();
      return false;
    }
    this.meter?.stop();
    this.meter = opened;
    return true;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Whether the microphone stream is open; it is closed while muted, after a failure and after stop(). */
  get microphoneOpen(): boolean {
    return this.meter !== null;
  }

  async connect(): Promise<void> {
    this.stop();
    const epoch = this.epoch;
    this.live = true;
    this.muted = false;
    this.view.phase("connecting");
    const availability = await onDeviceAvailability();
    if (epoch !== this.epoch) return;
    if (availability === "downloadable") return this.view.phase("needs-download");
    if (availability !== "available") return this.view.phase("unsupported");
    if (await this.openMicrophone(epoch)) this.listen();
  }

  async download(): Promise<void> {
    const epoch = this.epoch;
    this.view.phase("connecting");
    const ok = await installOnDevice();
    // Ending the conversation during the download must not open the microphone afterwards.
    if (epoch !== this.epoch || !this.live) return;
    if (ok) await this.connect();
    else this.view.phase("error");
  }

  toggleMute(): void {
    if (!this.live) return;
    this.epoch++;
    if (this.muted) {
      this.muted = false;
      const epoch = this.epoch;
      // During a reply, show what is happening; the reply's end starts listening again.
      this.view.phase(this.replying !== "no" ? this.replying : "connecting");
      void this.openMicrophone(epoch).then((open) => {
        if (open && this.replying === "no") this.listen();
      });
      return;
    }
    // Muting closes the microphone itself, so the browser's recording indicator goes off too.
    this.muted = true;
    this.dropRecognizer();
    this.meter?.stop();
    this.meter = null;
    this.view.interim("");
    this.view.phase("muted");
  }

  stop(): void {
    this.epoch++;
    this.live = false;
    this.replying = "no";
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.dropRecognizer();
    this.meter?.stop();
    this.meter = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window)
      window.speechSynthesis.cancel();
    this.view.interim("");
  }

  private dropRecognizer(): void {
    if (!this.recognizer) return;
    this.recognizer.onend = null;
    this.recognizer.onresult = null;
    this.recognizer.onerror = null;
    this.recognizer.abort();
    this.recognizer = null;
  }

  private listen(): void {
    if (!this.live) return;
    this.dropRecognizer();
    const r = createOnDeviceRecognizer();
    if (!r) return this.view.phase("unsupported");
    r.continuous = false;
    r.interimResults = true;
    let said = "";
    r.onresult = (e) => {
      const { final, interim } = readResults(e);
      if (final) said = `${said} ${final}`.trim();
      this.view.interim(interim);
    };
    r.onerror = (e) => {
      const kind = classifyRecognitionError(e.error);
      if (kind === "no-speech") return;
      this.live = false;
      // Turn the microphone off with the failure; Try again opens it afresh.
      this.meter?.stop();
      this.meter = null;
      this.view.phase(
        kind === "denied" ? "denied" : kind === "unsupported" ? "unsupported" : "error",
      );
    };
    r.onend = () => {
      this.recognizer = null;
      this.view.interim("");
      if (!this.live || this.muted) return;
      if (said) {
        this.view.turn({ who: "you", text: said });
        this.reply(said);
      } else {
        // Silence: keep listening.
        this.timer = window.setTimeout(() => this.listen(), 200);
      }
    };
    this.recognizer = r;
    this.view.phase("listening");
    try {
      r.start();
    } catch {
      this.view.phase("error");
    }
  }

  private reply(said: string): void {
    this.replying = "processing";
    this.view.phase("processing");
    this.timer = window.setTimeout(() => {
      if (!this.live) return;
      const text = sampleReply(said);
      this.view.turn({ who: "agentforge", text });
      this.replying = "speaking";
      // Muting stops the microphone, not the reply; the label keeps saying Muted.
      this.view.phase(this.muted ? "muted" : "speaking");
      const voice = localVoice();
      this.view.spokenAloud(voice !== null);
      let done = false;
      const back = () => {
        if (done || !this.live) return;
        done = true;
        this.replying = "no";
        if (this.muted) this.view.phase("muted");
        else this.listen();
      };
      if (voice) {
        const u = new SpeechSynthesisUtterance(text);
        u.voice = voice;
        u.lang = voice.lang;
        u.onend = back;
        u.onerror = back;
        window.speechSynthesis.speak(u);
      } else {
        this.timer = window.setTimeout(back, Math.min(6000, 1200 + text.length * 25));
      }
    }, 450);
  }
}

/**
 * A spoken conversation with the agent. Recognition runs on the device; the reply is a scripted
 * sample (no model is called) and is spoken with an on-device voice when the browser has one, or
 * shown as text when it does not. "Use as task draft" carries what you said into the task box.
 */
export function TalkDialog({
  open,
  onClose,
  onUseDraft,
}: {
  open: boolean;
  onClose: () => void;
  onUseDraft: (text: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [phase, setPhase] = useState<TalkPhase>("connecting");
  const [turns, setTurns] = useState<TalkTurn[]>([]);
  const [interim, setInterim] = useState("");
  const [level, setLevel] = useState(0);
  const [spokenAloud, setSpokenAloud] = useState(true);
  const [session] = useState(
    () =>
      new TalkSession({
        phase: setPhase,
        turn: (t) => setTurns((all) => [...all, t]),
        interim: setInterim,
        level: setLevel,
        spokenAloud: setSpokenAloud,
      }),
  );

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Starting a voice session is an explicit choice: the dialog opens only from its button.
      void session.connect();
    } else if (!open && d.open) d.close();
  }, [open, session]);

  useEffect(() => () => session.stop(), [session]);

  function end() {
    session.stop();
    ref.current?.close();
  }

  const yours = turns.filter((t) => t.who === "you").map((t) => t.text);
  // Includes "connecting", so the button keeps focus while unmuting reopens the microphone.
  const canMute =
    phase === "connecting" ||
    phase === "listening" ||
    phase === "muted" ||
    phase === "speaking" ||
    phase === "processing";
  const failed = phase === "denied" || phase === "unsupported" || phase === "error";

  return (
    <dialog
      ref={ref}
      className="talk-dialog"
      aria-labelledby="talk-title"
      aria-describedby="talk-privacy"
      onClose={() => {
        session.stop();
        setTurns([]);
        setPhase("connecting");
        onClose();
      }}
    >
      {open ? (
        <div className="talk-body" data-phase={phase}>
          <header className="talk-head">
            <h2 id="talk-title" className="talk-title">
              <AudioLines size={18} aria-hidden="true" /> Talk to AgentForge
            </h2>
            <span className="talk-sample">Sample replies</span>
            <button
              type="button"
              className="icon-button"
              aria-label="End voice conversation"
              onClick={end}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="talk-stage">
            <div
              className="talk-orb"
              aria-hidden="true"
              style={
                {
                  "--level": (phase === "listening"
                    ? level
                    : phase === "speaking"
                      ? 0.45
                      : 0
                  ).toFixed(2),
                } as CSSProperties
              }
            >
              <span />
            </div>
            <p className="talk-phase" aria-live="polite">
              {TALK_LABELS[phase]}
            </p>
            <p className="talk-help" role={failed ? "alert" : undefined}>
              {phase === "speaking" && !spokenAloud
                ? "No on-device voice is available, so the reply is shown as text."
                : (TALK_HELP[phase] ?? "")}
            </p>
            {interim ? <p className="talk-interim">{interim}</p> : null}
            {phase === "needs-download" ? (
              <button
                type="button"
                className="af-btn"
                data-variant="primary"
                onClick={() => void session.download()}
              >
                <Download size={16} aria-hidden="true" /> Download speech pack
              </button>
            ) : null}
            {phase === "denied" || phase === "error" ? (
              <button
                type="button"
                className="af-btn"
                data-variant="secondary"
                onClick={() => void session.connect()}
              >
                <RotateCcw size={16} aria-hidden="true" /> Try again
              </button>
            ) : null}
          </div>

          {turns.length ? (
            <ol className="talk-transcript" aria-label="Transcript">
              {turns.map((t, i) => (
                <li key={i} data-who={t.who}>
                  <span className="talk-who">
                    {t.who === "you" ? "You" : "AgentForge (sample)"}
                  </span>
                  <span>{t.text}</span>
                </li>
              ))}
            </ol>
          ) : null}

          <div className="talk-controls">
            <button
              type="button"
              className="talk-control"
              aria-pressed={phase === "muted"}
              disabled={!canMute}
              onClick={() => session.toggleMute()}
            >
              {phase === "muted" ? (
                <MicOff size={20} aria-hidden="true" />
              ) : (
                <Mic size={20} aria-hidden="true" />
              )}
              <span>{phase === "muted" ? "Unmute" : "Mute"}</span>
            </button>
            <button
              type="button"
              className="talk-control"
              disabled={yours.length === 0}
              onClick={() => {
                onUseDraft(yours.join(" "));
                end();
              }}
            >
              <SquarePen size={20} aria-hidden="true" />
              <span>Use as task draft</span>
            </button>
            <button type="button" className="talk-control" data-danger onClick={end}>
              <PhoneOff size={20} aria-hidden="true" />
              <span>End</span>
            </button>
          </div>

          <p id="talk-privacy" className="talk-privacy">
            Recognition runs on this device and no audio is sent or kept. Replies are scripted
            samples; no model is called.
          </p>
        </div>
      ) : null}
    </dialog>
  );
}
