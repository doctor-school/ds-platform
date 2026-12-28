// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelFileError } from "./unpack";
import { loadSceneAssets, World } from "./world";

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

describe("the files of the scene", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("EARS-2/10: an abort drops the model and every picture still on its way", async () => {
    const images: { src: string }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        decode = () => new Promise(() => {});
        constructor() {
          images.push(this);
        }
      },
    );
    vi.stubGlobal(
      "fetch",
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
    );
    const loading = new AbortController();
    const assets = loadSceneAssets("/model", loading.signal);
    expect(images).toHaveLength(9);
    expect(images.every(({ src }) => src.startsWith("/model/"))).toBe(true);
    loading.abort();
    await expect(assets).rejects.toBe(loading.signal.reason);
    expect(images.map(({ src }) => src)).toEqual(images.map(() => ""));
  });
});
