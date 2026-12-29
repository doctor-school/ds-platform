import AxeBuilder from "@axe-core/playwright";
import { MODEL_FILE } from "@ds/product-model/assets";
import {
  PAGE_COPY,
  PEOPLE,
  PLACES,
  QUESTIONS,
  SCHOOLS,
  STEPS,
  SWITCH_COPY,
} from "@ds/product-model/copy";
import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";

import { MAIN_LANDMARK_RULES } from "../lib/axe-landmarks.js";
import {
  CARD,
  flights,
  framesDrawn,
  framesOver,
  installProbe,
  placeOffsets,
  readStage,
  STAGE,
  type StageReport,
  takeArrivals,
  touch,
} from "../lib/product-model.js";
import { settleClientTurn, waitForClientReady } from "../lib/page-ready.js";
import { robotsOfEdge } from "../lib/robots-of-edge.js";
import { redirectsBesidesSilentCheck } from "../lib/silent-check.js";
import { After, Before, Given, Then, When } from "./support/fixtures.js";

/**
 * 053 — the 3D model page of the Academy (verification V-4…V-10, Issue #5072):
 * the real page with the real model file. The runners have no GPU, so the scene
 * is drawn by the software renderer of the browser and a frame takes long: every
 * step waits for the state of the stage and none for a time.
 */

type PlaceId = keyof typeof PLACES;
type PersonId = keyof typeof PEOPLE;

const PLACE_IDS = Object.keys(PLACES) as PlaceId[];
const PERSON_IDS = Object.keys(PEOPLE) as PersonId[];

/** Loading and unpacking the model, or a flight, with other workers beside. */
const SCENE = { timeout: 90_000 };

interface ModelWorld {
  browser: Browser;
  /** The page the scenario looks at. */
  page: Page;
  documents: Response[];
  requests: string[];
  document: Response | null;
  /** What has to be in place before the page is opened. */
  before: ((page: Page) => Promise<void>)[];
  /** The scenario takes the 3D away, and the page keeps its text. */
  text?: "refused" | "cannot draw" | "no scripts";
  warnings: string[];
  /** Lets the held model file go. */
  release?: () => void;
  scrollY: number;
  /** Each view as it stands, and as it arrived since the view before. */
  report: {
    view: string;
    stage: StageReport;
    arrivals: readonly StageReport[];
  }[];
  gesture?: { offsets: string; scrollY: number }[];
  historyLength: number;
  frames: number;
  silentCheck?: true;
  cardScroll?: { atEnd: number; pageAtEnd: number; pageAfter: number };
}

const worlds = new WeakMap<object, ModelWorld>();

function modelOf(world: object): ModelWorld {
  const model = worlds.get(world);
  if (!model) throw new Error("053: no step of the scenario set the page up.");
  return model;
}

/**
 * The browser of these scenarios puts its page together through the same
 * software renderer that draws the scene, as a visitor's browser does on the
 * graphics card. As the runners start it, it reads every frame of the canvas
 * back instead: the page stands still for a whole frame, a quarter of a second,
 * and each click and each reading of a step waits for one.
 */
const RENDERER = "--use-angle=swiftshader";

Before({ tags: "@feature:053" }, async ({ playwright, world, $testInfo }) => {
  $testInfo.setTimeout(300_000);
  const browser = await playwright.chromium.launch({ args: [RENDERER] });
  worlds.set(world, {
    browser,
    page: await newPage(browser),
    documents: [],
    requests: [],
    warnings: [],
    document: null,
    before: [],
    scrollY: 0,
    report: [],
    historyLength: 0,
    frames: 0,
  });
});

// The model leans after the pointer, and a gesture is told by where the names go.
// Without motion the lean is none, so they stay to a pixel or were moved.
Before({ tags: "@feature:053 and @EARS-8" }, ({ world }) => {
  modelOf(world).before.push((page) =>
    page.emulateMedia({ reducedMotion: "reduce" }),
  );
});

After({ tags: "@feature:053" }, async ({ world }) => {
  await worlds.get(world)?.browser.close();
});

/** Playwright gives the context the settings of the project under `options`. */
const newPage = async (browser: Browser, options?: BrowserContextOptions) =>
  (await browser.newContext(options)).newPage();

const stage = (page: Page) => page.locator(STAGE);
const card = (page: Page) => page.locator(CARD);
const cardButton = (page: Page, name: string) =>
  card(page).getByRole("button", { name, exact: true });
const placeName = (page: Page, place: PlaceId) =>
  page.locator(`[data-place="${place}"]`);
const switcher = (page: Page) =>
  page.getByRole("group", { name: PAGE_COPY.switchLabel });
const choice = (page: Page, name: string) =>
  switcher(page).getByRole("button", { name, exact: true });
const scrollOf = (page: Page) => page.evaluate(() => window.scrollY);

function placeCalled(name: string): PlaceId {
  const id = PLACE_IDS.find((place) => PLACES[place].name === name);
  if (!id) throw new Error(`053 has no place "${name}".`);
  return id;
}

/** The model is on the stage, and its camera has arrived. */
async function expectModel(page: Page): Promise<void> {
  await expect(stage(page)).toHaveAttribute("data-state", "model", SCENE);
  await expectSettled(page);
}

async function expectSettled(page: Page): Promise<void> {
  await expect(stage(page)).toHaveAttribute("data-settled", "true", SCENE);
}

async function expectWhole(page: Page): Promise<void> {
  await expect(stage(page)).toHaveAttribute("data-view", "whole");
  await expect(card(page)).toHaveCount(0);
  await expect(choice(page, SWITCH_COPY.whole)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectSettled(page);
}

async function expectStep(page: Page, step: number): Promise<void> {
  const copy = STEPS[step - 1]!;
  await expect(card(page).getByRole("heading")).toHaveText(copy.title);
  await expect(card(page).getByText(copy.part, { exact: true })).toBeVisible();
  await expect(card(page).getByText(copy.text, { exact: true })).toBeVisible();
  await expect(card(page).getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    String(step),
  );
  await expectSettled(page);
}

async function expectPerson(page: Page, person: PersonId): Promise<void> {
  await expect(card(page).locator('[aria-pressed="true"]')).toHaveText(
    PEOPLE[person].name,
  );
  const answers = card(page).locator("dl > div");
  await expect(answers).toHaveCount(QUESTIONS.length);
  for (const [index, question] of QUESTIONS.entries()) {
    await expect(answers.nth(index).locator("dt")).toHaveText(question);
    await expect(answers.nth(index).locator("dd")).toHaveText(
      PEOPLE[person].answers[index]!,
    );
  }
  await expectSettled(page);
}

async function expectPlace(page: Page, place: PlaceId): Promise<void> {
  await expect(card(page).getByRole("heading")).toHaveText(PLACES[place].name);
  await expect(
    card(page).getByText(PLACES[place].text, { exact: true }),
  ).toBeVisible();
  await expect(cardButton(page, "Вся картина")).toBeVisible();
  await expectSettled(page);
}

async function open(world: object, address: string): Promise<void> {
  const model = modelOf(world);
  const { page } = model;
  // Every navigation of the scenario is a guest's first visit.
  await page.context().clearCookies();
  await installProbe(page);
  for (const prepare of model.before) await prepare(page);
  page.on("request", (request) => model.requests.push(request.url()));
  page.on("response", (response) => {
    const request = response.request();
    if (
      request.resourceType() === "document" &&
      request.frame() === page.mainFrame()
    )
      model.documents.push(response);
  });
  page.on("console", (message) => {
    if (message.type() === "warning") model.warnings.push(message.text());
  });
  model.document = await page.goto(address, { waitUntil: "load" });
  expect(model.document?.status()).toBe(200);
  // No sign-in screen on the way: only the silent check may redirect (EARS-1).
  expect(redirectsBesidesSilentCheck(model.document)).toEqual([]);
  model.historyLength = await page.evaluate(() => window.history.length);
}

async function openPage(world: object, address: string): Promise<void> {
  await open(world, address);
  const model = modelOf(world);
  if (!model.text) await expectModel(model.page);
}

// ── The page ─────────────────────────────────────────────────────────────────

Given(
  /^(?:a|that) guest opens "(\/model[^"]*)"(?: in a fresh browser)?$/,
  async ({ world }, address: string) => {
    await openPage(world, address);
  },
);

When(
  /^a search engine opens "(\/model)"$/,
  async ({ world }, address: string) => {
    // A crawler reads what the server sends.
    await reopenAs(world, { javaScriptEnabled: false });
    const model = modelOf(world);
    model.document = await model.page.goto(address);
    expect(model.document?.status()).toBe(200);
  },
);

Then(
  "the page has its own title and description, allows indexing and names {string} as its canonical address",
  async ({ world }, address: string) => {
    const { page, document } = modelOf(world);
    await expect(page).toHaveTitle(PAGE_COPY.title);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      PAGE_COPY.lead,
    );
    const canonical = await page
      .locator('link[rel="canonical"]')
      .getAttribute("href");
    expect(canonical).toBe(new URL(address, page.url()).href);
    expect(
      await page.locator('meta[name="robots"][content*="noindex" i]').count(),
    ).toBe(0);
    expect(
      await document!.headerValues("x-robots-tag"),
      "the storefront forbids nothing on top of its edge",
    ).toEqual(await robotsOfEdge(page.url()));
  },
);

Then(
  "the guest sees the heading {string} and has met no sign-in screen",
  async ({ world }, heading: string) => {
    const { page, documents } = modelOf(world);
    await expect(
      page.getByRole("heading", { level: 1, name: heading, exact: true }),
    ).toBeInViewport();
    expect(documents.filter((r) => r.status() === 200)).toHaveLength(1);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  },
);

Then(
  "the page has the Academy header and footer and the label {string}",
  async ({ world }, label: string) => {
    const { page } = modelOf(world);
    await expect(page.getByTestId("storefront-header")).toBeVisible();
    await expect(page.getByTestId("shell-login")).toBeVisible();
    await expect(page.getByTestId("storefront-footer")).toBeVisible();
    await expect(
      stage(page).getByText(label, { exact: true }),
    ).toBeInViewport();
  },
);

Then("the model shows the names of the nine places", async ({ world }) => {
  const { page } = modelOf(world);
  expect(PLACE_IDS).toHaveLength(9);
  for (const place of PLACE_IDS) {
    await expect(placeName(page, place)).toBeInViewport();
    await expect(placeName(page, place)).toHaveText(PLACES[place].name);
  }
});

// ── Ways to look ─────────────────────────────────────────────────────────────

When(/^the guest taps "(Один случай)"$/, async ({ world }, name: string) => {
  const { page } = modelOf(world);
  await choice(page, name).click();
  await expect(choice(page, name)).toHaveAttribute("aria-pressed", "true");
});

When(
  "the guest taps {string} and chooses {string}",
  async ({ world }, name: string, person: string) => {
    const { page } = modelOf(world);
    await choice(page, name).click();
    await expect(card(page)).toBeVisible();
    // The first person is chosen by the way to look itself (EARS-5).
    await expectPerson(page, PERSON_IDS[0]!);
    if (person !== PEOPLE[PERSON_IDS[0]!].name)
      await card(page)
        .getByRole("button", { name: person, exact: true })
        .click();
  },
);

Then(
  "step {int} {string} is shown and {string} is disabled",
  async ({ world }, step: number, title: string, button: string) => {
    const { page } = modelOf(world);
    expect(STEPS[step - 1]!.title).toBe(title);
    await expectStep(page, step);
    await expect(cardButton(page, button)).toBeDisabled();
  },
);

When(
  "the guest taps {string} until step {int}",
  async ({ world }, button: string, last: number) => {
    const { page } = modelOf(world);
    for (let step = 2; step <= last; step += 1) {
      await cardButton(page, button).click();
      await expectStep(page, step);
      await expect(page).toHaveURL(
        (url) => url.search === `?view=case-${step}`,
      );
    }
  },
);

Then("every step has shown its own title and text", async () => {
  // The walk above has read each card; here, that no two of them are alike.
  expect(new Set(STEPS.map(({ title }) => title)).size).toBe(11);
  expect(new Set(STEPS.map(({ text }) => text)).size).toBe(11);
});

Then(
  "step {int} {string} names the schools",
  async ({ world }, step: number, title: string) => {
    const { page } = modelOf(world);
    await expectStep(page, step);
    await expect(card(page).getByRole("heading")).toHaveText(title);
    const { visible } = await readStage(page);
    expect(visible.filter((name) => name.startsWith("school:"))).toHaveLength(
      SCHOOLS.length,
    );
  },
);

Then("the address ends with {string}", async ({ world }, ending: string) => {
  const { page } = modelOf(world);
  await expect(page).toHaveURL(
    (url) => url.pathname + url.search === `/model${ending}`,
  );
});

When("the guest taps {string} in the card", async ({ world }, name: string) => {
  const { page } = modelOf(world);
  await expectSettled(page);
  await cardButton(page, name).click();
});

Then(
  "the whole picture is shown and the address has no {string} parameter",
  async ({ world }, parameter: string) => {
    const { page } = modelOf(world);
    await expectWhole(page);
    expect(new URL(page.url()).searchParams.has(parameter)).toBe(false);
  },
);

Then(
  /^(?:the whole picture is (?:still )?shown|the whole picture is shown)$/,
  async ({ world }) => {
    await expectWhole(modelOf(world).page);
  },
);

Then(
  "the card answers {string}, {string}, {string} and {string}",
  async ({ world }, a: string, b: string, c: string, d: string) => {
    const { page } = modelOf(world);
    expect([a, b, c, d]).toEqual([...QUESTIONS]);
    const chosen = await card(page)
      .locator('[aria-pressed="true"]')
      .getAttribute("data-person");
    await expectPerson(page, chosen as PersonId);
  },
);

Then(
  "only the places of {string} are named",
  async ({ world }, name: string) => {
    const { page } = modelOf(world);
    const person = PERSON_IDS.find((id) => PEOPLE[id].name === name)!;
    await expectPerson(page, person);
    const { visible } = await readStage(page);
    expect(visible.filter((box) => box.startsWith("place:")).sort()).toEqual(
      PEOPLE[person].places.map((place) => `place:${place}`).sort(),
    );
  },
);

When("the guest chooses the name {string}", async ({ world }, name: string) => {
  const { page } = modelOf(world);
  await placeName(page, placeCalled(name)).click();
});

When(
  "the guest presses the place {string} in the scene",
  async ({ world }, name: string) => {
    const { page } = modelOf(world);
    // The name stands below its place: the press goes to the model above it.
    const box = (await placeName(page, placeCalled(name)).boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y - 40 };
    const target = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("button") ?? null,
      point,
    );
    expect(target, "the press is on the scene, not on a name").toBeNull();
    await page.mouse.click(point.x, point.y);
  },
);

Then(
  "the card {string} is shown and has the focus",
  async ({ world }, name: string) => {
    const { page } = modelOf(world);
    await expectPlace(page, placeCalled(name));
    await expect(card(page).getByRole("heading")).toBeFocused();
  },
);

When("the guest presses Escape", async ({ world }) => {
  await modelOf(world).page.keyboard.press("Escape");
});

Then("the name {string} has the focus", async ({ world }, name: string) => {
  await expect(placeName(modelOf(world).page, placeCalled(name))).toBeFocused();
});

// ── The address ──────────────────────────────────────────────────────────────

Given(
  "a guest with no marker cookie, so that the silent check runs",
  async ({ world }) => {
    const model = modelOf(world);
    await model.page.context().clearCookies();
    model.silentCheck = true;
  },
);

Then(
  "the card {string} is shown without a camera flight",
  async ({ world }, title: string) => {
    const model = modelOf(world);
    const { page } = model;
    if (model.silentCheck) {
      const [first] = model.documents;
      expect(first!.status(), "the check answers first").toBe(303);
      const authorize = new URL(first!.headers()["location"]!, first!.url());
      expect(authorize.searchParams.get("prompt")).toBe("none");
      const callback = model.documents
        .map((response) => new URL(response.url()))
        .find(({ pathname }) => pathname === "/auth/callback");
      expect(callback?.searchParams.get("error")).toBe("login_required");
    }
    const step = STEPS.findIndex((copy) => copy.title === title) + 1;
    const person = PERSON_IDS.find((id) => PEOPLE[id].name === title);
    if (step > 0) await expectStep(page, step);
    else if (person) await expectPerson(page, person);
    else await expectPlace(page, placeCalled(title));
    await expectNoFlight(page);
  },
);

Then(
  "the address holds {string} and {string}",
  async ({ world }, kept: string, view: string) => {
    const { page } = modelOf(world);
    await expect(page).toHaveURL(
      (url) => url.pathname === "/model" && url.search === `?${kept}&${view}`,
    );
    await expectStep(page, 1);
  },
);

Then(
  "there is no new history entry and no request for the page",
  async ({ world }) => {
    const model = modelOf(world);
    expect(await model.page.evaluate(() => window.history.length)).toBe(
      model.historyLength,
    );
    expect(model.documents.filter((r) => r.status() === 200)).toHaveLength(1);
    const pageRequests = model.requests.filter(
      (url) => new URL(url).pathname === "/model",
    );
    expect(pageRequests, "one request, or two around the silent check").toEqual(
      model.documents
        .map((response) => response.url())
        .filter((url) => new URL(url).pathname === "/model"),
    );
  },
);

// ── The camera ───────────────────────────────────────────────────────────────

/** Every view of the page so far stood in its first frame. */
async function expectNoFlight(page: Page): Promise<void> {
  await expectSettled(page);
  const views = await flights(page);
  expect(views.length).toBeGreaterThan(0);
  expect(views.filter(({ frames }) => frames > 1)).toEqual([]);
}

Then("the camera has flown to the new view", async ({ world }) => {
  const { page } = modelOf(world);
  await expectSettled(page);
  // A flight cut short by a refit of the model ends before its time. However
  // slow the device, one frame takes a quarter of a second off a flight at most.
  const { ms, frames } = (await flights(page)).at(-1)!;
  const flight = `the last flight took ${Math.round(ms)} ms in ${frames} frames`;
  expect(Math.round(ms), flight).toBeGreaterThanOrEqual(1_500);
  expect(frames, flight).toBeGreaterThan(1_500 / 250);
});

Given("the visitor's system asks for reduced motion", async ({ world }) => {
  await modelOf(world).page.emulateMedia({ reducedMotion: "reduce" });
});

When(
  /^a guest opens "(\/model)" and taps "(Один случай)"$/,
  async ({ world }, address: string, name: string) => {
    await openPage(world, address);
    await choice(modelOf(world).page, name).click();
  },
);

Then(
  "step {int} is shown without a camera flight or flowing particles",
  async ({ world }, step: number) => {
    const { page } = modelOf(world);
    await expectStep(page, step);
    await expectNoFlight(page);
    // Nothing moves by itself: the picture is the same and is not drawn anew.
    const scene = page.locator(`${STAGE} canvas`);
    const before = await scene.screenshot();
    expect(await framesOver(page, 60)).toBe(0);
    expect(before.equals(await scene.screenshot())).toBe(true);
  },
);

When("the guest scrolls the model out of view", async ({ world }) => {
  const { page } = modelOf(world);
  // A window lower than the footer: scrolled to its end, it holds no stage.
  const footer = page.getByTestId("storefront-footer");
  const { height } = (await footer.boundingBox())!;
  await page.setViewportSize({ width: 1280, height: Math.floor(height) - 1 });
  await expectSettled(page);
  await footer.hover();
  await page.mouse.wheel(0, 5_000);
  await expect(stage(page)).not.toBeInViewport();
});

Then("no frames are drawn", async ({ world }) => {
  const { page } = modelOf(world);
  // The observer of the stage hears of the scroll with a frame of the browser.
  await expect.poll(() => framesOver(page, 5), SCENE).toBe(0);
  expect(await framesOver(page, 60)).toBe(0);
});

When("the guest scrolls the model back into view", async ({ world }) => {
  const model = modelOf(world);
  const { page } = model;
  // Without motion the return draws a single frame: it is counted from before.
  model.frames = await framesDrawn(page);
  await page.mouse.wheel(0, -10_000);
  await expect(stage(page)).toBeInViewport();
});

Then("frames are drawn again", async ({ world }) => {
  const { page, frames } = modelOf(world);
  await expect.poll(() => framesDrawn(page), SCENE).toBeGreaterThan(frames);
});

// ── Without the model ────────────────────────────────────────────────────────

/** Gives the scenario a page of another kind than the project's. */
async function reopenAs(
  world: object,
  options: BrowserContextOptions,
): Promise<void> {
  const model = modelOf(world);
  await model.page.context().close();
  model.page = await newPage(model.browser, options);
}

Given("the model file is refused", async ({ world }) => {
  modelOf(world).text = "refused";
  modelOf(world).before.push(async (page) => {
    await page.route(`**/${MODEL_FILE}`, (route) =>
      route.fulfill({ status: 403 }),
    );
  });
});

Given("the browser has no WebGL", async ({ world }) => {
  modelOf(world).text = "cannot draw";
  modelOf(world).before.push(async (page) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      Object.assign(HTMLCanvasElement.prototype, {
        getContext(this: HTMLCanvasElement, kind: string, ...rest: never[]) {
          return kind.includes("webgl")
            ? null
            : getContext.call(this, kind, ...rest);
        },
      });
    });
  });
});

Given("the browser has no DecompressionStream", async ({ world }) => {
  modelOf(world).text = "cannot draw";
  modelOf(world).before.push(async (page) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(globalThis, "DecompressionStream");
    });
  });
});

Given("JavaScript is off", async ({ world }) => {
  modelOf(world).text = "no scripts";
  await reopenAs(world, { javaScriptEnabled: false });
});

async function expectStory(page: Page): Promise<void> {
  await expect(stage(page)).toHaveAttribute("data-state", "text");
  await expect(
    page.getByRole("heading", { level: 1, name: PAGE_COPY.heading }),
  ).toBeVisible();
  const poster = stage(page).getByRole("img", { name: PAGE_COPY.posterAlt });
  await expect(poster).toBeVisible();
  await expect
    .poll(() =>
      poster.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const steps = page.locator("ol > li").filter({
    has: page.getByRole("heading", { level: 3 }),
  });
  await expect(steps).toHaveCount(STEPS.length);
  for (const [index, { title, text }] of STEPS.entries()) {
    await expect(
      steps.nth(index).getByRole("heading", { level: 3 }),
    ).toHaveText(title);
    await expect(
      steps.nth(index).getByText(text, { exact: true }),
    ).toBeVisible();
  }
}

/** No control that does nothing, and no word of an error (EARS-2). */
async function expectNoErrorAndNoSwitch(page: Page): Promise<void> {
  await expect(switcher(page)).toHaveCount(0);
  await expect(stage(page).getByRole("button")).toHaveCount(0);
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  await expect(page.locator("main canvas")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/ошибк|не удалось/i);
}

Then(
  "the page shows the heading, the poster and the eleven steps of the story",
  async ({ world }) => {
    const model = modelOf(world);
    const { page, requests, text } = model;
    // The page has made its attempt, or found that it cannot, before the text
    // is read: the height of its header is measured as the stage wakes up.
    if (text !== "no scripts")
      await expect(stage(page)).toHaveAttribute("style", /--model-header/);
    if (text === "refused")
      await expect
        .poll(() => model.warnings.join(), SCENE)
        .toContain("The 3D model is not shown");
    await expectStory(page);
    // A browser that cannot draw loads nothing (053 design §2).
    expect(requests.some((url) => url.endsWith(MODEL_FILE))).toBe(
      text === "refused",
    );
  },
);

Then("there is no error message and no view switch", async ({ world }) => {
  await expectNoErrorAndNoSwitch(modelOf(world).page);
});

Given(
  "a guest looks at the model with the focus inside it",
  async ({ world }) => {
    await openPage(world, "/model");
    const { page } = modelOf(world);
    await choice(page, SWITCH_COPY.case).click();
    await expectStep(page, 1);
    await expect(choice(page, SWITCH_COPY.case)).toBeFocused();
  },
);

When("the WebGL context is lost", async ({ world }) => {
  await stage(modelOf(world).page)
    .locator("canvas")
    .evaluate((canvas) => {
      const context = (canvas as HTMLCanvasElement).getContext("webgl2")!;
      context.getExtension("WEBGL_lose_context")!.loseContext();
    });
});

Then(
  "the page shows the poster and the eleven steps of the story with no error message and no view switch",
  async ({ world }) => {
    const { page } = modelOf(world);
    await expectStory(page);
    await expectNoErrorAndNoSwitch(page);
  },
);

Then("the heading has the focus", async ({ world }) => {
  await expect(
    modelOf(world).page.getByRole("heading", { level: 1 }),
  ).toBeFocused();
});

/** Opens the page with the real model file on its way, until `release`. */
async function openHeld(world: object): Promise<Page> {
  const model = modelOf(world);
  const { page } = model;
  const gate = new Promise<void>((resolve) => (model.release = resolve));
  await page.route(`**/${MODEL_FILE}`, async (route) => {
    await gate;
    await route.continue();
  });
  const asked = page.waitForRequest(`**/${MODEL_FILE}`, SCENE);
  await open(world, "/model");
  await asked;
  await expect(stage(page)).toHaveAttribute("data-state", "text");
  return page;
}

const firstStory = (page: Page) =>
  page.locator("ol > li").getByRole("heading", { level: 3 }).first();

Given(
  /^a guest (has scrolled to|has selected text in|has the focus in) the story before the model is ready$/,
  async ({ world }, hold: string) => {
    const page = await openHeld(world);
    if (hold === "has scrolled to") {
      await stage(page).hover();
      await page.mouse.wheel(0, 400);
      await expect(firstStory(page)).toBeInViewport();
    } else
      await firstStory(page).evaluate((heading, focus) => {
        if (focus) {
          // The story has no control of its own: a reader's tool gives it one.
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        } else document.getSelection()!.selectAllChildren(heading);
      }, hold === "has the focus in");
    modelOf(world).scrollY = await scrollOf(page);
  },
);

When("the model is ready", async ({ world }) => {
  const model = modelOf(world);
  model.release!();
  await expect.poll(() => framesDrawn(model.page), SCENE).toBeGreaterThan(0);
  await expectSettled(model.page);
});

Then("the story stays and the page does not move", async ({ world }) => {
  const { page, scrollY } = modelOf(world);
  // The first frame is there and the scene waits: a while of the browser's own.
  await framesOver(page, 30);
  await expectStory(page);
  expect(await scrollOf(page)).toBe(scrollY);
});

When(
  /^the guest (scrolls back until only the stage is in view|clears the selection|moves the focus out of the story)$/,
  async ({ world }, release: string) => {
    const model = modelOf(world);
    const { page } = model;
    if (release.startsWith("scrolls")) {
      await page.mouse.wheel(0, -2_000);
      await expect.poll(() => scrollOf(page)).toBe(0);
    } else
      await page.evaluate(() => {
        document.getSelection()!.removeAllRanges();
        (document.activeElement as HTMLElement).blur();
      });
    model.scrollY = await scrollOf(page);
  },
);

Then(
  "the model replaces the poster and the scroll position does not change",
  async ({ world }) => {
    const { page, scrollY } = modelOf(world);
    await expectModel(page);
    await expect(page.locator("main ol")).toHaveCount(0);
    await expect(
      stage(page).getByRole("img", { name: PAGE_COPY.posterAlt }),
    ).toBeHidden();
    expect(await scrollOf(page)).toBe(scrollY);
  },
);

// ── Gestures ─────────────────────────────────────────────────────────────────

/** Measured values for the message of a check that fails. */
const told = (values: unknown) => JSON.stringify(values);

/** A clear place of the scene and the name of a place: a gesture on each. */
async function overModelAndName(
  world: object,
  gesture: (point: { x: number; y: number }) => Promise<void>,
): Promise<void> {
  const model = modelOf(world);
  const { page } = model;
  model.gesture = [];
  const name = (await placeName(page, "practice").boundingBox())!;
  const frame = (await stage(page).boundingBox())!;
  const points = [
    { x: frame.x + frame.width / 2, y: frame.y + frame.height * 0.8 },
    { x: name.x + name.width / 2, y: name.y + name.height / 2 },
  ];
  const under = await page.evaluate(
    (at) =>
      at.map(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest<HTMLElement>("button")
            ?.dataset["place"] ?? "scene",
      ),
    points,
  );
  expect(under, `under the points ${told(points)}`).toEqual([
    "scene",
    "practice",
  ]);
  for (const point of points) {
    // Each starts from the same turn and size: a new view resets both.
    await choice(page, SWITCH_COPY.case).click();
    await choice(page, SWITCH_COPY.whole).click();
    await expectWhole(page);
    expect(
      await scrollOf(page),
      `the scroll before the gesture from ${told(point)}`,
    ).toBe(0);
    const start = await placeOffsets(page);
    await gesture(point);
    await expectSettled(page);
    model.gesture.push({ offsets: start, scrollY: 0 });
    model.gesture.push({
      offsets: await placeOffsets(page),
      scrollY: await scrollOf(page),
    });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
}

function eachGesture(
  world: object,
  check: (
    before: string,
    after: string,
    scrollY: number,
    measured: string,
  ) => void,
): void {
  const taken = modelOf(world).gesture!;
  expect(taken).toHaveLength(4);
  for (let index = 0; index < taken.length; index += 2) {
    const before = taken[index]!.offsets;
    const { offsets: after, scrollY } = taken[index + 1]!;
    const over = index === 0 ? "scene" : "name";
    check(
      before,
      after,
      scrollY,
      `the gesture over the ${over}: ${told({ scrollY, before, after })}`,
    );
  }
}

const scrolled = (page: Page) => () => scrollOf(page);

When(
  "the guest turns the mouse wheel over the model or over the name of a place",
  async ({ world }) => {
    const { page } = modelOf(world);
    await overModelAndName(world, async ({ x, y }) => {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 120);
      await expect.poll(scrolled(page)).toBeGreaterThan(0);
    });
  },
);

Then("the page scrolls and the model keeps its size", async ({ world }) => {
  eachGesture(world, (before, after, scrollY, measured) => {
    expect(scrollY, measured).toBeGreaterThan(0);
    expect(after, measured).toBe(before);
  });
});

When(
  "the guest turns the mouse wheel over the model with Ctrl pressed",
  async ({ world }) => {
    const { page } = modelOf(world);
    await overModelAndName(world, async ({ x, y }) => {
      await page.mouse.move(x, y);
      const before = await placeOffsets(page);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -300);
      await page.keyboard.up("Control");
      await expect.poll(() => placeOffsets(page), SCENE).not.toBe(before);
    });
  },
);

Then("the model is zoomed and the page does not scroll", async ({ world }) => {
  eachGesture(world, (before, after, scrollY, measured) => {
    expect(scrollY, measured).toBe(0);
    expect(spread(after), measured).toBeGreaterThan(spread(before) * 1.1);
  });
  expect(
    await modelOf(world).page.evaluate(() => window.visualViewport!.scale),
  ).toBe(1);
});

/** How far the names of the places reach across the stage. */
function spread(offsets: string): number {
  const xs = offsets.split(" ").map((point) => Number(point.split(",")[0]));
  return Math.max(...xs) - Math.min(...xs);
}

When(
  "the guest drags the model or the name of a place with the mouse",
  async ({ world }) => {
    const { page } = modelOf(world);
    await overModelAndName(world, async ({ x, y }) => {
      const before = await placeOffsets(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 120, y - 30, { steps: 10 });
      await page.mouse.up();
      await expect.poll(() => placeOffsets(page), SCENE).not.toBe(before);
    });
  },
);

Then(
  "the model is turned, the page does not scroll and no card is open",
  async ({ world }) => {
    eachGesture(world, (before, after, scrollY, measured) => {
      expect(scrollY, measured).toBe(0);
      expect(after, measured).not.toBe(before);
    });
    await expectWhole(modelOf(world).page);
  },
);

When(
  "the guest opens a person in a low window and turns the mouse wheel over the card to the end of the text and further",
  async ({ world }) => {
    const model = modelOf(world);
    const { page } = model;
    await page.setViewportSize({ width: 1280, height: 480 });
    await choice(page, SWITCH_COPY.people).click();
    await expectPerson(page, PERSON_IDS[0]!);
    // The switch moves with the window, and Playwright scrolls the page when the
    // button it is about to press has moved.
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = (await card(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const read = () =>
      card(page).evaluate((element) => ({
        top: element.scrollTop,
        end: element.scrollHeight - element.clientHeight,
      }));
    const { top, end } = await read();
    expect(top).toBe(0);
    expect(end, "the text is longer than the card").toBeGreaterThan(20);
    await page.mouse.wheel(0, Math.ceil(end));
    await expect
      .poll(async () => (await read()).top)
      .toBeGreaterThanOrEqual(end - 1);
    const pageAtEnd = await scrollOf(page);
    await page.mouse.wheel(0, 100);
    await expect.poll(scrolled(page)).toBeGreaterThan(pageAtEnd);
    model.cardScroll = {
      atEnd: (await read()).top,
      pageAtEnd,
      pageAfter: await scrollOf(page),
    };
  },
);

Then("the card scrolls first and the page after it", async ({ world }) => {
  const { atEnd, pageAtEnd, pageAfter } = modelOf(world).cardScroll!;
  expect(atEnd).toBeGreaterThan(0);
  expect(pageAtEnd).toBe(0);
  expect(pageAfter).toBeGreaterThan(0);
});

Given(
  /^a guest opens "(\/model)" on a touch screen$/,
  async ({ world }, address: string) => {
    await reopenAs(world, {
      viewport: { width: 390, height: 760 },
      hasTouch: true,
      isMobile: true,
    });
    await open(world, address);
    await expectModel(modelOf(world).page);
  },
);

When(
  "the guest swipes up over the model or over the name of a place",
  async ({ world }) => {
    const { page } = modelOf(world);
    const finger = await touch(page);
    await overModelAndName(world, async ({ x, y }) => {
      await finger.swipe([x, y], [0, -200]);
      await expect.poll(scrolled(page)).toBeGreaterThan(0);
    });
  },
);

When(
  "the guest swipes sideways over the model or over the name of a place",
  async ({ world }) => {
    const { page } = modelOf(world);
    const finger = await touch(page);
    await overModelAndName(world, async ({ x, y }) => {
      const before = await placeOffsets(page);
      await finger.swipe([x, y], [x > 195 ? -90 : 90, 4]);
      await expect.poll(() => placeOffsets(page), SCENE).not.toBe(before);
    });
  },
);

When("the guest pinches the model", async ({ world }) => {
  const { page } = modelOf(world);
  const finger = await touch(page);
  await overModelAndName(world, async ({ x, y }) => {
    const before = await placeOffsets(page);
    await finger.pinch([x, y], 20, 60);
    await expect.poll(() => placeOffsets(page), SCENE).not.toBe(before);
  });
});

// ── The keyboard ─────────────────────────────────────────────────────────────

When(
  "the guest presses the right arrow with the focus in the header",
  async ({ world }) => {
    const { page } = modelOf(world);
    const logo = page
      .getByTestId("storefront-header")
      .getByRole("link")
      .first();
    await logo.focus();
    await expect(logo).toBeFocused();
    await page.keyboard.press("ArrowRight");
  },
);

When(
  "the guest moves the focus into the model and presses the right arrow",
  async ({ world }) => {
    const { page } = modelOf(world);
    await choice(page, SWITCH_COPY.whole).focus();
    await page.keyboard.press("ArrowRight");
  },
);

Then(/^step (\d+) "([^"]+)" is shown$/, async ({ world }, step, title) => {
  expect(STEPS[Number(step) - 1]!.title).toBe(title);
  await expectStep(modelOf(world).page, Number(step));
});

Given(
  /^a guest looks at (?:step (\d+)|the person "([^"]+)") with the focus inside the model$/,
  async ({ world }, step: string | undefined, person: string | undefined) => {
    const id = PERSON_IDS.find((key) => PEOPLE[key].name === person);
    await openPage(world, `/model?view=${step ? `case-${step}` : id}`);
    const { page } = modelOf(world);
    const chosen = switcher(page).locator('[aria-pressed="true"]');
    await chosen.focus();
    await expect(chosen).toBeFocused();
  },
);

When(
  /^the guest presses the (left|right) arrow$/,
  async ({ world }, key: string) => {
    await modelOf(world).page.keyboard.press(
      key === "left" ? "ArrowLeft" : "ArrowRight",
    );
  },
);

Then(/^step (\d+) is shown$/, async ({ world }, step: string) => {
  await expectStep(modelOf(world).page, Number(step));
});

Then(/^the person "([^"]+)" is shown$/, async ({ world }, person: string) => {
  await expectPerson(
    modelOf(world).page,
    PERSON_IDS.find((key) => PEOPLE[key].name === person)!,
  );
});

// ── Loading ──────────────────────────────────────────────────────────────────

/** The scripts of the storefront itself among the requests. */
const scriptsOf = (page: Page, requests: readonly Request[]) =>
  requests.filter(
    (r) =>
      r.resourceType() === "script" &&
      new URL(r.url()).origin === new URL(page.url()).origin,
  );

/**
 * Waits for what an opened page loads by itself: a script may ask for the next
 * one, and what a page asks for after it is left nobody hears of.
 */
async function expectLoaded(page: Page, requests: Request[]): Promise<void> {
  await waitForClientReady(page);
  for (let known = -1; known < requests.length;) {
    known = requests.length;
    for (const script of scriptsOf(page, requests))
      await (await script.response())?.finished();
    await settleClientTurn(page);
  }
}

/**
 * The scripts whose code is the WebGL library. The code is asked for by its
 * address: the browser lets the body of an answer go with the page it came for.
 */
async function webglLibraries(
  page: Page,
  requests: readonly Request[],
): Promise<string[]> {
  const found: string[] = [];
  for (const url of new Set(scriptsOf(page, requests).map((r) => r.url()))) {
    const script = await page.context().request.get(url);
    expect(script.status(), url).toBe(200);
    if ((await script.text()).includes("THREE.WebGLRenderer")) found.push(url);
  }
  return found;
}

/** Neither the files of the model nor the library that draws it. */
async function expectNoModel(
  page: Page,
  requests: readonly Request[],
): Promise<void> {
  expect(
    requests
      .map((r) => r.url())
      .filter((url) => new URL(url).pathname.startsWith("/model/")),
    "files of the model",
  ).toEqual([]);
  expect(
    await webglLibraries(page, requests),
    "scripts with the WebGL library",
  ).toEqual([]);
}

/** Every request the browser of the scenario has sent. */
const sent = new WeakMap<object, Request[]>();

When(
  "a guest opens the Academy home and a catalogue page",
  async ({ world, host }) => {
    const { page } = modelOf(world);
    const requests: Request[] = [];
    sent.set(world, requests);
    page.on("request", (request) => requests.push(request));
    for (const address of ["/", host.eventsPath]) {
      const before = requests.length;
      const answer = await page.goto(address);
      expect(answer?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectLoaded(page, requests);
      expect(
        scriptsOf(page, requests.slice(before)).length,
        `scripts of ${address}`,
      ).toBeGreaterThan(0);
    }
  },
);

Then(
  "neither the model file nor the WebGL library is requested",
  async ({ world }) => {
    await expectNoModel(modelOf(world).page, sent.get(world)!);
  },
);

Then(
  "the model file has a content hash in its name and an immutable cache header",
  async ({ world }) => {
    const { page } = modelOf(world);
    const requests = sent.get(world)!;
    // What the catalogue page still asked for after the step above is before this.
    const opened = requests.findIndex(
      (r) =>
        r.resourceType() === "document" &&
        new URL(r.url()).pathname === "/model",
    );
    expect(opened, "the page of the model was opened").toBeGreaterThan(0);
    await expectNoModel(page, requests.slice(0, opened));
    const own = requests.slice(opened);
    const file = own.find((r) => r.url().endsWith(".bin"))!;
    expect(new URL(file.url()).pathname).toMatch(
      /^\/model\/model\.[0-9a-f]{16}\.bin$/,
    );
    const headers = (await file.response())!.headers();
    expect(headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(headers["content-encoding"]).toBeUndefined();
    // The same reading finds the library here, so its absence above is real.
    expect((await webglLibraries(page, own)).length).toBeGreaterThan(0);
  },
);

// ── Every size, every view ───────────────────────────────────────────────────

Given(
  /^the viewport is (\d+)x(\d+)$/,
  async ({ world }, width: string, height: string) => {
    await modelOf(world).page.setViewportSize({
      width: Number(width),
      height: Number(height),
    });
  },
);

When(
  "a guest looks at the whole picture, at each person, at each of the eleven steps and at each open place",
  async ({ world, $testInfo }) => {
    // 27 views of one opened page, then the accessibility check of four.
    $testInfo.setTimeout(900_000);
    const model = modelOf(world);
    const { page } = model;
    // The flight is the subject of another scenario.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPage(world, "/model");
    const look = async (view: string) => {
      await expectSettled(page);
      model.report.push({
        view,
        stage: await readStage(page),
        arrivals: await takeArrivals(page),
      });
    };
    await expectWhole(page);
    await look("whole");
    await choice(page, SWITCH_COPY.people).click();
    for (const person of PERSON_IDS) {
      await card(page).locator(`[data-person="${person}"]`).click();
      await expectPerson(page, person);
      await look(person);
    }
    await choice(page, SWITCH_COPY.case).click();
    for (let step = 1; step <= STEPS.length; step += 1) {
      await expectStep(page, step);
      await look(`case-${step}`);
      await card(page).getByRole("button").last().click();
    }
    for (const place of PLACE_IDS) {
      await expectWhole(page);
      await placeName(page, place).click();
      await expectPlace(page, place);
      await look(`place-${place}`);
      await cardButton(page, "Вся картина").click();
    }
    await expectWhole(page);
  },
);

Then(
  "the visible names do not overlap one another, the heading, the lead, the label, the card or the switch",
  async ({ world }) => {
    const { page, report } = modelOf(world);
    expect(report).toHaveLength(27);
    const { width, height } = page.viewportSize()!;
    for (const { view, stage: seen } of report) {
      const names = seen.visible.filter((name) => name.startsWith("place:"));
      const wanted =
        view === "whole" ? PLACE_IDS : (PEOPLE[view as PersonId]?.places ?? []);
      expect(names.sort(), `the places named in ${view}`).toEqual(
        wanted.map((place) => `place:${place}`).sort(),
      );
      expect(seen.visible, view).toEqual(
        expect.arrayContaining(["label", "switch"]),
      );
    }
    const whole = report[0]!.stage.visible;
    expect(whole).toContain("heading");
    // Only a narrow phone and a low window may do without the lead (EARS-3).
    if (width >= 380 && height >= 640) expect(whole).toContain("lead");
    // The first view arrives before the text gives way, and every other one since.
    for (const { view, arrivals } of report)
      expect(arrivals.length, `the arrival of ${view}`).toBeGreaterThan(0);
    expect(faults(report, "meeting")).toEqual([]);
  },
);

Then("all of them are inside the stage", async ({ world }) => {
  expect(faults(modelOf(world).report, "outside")).toEqual([]);
});

/** What is wrong in the views as they stand and in the frames they arrived in. */
function faults(
  report: ModelWorld["report"],
  kind: "meeting" | "outside",
): string[] {
  return report.flatMap(({ view, stage: seen, arrivals }) =>
    [
      { when: view, found: seen[kind] },
      ...arrivals.map((arrival) => ({
        when: `${view}, on arrival`,
        found: arrival[kind],
      })),
    ]
      .filter(({ found }) => found.length > 0)
      .map(({ when, found }) => `${when}: ${found.join(", ")}`),
  );
}

/** The states of V-10 as an opened page reaches them; the text has one. */
async function throughStates(
  page: Page,
  check: (state: string) => Promise<void>,
): Promise<void> {
  if ((await stage(page).getAttribute("data-state")) === "text")
    return check("text");
  await check("whole");
  await placeName(page, "council").click();
  await expectPlace(page, "council");
  await check("place");
  await choice(page, SWITCH_COPY.people).click();
  // The page remembers the person looked at last (EARS-5).
  await card(page).locator(`[data-person="${PERSON_IDS[0]}"]`).click();
  await expectPerson(page, PERSON_IDS[0]!);
  await check("person");
  await choice(page, SWITCH_COPY.case).click();
  await expectStep(page, 1);
  await check("case");
}

Then(
  "the page passes the accessibility check in both themes",
  async ({ world }) => {
    const { page } = modelOf(world);
    const found: unknown[] = [];
    await throughStates(page, async (state) => {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect
          .poll(() =>
            page.evaluate(() =>
              document.documentElement.classList.contains("dark"),
            ),
          )
          .toBe(theme === "dark");
        // A colour on its way between the themes is no colour of either.
        await page.waitForFunction(() =>
          document.getAnimations().every((a) => a.playState !== "running"),
        );
        // The exclusions of every axe run over the shared shell
        // (`academy-home.steps.ts`): the topbar (#2189) and the footer's
        // aria-hidden wordmark (#2180).
        const { violations } = await new AxeBuilder({ page })
          .exclude('[data-testid="shell-topbar"]')
          .exclude('[data-testid="footer-giant"]')
          .options({ rules: MAIN_LANDMARK_RULES })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        for (const { id, nodes } of violations)
          found.push({
            state,
            theme,
            id,
            nodes: nodes.map(
              (node) =>
                `${node.target.join(" ")} ${node.any[0]?.message ?? ""}`,
            ),
          });
      }
    });
    expect(found).toEqual([]);
  },
);
