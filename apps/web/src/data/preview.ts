import { previewSeed } from "@/fixtures/preview";
import { MODEL_PROFILES } from "@/fixtures/preview/engineering";
import { safetyInvariants, settingRegistry } from "@/fixtures/settings";
import type { PreviewData } from "@/preview/types";

/**
 * The data seam of the full-workspace preview. Screens never import `src/fixtures`; they read the
 * preview store, which is seeded from here. When an owning service publishes its contract, the
 * matching part of the store is replaced by calls through the backend-for-frontend (3D-4, Phase 11A,
 * 14C), and the screen keeps its shape. Only preview code (`*.preview.tsx` routes and `src/preview`)
 * imports this module, so an integrated or production build contains none of it.
 */
export function loadPreviewSeed(): PreviewData {
  return structuredClone(previewSeed);
}

export { MODEL_PROFILES, safetyInvariants, settingRegistry };
