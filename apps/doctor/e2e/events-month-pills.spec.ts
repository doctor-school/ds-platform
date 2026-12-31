import { expect, test } from "@playwright/test";

/**
 * #2547 — a month cell always shows the first letters of the event's title.
 *
 * The cell is a clamped run «time zone · title», so a long zone label can push
 * the title below the clamp. Only a browser knows where the lines break, so the
 * test measures: the first letters of the title stand inside the visible lines,
 * and not under the ellipsis of the last one. The stand-in serves one month with
 * every state (planned, live, past, cancelled) in every format; the viewer's
 * zone gives the online and hybrid cells their label.
 */
const MONTH = "/events?view=month&month=2027-03";
const TITLE = "Артроскопия";
/** The letters that must be readable. */
const LETTERS = 2;

const VIEWERS = [
  { label: "МСК", timezoneId: "Europe/Moscow" },
  { label: "МСК+7", timezoneId: "Asia/Vladivostok" },
  { label: "МСК−10", timezoneId: "America/Phoenix" },
  { label: "МСК+2:30", timezoneId: "Asia/Kolkata" },
] as const;

/** 1024 px holds the grid at its narrowest, 840 px. */
for (const width of [1024, 1280]) {
  for (const { label, timezoneId } of VIEWERS) {
    test(`004 EARS-24: every month cell shows the first letters of the title at ${width} px for ${label}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        timezoneId,
        locale: "ru-RU",
        viewport: { width, height: 1000 },
      });
      const page = await context.newPage();
      await page.goto(MONTH);
      const grid = page.getByTestId("month-grid-desktop");
      await expect(grid).toBeVisible();
      // The online cell takes the viewer's zone after hydration.
      await expect(
        grid.locator('a[href$="/pill-published-online"]'),
      ).toContainText(` ${label}`);
      await page.evaluate(() => document.fonts.ready);
      if (width === 1024) {
        const narrowest = await grid
          .locator(".grid.grid-cols-7")
          .first()
          .evaluate((row) => row.getBoundingClientRect().width);
        expect(narrowest).toBe(840);
      }

      // Another browser build measures the same text a pixel or two wider, so the
      // title must not depend on a line that only just fits.
      for (const narrower of [0, 2, 4]) {
        await page.addStyleTag({
          content: `[data-testid="month-grid-desktop"] a[href*="/pill-"] [class*="line-clamp"] { width: calc(100% - ${narrower}px); }`,
        });
        const cells = await grid.locator('a[href*="/pill-"]').evaluateAll(
          (links, { title, letters }) =>
            links.map((link) => {
              const run = link.querySelector<HTMLElement>(
                '[class*="line-clamp"]',
              )!;
              const walker = document.createTreeWalker(
                run,
                NodeFilter.SHOW_TEXT,
              );
              let node = walker.nextNode();
              while (node && !node.textContent!.includes(title))
                node = walker.nextNode();
              const from = node!.textContent!.indexOf(title);
              const range = document.createRange();
              range.setStart(node!, from);
              range.setEnd(node!, from + letters);
              const box = run.getBoundingClientRect();
              const rects = [...range.getClientRects()];
              const style = getComputedStyle(run);
              const canvas = document.createElement("canvas").getContext("2d")!;
              canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
              const ellipsis = canvas.measureText("…").width;
              const lineHeight = Number.parseFloat(style.lineHeight);
              const clipped = run.scrollHeight > run.clientHeight + 1;
              return {
                cell: link.getAttribute("href")!.replace(/^.*\/pill-/u, ""),
                text: run.innerText,
                visible: rects.every((rect) => {
                  const onLastLine = rect.bottom > box.bottom - lineHeight / 2;
                  return (
                    rect.bottom <= box.bottom + 1 &&
                    (!(clipped && onLastLine) ||
                      rect.right + ellipsis <= box.right + 0.5)
                  );
                }),
              };
            }),
          { title: TITLE, letters: LETTERS },
        );
        expect(cells).toHaveLength(12);
        expect(
          cells.filter((cell) => !cell.visible),
          `a cell ${narrower} px narrower`,
        ).toEqual([]);
      }
      await context.close();
    });
  }
}
