import { expectPlayerPageUrl, openPlayerPage } from "../lib/page-ready.js";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { Given, Then, When } from "./support/fixtures.js";

/**
 * 031 — the expert-page journey (EARS-1…EARS-5, EARS-16; register row A8;
 * Issue #4827) on the real stack.
 *
 * The data is the golden seed of the slot, never fixture rows of this file
 * (realistic volumes, #4172): `golden-expert-published` speaks at broadcasts of
 * both audiences. The scenario's figures («two past Academy broadcasts and one
 * for doctors») illustrate the classes the journey needs; the Given reads the
 * expert's own public broadcasts, requires each class to be present and keeps
 * the three it walks. A failed read is a failed precondition, never a skip.
 */

const EXPERT_SLUG = "golden-expert-published";

interface PastBroadcast {
  slug: string;
  title: string;
  startsAt: string;
  audience: "doctors" | "experts";
  /** `primaryKind` is the cut a player would load; `null` — nothing to play. */
  recording: { primaryKind: string | null } | null;
}

interface Walk {
  expertName: string;
  /** The Academy broadcast whose event page the guest starts on. */
  opened: PastBroadcast;
  /** The other Academy broadcast, one with a recording. */
  other: PastBroadcast;
  /** The broadcast for doctors. */
  forDoctors: PastBroadcast;
}

const walks = new WeakMap<object, Walk>();

function walkOf(world: object): Walk {
  const walk = walks.get(world);
  if (!walk) throw new Error("The 031 Given did not read the expert.");
  return walk;
}

async function readJson<T>(
  request: APIRequestContext,
  path: string,
): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const pastGroup = (page: Page) =>
  page.locator('[data-expert-broadcasts="past"]');

/** The past card whose title is `title`. */
const pastCard = (page: Page, title: string) =>
  pastGroup(page)
    .locator("li")
    .filter({ has: page.locator("h3", { hasText: title }) });

Given(
  "a published expert who took part in two past Academy broadcasts and one past broadcast for doctors",
  async ({ request, world, host }) => {
    expect(host.id).toBe("academy");
    const expert = await readJson<{ name: string }>(
      request,
      `/v1/public/experts/${EXPERT_SLUG}`,
    );
    const { past } = await readJson<{ past: { data: PastBroadcast[] } }>(
      request,
      `/v1/public/experts/${EXPERT_SLUG}/broadcasts`,
    );
    const academy = past.data.filter((item) => item.audience === "experts");
    const opened = academy[0];
    const other = academy
      .slice(1)
      .find((item) => item.recording?.primaryKind != null);
    const forDoctors = past.data.find((item) => item.audience === "doctors");
    expect(opened, "a past Academy broadcast").toBeDefined();
    expect(
      other,
      "another past Academy broadcast with a recording",
    ).toBeDefined();
    expect(forDoctors, "a past broadcast for doctors").toBeDefined();
    walks.set(world, {
      expertName: expert.name,
      opened: opened!,
      other: other!,
      forDoctors: forDoctors!,
    });
  },
);

Given(
  "a guest has opened the Academy event page of one of them",
  async ({ page, world }) => {
    const { opened } = walkOf(world);
    await page.context().clearCookies();
    const answer = await openPlayerPage(page, `/webinars/${opened.slug}`);
    expect(answer?.status()).toBe(200);
  },
);

When("the guest presses the speaker's name", async ({ page, world }) => {
  await page
    .getByTestId("event-speaker-card")
    .getByRole("link", { name: walkOf(world).expertName })
    .click();
});

Then(
  "the expert page opens showing {string} with all three broadcasts, the most recent first",
  async ({ page, world }, heading: string) => {
    const walk = walkOf(world);
    await expect(page).toHaveURL(
      (url) => url.pathname === `/experts/${EXPERT_SLUG}`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: walk.expertName }),
    ).toBeVisible();
    await expect(
      pastGroup(page).getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    const shown = await pastGroup(page).locator("li h3").allTextContents();
    const three = [walk.opened, walk.other, walk.forDoctors];
    for (const item of three) {
      expect(shown, `«${item.title}» among the past`).toContain(item.title);
    }
    const byRecency = [...three]
      .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
      .map((item) => item.title);
    const byPlace = [...three]
      .sort((a, b) => shown.indexOf(a.title) - shown.indexOf(b.title))
      .map((item) => item.title);
    expect(byPlace, "the most recent first").toEqual(byRecency);
  },
);

Then(
  "only the broadcast for doctors is marked «Для врачей»",
  async ({ page, world }) => {
    const walk = walkOf(world);
    await expect(pastCard(page, walk.forDoctors.title)).toContainText(
      "Для врачей",
    );
    for (const item of [walk.opened, walk.other]) {
      await expect(pastCard(page, item.title)).not.toContainText("Для врачей");
    }
  },
);

When("the guest opens the other Academy broadcast", async ({ page, world }) => {
  const { other } = walkOf(world);
  await pastCard(page, other.title)
    .getByRole("link", { name: other.title })
    .click();
});

Then(
  "its event page opens on the Academy showing {string}",
  async ({ page, world }, label: string) => {
    const { other } = walkOf(world);
    await expectPlayerPageUrl(
      page,
      (url) =>
        url.origin === new URL(world.hostBaseUrl).origin &&
        url.pathname === `/webinars/${other.slug}`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: other.title }),
    ).toBeVisible();
    await expect(page.getByText(label).first()).toBeVisible();
  },
);
