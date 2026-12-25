import { describe, expect, it } from "vitest";

import { PLACE_IDS, type View, WHOLE } from "../model/view";
import {
  arrangementFor,
  type Box,
  cardOnLeft,
  circleSpot,
  freeArea,
  hasRoom,
  labelFrame,
  NO_ORBIT,
  placeNames,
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
  controls: {
    left: width / 2 - 170,
    top: height - 76,
    right: width / 2 + 170,
    bottom: height - 20,
  },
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

  it("EARS-12: on a low stage the model uses the room beside the switch", () => {
    const low: StageBoxes = {
      width: 844,
      height: 297,
      top: 34,
      controls: { left: 487, top: 229, right: 832, bottom: 285 },
      heading: 70,
      lead: null,
      card: null,
    };
    const whole = freeArea(WHOLE, low);
    expect(whole.x + whole.width).toBeLessThan(487);
    expect(whole.y).toBeGreaterThan(70);
    expect(whole.height).toBeGreaterThan(200);

    const card = { left: 12, top: 12, right: 392, bottom: 285 };
    const beside = freeArea(person, { ...low, card });
    expect(beside.x).toBeGreaterThan(392);
    expect(beside.y).toBeGreaterThan(34);
    expect(beside.y + beside.height).toBeLessThan(229);
    expect(beside.height).toBeGreaterThan(175);
    expect(beside.width).toBeGreaterThan(400);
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

  it("EARS-12: a name larger than its lying model grows down, away from it", () => {
    const large = labels(WHOLE).places.phone!;
    const small = labels(WHOLE, false, 9).places.phone!;
    expect(small.x).toBe(large.x);
    expect(small.y - large.y).toBeCloseTo((11.5 - 9 * 0.82) * 0.6);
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

  it("EARS-12: a school without room is left out", () => {
    const stage = boxes(1440, 900, LEFT);
    expect(schoolFits({ x: 900, y: 300 }, 120, stage)).toBe(true);
    expect(schoolFits({ x: 1420, y: 300 }, 120, stage)).toBe(false);
    expect(schoolFits({ x: 480, y: 300 }, 120, stage)).toBe(false);
    expect(schoolFits({ x: 900, y: 880 }, 120, stage)).toBe(false);
  });
});

describe("053 EARS-12: the names keep clear", () => {
  const stage = { width: 390, height: 667 };
  const name = (x: number, y: number, width = 80, height = 14) => ({
    x,
    y,
    width,
    height,
  });
  const box = ({ x, y, width, height }: ReturnType<typeof name>): Box => ({
    left: x - width / 2,
    top: y - height / 2,
    right: x + width / 2,
    bottom: y + height / 2,
  });
  const meet = (a: Box, b: Box) =>
    a.left < b.right &&
    b.left < a.right &&
    a.top < b.bottom &&
    b.top < a.bottom;
  const settle = (
    names: readonly ReturnType<typeof name>[],
    obstacles: readonly Box[] = [],
  ) =>
    placeNames(names, obstacles, stage).map((point, index) =>
      box({ ...names[index]!, ...point }),
    );

  it("EARS-12: a name with room around it stays where it is", () => {
    expect(placeNames([name(100, 100), name(300, 100)], [], stage)).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    ]);
  });

  it("EARS-12: a name at the edge is moved inside the stage", () => {
    for (const place of settle([name(2, 300), name(389, 664)])) {
      expect(place.left).toBeGreaterThanOrEqual(0);
      expect(place.right).toBeLessThanOrEqual(stage.width);
      expect(place.bottom).toBeLessThanOrEqual(stage.height);
    }
  });

  it("EARS-12: names that meet are moved apart, and out of the overlay", () => {
    const card = { left: 12, top: 330, right: 378, bottom: 580 };
    const label = { left: 200, top: 17, right: 374, bottom: 37 };
    const boxes = settle(
      [
        name(100, 200),
        name(120, 206),
        name(140, 203),
        name(200, 326),
        name(230, 324),
        name(300, 40),
        name(20, 335),
      ],
      [card, label],
    );
    boxes.forEach((one, index) => {
      expect(meet(one, card)).toBe(false);
      expect(meet(one, label)).toBe(false);
      for (const other of boxes.slice(index + 1))
        expect(meet(one, other)).toBe(false);
    });
  });

  it("EARS-12: the name of a circle or a school is left out where it has no room", () => {
    const taken = [{ left: 100, top: 100, right: 200, bottom: 120 }];
    expect(hasRoom(name(150, 150), taken, stage, false)).toBe(true);
    expect(hasRoom(name(150, 128), taken, stage, false)).toBe(false);
    expect(hasRoom(name(20, 300), [], stage, false)).toBe(false);
  });

  it("EARS-12: a name at the limit neither comes nor goes with every frame", () => {
    const taken = [{ left: 100, top: 100, right: 200, bottom: 120 }];
    const near = name(150, 128);
    expect(hasRoom(near, taken, stage, true)).toBe(true);
    expect(hasRoom(near, taken, stage, false)).toBe(false);
  });

  it("EARS-12: the name of a circle gives way a little before it is left out", () => {
    const taken = [{ left: 100, top: 100, right: 200, bottom: 120 }];
    const spot = circleSpot(name(150, 140, 80, 50), taken, stage, false);
    expect(spot).toMatchObject({ x: 150, y: 147 });
    const between = [
      ...taken,
      { left: 100, top: 165, right: 200, bottom: 180 },
    ];
    expect(
      circleSpot(name(150, 140, 80, 50), between, stage, false),
    ).toBeNull();
  });
});
