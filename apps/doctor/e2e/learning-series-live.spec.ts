import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { provisionConfirmedAccount, signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";
import { EXPERT_PORTRAIT_PNG_BASE64 } from "@ds/e2e/expert-portrait";

/**
 * 024 V-19 (#4517) — EARS-37…41, EARS-25: a doctor plays an interactive series
 * on the REAL admin → NestJS → Postgres → doctor-host path. Staff author a
 * published course through the admin API (no fixture SQL): two registry
 * experts with photos, a lesson of the series → an exit test, every part's
 * source set. The doctor:
 *  - opens the series inside the lesson step — the intro labelled «Вступление»,
 *    «Части серии», no «Пропустить» anywhere;
 *  - plays the intro to its end — the choice «Кто прав?» opens over the paused
 *    frame; picks «Стандартный подход» and leaves the branch half-way (reject:
 *    the step stays not counted);
 *  - returns: the closing screen's resume form — «Шаг пока не засчитан»,
 *    «Вы остановились на <mm:ss> · <name>, стандартный подход» and
 *    «Продолжить с <mm:ss>», which resumes the branch from that second;
 *  - «На весь экран» and «Свернуть» keep the frame, the part and the address;
 *  - the branch ends: «Шаг засчитан», «Посмотреть другое мнение» plays the other
 *    (accept); a done series replays from the intro.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean.
 *
 * Canvas: `design-source/doctor-series.dc.html` (`in-step` / `immersive`,
 * Stage A «Го» #4483 c.7367574993). The YouTube embed is answered by a fixture
 * frame on the provider's origin that speaks the IFrame Player API messages at
 * twice real time (the server's `progress.maxPlaybackRate`) from the embed's
 * `start`, so the run is deterministic and offline-safe.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER and the stage agent
 * admin (E2E_STAGE_ADMIN_EMAIL, DS_STAGE_AGENT_ADMIN_PASSWORD,
 * DS_STAGE_AGENT_ADMIN_TOTP_SECRET) — the slot's `live/doctor/learning` leg
 * hands all of them (`staffAdmin`, `tools/staging/live-tiers.mjs`); D15 of the
 * key-journey register. Locally: `pnpm e2e:stage pr-<N> --local --grep series`.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-series
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  document.documentElement.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RUN = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

/** The provider ids of the parts and their typed lengths (seconds). */
const PARTS = {
  intro: { embedRef: "seriesIntro", durationSec: 20 },
  a: { embedRef: "seriesOptA1", durationSec: 40 },
  b: { embedRef: "seriesOptB1", durationSec: 30 },
} as const;
const SERIES = { title: "Частичный разрыв ПКС: две тактики", heading: "Кто прав?", prompt: "Два врача — две тактики. Выберите подход." };

/**
 * A YouTube embed stand-in on the provider origin: ready, then — once asked to
 * play (`autoplay=1`) — the clock at 2× real time from the embed's `start`,
 * stopping at the part's length (the `?len=` the route adds) with «ended».
 */
const youtubeFixture = (len: number) => `<!doctype html><html><body style="margin:0;background:#000"><script>
  const post = (m) => parent.postMessage(JSON.stringify(m), "*");
  post({ event: "onReady" });
  const q = new URLSearchParams(location.search);
  const autoplay = q.get("autoplay") === "1";
  const start = Number(q.get("start") || 0);
  const t0 = Date.now();
  setInterval(() => {
    if (!autoplay) return post({ event: "infoDelivery", info: { playerState: 5, currentTime: start } });
    const currentTime = Math.min(${len}, start + ((Date.now() - t0) / 1000) * 2);
    post({ event: "infoDelivery", info: { playerState: currentTime >= ${len} ? 0 : 1, currentTime, duration: ${len} } });
  }, 500);
</script></body></html>`;

async function routeProvider(context: BrowserContext) {
  const len = new Map<string, number>(Object.values(PARTS).map((p) => [p.embedRef, p.durationSec]));
  await context.route("https://www.youtube.com/embed/**", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    return route.fulfill({ status: 200, contentType: "text/html", body: youtubeFixture(len.get(id) ?? 60) });
  });
}

/** `fullPage: false` for the immersive stage: it is fixed to the viewport, which a full-page capture stretches. */
async function shoot(page: Page, name: string, fullPage = true) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  // An expert photo mounts with its screen (the choice opens at the intro's
  // end): a capture taken before it arrives shows an empty slot (#4517).
  // A lazy image off the viewport never loads, so only the eager ones are awaited.
  await page.waitForFunction(() => [...document.images].every((i) => i.loading === "lazy" || i.complete));
  await page.screenshot({ path: join(SHOT_DIR, `${name}${DARK ? "-dark" : ""}.png`), fullPage });
}

async function axeClean(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // The provider frame is the provider's document, not ours.
    .exclude('[data-testid="recording-player-youtube"]')
    // #2189 / #2180 — the same shared-shell leaf exclusions as learning-path-live.spec.ts.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Axe at both widths, no side scroll at 390 px, a capture of each; the page is left at desktop width. */
async function evidence(page: Page, name: string) {
  await axeClean(page);
  await shoot(page, `${name}-1280`);
  await page.setViewportSize(PHONE);
  const spill = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(spill, `${name}: the phone width side-scrolls`).toBe(false);
  await axeClean(page);
  await shoot(page, `${name}-390`);
  await page.setViewportSize(DESKTOP);
}

interface Reply {
  status: number;
  etag: string | null;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** One admin API call from the admin origin: CSRF + `Idempotency-Key` on a write; `photo` sends multipart. */
async function api(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  payload?: unknown,
  ifMatch?: string | null,
  photo?: string,
): Promise<Reply> {
  return page.evaluate(
    async ({ method, path, payload, ifMatch, photo }) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const headers: Record<string, string> = { accept: "application/json" };
      if (method !== "GET") {
        headers["x-ds-admin-csrf"] = decodeURIComponent(csrf);
        headers["idempotency-key"] = crypto.randomUUID();
      }
      if (ifMatch) headers["if-match"] = ifMatch;
      let body: BodyInit | undefined;
      if (photo) {
        const form = new FormData();
        form.append("payload", JSON.stringify(payload));
        const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0));
        form.append("photo", new Blob([bytes], { type: "image/png" }), "photo.png");
        body = form;
      } else if (payload !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(payload);
      }
      const res = await fetch(path, { method, credentials: "include", headers, body });
      return { status: res.status, etag: res.headers.get("etag"), json: await res.json().catch(() => null) };
    },
    { method, path, payload, ifMatch, photo },
  );
}

async function ok(reply: Promise<Reply>, what: string): Promise<Reply> {
  const r = await reply;
  expect(r.status, `${what} → ${JSON.stringify(r.json)}`).toBeLessThan(300);
  return r;
}

interface Course {
  slug: string;
  seriesId: string;
  names: [string, string];
}

/** One published course of one lesson: the interactive series → an exit test. */
async function authorCourse(browser: Browser): Promise<Course> {
  const admin = await browser.newContext({
    baseURL: ADMIN_ORIGIN,
    viewport: DESKTOP,
    httpCredentials: standHttpCredentials(),
  });
  const page = await admin.newPage();
  await signInAsAdmin(page, {
    email: process.env.E2E_STAGE_ADMIN_EMAIL ?? "",
    password: process.env.DS_STAGE_AGENT_ADMIN_PASSWORD ?? "",
    totpSecret: process.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET ?? "",
  });
  const A = "/v1/admin";
  const direction = await ok(api(page, "POST", `${A}/directions`, { title: `Спортивная медицина ${RUN}` }), "direction");
  const person = async (familyName: string, givenName: string, patronymic: string) => {
    const e = await ok(
      api(page, "POST", `${A}/experts`, {
        familyName,
        givenName,
        patronymic,
        professionalRole: "Травматолог-ортопед",
        // a published registry expert requires these three (012)
        credentials: "к.м.н.",
        affiliation: "ГКБ № 1",
        bio: "Травматолог-ортопед, спортивная травма.",
      }, null, EXPERT_PORTRAIT_PNG_BASE64),
      `expert ${familyName}`,
    );
    await ok(api(page, "POST", `${A}/experts/${e.json.id}/publish`, undefined, e.etag), `expert ${familyName} publish`);
    return { id: e.json.id as string, name: `${familyName} ${givenName} ${patronymic}` };
  };
  // Every taxonomy row carries the run in its name: the registry derives the
  // slug from it and gives up after its retained collision sequence, so a
  // fixed name fails on the persistent stage DB once enough runs have kept it.
  const a = await person(`Кривов${RUN}`, "Михаил", "Маркович");
  const b = await person(`Гаев${RUN}`, "Тимур", "Георгиевич");
  const project = await ok(
    api(page, "POST", `${A}/projects`, { title: `Школа ортопедии ${RUN}`, stage: "running", defaultAudience: "doctors" }),
    "project",
  );
  const projectId = project.json.id as string;
  const school = await ok(
    api(page, "POST", `${A}/learning/schools`, {
      directionId: direction.json.id,
      leadExpertId: a.id,
      projectId,
      slug: `school-series-${RUN}`,
      title: "Школа ортопедии",
    }),
    "school",
  );
  const slug = `series-${RUN}`;
  const course = await ok(
    api(page, "POST", `${A}/learning/courses`, { schoolId: school.json.id, projectId, slug, title: "Спортивная травма колена" }),
    "course",
  );
  const courseId = course.json.id as string;
  const mod = await ok(api(page, "POST", `${A}/learning/modules`, { courseId, title: "Связки и сухожилия" }), "module");
  const lesson = await ok(
    api(page, "POST", `${A}/learning/lessons`, { moduleId: mod.json.id, projectId, title: "Разрыв ПКС у бегуньи" }),
    "lesson",
  );
  let series = await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "interactive-series",
      title: SERIES.title,
      durationMin: 2,
      payload: {
        choice: { heading: SERIES.heading, prompt: SERIES.prompt },
        options: [
          { expertId: a.id, approach: "Стандартный подход" },
          { expertId: b.id, approach: "Регенеративный подход" },
        ],
      },
    }),
    "series",
  );
  const ids = [
    [series.json.payload.intro.partId, PARTS.intro],
    [series.json.payload.options[0].partId, PARTS.a],
    [series.json.payload.options[1].partId, PARTS.b],
  ] as const;
  for (const [partId, part] of ids) {
    series = await ok(
      api(
        page,
        "PUT",
        `${A}/learning/steps/${series.json.id}/parts/${partId}/source`,
        { provider: "youtube", embedRef: part.embedRef, durationSec: part.durationSec },
        series.etag ?? `W/"${series.json.version}"`,
      ),
      `part ${part.embedRef} source`,
    );
  }
  const opt = (text: string, correct: boolean) => ({ text, correct });
  await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 5,
      payload: { kind: "exit", questions: [{ text: "Когда возвращаться к бегу?", options: [opt("Через 6 недель", false), opt("Не раньше 9 месяцев", true)] }] },
    }),
    "exit test",
  );
  const read = await ok(api(page, "GET", `${A}/learning/lessons/${lesson.json.id}`), "lesson read");
  await ok(api(page, "POST", `${A}/learning/lessons/${lesson.json.id}/publish`, undefined, read.etag), "lesson publish");
  const c = await ok(api(page, "GET", `${A}/learning/courses/${courseId}`), "course read");
  await ok(api(page, "POST", `${A}/learning/courses/${courseId}/publish`, undefined, c.etag), "course publish");
  await admin.close();
  return { slug, seriesId: series.json.id as string, names: [a.name, b.name] };
}

test.describe("024 V-19 — the interactive series on the doctor storefront", () => {
  test("024 EARS-37…41: intro → choice → a branch left half-way and resumed → «Шаг засчитан» → the other opinion; full screen keeps the frame; a done series replays from the intro", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const c = await authorCourse(browser);
    const doctor = { email: `e2e-4517-${RUN}@ds.test`, password: `Doc-${RUN}-aA1!` };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const context = await browser.newContext({
      locale: "ru-RU",
      viewport: DESKTOP,
      httpCredentials: standHttpCredentials(),
    });
    if (DARK) await context.addInitScript(DARK_INIT);
    await routeProvider(context);
    const page = await context.newPage();
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    const stepUrl = `${DOCTOR_URL}/courses/${c.slug}/steps/${c.seriesId}`;
    const region = page.getByRole("region", { name: "Видео серии" });
    const frame = page.getByTestId("recording-player-youtube");

    // EARS-39 — the series inside the lesson step: the intro first, no «Пропустить».
    await page.goto(stepUrl);
    await expect(page.getByText("Шаг 1 из 2 · Интерактивная серия · вступление и два мнения", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: SERIES.title })).toBeVisible();
    await expect(region.getByText("Вступление", { exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "Части серии" }).getByRole("listitem")).toHaveCount(3);
    await expect(page.getByText(/Пропустить/)).toHaveCount(0);
    await evidence(page, "series-intro");

    await page.getByRole("button", { name: "Смотреть серию" }).click();
    await expect(frame).toBeVisible();
    expect(await frame.getAttribute("src")).not.toMatch(/[?&]start=/);
    await expect(page.getByText(/Пропустить/)).toHaveCount(0);

    // The intro's end opens the choice over the paused frame.
    const choice = page.getByRole("group", { name: SERIES.heading });
    await expect(choice).toBeVisible({ timeout: 30_000 });
    await expect(frame).toBeVisible();
    await expect(choice.getByText(SERIES.prompt)).toBeVisible();
    // Every option card shows its expert's registry photo, loaded — not an empty slot.
    for (const name of c.names) {
      const img = choice.getByRole("img", { name });
      await expect(img).toBeVisible();
      await expect
        .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))
        .toBe(true);
    }
    await expect(page.getByText(/Пропустить/)).toHaveCount(0);
    await evidence(page, "series-choice");

    // EARS-37 reject path — the API cannot take the pick (one network failure):
    // the choice stays open with the error and no branch plays; picked again,
    // the same event goes out and the branch starts.
    const pickName = `Выбрать мнение: ${c.names[0]}, стандартный подход`;
    const pickIds: string[] = [];
    let dropPick = true;
    await page.route("**/v1/me/learning/facts", async (route) => {
      const body = route.request().postDataJSON() as { kind?: string; eventId?: string } | null;
      if (body?.kind === "branch-chosen") {
        pickIds.push(body.eventId ?? "");
        if (dropPick) {
          dropPick = false;
          return route.abort("failed");
        }
      }
      return route.continue();
    });
    await choice.getByRole("button", { name: pickName }).click();
    await expect(choice.getByText("Не получилось. Попробуйте ещё раз.")).toBeVisible();
    await expect(region.getByText("Мнение 1 из 2")).toHaveCount(0);

    // Pick «Стандартный подход» again; leave half-way once a position past 10 s is stored.
    const stored = page.waitForResponse(
      async (r) =>
        r.url().endsWith("/v1/me/learning/facts") &&
        r.request().postDataJSON()?.kind === "position" &&
        ((await r.json().catch(() => null))?.progress?.positionSec ?? 0) >= 10,
    );
    await choice.getByRole("button", { name: pickName }).click();
    await expect(region.getByText("Мнение 1 из 2")).toBeVisible();
    expect(pickIds).toHaveLength(2);
    expect(pickIds[1]).toBe(pickIds[0]);
    await page.unroute("**/v1/me/learning/facts");
    const positionSec = ((await (await stored).json()) as { progress: { positionSec: number } }).progress.positionSec;
    expect(positionSec).toBeLessThan(PARTS.a.durationSec);
    await page.getByRole("link", { name: /^(Дальше|К пути курса)$/ }).click();
    await expect(page).not.toHaveURL(stepUrl);

    // EARS-40 — the return: the resume form, the step not counted.
    await page.goto(stepUrl);
    const at = `${String(Math.floor(positionSec / 60)).padStart(2, "0")}:${String(positionSec % 60).padStart(2, "0")}`;
    await expect(page.getByText("Шаг пока не засчитан", { exact: true })).toBeVisible();
    await expect(page.getByText("Шаг засчитается, когда вы досмотрите одно из мнений.")).toBeVisible();
    await expect(page.getByText(`Вы остановились на ${at} · ${c.names[0]}, стандартный подход`, { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Шаг 1\. .*Пройден$/ })).toHaveCount(0);
    await evidence(page, "series-resume");
    await page.getByRole("button", { name: `Продолжить с ${at}` }).click();
    await expect(region.getByText("Мнение 1 из 2")).toBeVisible();
    expect(await frame.getAttribute("src")).toMatch(new RegExp(`[?&]start=${positionSec}(&|$)`));

    // EARS-41 — full screen and back: the same frame, the same part, the same address.
    await frame.evaluate((el) => el.setAttribute("data-e2e-mark", "kept"));
    await page.getByRole("button", { name: "На весь экран" }).click();
    const stage = page.getByTestId("series-immersive");
    await expect(stage.getByText("Урок 1 · шаг 1 из 2 · Интерактивная серия")).toBeVisible();
    const collapse = stage.getByRole("button", { name: "Свернуть — вернуться к шагу урока" });
    await expect(collapse).toBeFocused();
    await expect(frame).toHaveAttribute("data-e2e-mark", "kept");
    await expect(page).toHaveURL(stepUrl);
    await axeClean(page);
    await shoot(page, "series-immersive-1280", false);
    await page.setViewportSize(PHONE);
    await expect(collapse).toBeVisible();
    await shoot(page, "series-immersive-390", false);
    await page.setViewportSize(DESKTOP);
    await page.keyboard.press("Enter");
    await expect(stage).toHaveCount(0);
    await expect(frame).toHaveAttribute("data-e2e-mark", "kept");
    await expect(region.getByText("Мнение 1 из 2")).toBeVisible();

    // EARS-39 — the branch's end: «Шаг засчитан», the branch watched, the other opinion offered.
    await expect(page.getByText("Шаг засчитан", { exact: true })).toBeVisible({ timeout: 40_000 });
    const heard = page.getByRole("list", { name: "Мнения врачей" });
    await expect(heard.getByRole("listitem").first().getByText("Просмотрено")).toBeVisible();
    await expect(page.getByRole("link", { name: /^Шаг 1\. .*Пройден$/ })).toHaveCount(0); // «Вы здесь» on screen
    await evidence(page, "series-closing");
    await page.getByRole("button", { name: "Посмотреть другое мнение" }).click();
    await expect(region.getByText("Мнение 2 из 2")).toBeVisible();

    // EARS-40 — a done series replays from the intro.
    await page.goto(stepUrl);
    await expect(region.getByText("Вступление", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Смотреть серию" })).toBeVisible();
    await expect(page.getByText(/Пропустить/)).toHaveCount(0);
    await context.close();
  });
});
