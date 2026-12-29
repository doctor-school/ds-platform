import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// What the live journeys of the school screen share (023; #4021, #4022): the
// check of a state at both widths and the doctor's own steps to a done course.

const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The page at both widths: no horizontal scroll, axe clean, a capture of each named section. */
export async function sectionState(
  page: Page,
  /** The capture's name → the section it shows. */
  shots: Readonly<Record<string, string>>,
  dark = false,
) {
  for (const [size, tag] of [[PHONE, "390"], [DESKTOP, "1280"]] as const) {
    await page.setViewportSize(size);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // Contrast is read on settled colours, past the primitives' transitions.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: MAIN_LANDMARK_RULES })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .exclude('[data-testid="shell-topbar"]')
      .exclude('[data-testid="footer-giant"]')
      .analyze();
    expect(
      violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
      ),
    ).toEqual([]);
    if (SHOT_DIR) {
      mkdirSync(SHOT_DIR, { recursive: true });
      for (const [name, section] of Object.entries(shots))
        await page.locator(section).screenshot({
          path: join(SHOT_DIR, `${name}-${tag}${dark ? "-dark" : ""}.png`),
        });
    }
  }
}
/** The doctor's specialty, through the doctor's own endpoint. */
export async function chooseSpecialty(page: Page, specialty: string) {
  const status = await page.evaluate(async (name) => {
    const found = await fetch(
      `/v1/public/specialties/search?q=${encodeURIComponent(name)}`,
    );
    const { entries } = (await found.json()) as {
      entries: { id: string; name: string }[];
    };
    const res = await fetch("/v1/me/specialty", {
      method: "PUT",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        specialty: entries.find((e) => e.name === name)!.id,
      }),
    });
    return res.status;
  }, specialty);
  expect(status).toBe(200);
}

/** The sixth course of a golden volume school is one download: once opened, the course is done. */
export async function finishOneDownloadCourse(page: Page, schoolSlug: string) {
  const state = await page.evaluate(async (slug) => {
    const read = async (url: string) =>
      (await fetch(url, { credentials: "include", cache: "no-store" })).json();
    const school = () => read(`/v1/learning/schools/${slug}`);
    const course = (await school()).courses[5];
    const path = await read(`/v1/learning/courses/${course.slug}/path`);
    const step = path.modules[0].lessons[0].steps[0];
    await fetch("/v1/me/learning/facts", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eventId: `e2e-${crypto.randomUUID()}`,
        stepId: step.id,
        kind: "opened",
        data: {},
        source: "web",
      }),
    });
    return (await school()).courses[5].state;
  }, schoolSlug);
  expect(state).toBe("done");
}
