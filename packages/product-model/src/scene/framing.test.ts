import { describe, expect, it } from "vitest";

import { PLACE_IDS, type View, WHOLE } from "../model/view";
import {
  arrangementFor,
  cardOnLeft,
  clampAcross,
  freeArea,
  labelFrame,
  NO_ORBIT,
  schoolFits,
  shotFor,
  type StageBoxes,
  turned,
  zoomed,
} from "./framing";

const boxes = (
  width: number,
  height: number,
  card: StageBoxes["card"] = null,
): StageBoxes => ({
  width,
  height,
  top: 60,
  controls: 56,
  heading: 120,
  lead: 150,
  card,
});
const LEFT = { left: 40, top: 96, right: 444, bottom: 500 };
const BELOW = { left: 12, top: 380, right: 378, bottom: 674 };
const person: View = { kind: "person", person: "clinic" };
const step = (n: number): View => ({ kind: "case", step: n });

describe("the free part of the stage", () => {
  it("EARS-12: the card stands on the left on a wide and on a low landscape stage", () => {
    expect(cardOnLeft({ width: 1024, height: 768 })).toBe(true);
    expect(cardOnLeft({ width: 844, height: 390 })).toBe(true);
    expect(cardOnLeft({ width: 720, height: 800 })).toBe(false);
    expect(cardOnLeft({ width: 390, height: 760 })).toBe(false);
  });

  it("EARS-12: the model keeps clear of the heading, the card and the switch", () => {
    const whole = freeArea(WHOLE, boxes(1440, 900));
    expect(whole.y).toBeGreaterThan(120);
    expect(whole.y + whole.height).toBeLessThan(900 - 56);

    const beside = freeArea(person, boxes(1440, 900, LEFT));
    expect(beside.x).toBeGreaterThan(LEFT.right);
    expect(beside.x + beside.width).toBeLessThan(1440);

    const above = freeArea(person, boxes(390, 760, BELOW));
    expect(above.y).toBeGreaterThan(60);
    expect(above.y + above.height).toBeLessThan(BELOW.top);

    const low = freeArea(person, boxes(844, 390, { ...LEFT, bottom: 380 }));
    expect(low.x).toBeGreaterThan(LEFT.right);
    expect(low.height).toBeGreaterThan(0);
  });

  it("EARS-12: a tall stage gets the tall arrangement, a card can turn it wide", () => {
    expect(arrangementFor(WHOLE, boxes(1440, 900))).toBe("wide");
    expect(arrangementFor(WHOLE, boxes(390, 760))).toBe("tall");
    expect(arrangementFor(person, boxes(390, 760, BELOW))).toBe("wide");
    expect(arrangementFor(step(3), boxes(390, 760, BELOW))).toBe("tall");
  });
});

describe("what the camera shows", () => {
  it("EARS-3: the whole picture shows nine places and dims none", () => {
    const shot = shotFor(WHOLE, NO_ORBIT);
    expect(shot.places).toEqual(PLACE_IDS);
    expect(shot.bright).toBeNull();
    expect(shot.station).toBeNull();
  });

  it("EARS-5: a person dims every place but their own", () => {
    expect(shotFor(person, NO_ORBIT).bright).toEqual([
      "clinic",
      "practice",
      "council",
    ]);
  });

  it("EARS-6: an open place is framed alone", () => {
    const shot = shotFor({ kind: "place", place: "fund" }, NO_ORBIT);
    expect(shot.places).toEqual(["fund"]);
    expect(shot.station).toBeNull();
  });

  it("EARS-4: a step shows its place and the marker on the way, the last one all schools", () => {
    const partner = shotFor(step(8), NO_ORBIT);
    expect(partner.places).toEqual(["partner"]);
    expect(partner.station).not.toBeNull();
    expect(partner.face).toBe("contribution");
    expect(shotFor(step(1), NO_ORBIT).face).toBe("case");

    const last = shotFor(step(11), NO_ORBIT);
    expect(last.places).toEqual(PLACE_IDS);
    expect(last.schools).toBe(true);
    expect(last.station).toBeNull();
  });

  it("EARS-8: a drag turns the model up to 55 degrees and the zoom stays in 0.7 to 5", () => {
    expect(turned(NO_ORBIT, -100, 50)).toEqual({ az: 22, el: 8, zoom: 1 });
    expect(turned(NO_ORBIT, -9999, 9999)).toEqual({ az: 55, el: 30, zoom: 1 });
    expect(turned(NO_ORBIT, 9999, -9999)).toEqual({
      az: -55,
      el: -18,
      zoom: 1,
    });
    expect(zoomed(NO_ORBIT, 2).zoom).toBe(2);
    expect(zoomed(NO_ORBIT, 99).zoom).toBe(5);
    expect(zoomed(NO_ORBIT, 0.01).zoom).toBe(0.7);
  });
});

describe("the anchors of the names", () => {
  const flat = (x: number, _h: number, z: number) => ({ x: x * 20, y: z * 20 });
  const labels = (view: View, flying = false, zoom = 18) =>
    labelFrame({
      view,
      arrangement: "wide",
      stageWidth: 1440,
      camera: { az: 0, zoom },
      flying,
      project: flat,
    });

  it("EARS-3: the whole picture names nine places and two circles", () => {
    const names = labels(WHOLE);
    expect(Object.keys(names.places)).toEqual([...PLACE_IDS]);
    expect(names.circles.every((circle) => circle !== null)).toBe(true);
    expect(names.schools).toBeNull();
  });

  it("EARS-5: a person names only their places", () => {
    expect(Object.keys(labels(person).places).sort()).toEqual([
      "clinic",
      "council",
      "practice",
    ]);
  });

  it("EARS-12: a small model may lose the names of the circles, never of its places", () => {
    for (const zoom of [8, 5.3, 2]) {
      const names = labels(WHOLE, false, zoom);
      expect(Object.keys(names.places)).toEqual([...PLACE_IDS]);
      expect(names.circles).toEqual([null, null]);
    }
  });

  it("EARS-6: the names are hidden at an open place and in the case", () => {
    for (const view of [{ kind: "place", place: "book" } as const, step(2)]) {
      const names = labels(view);
      expect(names.places).toEqual({});
      expect(names.circles).toEqual([null, null]);
      expect(names.schools).toBeNull();
    }
  });

  it("EARS-4: the last step names seven schools once the camera has arrived", () => {
    expect(labels(step(11), true).schools).toBeNull();
    expect(labels(step(11)).schools).toHaveLength(7);
  });

  it("EARS-12: a name is moved into the stage, a school without room is left out", () => {
    expect(clampAcross(10, 80, 390)).toBe(40);
    expect(clampAcross(380, 80, 390)).toBe(350);
    expect(clampAcross(200, 80, 390)).toBe(200);

    const stage = boxes(1440, 900, LEFT);
    expect(schoolFits({ x: 900, y: 300 }, 120, stage)).toBe(true);
    expect(schoolFits({ x: 1420, y: 300 }, 120, stage)).toBe(false);
    expect(schoolFits({ x: 480, y: 300 }, 120, stage)).toBe(false);
    expect(schoolFits({ x: 900, y: 880 }, 120, stage)).toBe(false);
  });
});
