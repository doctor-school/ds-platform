import { describe, expect, it } from "vitest";

import {
  initialState,
  isLastStep,
  keyChange,
  openPlace,
  PERSON_IDS,
  PLACE_IDS,
  readView,
  STEP_COUNT,
  stepView,
  switchTo,
  switchChoice,
  type ModelState,
  type View,
  WHOLE,
  withView,
  writeView,
} from "./view";

const state = (view: View): ModelState => withView(initialState(""), view);
const press = (view: View, key: string, extra = {}) =>
  keyChange(state(view), { key, ...extra })?.view ?? null;

const step = (n: number): View => ({ kind: "case", step: n });
const person = (id: (typeof PERSON_IDS)[number]): View => ({
  kind: "person",
  person: id,
});
const place = (id: (typeof PLACE_IDS)[number]): View => ({
  kind: "place",
  place: id,
});

const EVERY_VIEW: readonly View[] = [
  WHOLE,
  ...Array.from({ length: STEP_COUNT }, (_, i) => step(i + 1)),
  ...PERSON_IDS.map(person),
  ...PLACE_IDS.map(place),
];

describe("the switch and the buttons", () => {
  it("EARS-4: «Один случай» opens step 1 from every view", () => {
    for (const view of EVERY_VIEW)
      expect(switchTo(state(view), "case").view).toEqual(step(1));
  });

  it("EARS-4: the steps end at 1 and the step after 11 is the whole picture", () => {
    expect(stepView(step(1), -1)).toBeNull();
    expect(stepView(step(1), 1)).toEqual(step(2));
    expect(stepView(step(11), -1)).toEqual(step(10));
    expect(stepView(step(11), 1)).toEqual(WHOLE);
    expect(isLastStep(step(10))).toBe(false);
    expect(isLastStep(step(11))).toBe(true);
  });

  it("EARS-5: «Чьими глазами» opens «Врач» first and then keeps the last person", () => {
    const first = switchTo(initialState(""), "people");
    expect(first.view).toEqual(person("doctor"));

    const chosen = withView(first, person("clinic"));
    const away = switchTo(switchTo(chosen, "whole"), "case");
    expect(switchTo(away, "people").view).toEqual(person("clinic"));
  });

  it("EARS-5: a person opened by a link is the last person", () => {
    const opened = initialState("?view=patient");
    expect(switchTo(switchTo(opened, "whole"), "people").view).toEqual(
      person("patient"),
    );
  });

  it("EARS-6: a place opens outside the case only", () => {
    expect(openPlace(state(WHOLE), "fund").view).toEqual(place("fund"));
    expect(openPlace(state(person("team")), "fund").view).toEqual(
      place("fund"),
    );
    const inCase = state(step(4));
    expect(openPlace(inCase, "fund")).toBe(inCase);
  });

  it("EARS-3: the switch marks the current choice, and the whole picture at a place", () => {
    expect(switchChoice(WHOLE)).toBe("whole");
    expect(switchChoice(step(3))).toBe("case");
    expect(switchChoice(person("team"))).toBe("people");
    expect(switchChoice(place("book"))).toBe("whole");
  });
});

describe("the keyboard", () => {
  it("EARS-9: the arrows go through the steps without a wrap", () => {
    expect(press(step(5), "ArrowRight")).toEqual(step(6));
    expect(press(step(5), "ArrowLeft")).toEqual(step(4));
    expect(press(step(1), "ArrowLeft")).toBeNull();
    expect(press(step(11), "ArrowRight")).toEqual(WHOLE);
  });

  it("EARS-9: the people go round", () => {
    expect(press(person("doctor"), "ArrowRight")).toEqual(person("expert"));
    expect(press(person("team"), "ArrowRight")).toEqual(person("doctor"));
    expect(press(person("doctor"), "ArrowLeft")).toEqual(person("team"));
  });

  it("EARS-9: from the whole picture only the right arrow acts", () => {
    expect(press(WHOLE, "ArrowRight")).toEqual(step(1));
    expect(press(WHOLE, "ArrowLeft")).toBeNull();
  });

  it("EARS-9: at an open place both arrows do nothing", () => {
    expect(press(place("club"), "ArrowRight")).toBeNull();
    expect(press(place("club"), "ArrowLeft")).toBeNull();
  });

  it("EARS-9: Escape returns to the whole picture and is left alone there", () => {
    for (const view of [step(7), person("clinic"), place("clinic")])
      expect(press(view, "Escape")).toEqual(WHOLE);
    expect(press(WHOLE, "Escape")).toBeNull();
  });

  it("EARS-9: a key that a control has used itself changes nothing", () => {
    expect(press(step(5), "ArrowRight", { defaultPrevented: true })).toBeNull();
    expect(press(step(5), "Escape", { defaultPrevented: true })).toBeNull();
  });

  it("EARS-9: every other key and every key with a modifier is left to the page", () => {
    for (const key of ["PageDown", "ArrowDown", "Home", " ", "Enter", "Tab"])
      expect(press(step(5), key)).toBeNull();
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"])
      expect(press(step(5), "ArrowLeft", { [modifier]: true })).toBeNull();
  });
});

describe("the address", () => {
  it("EARS-7: every view is read back from the address it writes", () => {
    for (const view of EVERY_VIEW)
      expect(readView(writeView("", view))).toEqual(view);
  });

  it("EARS-7: the values are those of the requirement", () => {
    expect(writeView("", WHOLE)).toBe("");
    expect(writeView("", step(11))).toBe("?view=case-11");
    expect(writeView("", person("partner"))).toBe("?view=partner");
    expect(writeView("", place("partner"))).toBe("?view=place-partner");
  });

  it("EARS-7: an unknown value gives the whole picture", () => {
    for (const value of [
      "",
      "case-0",
      "case-12",
      "case-01",
      "case-1.0",
      "case-",
      "Doctor",
      "place-",
      "place-bank",
      "place-constructor",
      "constructor",
      "whole",
    ])
      expect(readView(`?view=${value}`)).toEqual(WHOLE);
  });

  it("EARS-7: a repeated value gives the whole picture, the same value too", () => {
    expect(readView("?view=case-2&view=case-3")).toEqual(WHOLE);
    expect(readView("?view=case-2&utm_source=a&view=case-2")).toEqual(WHOLE);
  });

  it("EARS-7: other parameters stay as they were written and in their order", () => {
    const search = "?utm_source=a%20b&view=case-2&utm_medium=c+d&flag";
    expect(writeView(search, step(3))).toBe(
      "?utm_source=a%20b&view=case-3&utm_medium=c+d&flag",
    );
    expect(writeView(search, WHOLE)).toBe(
      "?utm_source=a%20b&utm_medium=c+d&flag",
    );
    expect(writeView("?utm_source=a", person("team"))).toBe(
      "?utm_source=a&view=team",
    );
    expect(writeView("?view=case-2&b=1&view=case-3", step(4))).toBe(
      "?view=case-4&b=1",
    );
  });
});
