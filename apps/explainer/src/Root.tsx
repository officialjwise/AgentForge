import { Composition, Still } from "remotion";
import "./generated/styles.css";
import "./fonts";
import { Explainer } from "./Explainer";
import { Poster } from "./Poster";
import { DURATION, FPS, HEIGHT, WIDTH } from "./timeline";

export function RemotionRoot() {
  return (
    <>
      <Composition
        id="AgentForgeExplainer"
        component={Explainer}
        durationInFrames={DURATION}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
      />
      <Still id="Poster" component={Poster} width={WIDTH} height={HEIGHT} />
    </>
  );
}
