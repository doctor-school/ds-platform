import { expect } from "vitest";

/** The step card of `design-source/doctor-lesson.dc.html`: `pad` around head and body, the section band under it. */
export function expectStageCard(card: Element) {
  expect(card.querySelector(":scope > header")).toHaveClass("p-4", "md:p-6");
  expect(card.querySelector(":scope > div")).toHaveClass("p-4", "md:p-6");
  expect(card.querySelector(":scope > footer")).toHaveClass("bg-section", "p-4", "md:px-6");
}
