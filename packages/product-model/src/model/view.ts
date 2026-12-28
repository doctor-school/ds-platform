/**
 * The views of the page and their address (053 EARS-3…EARS-7, EARS-9; design
 * §3). No DOM and no text: the stage reads a state from here, draws it, and
 * hands every press and key back.
 */

/** The nine places, in the order their names are drawn. */
export const PLACE_IDS = [
  "book",
  "phone",
  "club",
  "practice",
  "clinic",
  "council",
  "partner",
  "fund",
  "workshop",
] as const;
export type PlaceId = (typeof PLACE_IDS)[number];

/** The six people, in the order of their buttons. */
export const PERSON_IDS = [
  "doctor",
  "expert",
  "partner",
  "clinic",
  "patient",
  "team",
] as const;
export type PersonId = (typeof PERSON_IDS)[number];

export const STEP_COUNT = 11;

/** `step` counts from 1, as in the address. */
export type View =
  | { readonly kind: "whole" }
  | { readonly kind: "case"; readonly step: number }
  | { readonly kind: "person"; readonly person: PersonId }
  | { readonly kind: "place"; readonly place: PlaceId };

export const WHOLE: View = { kind: "whole" };

/** The three ways to look the switch offers. */
export const SWITCH_CHOICES = ["whole", "case", "people"] as const;
export type SwitchChoice = (typeof SWITCH_CHOICES)[number];

export interface ModelState {
  readonly view: View;
  /** The person «Чьими глазами» opens. */
  readonly lastPerson: PersonId;
}

export function initialState(search: string): ModelState {
  return withView({ view: WHOLE, lastPerson: "doctor" }, readView(search));
}

export function withView(state: ModelState, view: View): ModelState {
  return {
    view,
    lastPerson: view.kind === "person" ? view.person : state.lastPerson,
  };
}

export function switchTo(state: ModelState, choice: SwitchChoice): ModelState {
  switch (choice) {
    case "whole":
      return withView(state, WHOLE);
    case "case":
      return withView(state, { kind: "case", step: 1 });
    case "people":
      return withView(state, { kind: "person", person: state.lastPerson });
  }
}

/** The choice the switch marks. */
export function switchChoice(view: View): SwitchChoice {
  switch (view.kind) {
    case "case":
      return "case";
    case "person":
      return "people";
    default:
      return "whole";
  }
}

/** A press on a place or on its name; in the case it opens nothing. */
export function openPlace(state: ModelState, place: PlaceId): ModelState {
  if (state.view.kind === "case") return state;
  return withView(state, { kind: "place", place });
}

export function isLastStep(view: View): boolean {
  return view.kind === "case" && view.step === STEP_COUNT;
}

/** «Назад» and «Дальше» of the case; `null` where there is nowhere to go. */
export function stepView(view: View, by: 1 | -1): View | null {
  if (view.kind !== "case") return null;
  const step = view.step + by;
  if (step < 1) return null;
  return step > STEP_COUNT ? WHOLE : { kind: "case", step };
}

export interface KeyPress {
  readonly key: string;
  readonly defaultPrevented?: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

/**
 * The state after a key pressed inside the stage. `null` leaves the key to the
 * page: the caller cancels the event only when there is a state.
 */
export function keyChange(
  state: ModelState,
  press: KeyPress,
): ModelState | null {
  if (press.defaultPrevented) return null;
  if (press.altKey || press.ctrlKey || press.metaKey || press.shiftKey)
    return null;
  const view = viewAfterKey(state.view, press.key);
  return view && withView(state, view);
}

function viewAfterKey(view: View, key: string): View | null {
  if (key === "Escape") return view.kind === "whole" ? null : WHOLE;
  if (key !== "ArrowRight" && key !== "ArrowLeft") return null;
  const by = key === "ArrowRight" ? 1 : -1;
  switch (view.kind) {
    case "whole":
      return by === 1 ? { kind: "case", step: 1 } : null;
    case "case":
      return stepView(view, by);
    case "person": {
      const count = PERSON_IDS.length;
      const next = (PERSON_IDS.indexOf(view.person) + by + count) % count;
      return { kind: "person", person: PERSON_IDS[next] ?? view.person };
    }
    case "place":
      return null;
  }
}

const PARAMETER = "view";
const PLACE_PREFIX = "place-";
const STEP_VALUES: readonly string[] = Array.from(
  { length: STEP_COUNT },
  (_, index) => `case-${index + 1}`,
);

/** The view of an address; an unknown or a repeated value is the whole picture. */
export function readView(search: string): View {
  const values = new URLSearchParams(search).getAll(PARAMETER);
  const value = values[0];
  if (value === undefined || values.length > 1) return WHOLE;

  const step = STEP_VALUES.indexOf(value) + 1;
  if (step > 0) return { kind: "case", step };
  const person = PERSON_IDS.find((id) => id === value);
  if (person) return { kind: "person", person };
  const place = PLACE_IDS.find((id) => `${PLACE_PREFIX}${id}` === value);
  return place ? { kind: "place", place } : WHOLE;
}

/**
 * The query of an address with this view. The other parameters keep their order
 * and their exact writing, so a mark of a campaign is never re-encoded.
 */
export function writeView(search: string, view: View): string {
  const value = viewValue(view);
  const parts: string[] = [];
  let written = value === null;
  for (const part of search.replace(/^\?/, "").split("&")) {
    if (part === "") continue;
    if (!new URLSearchParams(part).has(PARAMETER)) parts.push(part);
    else if (!written) {
      parts.push(`${PARAMETER}=${value}`);
      written = true;
    }
  }
  if (!written) parts.push(`${PARAMETER}=${value}`);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

function viewValue(view: View): string | null {
  switch (view.kind) {
    case "whole":
      return null;
    case "case":
      return `case-${view.step}`;
    case "person":
      return view.person;
    case "place":
      return `${PLACE_PREFIX}${view.place}`;
  }
}
