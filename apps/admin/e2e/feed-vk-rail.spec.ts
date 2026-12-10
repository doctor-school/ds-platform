import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  removeVkSources,
  seedVkEntries,
  seedVkSource,
  type SeededVkSource,
} from "./support/feed-vk";

/**
 * 048 V-34 / V-36 (#4007, EARS-48…EARS-50, EARS-52) — the VK post card and the
 * VK Видео card in the Academy home rail on the REAL Academy storefront →
 * NestJS → Postgres path: a visitor sees the entries of a switched-on VK
 * source among the own materials, newest first — the post with its
 * referenced preview, «BBM Academy · VK», the chip «VK» and «VK ↗»; the video
 * with its cover, the play mark and the duration, «BBM Academy · VK Видео»,
 * the chip «VK▶» and «VK Видео ↗»; without a preview, the no-image layout with
 * «VK» or «VK Видео»; a preview that fails to load falls back to that layout —
 * each card one link to its `vk.com` permalink in a new tab with
 * `rel="noopener noreferrer"`, nothing playing inside the Academy. A removed,
 * a hidden and a switched-off source's entry are absent; the source is
 * failing with «VK недоступен» and the rail still shows its cards with no
 * error state (the feed read never calls VK, EARS-50). axe finds nothing on
 * the home carrying both VK cards (EARS-52), light and dark, desktop and
 * phone.
 *
 * The stand's API has no VK connector configured, so no Callback, reconcile
 * or VK call ever runs: the entries are stored as the connector stores them
 * (`support/feed-vk.ts`); the event → entry mapping is proven against the VK
 * double by the API e2e (V-25…V-30). A VK preview is referenced on VK's
 * servers, never copied: the visitor's browser context answers those
 * addresses with a small image (or a failure for the broken one), so no
 * request leaves the job.
 *
 * Runs in the `admin-e2e` job's flows tier (`playwright.flows.config.ts`)
 * against the job's Academy storefront `E2E_PORTAL_URL` and database
 * `DATABASE_URL`.
 */
const PORTAL = process.env.E2E_PORTAL_URL;
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };
const RAIL_NAME =
  "Новости, блог и видео: листайте влево и вправо, стрелки клавиатуры — по одной карточке";
const NEXT = "Дальше, к более ранним материалам";
const VK_NEW_TAB = ", откроется в новой вкладке на площадке VK";
const VIDEO_NEW_TAB = ", откроется в новой вкладке на площадке VK Видео";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A 1×1 PNG: what VK's image servers answer inside this job. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const RUN = Date.now().toString(36);
const ON = `vk.rail.${RUN}`;
const OFF = `vk.railoff.${RUN}`;
const PREVIEW = `https://sun9-1.userapi.com/impg/e2e-4007-${RUN}-post.jpg`;
const COVER = `https://sun9-2.userapi.com/impg/e2e-4007-${RUN}-cover.jpg`;
const BROKEN = `https://sun9-3.userapi.com/impg/e2e-4007-${RUN}-gone.jpg`;

const minutesAgo = (m: number) =>
  new Date(Date.now() - m * 60_000).toISOString();

const ENTRIES = {
  post: {
    kind: "post",
    objectId: 501,
    text: "Открыт набор на курс по PRP-терапии",
  },
  video: {
    kind: "video",
    objectId: 456239017,
    text: "PRP при гонартрозе — запись эфира",
  },
  bare: { kind: "post", objectId: 504, text: "Пост без превью" },
  bareVideo: {
    kind: "video",
    objectId: 456239018,
    text: "Видео без обложки",
  },
  broken: {
    kind: "post",
    objectId: 505,
    text: "Пост, превью которого не загрузилось",
  },
  removed: { kind: "post", objectId: 506, text: "Пост, удалённый со стены" },
  hidden: {
    kind: "video",
    objectId: 456239019,
    text: "Видео, скрытое администратором",
  },
} as const;
const OFF_POST = {
  kind: "post",
  objectId: 601,
  text: "Пост выключенного сообщества",
} as const;

let on: SeededVkSource;
let off: SeededVkSource;

test.beforeAll(async () => {
  if (!PORTAL)
    throw new Error("E2E_PORTAL_URL must name the Academy storefront");
  await removeVkSources([ON, OFF]);
  // The connector's last check found VK unreachable (EARS-44): the stored
  // cards stay on the rail (EARS-50).
  on = await seedVkSource(ON, { reason: "VK недоступен" });
  await seedVkEntries(on, [
    { ...ENTRIES.post, at: minutesAgo(1), imageUrl: PREVIEW },
    {
      ...ENTRIES.video,
      at: minutesAgo(2),
      imageUrl: COVER,
      durationSeconds: 754,
    },
    { ...ENTRIES.bare, at: minutesAgo(3) },
    { ...ENTRIES.bareVideo, at: minutesAgo(4), durationSeconds: 3725 },
    { ...ENTRIES.broken, at: minutesAgo(5), imageUrl: BROKEN },
    { ...ENTRIES.removed, at: minutesAgo(6), removed: true },
    { ...ENTRIES.hidden, at: minutesAgo(7), hidden: true },
  ]);
  off = await seedVkSource(OFF, { reason: null, enabled: false });
  await seedVkEntries(off, [{ ...OFF_POST, at: minutesAgo(1) }]);
});

test.afterAll(async () => {
  await removeVkSources([ON, OFF]);
});

/** VK's image servers, answered inside the job; the broken preview fails. */
async function vkImages(context: BrowserContext): Promise<void> {
  await context.route(/^https:\/\/sun9-\d\.userapi\.com\//u, (route) =>
    route.request().url() === BROKEN
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "image/png", body: PIXEL }),
  );
}

function href(source: SeededVkSource, kind: "post" | "video", id: number) {
  return kind === "post"
    ? `https://vk.com/wall-${source.groupId}_${id}`
    : `https://vk.com/video-${source.groupId}_${id}`;
}

function card(
  rail: Locator,
  source: SeededVkSource,
  entry: { kind: "post" | "video"; objectId: number },
): Locator {
  return rail.locator(`a[href="${href(source, entry.kind, entry.objectId)}"]`);
}

/**
 * Open the home and move the rail with End until the oldest visible card of
 * the source is loaded (or the rail has nothing older) — 048 EARS-14.
 */
async function openRail(page: Page): Promise<Locator> {
  await vkImages(page.context());
  expect((await page.goto(`${PORTAL}/`))?.status()).toBe(200);
  const rail = page.getByRole("region", { name: RAIL_NAME });
  await expect(rail.locator("[data-slot] > a").first()).toBeVisible();
  const oldest = card(rail, on, ENTRIES.broken);
  const next = page.getByRole("button", { name: NEXT });
  for (let step = 0; step < 40 && !(await oldest.count()); step += 1) {
    if (await next.isDisabled()) break;
    const before = await rail.locator("[data-slot] > a").count();
    await rail.focus();
    await page.keyboard.press("End");
    await expect
      .poll(
        async () =>
          (await rail.locator("[data-slot] > a").count()) > before ||
          (await next.isDisabled()),
        { timeout: 20_000 },
      )
      .toBe(true);
  }
  await expect(card(rail, on, ENTRIES.post)).toHaveCount(1);
  return rail;
}

async function imageLoaded(img: Locator): Promise<boolean> {
  return img.evaluate(
    (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
  );
}

async function expectRail(page: Page, rail: Locator): Promise<void> {
  // Newest first: the five entries in the feed, in their publication order.
  const hrefs = await rail
    .locator(
      `a[href^="https://vk.com/wall-${on.groupId}_"], a[href^="https://vk.com/video-${on.groupId}_"]`,
    )
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(hrefs).toEqual(
    [
      ENTRIES.post,
      ENTRIES.video,
      ENTRIES.bare,
      ENTRIES.bareVideo,
      ENTRIES.broken,
    ].map((e) => href(on, e.kind, e.objectId)),
  );
  // Among the own materials: the same rail, one link per card.
  await expect(rail.locator("[data-slot] > a").first()).toBeVisible();

  // EARS-49 — the VK post with its referenced preview.
  const post = card(rail, on, ENTRIES.post);
  await expect(post).toContainText(ENTRIES.post.text);
  await expect(post).toContainText("BBM Academy · VK");
  await expect(post.getByRole("img", { name: "VK", exact: true })).toHaveText(
    "VK",
  );
  await expect(post.locator("[data-feed-card-external]")).toHaveText(
    `VK ↗︎${VK_NEW_TAB}`,
  );
  await expect(post).toHaveAttribute("target", "_blank");
  await expect(post).toHaveAttribute("rel", "noopener noreferrer");
  const preview = post.locator(`img[src="${PREVIEW}"]`);
  await expect(preview).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect.poll(() => imageLoaded(preview)).toBe(true);
  await expect(post.locator('[data-feed-card-media="none"]')).toHaveCount(0);
  await expect(post.locator("[data-feed-card-play]")).toHaveCount(0);

  // EARS-49 — the VK Видео card: cover, play mark, duration, no kind badge.
  const video = card(rail, on, ENTRIES.video);
  await expect(video).toContainText(ENTRIES.video.text);
  await expect(video).toContainText("BBM Academy · VK Видео");
  await expect(
    video.getByRole("img", { name: "VK Видео", exact: true }),
  ).toHaveText("VK▶︎");
  await expect(video.locator("[data-feed-card-external]")).toHaveText(
    `VK Видео ↗︎${VIDEO_NEW_TAB}`,
  );
  await expect(video).toHaveAttribute("target", "_blank");
  await expect(video).toHaveAttribute("rel", "noopener noreferrer");
  await expect(video.locator(`img[src="${COVER}"]`)).toHaveCount(1);
  await expect(video.locator("[data-feed-card-play]")).toHaveText("▶︎");
  await expect(video.locator("[data-feed-card-duration]")).toHaveText("12:34");

  // No preview: the no-image layouts with «VK» and «VK Видео».
  const bare = card(rail, on, ENTRIES.bare);
  await expect(bare.locator('[data-feed-card-media="none"]')).toHaveText("VK");
  await expect(bare.locator("img[src^='https://sun9-']")).toHaveCount(0);
  const bareVideo = card(rail, on, ENTRIES.bareVideo);
  await expect(bareVideo.locator('[data-feed-card-media="none"]')).toHaveText(
    "VK Видео",
  );
  await expect(bareVideo.locator("[data-feed-card-play]")).toHaveCount(0);

  // A referenced preview that fails to load: the no-image layout.
  const broken = card(rail, on, ENTRIES.broken);
  await expect(broken.locator('[data-feed-card-media="none"]')).toHaveText(
    "VK",
  );
  await expect(broken.locator(`img[src="${BROKEN}"]`)).toHaveCount(0);

  // Nothing plays inside the Academy.
  await expect(rail.locator("video, audio, iframe")).toHaveCount(0);

  // A removed, a hidden and a switched-off source's entry are absent.
  await expect(card(rail, on, ENTRIES.removed)).toHaveCount(0);
  await expect(card(rail, on, ENTRIES.hidden)).toHaveCount(0);
  await expect(rail.locator(`a[href*="-${off.groupId}_"]`)).toHaveCount(0);
  await expect(rail).not.toContainText(OFF_POST.text);

  // The source is failing (VK unreachable): no error state in the rail.
  await expect(page.getByText("Не удалось загрузить новости.")).toHaveCount(0);
}

async function setPalette(page: Page, palette: "light" | "dark") {
  await page.emulateMedia({ colorScheme: palette });
  await page.evaluate((mode) => {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, palette);
  // axe must read the settled palette, not a mid-fade mix (#4260); a looping
  // animation never finishes, so only finite ones are waited out.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== "running" ||
          a.effect?.getTiming().iterations === Infinity,
      ),
  );
}

test.describe("048 EARS-48 / EARS-49 / EARS-50 / EARS-52 — VK cards in the Academy rail", () => {
  for (const [width, size] of [
    ["desktop", WIDE],
    ["mobile", NARROW],
  ] as const) {
    test(`048 EARS-48: a visitor sees the VK post and VK Видео cards in the rail, each a new-tab link to vk.com; removed, hidden and switched-off entries are absent and a failing source shows no error (${width})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const rail = await openRail(page);
      await expectRail(page, rail);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    });
  }

  for (const [width, size] of [
    ["desktop", WIDE],
    ["mobile", NARROW],
  ] as const) {
    test(`048 EARS-52: the Academy home carrying a VK post card and a VK Видео card has no axe violation, light and dark (${width})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const rail = await openRail(page);
      await expect(card(rail, on, ENTRIES.video)).toHaveCount(1);
      for (const palette of ["light", "dark"] as const) {
        await setPalette(page, palette);
        const results = await new AxeBuilder({ page })
          .withTags(WCAG_TAGS)
          // The two leaf exclusions every full-page Academy scan carries
          // (`feed-telegram-rail.spec.ts`): #2189 — the shared shell's BBM
          // topbar keeps the owner-accepted canvas contrast; #2180 — the
          // storefront footer's giant wordmark is aria-hidden decoration.
          .exclude('[data-testid="shell-topbar"]')
          .exclude('[data-testid="footer-giant"]')
          .analyze();
        expect(
          results.violations.map((violation) => ({
            id: violation.id,
            nodes: violation.nodes.flatMap((node) => node.target),
          })),
          `axe violations on the Academy home (${width}, ${palette})`,
        ).toEqual([]);
      }
    });
  }

  test("048 EARS-49: each VK card is one keyboard-reachable link that opens vk.com in a new tab and leaves the Academy page as it was", async ({
    page,
    context,
  }) => {
    await page.setViewportSize(WIDE);
    const rail = await openRail(page);
    // The original opens in a new tab; vk.com itself is never fetched here.
    await context.route("https://vk.com/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>vk.com</title>",
      }),
    );
    for (const entry of [ENTRIES.post, ENTRIES.video]) {
      const link = card(rail, on, entry);
      await expect(link.locator("a, button")).toHaveCount(0);
      await link.focus();
      await expect(link).toBeFocused();
      const [tab] = await Promise.all([
        context.waitForEvent("page"),
        page.keyboard.press("Enter"),
      ]);
      await tab.waitForLoadState("domcontentloaded");
      expect(tab.url()).toBe(href(on, entry.kind, entry.objectId));
      expect(page.url()).toBe(`${PORTAL}/`);
      await tab.close();
    }
  });
});
