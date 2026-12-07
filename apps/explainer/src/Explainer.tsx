import type { ComponentType } from "react";
import {
  AbsoluteFill,
  Html5Audio,
  Sequence,
  getStaticFiles,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { Backdrop } from "./components/Backdrop";
import { Chrome } from "./components/Chrome";
import type { Transition } from "./components/SceneShell";
import { easeIn, prog } from "./lib/motion";
import { sceneComponents } from "./scenes";
import { DURATION, OVERLAP, scenes, type SceneId } from "./timeline";

export interface SceneProps {
  /** Scene length in frames, without the transition overlap. */
  duration: number;
  enter: Transition;
  exit: Transition;
}

export type SceneComponent = ComponentType<SceneProps>;

/**
 * How each scene arrives and leaves. A matching pair across a boundary reads as one camera move
 * (see SceneShell). `none` means the scene animates its own first or last frames.
 */
export const flow: Record<SceneId, { enter: Transition; exit: Transition }> = {
  open: { enter: "none", exit: "none" },
  title: { enter: "none", exit: "pull" },
  lifecycle: { enter: "pull", exit: "push" },
  plan: { enter: "push", exit: "left" },
  design: { enter: "left", exit: "push" },
  build: { enter: "push", exit: "pull" },
  surfaces: { enter: "pull", exit: "left" },
  mcp: { enter: "left", exit: "push" },
  deploy: { enter: "push", exit: "push" },
  sensor: { enter: "push", exit: "dissolve" },
  shield: { enter: "dissolve", exit: "push" },
  forensics: { enter: "push", exit: "left" },
  governance: { enter: "left", exit: "pull" },
  closing: { enter: "pull", exit: "none" },
};

function Placeholder({ id }: { id: string }) {
  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "var(--font-mono)",
        fontSize: 40,
        color: "var(--af-color-text-subtle)",
      }}
    >
      {id}
    </AbsoluteFill>
  );
}

/** The AgentForge product film: laid out at 1920x1080, 30 fps, scenes timed by the narration. */
export function Explainer() {
  const frame = useCurrentFrame();
  const hasMix = getStaticFiles().some((f) => f.name === "audio/mix.wav");
  const fadeIn = 1 - prog(frame, 0, 24);
  const fadeOut = prog(frame, DURATION - 30, 30, easeIn);
  return (
    <AbsoluteFill className="af-film" data-theme="dark" style={{ color: "var(--af-color-text)" }}>
      <Backdrop />
      {scenes.map((scene, i) => {
        const Scene = sceneComponents[scene.id];
        const last = i === scenes.length - 1;
        return (
          <Sequence
            key={scene.id}
            name={scene.id}
            from={scene.startFrame}
            durationInFrames={scene.durationFrames + (last ? 0 : OVERLAP)}
          >
            {Scene ? (
              <Scene duration={scene.durationFrames} {...flow[scene.id]} />
            ) : (
              <Placeholder id={scene.id} />
            )}
          </Sequence>
        );
      })}
      <Chrome />
      <AbsoluteFill
        style={{ background: "#000", opacity: Math.max(fadeIn, fadeOut), pointerEvents: "none" }}
      />
      {hasMix ? <Html5Audio src={staticFile("audio/mix.wav")} /> : null}
    </AbsoluteFill>
  );
}
