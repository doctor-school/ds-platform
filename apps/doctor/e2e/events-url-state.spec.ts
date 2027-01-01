import { type Page, expect, test } from "@playwright/test";

/**
 * 019 EARS-8 (#1523) — the URL is the single source of the screen.
 *
 * EARS-8 promises three things at once: a shared link reproduces the screen for
 * another reader, every control carries the whole state forward, and no feed
 * state lives only in client memory. This tier proves exactly those, and only
 * those — the browser BACK button, the shared-link entry route and the return
 * from feature 021 are #1516's, not this Issue's.
 *
 * Every assertion is on structure (the `#day-<YYYY-MM-DD>` sections, the cards,
 * link hrefs), never on copy: the defect being guarded is a screen-local state
 * store, which copy cannot reveal.
 *
 * The upstream is the fixed stand-in `e2e/support/doctor-events-api.mjs`; it
 * honours the `format` facet, so a facet that reached the SERVER is
 * distinguishable from one applied in the browser.
 */
const FULL_STATE =
  "/events?day=2026-09-04&tense=upcoming&from=2026-09-01&to=2026-09-29&format=online&specialty=all&nmo=false&q=%D1%81%D0%B5%D1%80%D0%B4%D1%86%D0%B5";

test("019 EARS-8.19: the facet in the URL reaches the read rather than the browser", async ({
  page,
}) => {
  // Every fixture card is `online`; asking for a format none of them has
  // must empty the feed. If the facet were applied client-side over a full
  // response, the day sections would still be in the DOM.
  await page.goto(
    "/events?from=2026-09-01&to=2026-09-29&format=offline&specialty=all",
  );
  await expect(page.getByTestId("events-feed-empty")).toHaveCount(1);
  await expect(page.locator('section[id^="day-"]')).toHaveCount(0);

  await page.goto(
    "/events?from=2026-09-01&to=2026-09-29&format=online&specialty=all",
  );
  await expect(page.locator('section[id^="day-"]')).toHaveCount(3);
});

test("019 EARS-8.20: the forward control carries the whole state and drops nothing", async ({
  page,
}) => {
  // No `to` — the extent is the default step. Both formats match all fourteen
  // fixture events, more than one step, so «показать ещё» is present.
  await page.goto(
    "/events?day=2026-09-02&format=online&format=hybrid&specialty=all&city=msk&nmo=true&q=%D1%81%D0%B5%D1%80%D0%B4%D1%86%D0%B5&sort=relevance&utm_source=mail",
  );

  const href = await page
    .getByTestId("events-feed-show-more")
    .getAttribute("href");
  expect(href).not.toBeNull();
  const params = new URL(href!, "http://127.0.0.1").searchParams;

  // Every understood parameter survives the widening — a control that dropped
  // one would hand the reader a link to a DIFFERENT screen. The default reading
  // («Будущие») is stated by the absence of `tense` (the canonical URL states
  // only what differs from the default).
  expect(params.get("day")).toBe("2026-09-02");
  expect(params.has("tense")).toBe(false);
  expect(params.getAll("format")).toEqual(["online", "hybrid"]);
  expect(params.get("specialty")).toBe("all");
  // No read offers a city, so the value applies nothing (050 EARS-10).
  expect(params.has("city")).toBe(false);
  expect(params.get("nmo")).toBe("true");
  expect(params.get("q")).toBe("сердце");
  // Only the extent moved: «Будущие» steps by a COUNT (019 LD-2, #2908) — the
  // 10 events on screen plus the remaining 4, all of them as 11 or fewer
  // remain — from the served `from`, with no `to`.
  expect(params.get("from")).toBe("2026-09-01");
  expect(params.get("count")).toBe("14");
  expect(params.has("to")).toBe(false);

  // …and it moved THROUGH the codec: the widened link is in field-table order,
  // with `from`/`count` in positions 2-3, not appended after the facets. The same
  // state must always yield the same, comparable URL — including this one, the
  // only link the feature itself writes.
  expect([...params.keys()]).toEqual([
    "day",
    "from",
    "count",
    "format",
    "format",
    "specialty",
    "nmo",
    "q",
  ]);

  // What the shared codec did not understand is dropped, never forwarded — a
  // ranking or campaign parameter cannot ride the feed's own links.
  expect(params.has("sort")).toBe(false);
  expect(params.has("utm_source")).toBe(false);
});

test.describe("050 EARS-23 — the page on the list module", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  const search = (page: Page) =>
    page
      .getByTestId("events-column")
      .getByRole("searchbox", { name: "Поиск по названию" });
  const panel = (page: Page) =>
    page.getByTestId("events-column").getByRole("region", { name: "Фильтры" });

  test("050 EARS-10: one wrong value in a link costs nothing else: no chip, no count, and the rest applies", async ({
    page,
  }) => {
    // An unknown kind is dropped by the kind dictionary, which the stand-in does
    // not serve; that rule is `withKnownKinds` in `@ds/events-storefront`.
    for (const wrong of [
      "format=teleport",
      "kind=Не слаг!",
      "city=Казань",
      "month=2026-99",
      "count=many",
    ]) {
      await page.goto(`/events?${wrong}&format=online&specialty=all&q=сердце`);
      // The format and the text: «Все специальности» is this guest's default.
      await expect(panel(page).getByText("Применено: 2")).toBeVisible();
      await expect(
        panel(page).getByRole("button", {
          name: "Онлайн",
          exact: true,
          pressed: true,
        }),
      ).toBeVisible();
      await expect(search(page)).toHaveValue("сердце");
      await expect(page.locator('section[id^="day-"]').first()).toBeVisible();
    }
    // A specialty the book does not name returns the visitor's default scope.
    await page.goto("/events?specialty=takoy-net&format=online");
    await expect(panel(page).getByText("Применено: 1")).toBeVisible();
    await expect(
      panel(page).getByRole("button", {
        name: "Все специальности",
        pressed: true,
      }),
    ).toBeVisible();
  });

  test("050 EARS-14: a short result is in view beside a panel scrolled to the top of the screen", async ({
    page,
  }) => {
    // The stand-in has no in-person event, so the format empties the feed.
    await page.goto("/events?specialty=all");
    await panel(page).evaluate((el) =>
      window.scrollBy(0, el.getBoundingClientRect().top - 16),
    );
    await panel(page)
      .getByRole("button", { name: "Очно", exact: true })
      .click();
    await expect(page.getByTestId("events-feed-empty")).toBeInViewport({
      ratio: 1,
    });
  });

  test("050 EARS-9, EARS-18: the text applies after a pause or at once on Enter, replaces its history step, and keeps the focus from the first letter", async ({
    page,
  }) => {
    await page.goto("/events?specialty=all");
    await expect(search(page)).toHaveAttribute("maxlength", "160");
    await search(page).click();
    for (const letter of "сердце") {
      await page.keyboard.type(letter, { delay: 60 });
      await expect(search(page)).toBeFocused();
    }
    await expect(page).toHaveURL(/q=/);
    await expect(search(page)).toBeFocused();
    await page.keyboard.type(" и сосуды");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("q") === "сердце и сосуды",
    );
    await expect(search(page)).toBeFocused();
    await panel(page)
      .getByRole("button", { name: "Онлайн", exact: true })
      .click();
    await expect(page).toHaveURL(/format=online/);
    // One step for the facet, none for the text.
    await page.goBack();
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has("format") &&
        url.searchParams.get("q") === "сердце и сосуды",
    );
  });
});

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("019 EARS-8.21: the whole feed renders from the URL alone, with no client state", async ({
    page,
  }) => {
    // The strongest available statement of «no feed state in client memory»:
    // with no client runtime at all, the URL still produces the complete
    // screen. A component-state facet store would render an unfiltered or an
    // empty feed here.
    await page.goto(FULL_STATE);

    await expect(page.getByTestId("events-feed")).toHaveCount(1);
    await expect(page.locator('section[id^="day-"]')).toHaveCount(3);
    await expect(page.locator("#day-2026-09-20")).toHaveCount(1);
  });
});

test("gate row 28: a tense tab keeps the facets and resets the horizon", async ({
  page,
}) => {
  await page.goto(
    "/events?day=2026-09-04&from=2026-09-01&to=2026-09-29&format=online&specialty=all",
  );
  const past = page
    .getByTestId("events-tense-tabs")
    .getByRole("tab", { name: "Прошедшие" });
  await past.click();

  // The horizon is the extent of one tense's reading and means nothing in the
  // other: `from`, `to` and `day` leave, the facets stay, `tense=past` is written.
  await expect(page).toHaveURL(
    /\/events\?tense=past&format=online&specialty=all$/,
  );
  await expect(past).toHaveAttribute("aria-selected", "true");
});
