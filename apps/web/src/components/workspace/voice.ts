/**
 * Voice input for the workspace preview, on the device only.
 *
 * Speech recognition uses the browser's Web Speech API in its on-device mode (`processLocally`, or
 * the older `mode = "ondevice-only"`). A browser that cannot promise on-device recognition is
 * reported as unsupported: the preview never falls back to cloud recognition, so no audio leaves the
 * device. Spoken replies use only voices the browser marks as local (`localService`). The microphone
 * level meter reads the stream through an AnalyserNode in this tab; nothing is recorded or stored.
 *
 * Production voice (server-side speech services, retention, consent and evidence handling) is an open
 * architectural decision: see the proposed ADR-0039 (number provisional).
 */

export type Availability =
  "available" | "downloadable" | "downloading" | "unavailable" | "unsupported";

export interface RecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
export interface RecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<RecognitionResultLike>;
}
export interface RecognizerLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  mode?: string;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface RecognizerCtor {
  new (): RecognizerLike;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
  availableOnDevice?: (lang: string) => Promise<string>;
  installOnDevice?: (lang: string) => Promise<boolean>;
}

export const VOICE_LANG = "en-US";

function ctor(): RecognizerCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognizerCtor;
    webkitSpeechRecognition?: RecognizerCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function normalise(value: string): Availability {
  return value === "available" || value === "downloadable" || value === "downloading"
    ? value
    : "unavailable";
}

/** Whether this browser can recognise speech on the device for the language. */
export async function onDeviceAvailability(lang = VOICE_LANG): Promise<Availability> {
  const C = ctor();
  if (!C) return "unsupported";
  try {
    if (typeof C.available === "function")
      return normalise(await C.available({ langs: [lang], processLocally: true }));
    if (typeof C.availableOnDevice === "function")
      return normalise(await C.availableOnDevice(lang));
  } catch {
    return "unavailable";
  }
  // Recognition exists but cannot be pinned to the device: refuse rather than use a cloud service.
  return "unsupported";
}

/** Asks the browser to fetch its on-device language pack. The pack comes from the browser vendor; no audio is sent. */
export async function installOnDevice(lang = VOICE_LANG): Promise<boolean> {
  const C = ctor();
  try {
    if (C?.install) return await C.install({ langs: [lang], processLocally: true });
    if (C?.installOnDevice) return await C.installOnDevice(lang);
  } catch {
    return false;
  }
  return false;
}

/** A recogniser pinned to on-device processing, or null when that cannot be guaranteed. */
export function createOnDeviceRecognizer(lang = VOICE_LANG): RecognizerLike | null {
  const C = ctor();
  if (!C) return null;
  const r = new C();
  r.lang = lang;
  if (typeof C.available === "function") r.processLocally = true;
  else if (typeof C.availableOnDevice === "function") r.mode = "ondevice-only";
  else return null;
  return r;
}

/** Recognition error codes mapped to the states the interface shows. */
export function classifyRecognitionError(
  code: string,
): "denied" | "no-speech" | "unsupported" | "no-microphone" | "error" {
  if (code === "not-allowed" || code === "service-not-allowed") return "denied";
  if (code === "no-speech") return "no-speech";
  if (code === "language-not-supported") return "unsupported";
  if (code === "audio-capture") return "no-microphone";
  return "error";
}

/** Splits a result event into final text and the current interim text. */
export function readResults(e: RecognitionEventLike): { final: string; interim: string } {
  let final = "";
  let interim = "";
  for (let i = e.resultIndex; i < e.results.length; i++) {
    const r = e.results[i]!;
    if (r.isFinal) final += r[0].transcript;
    else interim += r[0].transcript;
  }
  return { final: final.trim(), interim: interim.trim() };
}

/** Appends dictated text to a draft with exactly one separating space. */
export function appendDictation(draft: string, text: string): string {
  const t = text.trim();
  if (!t) return draft;
  if (!draft.trim()) return t;
  return /\s$/.test(draft) ? `${draft}${t}` : `${draft} ${t}`;
}

/** A live microphone level (0 to 1) for the meter; the stream stays in this tab and is never recorded. */
export interface LevelMeter {
  stop(): void;
}
export async function openLevelMeter(onLevel: (level: number) => void): Promise<LevelMeter> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const audio = new AudioCtx();
  const source = audio.createMediaStreamSource(stream);
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  let raf = 0;
  let last = 0;
  const tick = (t: number) => {
    // About 20 updates a second is enough for a meter and keeps re-renders low.
    if (t - last > 50) {
      last = t;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 3.2));
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    stop() {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((track) => track.stop());
      void audio.close();
      onLevel(0);
    },
  };
}

/** Whether a getUserMedia failure means the person or the browser refused the microphone. */
export function isPermissionError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError";
}

/** A local voice for spoken replies, or null: only voices the browser runs on the device. */
export function localVoice(lang = VOICE_LANG): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices().filter((v) => v.localService);
  return (
    voices.find((v) => v.lang === lang) ??
    voices.find((v) => v.lang.startsWith(lang.slice(0, 2))) ??
    null
  );
}

/**
 * The scripted reply of the voice preview. No model is called: the reply acknowledges what was said
 * and suggests the next step, so the conversation can be tried end to end.
 */
export function sampleReply(utterance: string): string {
  const u = utterance.toLowerCase();
  const short = utterance.trim().replace(/\s+/g, " ");
  const quote = short.length > 80 ? `${short.slice(0, 77).trimEnd()}…` : short;
  if (/\b(test|tests|flaky|failing|fails)\b/.test(u))
    return `A testing task, then. I would reproduce the failure first, propose a fix, and rerun the tests before you review it. Choose “Use as task draft” when you are ready.`;
  if (/\b(review|pull request|pr|diff)\b/.test(u))
    return `I can prepare that for review. A task would produce a change you approve before anything is merged. Add detail, or use this as a task draft.`;
  if (/\b(bug|error|crash|broken|fix)\b/.test(u))
    return `Understood: a fix. I would start by finding where it breaks and show you a plan before editing. Tell me more, or use this as a task draft.`;
  if (/\b(hello|hi|hey)\b/.test(u))
    return `Hello. Describe a change, a bug or a question about your code, and I will turn it into a task draft.`;
  return `Got it: “${quote}”. Add more detail if you like, or choose “Use as task draft” to continue in the task box.`;
}
