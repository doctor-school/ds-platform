import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Box, LabelFrame } from "../scene/framing";
import type { Layout } from "./measure";
import { circleKey, NameTags } from "./name-tags";

/**
 * 053 EARS-12 (#5154): a name is put where its box of this frame has room. jsdom
 * lays nothing out, so the names get the sizes a browser gives them here.
 */
const PLACE = "phone";
const CIRCLE = circleKey(0);
const layout: Layout = {
  boxes: {
    width: 1440,
    height: 807,
    top: 40,
    controls: { left: 500, top: 730, right: 940, bottom: 787 },
    heading: 40,
    lead: null,
    card: null,
  },
  obstacles: [],
};

/** The size of a name as the page draws it, for the font it has now. */
function drawnSize(element: HTMLElement): { width: number; height: number } {
  const font = parseFloat(element.style.fontSize);
  if (element.id === PLACE) return { width: 7.613 * font, height: 1.15 * font };
  const second = parseFloat(element.style.getPropertyValue("--second-line"));
  return {
    width: Math.max(6.614 * font, 5 * second),
    height: 1.05 * font + 2 + 1.15 * second,
  };
}

const frame = (
  placeSize: number,
  circleSize: number,
  circleY: number,
): LabelFrame => ({
  places: { [PLACE]: { x: 700, y: 300 } },
  placeSize,
  circles: [{ x: 740, y: circleY, size: circleSize }, null],
  schools: null,
});

let elements: HTMLElement[] = [];

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return Math.round(drawnSize(this).width);
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return Math.round(drawnSize(this).height);
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const { width, height } = drawnSize(this);
      return new DOMRect(0, 0, width, height);
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  elements = [];
});

function named(): NameTags {
  const tags = new NameTags();
  elements = [PLACE, CIRCLE].map((id) => {
    const element = document.createElement("p");
    element.id = id;
    tags.ref(id)(element);
    return element;
  });
  return tags;
}

/** The box a visitor sees; `null` for a name that is left out. */
function seen(element: HTMLElement): Box | null {
  if (element.style.visibility === "hidden") return null;
  const [x, y] = element.style.transform.match(/-?[\d.]+(?=px)/g)!.map(Number);
  const { width, height } = drawnSize(element);
  return {
    left: x! - width / 2,
    right: x! + width / 2,
    top: y! - height / 2,
    bottom: y! + height / 2,
  };
}

/** Pixels between two boxes, below zero where they meet. */
const gap = (a: Box, b: Box) =>
  Math.max(
    a.top - b.bottom,
    b.top - a.bottom,
    a.left - b.right,
    b.left - a.right,
  );

describe("053 EARS-12: the names on the stage", () => {
  /** The sizes for the person «doctor» at 1440x900. */
  const [PLACE_SIZE, CIRCLE_SIZE] = [11.5, 23.1];

  it("EARS-12: names stay clear of one another whatever their size was when they were first seen", () => {
    // Below the place there is as much room as the circle takes, and a little.
    const height = 1.05 * CIRCLE_SIZE + 2 + 1.15 * PLACE_SIZE;
    const met: string[] = [];
    let shown = 0;
    for (let first = 11.5; first <= 24; first += 0.5)
      for (let spare = -1; spare <= 5; spare += 0.25) {
        const top = 300 + (1.15 * PLACE_SIZE) / 2 + height + spare;
        const below = { left: 500, top, right: 900, bottom: top + 20 };
        const tags = named();
        tags.place(frame(first, first * 2.07, 500), layout);
        tags.place(
          frame(PLACE_SIZE, CIRCLE_SIZE, top - spare / 2 - height / 2),
          {
            ...layout,
            obstacles: [below],
          },
        );
        const [place, circle] = elements.map(seen);
        if (!place || !circle) continue;
        shown += 1;
        const least = Math.min(gap(place, circle), gap(circle, below));
        if (least < 0) met.push(`${first}px, ${spare}: ${least.toFixed(2)}`);
      }
    expect(shown).toBeGreaterThan(0);
    expect(met).toEqual([]);
  });

  it("EARS-12: a name stands in the same place whatever its size was before", () => {
    const places = new Set<string>();
    for (let first = 11.5; first <= 24; first += 0.5) {
      const tags = named();
      tags.place(frame(first, Math.max(16, first * 2.07), 500), layout);
      tags.place(frame(PLACE_SIZE, CIRCLE_SIZE, 320), layout);
      places.add(elements.map(({ style }) => style.transform).join(" "));
    }
    expect([...places]).toHaveLength(1);
  });
});
