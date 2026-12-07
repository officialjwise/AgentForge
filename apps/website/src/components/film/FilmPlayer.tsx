"use client";

import { Captions, Pause, Play, RotateCcw, Volume2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { PreviewLabel, previewRegionProps } from "@/components/ui/PreviewLabel";
import { film, pickFilmSource } from "@/content/film";
import { useReducedMotion } from "@/hooks/useReducedMotion";

/**
 * idle     poster and a play button; no media has been requested
 * ambient  playing without sound because the player is on screen; our own controls
 * engaged  the visitor chose to watch: sound on, native controls
 * ended    the muted run finished; poster and an invitation to watch with sound
 */
type Mode = "idle" | "ambient" | "engaged" | "ended";

/**
 * Ambient playback starts or resumes when roughly half of the player is on screen. Under the
 * headline of a laptop-sized window a little less than half is visible on arrival, hence 0.4.
 */
const START_RATIO = 0.4;
/** Playback pauses when the player is mostly off screen. */
const STOP_RATIO = 0.25;

const SLOW_CONNECTIONS = new Set(["slow-2g", "2g", "3g"]);

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

/**
 * Ambient (muted, automatic) playback is skipped when the visitor asks for reduced motion or
 * data saving, or is on a slow connection. Those visitors get the poster and a play button and
 * no media is requested for them.
 */
function ambientAllowed(): boolean {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (connection?.saveData) return false;
  if (connection?.effectiveType && SLOW_CONNECTIONS.has(connection.effectiveType)) return false;
  return true;
}

/** Gives the video its file on first use: 720p on narrow viewports, WebM without H.264. */
function loadSource(video: HTMLVideoElement) {
  if (video.getAttribute("src")) return;
  video.src = pickFilmSource((type) => video.canPlayType(type) !== "", window.innerWidth).src;
}

/**
 * The product film. On a first visit it plays without sound once the player is on screen
 * (browsers allow only muted playback to start by itself), with captions on, a pause control and
 * a "Watch with sound" button that restarts it with narration and the native controls. Nothing is
 * requested until the player is in view, and nothing plays on its own for visitors who ask for
 * reduced motion or data saving. Sound never starts without the visitor asking for it.
 */
export function FilmPlayer() {
  const labelId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const reducedMotion = useReducedMotion();

  // Mirrors of state for observer and media callbacks, which must see the latest values.
  const modeRef = useRef<Mode>("idle");
  const attempted = useRef(false);
  const pausedByVisitor = useRef(false);
  const pausedByPage = useRef(false);

  const go = useCallback((next: Mode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  // Start, pause and resume with visibility.
  useEffect(() => {
    const frame = frameRef.current;
    const video = videoRef.current;
    if (!frame || !video || typeof IntersectionObserver === "undefined") return;
    let ratio = 0;

    const sync = () => {
      const pageVisible = document.visibilityState === "visible";
      const current = modeRef.current;
      if (current === "idle") {
        if (attempted.current || !pageVisible || ratio < START_RATIO || !ambientAllowed()) return;
        attempted.current = true;
        loadSource(video);
        video.muted = true;
        video.play().then(
          () => {
            if (modeRef.current === "idle") go("ambient");
          },
          () => {
            // The browser refused automatic playback: the poster and its play button remain.
          },
        );
        return;
      }
      if (current === "ended") return;
      const fullscreen = document.fullscreenElement === video;
      if (!pageVisible || (ratio < STOP_RATIO && !fullscreen)) {
        if (!video.paused) {
          pausedByPage.current = true;
          video.pause();
        }
        return;
      }
      // Only the muted run resumes on its own, and only if the visitor did not pause it.
      if (current === "ambient" && pausedByPage.current && ratio >= START_RATIO) {
        pausedByPage.current = false;
        if (!pausedByVisitor.current) video.play().catch(() => {});
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) ratio = entry.intersectionRatio;
        sync();
      },
      { threshold: [0, STOP_RATIO, START_RATIO, 0.5, 0.75, 1] },
    );
    observer.observe(frame);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [go]);

  // A visitor who turns on reduced motion while the muted run plays gets a still picture.
  useEffect(() => {
    if (reducedMotion && modeRef.current === "ambient") {
      pausedByVisitor.current = true;
      videoRef.current?.pause();
    }
  }, [reducedMotion]);

  // Move focus to the player so Space, arrows and the native controls work straight away.
  useEffect(() => {
    if (mode === "engaged") videoRef.current?.focus();
  }, [mode]);

  /** The visitor's explicit choice: from the start, with sound and the native controls. */
  function watchWithSound() {
    const video = videoRef.current;
    if (!video) return;
    loadSource(video);
    video.muted = false;
    video.currentTime = 0;
    pausedByVisitor.current = false;
    pausedByPage.current = false;
    go("engaged");
    video.play().catch(() => {
      // The browser can refuse playback (for example a data saver); the controls remain usable.
    });
  }

  function toggleAmbient() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      pausedByVisitor.current = false;
      video.play().catch(() => {});
    } else {
      pausedByVisitor.current = true;
      video.pause();
    }
  }

  const covered = mode === "idle" || mode === "ended";

  return (
    <div {...previewRegionProps(film.title, labelId)}>
      <div
        ref={frameRef}
        className="relative aspect-video overflow-hidden rounded-2xl border border-line-strong bg-black shadow-[var(--af-shadow-lg)]"
      >
        <video
          ref={videoRef}
          className={
            mode === "ambient"
              ? "absolute inset-0 size-full cursor-pointer"
              : "absolute inset-0 size-full"
          }
          aria-label={`${film.title}, ${film.durationText}`}
          aria-hidden={covered ? true : undefined}
          tabIndex={mode === "engaged" ? 0 : -1}
          controls={mode === "engaged"}
          playsInline
          preload="none"
          poster={mode === "idle" ? undefined : film.poster.src}
          // A pointer shortcut for the "Watch with sound" button below; the button is the control.
          onClick={mode === "ambient" ? watchWithSound : undefined}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            if (modeRef.current === "ambient") go("ended");
          }}
          onError={() => setFailed(true)}
        >
          <track
            kind="captions"
            src={film.captions.src}
            srcLang={film.captions.srcLang}
            label={film.captions.label}
            default
          />
        </video>

        {covered ? (
          <button
            type="button"
            onClick={watchWithSound}
            className="group absolute inset-0 block size-full cursor-pointer text-left focus-visible:outline-offset-[-4px]"
          >
            {/* A pre-sized WebP with its own srcset; the image optimizer would add nothing here.
                It sits at the top of the home page, so it loads eagerly as the likely LCP image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={film.poster.src}
              srcSet={film.poster.srcSet}
              sizes="(min-width: 1320px) 1240px, 100vw"
              alt=""
              width={film.width}
              height={film.height}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="size-full object-cover transition-[transform,filter] duration-500 group-hover:scale-[1.015] group-hover:brightness-110 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/5 to-transparent"
            />
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-[0_0_0_10px_rgb(255_255_255/0.12),0_18px_50px_-10px_rgb(143_128_255/0.7)] transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none sm:size-24"
            >
              {mode === "ended" ? (
                <RotateCcw className="size-7 sm:size-10" />
              ) : (
                <Play className="ml-1 size-7 fill-current sm:size-10" />
              )}
            </span>
            {/* The accessible name contains the visible label (WCAG 2.5.3): "Play the product film:
                Watch AgentForge in action 4:31, with English captions". */}
            {mode === "ended" ? null : <span className="sr-only">Play the product film: </span>}
            <span className="absolute bottom-4 left-4 flex items-center gap-3 text-sm text-white sm:bottom-6 sm:left-6 sm:text-base">
              <span className="font-medium">
                {mode === "ended" ? "Watch again with sound" : "Watch AgentForge in action"}
              </span>
              <span className="rounded-md bg-white/15 px-2 py-0.5 font-mono text-xs tabular-nums backdrop-blur sm:text-sm">
                {film.durationLabel}
              </span>
            </span>
            <span className="sr-only">, with English captions</span>
          </button>
        ) : null}

        {failed ? (
          <div
            role="alert"
            className="absolute inset-x-4 bottom-4 rounded-lg bg-black/80 p-4 text-sm text-white backdrop-blur"
          >
            The film could not be played in this browser.{" "}
            <a className="underline" href={film.sources[0]!.src}>
              Open the MP4 file
            </a>{" "}
            or read the transcript below.
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {mode === "ambient" ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={watchWithSound}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-inverse px-4 text-sm font-medium text-on-inverse shadow-sm transition-opacity hover:opacity-90"
            >
              <Volume2 aria-hidden="true" className="size-4" strokeWidth={2} />
              Watch with sound
            </button>
            <button
              type="button"
              onClick={toggleAmbient}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line-strong bg-surface-1/60 px-3.5 text-sm text-fg transition-colors hover:bg-surface-2"
            >
              {playing ? (
                <Pause aria-hidden="true" className="size-3.5" strokeWidth={2} />
              ) : (
                <Play aria-hidden="true" className="size-3.5" strokeWidth={2} />
              )}
              {playing ? "Pause" : "Play"}
              <span className="sr-only"> the product film</span>
            </button>
            <span className="text-xs text-muted">
              {playing ? "Playing without sound. Captions are on." : "Paused."}
            </span>
          </div>
        ) : null}
        <PreviewLabel kind="concept-preview" id={labelId} />
        <p className="flex items-center gap-2 text-xs text-muted">
          <Captions aria-hidden="true" className="size-4" />
          {film.durationLabel} · English captions · sound only when you choose it
        </p>
      </div>
    </div>
  );
}
