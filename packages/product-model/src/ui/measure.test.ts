import { describe, expect, it } from "vitest";

import { type Layout, sameLayout } from "./measure";

const layout = (switchLeft: number, more: Layout["obstacles"] = []): Layout => {
  const controls = { left: switchLeft, top: 822, right: 938, bottom: 880 };
  return {
    boxes: {
      width: 1440,
      height: 807,
      top: 40,
      controls,
      heading: 90,
      lead: null,
      card: null,
    },
    obstacles: [controls, ...more],
  };
};

describe("053: whether the model has to be fitted again", () => {
  it("EARS-6: a part of a pixel does not stop the camera on its way", () => {
    expect(sameLayout(layout(501.8), layout(501.4))).toBe(true);
    expect(sameLayout(layout(501.8), layout(480))).toBe(false);
  });

  it("EARS-12: a part that has come or gone is a new layout", () => {
    const card = { left: 40, top: 48, right: 444, bottom: 500 };
    expect(sameLayout(layout(501), layout(501, [card]))).toBe(false);
    expect(sameLayout(null, layout(501))).toBe(false);
  });
});
