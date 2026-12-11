import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * Interaction-state runtime smoke, RETARGETED onto the showcase (ADR-0013 §7
 * layer 4; design-system-showcase spec §5.2, #351).
 *
 * Layer 3 (`interaction-states` lint, #269) is a STATIC scan: it proves a hover /
 * focus-visible class STRING is present in a primitive's source. This spec is the
 * RUNTIME twin — it drives the REAL rendered `@ds/design-system` primitives and
 * asserts the states actually BEHAVE. It used to run against the auth surfaces
 * (`apps/portal`, #274); the §5.2 retarget moves it onto the showcase, which
 * renders every primitive in every state in one place — so the same three
 * §7.1/§7.2 contract behaviours are now asserted against the design system's own
 * catalogue, not one consumer:
 *   - an enabled control shows `cursor: pointer` and a disabled one `not-allowed`
 *     (the layer-1 base-reset, §7.1);
 *   - a real `hover` produces a measurable style delta (§7.2 hover affordance);
 *   - REAL keyboard focus paints a visible focus-visible ring (§7.2 — driven via
 *     `Tab`, never programmatic `.focus()`, because `:focus-visible` only matches
 *     keyboard focus).
 *
 * Backend-free: the showcase is a pure viewer with no BFF, so the catalogue
 * renders entirely client-side and nothing here is ever submitted. Selectors are
 * the primitives' accessible role + name (the showcase is English-only, no i18n);
 * we read COMPUTED styles only — never class strings — because Turbopack/Next
 * mangle class names and computed style is the only ground truth (memory
 * `reference_cdp_forced_pseudo_state_isolation`); and we drive REAL Playwright
 * `hover()` / keyboard `Tab`, not CDP `forcePseudoState` (which leaks across
 * sessions).
 */

/** Computed value of a single CSS property on a locator. */
async function cssProp(locator: Locator, prop: string): Promise<string> {
  return locator.evaluate(
    (el, p) => getComputedStyle(el as Element).getPropertyValue(p),
    prop,
  );
}

/**
 * A focus-ring "signature": the box-shadow + outline a focus-visible ring paints.
 * The `interactiveBase` fragment renders the ring as a `ring-2` (a box-shadow)
 * with a `ring-offset`; some primitives also draw an `outline`. Capturing both
 * makes the assertion robust to which mechanism a given primitive uses.
 */
async function focusSignature(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const s = getComputedStyle(el as Element);
    return `${s.boxShadow}|${s.outlineStyle}|${s.outlineWidth}|${s.outlineColor}`;
  });
}

test.describe("#351 interaction-state runtime smoke on the showcase (backend-free)", () => {
  test.beforeEach(async ({ page }) => {
    // /primitives renders every primitive across its states; the Button section's
    // "Live sample" control is the representative enabled control under test.
    await page.goto("/primitives");
    await expect(
      page.getByRole("button", { name: "Click me", exact: true }),
    ).toBeVisible();
  });

  test("Button: cursor pointer enabled, not-allowed disabled", async ({
    page,
  }) => {
    const button = page.getByRole("button", { name: "Click me", exact: true });
    await expect(button).toBeEnabled();

    // Enabled → pointer (layer-1 base-reset restores the v4-Preflight-dropped
    // `button { cursor: pointer }`).
    expect(await cssProp(button, "cursor")).toBe("pointer");

    // Disabled → not-allowed. Flip the REAL rendered button's `disabled`
    // attribute (the same state an app sets while submitting) and read the
    // computed cursor: this verifies the global stylesheet's
    // `:disabled { cursor: not-allowed }` rule resolves against a live element —
    // exercising the shipped CSS contract, not patching showcase source.
    await button.evaluate((el) =>
      (el as HTMLButtonElement).setAttribute("disabled", ""),
    );
    expect(await cssProp(button, "cursor")).toBe("not-allowed");
  });

  test("Button: measurable hover background delta", async ({ page }) => {
    const button = page.getByRole("button", { name: "Click me", exact: true });
    // Park the pointer elsewhere first so the control starts un-hovered.
    await page.mouse.move(0, 0);
    const before = await cssProp(button, "background-color");
    await button.hover();
    // `default` variant: `hover:bg-primary/90` — the fill must shift on hover.
    await expect
      .poll(async () => cssProp(button, "background-color"))
      .not.toBe(before);
  });

  test("Button: on-primary CTA stays distinct from its surface in both themes", async ({
    page,
  }) => {
    const surface = page.getByTestId("button-on-primary-surface-default");
    const button = page.getByTestId("button-on-primary-default");

    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((nextTheme) => {
        document.documentElement.classList.toggle("dark", nextTheme === "dark");
      }, theme);
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => resolve(null))),
      );

      const surfaceBackground = await cssProp(surface, "background-color");
      const buttonBackground = await cssProp(button, "background-color");
      const buttonForeground = await cssProp(button, "color");
      // The canvas paints the on-header chip with NO border (#2180): the fill
      // and the raised shadow are the whole edge, so no contrasting ring may
      // ever appear between the chip and its surface.
      const buttonBorderWidth = await cssProp(button, "border-top-width");

      expect(buttonBackground).not.toBe(surfaceBackground);
      expect(buttonForeground).toBe(surfaceBackground);
      expect(buttonBorderWidth).toBe("0px");
      expect(await cssProp(button, "box-shadow")).not.toBe("none");
    }
  });

  test("keyboard focus paints a visible focus-visible ring", async ({
    page,
  }) => {
    // The section back-link ("← Showcase home") is the real `Link` primitive and
    // the first focusable control on the page, so a single `Tab` from the body
    // reaches it. Drive REAL keyboard focus: `:focus-visible` (the ring trigger)
    // only matches keyboard focus, never `.focus()`.
    const backLink = page.getByRole("link", { name: /Showcase home/ });
    const unfocused = await focusSignature(backLink);

    await page.keyboard.press("Tab");
    const focused = await backLink.evaluate(
      (el) => el === document.activeElement,
    );
    expect(focused).toBe(true);

    // The focus-visible ring (box-shadow ring and/or outline) must differ from the
    // un-focused signature — a visible keyboard-focus affordance.
    const focusedSig = await focusSignature(backLink);
    expect(focusedSig).not.toBe(unfocused);
  });

  test("NativeSelect: keyboard arrows change the real native value", async ({
    page,
  }) => {
    const select = page.getByRole("combobox", { name: "Роль" }).first();
    await expect(select).toHaveJSProperty("tagName", "SELECT");
    await select.focus();
    await page.keyboard.press("ArrowDown");
    await expect(select).toHaveValue("Эксперт");
  });

  test("NativeSelect: hover and active provide measurable token-state deltas", async ({
    page,
  }) => {
    const select = page.getByRole("combobox", { name: "Роль" }).first();
    await page.mouse.move(0, 0);
    const restingBorder = await cssProp(select, "border-color");

    await select.hover();
    await expect
      .poll(async () => cssProp(select, "border-color"))
      .not.toBe(restingBorder);
    const hoverBorder = await cssProp(select, "border-color");

    const box = await select.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await expect
      .poll(async () => cssProp(select, "border-color"))
      .not.toBe(hoverBorder);
    await page.mouse.up();
  });

  test("NativeSelect: the mobile-width surface keeps native selection semantics", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const section = page.locator("section").filter({
      has: page.getByRole("heading", { name: "NativeSelect", exact: true }),
    });
    const light = section.locator(".light");
    const select = light
      .getByText("empty", { exact: true })
      .locator("..")
      .getByRole("combobox", { name: "Роль", exact: true });
    await expect(section).toHaveCount(1);
    await expect(light).toHaveCount(1);
    await expect(select).toHaveCount(1);
    // The invalid specimen is set by a client effect; SSR visibility alone lets
    // selection race the form's empty-value initialization (#3051).
    await expect(light.locator('select[aria-invalid="true"]')).toHaveCount(1);
    await expect(select).toHaveJSProperty("tagName", "SELECT");
    await select.selectOption("Партнёр");
    await expect(select).toHaveValue("Партнёр");
    await expect(select).toHaveAttribute("data-filled", "true");
  });
});

/**
 * 018 EARS-2 — the doctor content card states, driven on the /blocks specimen at
 * the layout breakpoint (the framed card): hover presses the offset shadow, real
 * keyboard focus paints the focus shadow, a gate card stays one link to the
 * caller's route, and a «скоро» card is no link and takes no hover.
 */
test.describe("018 EARS-2: doctor content card states", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.goto("/blocks");
    await expect(page.getByTestId("feed-content-card-states")).toBeVisible();
  });

  const card = (page: Page, title: RegExp) =>
    page
      .getByTestId("feed-content-card-states")
      .locator('[data-feed-card="content"]')
      .filter({ hasText: title });

  test("018 EARS-2: hover presses the normal card's offset shadow", async ({
    page,
  }) => {
    const normal = card(page, /Открыть урок →/).first();
    await normal.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    const before = await cssProp(normal, "box-shadow");
    await normal.hover();
    await expect
      .poll(async () => cssProp(normal, "box-shadow"))
      .not.toBe(before);
  });

  test("018 EARS-2: real keyboard focus paints the card's focus shadow", async ({
    page,
  }) => {
    const normal = card(page, /Открыть урок →/).first();
    const unfocused = await focusSignature(normal);
    // Click the case label just above the card (not focusable — it only sets
    // the sequential-focus starting point), then Tab onto the card for real
    // `:focus-visible` (never programmatic `.focus()`).
    await page.getByText("content · normal (hover · focus)").click();
    await page.keyboard.press("Tab");
    expect(await normal.evaluate((el) => el === document.activeElement)).toBe(
      true,
    );
    expect(await focusSignature(normal)).not.toBe(unfocused);
  });

  test("018 EARS-2: a gate card is one link to the caller's route; a «скоро» card is no link and takes no hover", async ({
    page,
  }) => {
    const gate = card(page, /нужна регистрация/);
    await expect(gate).toHaveAttribute(
      "href",
      "#register?return=lesson-prp-knee",
    );
    await expect(gate.getByRole("link")).toHaveCount(0);

    const soon = card(page, /Скоро/);
    await expect(soon).toHaveCount(1);
    expect(await soon.evaluate((el) => el.tagName)).toBe("DIV");
    await expect(soon.getByRole("link")).toHaveCount(0);
    await soon.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    const before = await cssProp(soon, "transform");
    await soon.hover();
    // The «скоро» card carries no transition: a hover style would land on the
    // next frame.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => r(null))),
    );
    expect(await cssProp(soon, "transform")).toBe(before);
  });

  test("018 EARS-2: the counter shows in the card footer and is hidden on a «скоро» card", async ({
    page,
  }) => {
    const normal = card(page, /Открыть урок →/).first();
    await expect(normal.locator("[data-feed-card-counter]")).toHaveText(
      "Уже записались 37 ортопедов",
    );
    await expect(
      card(page, /Скоро/).locator("[data-feed-card-counter]"),
    ).toHaveCount(0);
  });

  test("018 EARS-2: a started card draws its progress bar at the given value", async ({
    page,
  }) => {
    const started = card(page, /Вы прошли 40%/);
    const fill = started.locator("[data-feed-card-progress] > div");
    const ratio = await fill.evaluate((el) => {
      const track = (el.parentElement as HTMLElement).clientWidth;
      return el.getBoundingClientRect().width / track;
    });
    expect(ratio).toBeCloseTo(0.4, 1);
  });

  test("018 EARS-5: a featured card renders the canvas large size — a 200px metric column and a 24px title — beside a normal 144px column", async ({
    page,
  }) => {
    const geometry = (title: RegExp) =>
      card(page, title)
        .first()
        .evaluate((el) => ({
          column: (el.firstElementChild as HTMLElement).getBoundingClientRect()
            .width,
          title: getComputedStyle(
            el.querySelector("[data-feed-card-title]") as HTMLElement,
          ).fontSize,
        }));
    const featured = await geometry(/Открыть школу →/);
    expect(featured.column).toBe(200);
    expect(featured.title).toBe("24px");
    const normal = await geometry(/Открыть урок →/);
    expect(normal.column).toBe(144);
    expect(normal.title).toBe("20px");
  });
});

test("014 EARS-10: EventList is rendered as a controlled, fetch-free showcase block", async ({
  page,
}) => {
  await page.goto("/blocks");

  const specimen = page.getByTestId("event-list-showcase");
  await expect(specimen).toBeVisible();
  await expect(
    specimen.getByRole("tab", { name: "Schedule · 2" }),
  ).toHaveAttribute("aria-selected", "true");

  const apiRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      ["fetch", "xhr"].includes(request.resourceType()) &&
      url.pathname.startsWith("/v1/")
    ) {
      apiRequests.push(request.url());
    }
  });
  await specimen.getByRole("tab", { name: "Recording archive · 1" }).click();
  await expect(
    specimen.getByRole("tab", { name: "Recording archive · 1" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    specimen.getByRole("link", { name: "Watch recording ↗" }),
  ).toHaveAttribute("href", "/webinars/clinical-cases");
  expect(apiRequests).toEqual([]);
});
