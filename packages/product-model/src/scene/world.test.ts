// @vitest-environment node
import { describe, expect, it } from "vitest";

import { ModelFileError } from "./unpack";
import { World } from "./world";

// What the scene draws is proven in a browser (V-4…V-9): there is no WebGL here.
describe("the scene", () => {
  it("EARS-2: a model without a part of the scene is refused before WebGL is asked for", () => {
    const build = () =>
      new World({
        canvas: {} as HTMLCanvasElement,
        assets: { parts: new Map(), shadows: {} as never },
        pixelRatio: 1,
        reducedMotion: false,
      });
    expect(build).toThrow(ModelFileError);
  });
});
