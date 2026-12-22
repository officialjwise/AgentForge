import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as voice from "@/components/workspace/voice";
import type {
  LevelMeter,
  RecognitionEventLike,
  RecognizerLike,
} from "@/components/workspace/voice";
import {
  TalkDialog,
  TalkSession,
  useDictation,
  type TalkPhase,
  type TalkView,
} from "@/components/workspace/VoiceInput";

/*
 * Regression tests for the voice races fixed in d99e4f1 and the microphone cleanup that followed it:
 * a cancelled or ended start must never open the microphone later, muting closes the microphone, and
 * a reply in progress is not interrupted by a second recogniser. The browser APIs are replaced by the
 * fakes below; nothing here touches a real microphone, recogniser or voice.
 */

vi.mock("@/components/workspace/voice", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/workspace/voice")>();
  return {
    ...actual,
    onDeviceAvailability: vi.fn(),
    installOnDevice: vi.fn(),
    openLevelMeter: vi.fn(),
    createOnDeviceRecognizer: vi.fn(),
    localVoice: vi.fn(),
  };
});

const availability = vi.mocked(voice.onDeviceAvailability);
const install = vi.mocked(voice.installOnDevice);
const openMeter = vi.mocked(voice.openLevelMeter);
const createRecognizer = vi.mocked(voice.createOnDeviceRecognizer);
const localVoice = vi.mocked(voice.localVoice);

/** A recogniser whose events the test fires by hand, as late as it likes. */
class FakeRecognizer implements RecognizerLike {
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: RecognitionEventLike) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
  abort() {
    this.aborted++;
  }
  /** A final phrase followed by the end of recognition, as a browser reports a finished utterance. */
  say(text: string) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] });
    this.onend?.();
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

let made: FakeRecognizer[];
let meters: { stop: ReturnType<typeof vi.fn> }[];
function fakeMeter(): LevelMeter & { stop: ReturnType<typeof vi.fn> } {
  const m = { stop: vi.fn() };
  meters.push(m);
  return m;
}

beforeEach(() => {
  made = [];
  meters = [];
  availability.mockReset().mockResolvedValue("available");
  install.mockReset().mockResolvedValue(true);
  openMeter.mockReset().mockImplementation(async () => fakeMeter());
  createRecognizer.mockReset().mockImplementation(() => {
    const r = new FakeRecognizer();
    made.push(r);
    return r;
  });
  localVoice.mockReset().mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("dictation never opens the microphone after it was cancelled", () => {
  it("cancelling while the microphone prompt is open releases the microphone once it opens", async () => {
    const prompt = deferred<LevelMeter>();
    openMeter.mockReturnValueOnce(prompt.promise);
    const { result } = renderHook(() => useDictation(() => undefined));

    await act(async () => {
      result.current.start();
      await flush();
    });
    expect(result.current.state).toBe("requesting");

    act(() => result.current.cancel());
    expect(result.current.state).toBe("idle");

    const late = fakeMeter();
    await act(async () => {
      prompt.resolve(late);
      await flush();
    });
    expect(late.stop).toHaveBeenCalledTimes(1);
    expect(createRecognizer).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("cancelling during the availability check never asks for the microphone", async () => {
    const check = deferred<voice.Availability>();
    availability.mockReturnValueOnce(check.promise);
    const { result } = renderHook(() => useDictation(() => undefined));

    act(() => result.current.start());
    expect(result.current.state).toBe("checking");
    act(() => result.current.cancel());

    await act(async () => {
      check.resolve("available");
      await flush();
    });
    expect(openMeter).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("cancelling during the speech pack download never asks for the microphone", async () => {
    availability.mockResolvedValueOnce("downloadable");
    const download = deferred<boolean>();
    install.mockReturnValueOnce(download.promise);
    const { result } = renderHook(() => useDictation(() => undefined));

    await act(async () => {
      result.current.start();
      await flush();
    });
    expect(result.current.state).toBe("needs-download");
    act(() => result.current.download());
    act(() => result.current.cancel());

    await act(async () => {
      download.resolve(true);
      await flush();
    });
    expect(openMeter).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("leaving the page while the microphone prompt is open releases the microphone once it opens", async () => {
    const prompt = deferred<LevelMeter>();
    openMeter.mockReturnValueOnce(prompt.promise);
    const { result, unmount } = renderHook(() => useDictation(() => undefined));
    await act(async () => {
      result.current.start();
      await flush();
    });
    unmount();

    const late = fakeMeter();
    prompt.resolve(late);
    await flush();
    expect(late.stop).toHaveBeenCalledTimes(1);
    expect(createRecognizer).not.toHaveBeenCalled();
  });

  it("a cancelled recogniser's late end event does not end a dictation started after it", async () => {
    const { result } = renderHook(() => useDictation(() => undefined));
    await act(async () => {
      result.current.start();
      await flush();
    });
    expect(result.current.state).toBe("recording");
    const first = made[0]!;

    act(() => result.current.cancel());
    expect(first.aborted).toBe(1);
    expect(meters[0]!.stop).toHaveBeenCalled();

    await act(async () => {
      result.current.start();
      await flush();
    });
    expect(result.current.state).toBe("recording");

    // The browser reports the aborted recogniser's end only now.
    act(() => first.onend?.());
    expect(result.current.state).toBe("recording");
    expect(meters[1]!.stop).not.toHaveBeenCalled();
  });

  it("Done stops recognition, adds the final text and releases the microphone", async () => {
    const said: string[] = [];
    const { result } = renderHook(() => useDictation((t) => said.push(t)));
    await act(async () => {
      result.current.start();
      await flush();
    });
    act(() => result.current.stop());
    expect(result.current.state).toBe("processing");
    expect(made[0]!.stopped).toBe(1);
    act(() => made[0]!.say("add a retry to the upload"));
    expect(said).toEqual(["add a retry to the upload"]);
    expect(result.current.state).toBe("idle");
    expect(meters[0]!.stop).toHaveBeenCalled();
  });

  it("a blocked microphone shows the denied state and opens no recogniser", async () => {
    openMeter.mockRejectedValueOnce(
      Object.assign(new Error("blocked"), { name: "NotAllowedError" }),
    );
    const { result } = renderHook(() => useDictation(() => undefined));
    await act(async () => {
      result.current.start();
      await flush();
    });
    expect(result.current.state).toBe("denied");
    expect(createRecognizer).not.toHaveBeenCalled();
  });
});

describe("Talk to AgentForge session", () => {
  function session() {
    const phases: TalkPhase[] = [];
    const turns: string[] = [];
    const view: TalkView = {
      phase: (p) => phases.push(p),
      turn: (t) => turns.push(`${t.who}: ${t.text}`),
      interim: () => undefined,
      level: () => undefined,
      spokenAloud: () => undefined,
    };
    const last = () => phases[phases.length - 1];
    return { s: new TalkSession(view), phases, turns, last };
  }

  it("muting while a reply is prepared keeps showing Muted and closes the microphone", async () => {
    vi.useFakeTimers();
    const { s, turns, last } = session();
    await s.connect();
    expect(last()).toBe("listening");
    expect(s.microphoneOpen).toBe(true);

    made[0]!.say("fix the login bug");
    expect(last()).toBe("processing");

    s.toggleMute();
    expect(last()).toBe("muted");
    expect(s.microphoneOpen).toBe(false);
    expect(meters[0]!.stop).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(450);
    expect(turns.at(-1)).toMatch(/^agentforge: /);
    expect(last()).toBe("muted");

    await vi.advanceTimersByTimeAsync(7000);
    expect(last()).toBe("muted");
    expect(made).toHaveLength(1);
    s.stop();
  });

  it("unmuting during a reply starts listening only once, after the reply", async () => {
    vi.useFakeTimers();
    const { s, last } = session();
    await s.connect();
    made[0]!.say("hello");
    await vi.advanceTimersByTimeAsync(450);
    expect(last()).toBe("speaking");

    s.toggleMute();
    s.toggleMute();
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toBe("speaking");
    expect(s.microphoneOpen).toBe(true);
    expect(made).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(7000);
    expect(last()).toBe("listening");
    expect(made).toHaveLength(2);
    expect(made[1]!.started).toBe(1);
    s.stop();
  });

  it("a recognition failure closes the microphone", async () => {
    const { s, last } = session();
    await s.connect();
    made[0]!.onerror?.({ error: "not-allowed" });
    expect(last()).toBe("denied");
    expect(s.microphoneOpen).toBe(false);
    expect(meters[0]!.stop).toHaveBeenCalled();
  });

  it("ending the conversation during the microphone prompt releases the microphone once it opens", async () => {
    const prompt = deferred<LevelMeter>();
    openMeter.mockReturnValueOnce(prompt.promise);
    const { s } = session();
    const connecting = s.connect();
    await flush();
    s.stop();
    const late = fakeMeter();
    prompt.resolve(late);
    await connecting;
    expect(late.stop).toHaveBeenCalledTimes(1);
    expect(s.microphoneOpen).toBe(false);
    expect(createRecognizer).not.toHaveBeenCalled();
  });

  it("ending the conversation during the speech pack download never opens the microphone", async () => {
    availability.mockResolvedValueOnce("downloadable");
    const download = deferred<boolean>();
    install.mockReturnValueOnce(download.promise);
    const { s, last } = session();
    await s.connect();
    expect(last()).toBe("needs-download");

    const downloading = s.download();
    s.stop();
    download.resolve(true);
    await downloading;
    expect(openMeter).not.toHaveBeenCalled();
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it("stop releases the microphone and recognition", async () => {
    const { s } = session();
    await s.connect();
    s.stop();
    expect(s.microphoneOpen).toBe(false);
    expect(made[0]!.aborted).toBe(1);
    expect(meters[0]!.stop).toHaveBeenCalled();
  });
});

describe("the microphone is opened only by an explicit choice", () => {
  it("rendering dictation asks for nothing until it is started", () => {
    renderHook(() => useDictation(() => undefined));
    expect(availability).not.toHaveBeenCalled();
    expect(openMeter).not.toHaveBeenCalled();
  });

  it("the voice conversation starts only when its dialog is opened, and closing it releases the microphone", async () => {
    const props = { onClose: () => undefined, onUseDraft: () => undefined };
    const { rerender } = render(<TalkDialog open={false} {...props} />);
    await act(flush);
    expect(availability).not.toHaveBeenCalled();
    expect(openMeter).not.toHaveBeenCalled();

    rerender(<TalkDialog open {...props} />);
    await act(flush);
    expect(openMeter).toHaveBeenCalledTimes(1);

    rerender(<TalkDialog open={false} {...props} />);
    await act(flush);
    expect(meters[0]!.stop).toHaveBeenCalled();
  });
});
