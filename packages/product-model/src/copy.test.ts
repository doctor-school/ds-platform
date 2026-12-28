import { describe, expect, it } from "vitest";

import { PEOPLE, QUESTIONS, STEPS } from "./copy";
import { PERSON_IDS, STEP_COUNT } from "./model/view";

describe("the text of the page", () => {
  it("EARS-4: eleven steps, each with a place except the last, which shows the whole model", () => {
    expect(STEPS).toHaveLength(STEP_COUNT);
    expect(STEPS.map((step) => step.place === null)).toEqual(
      STEPS.map((_, index) => index === STEP_COUNT - 1),
    );
  });

  it("EARS-5: six people, each with an answer to every question and its own places", () => {
    expect(PERSON_IDS).toHaveLength(6);
    for (const id of PERSON_IDS) {
      expect(PEOPLE[id].answers).toHaveLength(QUESTIONS.length);
      expect(new Set(PEOPLE[id].places).size).toBe(PEOPLE[id].places.length);
    }
  });
});
