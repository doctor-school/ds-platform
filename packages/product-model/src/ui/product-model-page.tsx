import { ModelStage } from "./model-stage";
import { ModelPoster, ModelStory } from "./model-story";

/**
 * The page `/model` (053). The server sends the whole of it as a picture and
 * text; the stage puts the model in their place once it can be shown (EARS-2).
 */
export function ProductModelPage({ assetsPath }: { assetsPath: string }) {
  return (
    <ModelStage
      assetsPath={assetsPath}
      poster={<ModelPoster assetsPath={assetsPath} />}
      story={<ModelStory />}
    />
  );
}
