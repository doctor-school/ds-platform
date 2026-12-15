import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { DESIGN_SOURCE, openRuntimeCanvas } from "@ds/e2e/canvas-runtime";
import { expectSlotSectionMatchesCanvas } from "@ds/e2e/canvas-slots";

/**
 * #3728 — the specialty feed's events block is compared, as a structure, with
 * the vendored page canvas `design-source/doctor-feed.dc.html` (section
 * «d-feed · события», guest): its chrome by kind + visible label, its
 * repeated event cards by SHAPE only — the canvas's sample events (titles,
 * count) are data and are never compared. The cards come from the events
 * tier's stand-in upstream (`e2e/support/doctor-events-api.mjs`), not from
 * the canvas. Only the events block is connected in release 1 (018 EARS-1),
 * so it is the one section checked.
 *
 * The canvas is rendered by the real Claude Design runtime (`@ds/e2e`
 * `canvas-runtime`, offline): its card canvas mounts
 * `DsDesignSystem.WebinarCard` from the DS bundle built from this repo's
 * `@ds/design-system` (#3798). The mobile branch is the canvas's own
 * `(max-width: 900px)` query on this viewport.
 */
const FEED = "/feed/travmatologiya-i-ortopediya";

for (const width of [390, 1440]) {
  test.describe(`#3728 feed events block ≡ doctor-feed canvas · guest · ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    test("the events block has the canvas structure (chrome · card shapes)", async ({
      page,
      context,
    }) => {
      await context.clearCookies();
      await page.goto(FEED);
      await page.getByTestId("specialty-feed-events").waitFor();
      await expectSlotSectionMatchesCanvas(page, {
        canvas: "doctor-feed.dc.html",
        props: { loggedIn: false },
        section: {
          section: ["data-screen-label", "d-feed · события"],
          cards: ["unit-event-card"],
        },
        rendered: {
          root: '[data-testid="specialty-feed-events"]',
          card: "[data-webinar-card]",
        },
      });
    });
  });
}

/**
 * 018 EARS-7 (#1502) — «Зачем это мне» against the canvas section
 * «d-feed · зачем это мне». The section has no controls, so the slot check
 * holds the chrome (none on either side); its built structure — eyebrow,
 * heading, the three items in order — is read as text on both sides. The
 * closing strip differs ON PURPOSE: the canvas carries one below the items,
 * LD-9 builds none, so the built section ends on the item grid.
 */
const VALUE_SECTION = '[data-screen-label="d-feed · зачем это мне"]';

/** Eyebrow, heading, then each grid cell's title/body, then what follows the grid, as visible text. */
async function readValueStructure(page: Page) {
  return page.evaluate((root) => {
    const section = document.querySelector(root);
    if (!section) throw new Error(`no section ${root}`);
    const box = section.firstElementChild as HTMLElement;
    const [eyebrow, heading, grid, ...after] = [
      ...box.children,
    ] as HTMLElement[];
    const text = (el: Element) => (el as HTMLElement).innerText.trim();
    return {
      eyebrow: eyebrow!.textContent!.trim(),
      heading: text(heading!),
      items: [...grid!.children].map((cell) =>
        [...cell.children].map((part) => text(part)),
      ),
      strip: after.flatMap((strip) =>
        [...strip.children].length
          ? [...strip.children].map((part) => text(part))
          : [text(strip)],
      ),
    };
  }, VALUE_SECTION);
}

for (const width of [390, 1440]) {
  test.describe(`#1502 feed value block ≡ doctor-feed canvas · guest · ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    test("018 EARS-7: the value block has the canvas structure; no closing strip is built (LD-9)", async ({
      page,
      context,
    }) => {
      await context.clearCookies();
      await page.goto(FEED);
      await page.getByTestId("specialty-feed-value").waitFor();
      await expectSlotSectionMatchesCanvas(page, {
        canvas: "doctor-feed.dc.html",
        props: { loggedIn: false },
        section: { section: ["data-screen-label", "d-feed · зачем это мне"] },
        rendered: { root: '[data-testid="specialty-feed-value"]' },
      });

      const runtime = await openRuntimeCanvas(context, "doctor-feed.dc.html", {
        props: { loggedIn: false },
      });
      let canvas: Awaited<ReturnType<typeof readValueStructure>>;
      try {
        canvas = await readValueStructure(runtime.page);
      } finally {
        await runtime.close();
      }
      const built = await readValueStructure(page);

      expect(built.eyebrow).toBe(canvas.eyebrow);
      expect(built.heading).toBe(canvas.heading);
      expect(built.items).toEqual(canvas.items);
      expect(built.items).toHaveLength(3);
      // The disclosed mismatch: the canvas closes the section on a two-sentence
      // strip; the built section has nothing after the item grid.
      expect(canvas.strip).toHaveLength(2);
      expect(built.strip).toEqual([]);
    });
  });
}

/**
 * 018 EARS-8 (#1503) — «Смежные области» against the canvas section
 * «d-feed · смежные области»: kicker, heading, then a wrapping row of
 * bordered link chips. The chip names are data (the canvas samples, the
 * build's managed rows) and are never compared. Two differences are ON
 * PURPOSE: the canvas lead paragraph (adjacent lessons and events «попадают в
 * эту же ленту» — untrue in release 1) and the chip counter («N уроков» —
 * lessons are not connected, LD-1) are not built.
 */
const ADJACENT_SECTION = '[data-screen-label="d-feed · смежные области"]';

async function readAdjacentStructure(page: Page) {
  return page.evaluate((root) => {
    const section = document.querySelector(root);
    if (!section) throw new Error(`no section ${root}`);
    const box = section.firstElementChild as HTMLElement;
    const [kicker, heading, ...rest] = [...box.children] as HTMLElement[];
    const row = rest.at(-1)!;
    const chips = [...row.querySelectorAll("a")];
    return {
      kicker: kicker!.textContent!.trim(),
      heading: heading!.innerText.trim(),
      paragraphs: rest.filter((el) => el.tagName === "P").length,
      wraps: getComputedStyle(row).flexWrap,
      chipBorder: chips.map((chip) => getComputedStyle(chip).borderTopWidth),
      chipParts: chips.map(
        (chip) =>
          chip.innerText
            .trim()
            .split(/\n|\s{2,}/)
            .filter(Boolean).length,
      ),
      counters: chips.filter((chip) => /\d/.test(chip.innerText)).length,
    };
  }, ADJACENT_SECTION);
}

for (const width of [390, 1440]) {
  test.describe(`#1503 feed adjacent block ≡ doctor-feed canvas · guest · ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });
    test("018 EARS-8: the adjacent block has the canvas structure; no lead paragraph and no chip counter are built", async ({
      page,
      context,
    }) => {
      await context.clearCookies();
      await page.goto(FEED);
      await page.getByTestId("specialty-feed-adjacent-item").first().waitFor();

      const runtime = await openRuntimeCanvas(context, "doctor-feed.dc.html", {
        props: { loggedIn: false },
      });
      let canvas: Awaited<ReturnType<typeof readAdjacentStructure>>;
      try {
        canvas = await readAdjacentStructure(runtime.page);
      } finally {
        await runtime.close();
      }
      const built = await readAdjacentStructure(page);

      expect(built.kicker).toBe(canvas.kicker);
      expect(built.heading).toBe(canvas.heading);
      expect(built.wraps).toBe("wrap");
      expect(canvas.wraps).toBe("wrap");
      expect(built.chipBorder.length).toBeGreaterThan(0);
      expect(new Set(built.chipBorder)).toEqual(new Set(canvas.chipBorder));
      // The disclosed mismatches: the canvas paragraph and chip counters.
      expect(canvas.paragraphs).toBe(1);
      expect(built.paragraphs).toBe(0);
      expect(canvas.counters).toBe(canvas.chipParts.length);
      expect(built.counters).toBe(0);
    });
  });
}

/**
 * #3798 — the runtime canvas loader itself, on this tier (no app needed): the
 * six vendored canvases that load the DS bundle render with it — built from
 * this repo, offline — and a `dc-import` the runtime cannot fetch fails the
 * load with the runtime's own error instead of reading an empty placeholder.
 */
test.describe("#3798 runtime canvas loader", () => {
  for (const canvas of [
    "academy-home",
    "academy-material",
    "events-feed",
    "sign-in-refusal",
    "unit-event-card",
    "unit-feed-card",
  ]) {
    test(`the DS-bundle canvas ${canvas} renders from the bundle built from the repo`, async ({
      context,
    }) => {
      const runtime = await openRuntimeCanvas(context, `${canvas}.dc.html`);
      try {
        const global = await runtime.page.evaluate(
          () =>
            Object.keys(
              (window as { DsDesignSystem?: object }).DsDesignSystem ?? {},
            ).length,
        );
        expect(global).toBeGreaterThan(0);
      } finally {
        await runtime.close();
      }
    });
  }

  test("RED: a dc-import the runtime cannot fetch fails the load", async ({
    context,
  }) => {
    const root = mkdtempSync(join(tmpdir(), "canvas-runtime-"));
    copyFileSync(join(DESIGN_SOURCE, "support.js"), join(root, "support.js"));
    writeFileSync(
      join(root, "page.dc.html"),
      `<!DOCTYPE html><html><head><script src="./support.js"></script></head><body>` +
        `<x-dc><div data-screen-label="page"><a href="#">Все →</a><dc-import name="unit-missing"></dc-import></div></x-dc>` +
        `<script type="text/x-dc" data-dc-script data-props="{}">class Component extends DCLogic {}</script></body></html>`,
    );
    await expect(
      openRuntimeCanvas(context, "page.dc.html", { root }),
    ).rejects.toThrow("[dc-runtime] sibling fetch for <unit-missing/> failed");
  });

  /** A runtime-only fixture folder: `support.js` + the given canvases. */
  const fixture = (canvases: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), "canvas-runtime-"));
    copyFileSync(join(DESIGN_SOURCE, "support.js"), join(root, "support.js"));
    for (const [name, body] of Object.entries(canvases))
      writeFileSync(
        join(root, name),
        `<!DOCTYPE html><html><head><script src="./support.js"></script></head><body>${body}</body></html>`,
      );
    return root;
  };

  test("RED: a sub-canvas whose logic throws fails the load (the runtime logs it bare)", async ({
    context,
  }) => {
    const root = fixture({
      "page.dc.html":
        `<x-dc><div data-screen-label="page"><dc-import name="unit-broken"></dc-import></div></x-dc>` +
        `<script type="text/x-dc" data-dc-script data-props="{}">class Component extends DCLogic {}</script>`,
      "unit-broken.dc.html":
        `<x-dc><div>card</div></x-dc>` +
        `<script type="text/x-dc" data-dc-script data-props="{}">class Component extends DCLogic { constructor(p) { super(p); throw new Error("logic boom"); } }</script>`,
    });
    await expect(
      openRuntimeCanvas(context, "page.dc.html", { root }),
    ).rejects.toThrow(
      /page\.dc\.html: .*the runtime drew «\.sc-has-error».*logic boom/,
    );
  });

  test("RED: an x-import of a component the DS bundle does not carry fails the load promptly", async ({
    context,
  }) => {
    const root = fixture({
      "page.dc.html":
        `<x-dc><helmet><script src="_ds/fixture/_ds_bundle.js"></script></helmet>` +
        `<div data-screen-label="page"><x-import component-from-global-scope="DsDesignSystem.NoSuchCard" hint-size="100%,100px"></x-import></div></x-dc>` +
        `<script type="text/x-dc" data-dc-script data-props="{}">class Component extends DCLogic {}</script>`,
    });
    const started = Date.now();
    await expect(
      openRuntimeCanvas(context, "page.dc.html", { root }),
    ).rejects.toThrow(
      "x-import: DsDesignSystem.NoSuchCard is not in window.DsDesignSystem",
    );
    // Well before the 15 s settle timeout (and the runtime's own 30 s warning).
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
