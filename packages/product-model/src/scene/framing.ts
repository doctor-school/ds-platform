/**
 * Where the places stand, what the camera shows for a view and where the names
 * go (053 EARS-3…EARS-8, EARS-12): the rules of the approved look as pure
 * functions. No DOM and no WebGL, so the page may use them before the scene
 * itself is loaded. Lengths of the stage are CSS pixels from its top left
 * corner; places are `[to the right, away from the viewer]`.
 */
import { PEOPLE, SCHOOLS, STEPS } from "../copy";
import { isLastStep, PLACE_IDS, type PlaceId, type View } from "../model/view";

/** Every part the model file has to hold. */
export const SCENE_PARTS = [
  ...PLACE_IDS,
  "cellb",
  "cello",
  "tokcase",
  "tokcoin",
] as const;
export type ScenePart = (typeof SCENE_PARTS)[number];

export type Arrangement = "wide" | "tall";
type Spot = readonly [number, number];

export interface ArrangementMap {
  readonly at: Readonly<Record<PlaceId, Spot>>;
  /** The way of the particles: through the places and the points between. */
  readonly path: readonly (PlaceId | Spot)[];
  /** From a place to its name, for a camera that looks straight ahead. */
  readonly tag: Readonly<Record<PlaceId, Spot>>;
  /** The names of the two circles, with their size in units of the scene. */
  readonly circles: readonly [Circle, Circle];
  /** The light spot of the ground: centre and half sizes. */
  readonly glow: readonly [number, number, number, number];
}
interface Circle {
  readonly at: Spot;
  readonly size: number;
}

export const ARRANGEMENTS: Readonly<Record<Arrangement, ArrangementMap>> = {
  wide: {
    at: {
      book: [0, 0],
      phone: [14.2, 10.4],
      club: [26, 13.6],
      practice: [35.6, 0.2],
      clinic: [26.6, -13.6],
      council: [14, -14.2],
      partner: [-15.6, 9.2],
      fund: [-25.4, -1.4],
      workshop: [-15.4, -14],
    },
    path: [
      "book",
      [4, 1.2],
      "phone",
      [20.2, 13],
      "club",
      [33, 8.4],
      "practice",
      [32.4, -7.8],
      "clinic",
      [20.4, -15.2],
      "council",
      [4, -2],
      "book",
      [-4, 1.2],
      "partner",
      [-22.4, 6],
      "fund",
      [-20.6, -8.6],
      "workshop",
      [-4, -2],
    ],
    tag: {
      book: [0, 7.5],
      phone: [0.7, 4.5],
      club: [0, 4.7],
      practice: [2.75, 5.2],
      clinic: [0, 4.6],
      council: [0, 4.6],
      partner: [-0.2, 4.7],
      fund: [-1.7, 4.9],
      workshop: [0, 4.7],
    },
    circles: [
      { at: [23, 2.4], size: 1.7 },
      { at: [-15.7, -1.3], size: 1.22 },
    ],
    glow: [5, 0, 62, 46],
  },
  tall: {
    at: {
      book: [0, 1.6],
      phone: [12.4, -10.2],
      club: [12.2, -29.2],
      practice: [0.2, -37],
      clinic: [-12.2, -28.8],
      council: [-12.8, -12.4],
      partner: [11.8, 19.6],
      fund: [0, 34.2],
      workshop: [-11.8, 18.4],
    },
    path: [
      "book",
      [6.4, -3],
      "phone",
      [16.2, -19.6],
      "club",
      [8, -35.2],
      "practice",
      [-7.8, -35.4],
      "clinic",
      [-16.6, -20],
      "council",
      [-6.4, -3],
      "book",
      [4.4, 6],
      [8.2, 12.4],
      "partner",
      [7.8, 30],
      "fund",
      [-7.8, 29.6],
      "workshop",
      [-8.4, 11.4],
      [-4.4, 6],
    ],
    tag: {
      book: [0, 7.9],
      phone: [-4, 5],
      club: [3.6, 5.3],
      practice: [0, 5.5],
      clinic: [-2.2, 5],
      council: [3.4, 4.9],
      partner: [3.2, 5.2],
      fund: [0, 5.3],
      workshop: [-4.2, 5.2],
    },
    circles: [
      { at: [0, -23], size: 1.5 },
      { at: [0, 22.3], size: 1.2 },
    ],
    glow: [0, -3, 46, 62],
  },
};

/** Where the copies of the model stand on the last step, one per school. */
export function schoolSpots(arrangement: Arrangement): readonly Spot[] {
  const wide = arrangement === "wide";
  const [across, away] = wide ? [90, 58] : [50, 88];
  const around: readonly Spot[] = [
    [-0.5, 1],
    [0.5, 1],
    [1, 0],
    [0.5, -1],
    [-0.5, -1],
    [-1, 0],
  ];
  return around.map(([x, y]) => [
    x * across + (wide ? 5 : 0),
    y * away - (wide ? 0 : 4),
  ]);
}

export interface StageSize {
  readonly width: number;
  readonly height: number;
}

/** A box on the stage. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The measured boxes of the overlay that the model has to keep clear of. */
export interface StageBoxes extends StageSize {
  /** Lower edge of the band with the label. */
  readonly top: number;
  /** The switch. */
  readonly controls: Box;
  /** Lower edge of the heading. */
  readonly heading: number;
  /** Lower edge of the lead; `null` while the lead is hidden from view. */
  readonly lead: number | null;
  /** `null` in the whole picture and before the card has been laid out. */
  readonly card: Box | null;
}

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The card stands beside the model here, and above the switch elsewhere. */
export function cardOnLeft({ width, height }: StageSize): boolean {
  return width >= 900 || (width >= 600 && height <= 480);
}

/** A phone on its side, where the switch stands in the right corner. */
const isLow = ({ height }: StageSize) => height <= 480;

const upright = ({ width, height }: StageSize) => width / height < 1.12;

/** The part of the stage the model is fitted into. */
export function freeArea(view: View, boxes: StageBoxes): Area {
  const { width, height, top, card } = boxes;
  const controls = boxes.controls.bottom - boxes.controls.top + 24;
  if (view.kind === "whole") {
    const y = upright(boxes)
      ? Math.max(boxes.heading, boxes.lead ?? 0) + 10
      : boxes.heading + 14;
    const x = width * 0.022;
    const above = area(x, y, width * 0.956, height - y - controls - 8);
    if (!isLow(boxes)) return above;
    const beside = area(x, y, boxes.controls.left - 12 - x, height - y - 8);
    return roomFor(beside) > roomFor(above) ? beside : above;
  }
  if (cardOnLeft(boxes)) {
    const right = card?.right ?? 0;
    if (isLow(boxes) && showsWholeModel(view)) {
      const y = top + 6;
      // The names of the last row of schools stand below their models.
      const names = isLastStep(view) ? 24 : 0;
      return area(
        right + 20,
        y,
        width - right - 32,
        boxes.controls.top - y - 8 - names,
      );
    }
    return area(
      right + 20,
      top + 26,
      width - right - 44,
      height - top - controls - 40,
    );
  }
  const below = card?.top ?? height - controls;
  return area(8, top + 22, width - 16, below - top - 34);
}

/** How large the lying model gets in an area: it is 2.5 times as wide as high. */
const roomFor = ({ width, height }: Area) => Math.min(width / 2.5, height);

function area(x: number, y: number, width: number, height: number): Area {
  return { x, y, width: Math.max(1, width), height: Math.max(1, height) };
}

/** A view with a card that still shows the model as a whole. */
const showsWholeModel = (view: View) =>
  view.kind === "person" || isLastStep(view);

/** The arrangement in which the model is larger: the eight lies or stands. */
export function arrangementFor(view: View, boxes: StageBoxes): Arrangement {
  if (cardOnLeft(boxes) || !showsWholeModel(view))
    return upright(boxes) ? "tall" : "wide";
  const free = freeArea(view, boxes);
  return free.width < free.height ? "tall" : "wide";
}

/** What the visitor has turned and zoomed, on top of the view (EARS-8). */
export interface Orbit {
  /** Degrees to a side. */
  readonly az: number;
  /** Degrees up. */
  readonly el: number;
  readonly zoom: number;
}
export const NO_ORBIT: Orbit = { az: 0, el: 0, zoom: 1 };

const between = (low: number, value: number, high: number) =>
  Math.max(low, Math.min(high, value));

/** The orbit of the press, dragged by so many pixels. */
export function turned(orbit: Orbit, dx: number, dy: number): Orbit {
  return {
    ...orbit,
    az: between(-55, orbit.az - dx * 0.22, 55),
    el: between(-18, orbit.el + dy * 0.16, 30),
  };
}

export function zoomed(orbit: Orbit, by: number): Orbit {
  return { ...orbit, zoom: between(0.7, orbit.zoom * by, 5) };
}

/** The zoom of one Ctrl + wheel event. */
export const wheelZoom = (deltaY: number) => Math.exp(-deltaY * 0.0012);

/** What a view shows, before it is fitted into the stage. */
export interface Shot {
  readonly places: readonly PlaceId[];
  readonly az: number;
  readonly el: number;
  /** Pixels per unit of the scene, at most. */
  readonly closest: number;
  /** Room for a name below each place, in units of the scene. */
  readonly nameRoom: number;
  readonly schools: boolean;
  /** The places left bright; `null` dims none. */
  readonly bright: readonly PlaceId[] | null;
  readonly dim: number;
  /** Where the marker of the case waits: the number of a place on the way. */
  readonly station: number | null;
  readonly face: "case" | "contribution";
  /** Milliseconds of the camera flight. */
  readonly flight: number;
}

/** From which side each place is looked at from near. */
const SIDE: Readonly<Record<PlaceId, number>> = {
  book: 0,
  phone: -12,
  club: -13,
  practice: -8,
  clinic: -14,
  council: -9,
  partner: 11,
  fund: 6,
  workshop: 6,
};

/** The stations of steps 1 to 10; the bank of cases is met twice. */
const STATIONS = [5, 6, 1, 2, 3, 4, 5, 7, 8, 9] as const;

export function shotFor(view: View, orbit: Orbit): Shot {
  const far: Shot = {
    places: PLACE_IDS,
    az: orbit.az,
    el: 42 + orbit.el,
    closest: 200,
    nameRoom: 1.6,
    schools: false,
    bright: null,
    dim: 0.74,
    station: null,
    face: "case",
    flight: 1500,
  };
  const near = (place: PlaceId): Shot => ({
    ...far,
    places: [place],
    az: SIDE[place] + orbit.az,
    el: 34 + orbit.el,
    closest: 125,
    nameRoom: 0,
    bright: [place],
    dim: 0.5,
  });

  switch (view.kind) {
    case "whole":
      return far;
    case "person":
      return { ...far, bright: PEOPLE[view.person].places };
    case "place":
      return near(view.place);
    case "case": {
      const place = STEPS[view.step - 1]?.place;
      if (!place)
        return {
          ...far,
          el: 40 + orbit.el,
          nameRoom: 0,
          schools: true,
          flight: 2200,
        };
      return {
        ...near(place),
        station: STATIONS[view.step - 1] ?? null,
        face: place === "partner" || place === "fund" ? "contribution" : "case",
      };
    }
  }
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The names of one drawn frame: the centre of each, before it is measured. */
export interface LabelFrame {
  /** Only the places named in this view. */
  readonly places: Readonly<Partial<Record<PlaceId, Point>>>;
  /** Font size of the names of the places, in pixels. */
  readonly placeSize: number;
  /** In the order of `CIRCLES`; `null` where the name is left out. */
  readonly circles: readonly [CircleLabel | null, CircleLabel | null];
  /** In the order of `SCHOOLS`; `null` before the camera has arrived. */
  readonly schools: readonly Point[] | null;
}
export interface CircleLabel extends Point {
  readonly size: number;
}

export interface LabelInput {
  readonly view: View;
  readonly arrangement: Arrangement;
  readonly stageWidth: number;
  readonly camera: { readonly az: number; readonly zoom: number };
  readonly flying: boolean;
  /** From the scene (right, height, towards the viewer) to the stage. */
  readonly project: (x: number, height: number, z: number) => Point;
}

export function labelFrame(input: LabelInput): LabelFrame {
  const { view, arrangement, stageWidth, camera, project } = input;
  const { at, tag, circles } = ARRANGEMENTS[arrangement];
  const small = stageWidth < 380;
  const named =
    view.kind === "whole"
      ? PLACE_IDS
      : view.kind === "person"
        ? PEOPLE[view.person].places
        : [];

  const sin = Math.sin((camera.az * Math.PI) / 180);
  const cos = Math.cos((camera.az * Math.PI) / 180);
  const scaled = camera.zoom * 0.82;
  const placeSize = Math.max(small ? 10 : 11.5, Math.min(24, scaled));
  // Letters that stay larger than the lying model grow down, not up onto it.
  const lower =
    arrangement === "wide" ? Math.max(0, placeSize - scaled) * 0.6 : 0;
  const places: Partial<Record<PlaceId, Point>> = {};
  for (const id of PLACE_IDS) {
    if (!named.includes(id)) continue;
    const [x, y] = at[id];
    const [aside, below] = tag[id];
    const point = project(
      x + aside * cos + below * sin,
      0,
      -y - aside * sin + below * cos,
    );
    places[id] = { x: point.x, y: point.y + lower };
  }

  const circle = (index: 0 | 1): CircleLabel | null => {
    if (named.length === 0) return null;
    if (camera.zoom <= (arrangement === "wide" ? 8 : 5.5)) return null;
    const { at: spot, size } = circles[index];
    const least = [small ? 14 : 16, small ? 10.5 : 13][index] ?? 0;
    return {
      ...project(spot[0], 0, -spot[1]),
      size: Math.max(least, size * camera.zoom),
    };
  };

  return {
    places,
    placeSize,
    circles: [circle(0), circle(1)],
    schools:
      isLastStep(view) && !input.flying
        ? schoolPoints(arrangement, project)
        : null,
  };
}

function schoolPoints(
  arrangement: Arrangement,
  project: LabelInput["project"],
): readonly Point[] {
  const wide = arrangement === "wide";
  const below = wide ? 23 : 45;
  const spots = schoolSpots(arrangement);
  const own = ARRANGEMENTS[arrangement].at.book;
  return SCHOOLS.map((_, index) => {
    const spot = spots[index];
    return spot
      ? project(spot[0] - (wide ? 5 : 0), 0, -spot[1] + below)
      : project(own[0], 0, -own[1] + below);
  });
}

/** Whether the name of a school has room; without it the name is left out. */
export function schoolFits(
  { x, y }: Point,
  labelWidth: number,
  { width, height, card }: StageBoxes,
): boolean {
  const half = labelWidth / 2;
  if (x < half || x > width - half || y < 60 || y > height - 60) return false;
  return !(
    card &&
    x - half < card.right &&
    x + half > card.left &&
    y > card.top - 20 &&
    y < card.bottom + 20
  );
}

/** A name on the stage: its centre and its measured size. */
export interface NameBox extends Point {
  readonly width: number;
  readonly height: number;
}

/** The air around a name that has been moved. */
const AIR = 4;

/**
 * The centres of the names of the places, each inside the stage and clear of
 * the overlay and of the other names. A name is moved, never left out, and by
 * no more than it takes (EARS-12).
 */
export function placeNames(
  names: readonly NameBox[],
  obstacles: readonly Box[],
  stage: StageSize,
): readonly Point[] {
  const placed = names.map((name) => within(name, stage));
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    placed.forEach((one, i) => {
      for (let j = i + 1; j < placed.length; j++) {
        const other = placed[j]!;
        const [dx, dy] = wayOut(one, boxOf(other), AIR);
        if (dx === 0 && dy === 0) continue;
        moved = true;
        one = placed[i] = within(shifted(one, dx / 2, dy / 2), stage);
        placed[j] = within(shifted(other, -dx / 2, -dy / 2), stage);
      }
    });
    for (const obstacle of obstacles)
      placed.forEach((one, i) => {
        const [dx, dy] = wayOut(one, obstacle, AIR, stage);
        if (dx === 0 && dy === 0) return;
        moved = true;
        placed[i] = within(shifted(one, dx, dy), stage);
      });
    if (!moved) break;
  }
  return placed.map(({ x, y }) => ({ x, y }));
}

/** Names are put to a tenth of a pixel: less than this between two may be none. */
const ROUNDING = 0.25;

/**
 * Whether the name of a circle or of a school has room where it is. The names
 * follow the lean of the model, so one that is shown needs less room than one
 * that is not, and none of them flickers at the limit.
 */
export function hasRoom(
  name: NameBox,
  taken: readonly Box[],
  stage: StageSize,
  shown: boolean,
): boolean {
  const air = shown ? ROUNDING : 2;
  const inside = within(name, stage, air);
  if (inside.x !== name.x || inside.y !== name.y) return false;
  return taken.every((box) => wayOut(name, box, air).every((by) => by === 0));
}

/**
 * The name of a circle, a little up or down from its place if something is in
 * its way there. `null` when that does not help: then it is left out.
 */
export function circleSpot(
  name: NameBox,
  taken: readonly Box[],
  stage: StageSize,
  shown: boolean,
): NameBox | null {
  let spot = name;
  for (let pass = 0; pass < 4; pass++)
    for (const box of taken) {
      const met = overlap(spot, box, 2);
      if (met) spot = shifted(spot, 0, -met.up < met.down ? met.up : met.down);
    }
  const reach = name.height * (shown ? 0.85 : 0.75);
  if (Math.abs(spot.y - name.y) > reach) return null;
  return hasRoom(spot, taken, stage, shown) ? spot : null;
}

export function boxOf({ x, y, width, height }: NameBox): Box {
  return {
    left: x - width / 2,
    top: y - height / 2,
    right: x + width / 2,
    bottom: y + height / 2,
  };
}

const shifted = (name: NameBox, dx: number, dy: number): NameBox => ({
  ...name,
  x: name.x + dx,
  y: name.y + dy,
});

function within(name: NameBox, stage: StageSize, air = 2): NameBox {
  const [halfWidth, halfHeight] = [name.width / 2 + air, name.height / 2 + air];
  return {
    ...name,
    x: between(halfWidth, name.x, stage.width - halfWidth),
    y: between(halfHeight, name.y, stage.height - halfHeight),
  };
}

/** How far a name that meets a box is from its left, right, top and bottom. */
function overlap(
  name: NameBox,
  box: Box,
  air: number,
): { left: number; right: number; up: number; down: number } | null {
  const own = boxOf(name);
  const left = box.left - air - own.right;
  const right = box.right + air - own.left;
  const up = box.top - air - own.bottom;
  const down = box.bottom + air - own.top;
  // Less than a hundredth of a pixel is what is left of a move already made.
  const meet = left < -0.01 && right > 0.01 && up < -0.01 && down > 0.01;
  return meet ? { left, right, up, down } : null;
}

/** The shortest way of a name out of a box, and with a stage one inside it. */
function wayOut(
  name: NameBox,
  box: Box,
  air: number,
  stage?: StageSize,
): readonly [number, number] {
  const met = overlap(name, box, air);
  if (!met) return [0, 0];
  const ways: (readonly [number, number])[] = [
    [met.left, 0],
    [met.right, 0],
    [0, met.up],
    [0, met.down],
  ];
  const length = ([dx, dy]: readonly [number, number]) => {
    const there = shifted(name, dx, dy);
    const kept = stage ? within(there, stage) : there;
    const cut = Math.abs(kept.x - there.x) + Math.abs(kept.y - there.y);
    return Math.abs(dx) + Math.abs(dy) + (cut > 0.01 ? 1e6 : 0);
  };
  return ways.reduce((a, b) => (length(b) < length(a) ? b : a));
}
