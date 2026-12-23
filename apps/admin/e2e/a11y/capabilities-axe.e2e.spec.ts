import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import {
  answer,
  map,
  openSection,
  question,
  questions,
  searchField,
} from "../support/capabilities";
import { coloursSettled, setPalette } from "../support/evidence-shot";

/**
 * 051 V-6 (#4979) — axe-core WCAG 2 A/AA scan of «Что умеет платформа»: the
 * list, an open record and the no-answer state at 1280 and 390 in both themes,
 * with no sideways scroll, a record opened from the keyboard and the number of
 * results announced.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const WIDTHS = [1280, 390] as const;

test("051 EARS-2 / EARS-3 / EARS-8: the section has no WCAG violation, opens from the keyboard and fits a phone", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signInAsAdmin(page);
  const record = map.records.find(
    (candidate) =>
      candidate.steps && candidate.warning && candidate.related.length,
  )!;

  const scan = async (state: string) => {
    for (const palette of ["light", "dark"] as const) {
      await setPalette(page, palette);
      await coloursSettled(page);
      const { violations } = await new AxeBuilder({ page })
        .withTags(WCAG_TAGS)
        .analyze();
      expect(
        violations.map(({ id, nodes }) => [id, nodes.map((n) => n.target)]),
        `${state}, ${palette}`,
      ).toEqual([]);
    }
    await setPalette(page, "light");
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      `${state}: sideways scroll`,
    ).toBeLessThanOrEqual(0);
  };
  const announced = page.getByRole("status").filter({ hasText: "Найдено:" });

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await openSection(page);
    await expect(questions(page).first()).toBeVisible();
    await expect(announced).toHaveText(
      new RegExp(`Найдено: ${map.records.length}$`),
    );
    await scan(`list at ${width}`);

    await openSection(page, `?topic=${record.topic}`);
    const row = question(page, record.id);
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(answer(page, record.id)).toBeVisible();
    await expect(row).toBeFocused();
    await scan(`open record at ${width}`);
    await page.keyboard.press("Space");
    await expect(answer(page, record.id)).toHaveCount(0);

    await openSection(page);
    await searchField(page).fill("шахматный турнир на Марсе");
    await expect(
      page.getByRole("button", { name: "Скопировать вопрос" }),
    ).toBeVisible();
    await expect(announced).toHaveText(/Найдено: 0$/);
    await scan(`no answer at ${width}`);
  }
});
