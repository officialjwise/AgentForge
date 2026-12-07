import type { SceneComponent } from "../Explainer";
import type { SceneId } from "../timeline";
import { Build } from "./Build";
import { Closing } from "./Closing";
import { Deploy } from "./Deploy";
import { Design } from "./Design";
import { Forensics } from "./Forensics";
import { Governance } from "./Governance";
import { Lifecycle } from "./Lifecycle";
import { Mcp } from "./Mcp";
import { Open } from "./Open";
import { Plan } from "./Plan";
import { Sensor } from "./Sensor";
import { Shield } from "./Shield";
import { Surfaces } from "./Surfaces";
import { Title } from "./Title";

/** Scene registry. A scene that is not listed renders a placeholder with its id. */
export const sceneComponents: Partial<Record<SceneId, SceneComponent>> = {
  open: Open,
  title: Title,
  lifecycle: Lifecycle,
  plan: Plan,
  design: Design,
  build: Build,
  surfaces: Surfaces,
  mcp: Mcp,
  deploy: Deploy,
  sensor: Sensor,
  shield: Shield,
  forensics: Forensics,
  governance: Governance,
  closing: Closing,
};
