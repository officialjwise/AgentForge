import data from "../narration/timeline.json";

/** Scene and narration timings, generated from the narration audio by scripts/narrate.py. */
export const FPS = data.fps;
export const WIDTH = data.width;
export const HEIGHT = data.height;
export const DURATION = data.durationFrames;

/** Frames each scene keeps rendering after the next one starts, for transitions. */
export const OVERLAP = 18;

export type SceneId =
  | "open"
  | "title"
  | "lifecycle"
  | "plan"
  | "design"
  | "build"
  | "surfaces"
  | "mcp"
  | "deploy"
  | "sensor"
  | "shield"
  | "forensics"
  | "governance"
  | "closing";

export interface LineTiming {
  id: string;
  text: string;
  startFrame: number;
  endFrame: number;
}

export interface SceneTiming {
  id: SceneId;
  startFrame: number;
  durationFrames: number;
  lines: LineTiming[];
}

export const scenes = data.scenes as SceneTiming[];

export function sceneById(id: SceneId): SceneTiming {
  const scene = scenes.find((s) => s.id === id);
  if (!scene) throw new Error(`Unknown scene ${id}`);
  return scene;
}

/**
 * Local frame (inside the scene's Sequence) at which a narration line, or a phrase inside it,
 * is spoken. Phrase timing is estimated from its character position in the line, which is
 * accurate to a few frames for the speech model's even delivery.
 */
export function cue(sceneId: SceneId, lineId: string, phrase?: string, offset = 0): number {
  const scene = sceneById(sceneId);
  const line = scene.lines.find((l) => l.id === lineId);
  if (!line) throw new Error(`Unknown line ${lineId} in ${sceneId}`);
  let at = line.startFrame;
  if (phrase) {
    const index = line.text.indexOf(phrase);
    if (index < 0) throw new Error(`"${phrase}" is not in line ${lineId}`);
    at += Math.round(((line.endFrame - line.startFrame) * index) / line.text.length);
  }
  return at - scene.startFrame + offset;
}

/** Local frame at which a line finishes. */
export function cueEnd(sceneId: SceneId, lineId: string, offset = 0): number {
  const scene = sceneById(sceneId);
  const line = scene.lines.find((l) => l.id === lineId);
  if (!line) throw new Error(`Unknown line ${lineId} in ${sceneId}`);
  return line.endFrame - scene.startFrame + offset;
}
