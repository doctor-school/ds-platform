import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import { provisionConfirmedAccount, signInPageThroughHost } from "@ds/e2e/host-sign-in";
import { LESSON_VIDEO_DURATION_SEC, LESSON_VIDEO_PATH } from "@ds/e2e/lesson-video";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test, type Browser, type Page, type Response } from "@playwright/test";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 V-27, stage main part (#4582 AC 3) — lesson video on Kinescope on the
 * REAL admin → NestJS → private bucket → Kinescope → doctor host path, with the
 * encrypted stage Kinescope project whose strict DRM callback is the main
 * slot's `POST /v1/integrations/kinescope/drm-auth` (024-design §10.5).
 *
 * Staff author a one-lesson course through the admin API (no fixture SQL) — two
 * `video` steps and an exit test — and upload the 8 s test video
 * (`@ds/e2e/lesson-video`) into each step on the lesson composition screen
 * (EARS-45). The admin lesson reads show the handoff `uploading → sending →
 * processing → done`; stage receives no Kinescope webhook, so `done` is the
 * reconciliation sweep's (EARS-47, EARS-49, EARS-53). Publish is refused while a
 * video is not `done` (EARS-4), then the lesson and the course are published.
 *
 * A fresh doctor then opens step 1. The step read carries a platform-signed
 * `drmAuthToken` bound to that step's Kinescope video (EARS-50); the step
 * screen mounts the Kinescope IFrame player with it (EARS-52); Kinescope asks
 * the main slot's `drm-auth` before it releases the licence (EARS-51, strict).
 *
 * «Plays» is read from the DS API, not from pixels: the player's `TimeUpdate`
 * clock is the only source of the position facts (EARS-52), and an encrypted
 * video's clock advances only after the licence was released — so the
 * `POST /v1/me/learning/facts` answers, whose `progress.watchedPercent` grows to
 * 100 and whose `changed` marks the step `done` (EARS-10), prove that `drm-auth`
 * answered `200`. The refusal: step 2's own video is mounted with step 1's
 * genuine token — «the same video with a token of another video» — and its clock
 * never moves (no position fact past 0 s, the step not counted) while the
 * player's licence request is refused; the same step with its own token then
 * plays to 100 %, so the refusal is the token's and not the video's.
 *
 * The token swap happens in the page, at the one seam the platform owns: the
 * test loads the Kinescope IFrame API script itself and wraps the factory's
 * `create` before the step screen asks for it (`loadKinescopeFactory` reuses a
 * factory already on `window`), recording the options it is given and, for the
 * negative, replacing `playlist[0].drm.auth.token`. Nothing else of the player,
 * Kinescope or the API is stubbed.
 *
 * SLOT CONDITION — the stage project's DRM callback names the `main` slot's
 * API host only (024-design §10.5 «Stage slots»: never a PR slot), so on any
 * other stand Kinescope would ask an API that did not sign the token's run and
 * strict mode would refuse every play. The test therefore runs only when
 * `E2E_API_URL` (the slot's API origin the runner hands every live leg) is the
 * `api-main.` host, and SKIPS everywhere else — a PR slot, a local stand.
 *
 * Data: everything is this run's own — a direction, an expert, a project, a
 * school, a course, a module, a lesson, three steps, two uploads, a doctor. No
 * golden course is read or changed. Kinescope keeps what each run sends: two
 * 8 s videos (~84 KB masters) and the folder chain «Курсы / <school> / <course>
 * / <module> / <lesson>» (EARS-54), titled by EARS-55; nothing in the product
 * deletes a sent video or a folder, and the test makes no Kinescope call of its
 * own (EARS-53, ADR-0018 §9).
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, E2E_API_URL, MAILPIT_URL, IDP_ISSUER and the
 * stage agent admin (E2E_STAGE_ADMIN_EMAIL, DS_STAGE_AGENT_ADMIN_PASSWORD,
 * DS_STAGE_AGENT_ADMIN_TOTP_SECRET) — the `live/doctor/learning` leg hands all of
 * them (`staffAdmin`, `tools/staging/live-tiers.mjs`); D16 of the key-journey
 * register. Locally: `pnpm e2e:stage main --no-axe --project doctor --grep "V-27"`.
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "E2E_API_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
/** The stage Kinescope project's DRM callback host: the main slot's API (024-design §10.5). */
const DRM_CALLBACK_SLOT = (() => {
  try {
    return new URL(process.env.E2E_API_URL ?? "").hostname.startsWith("api-main.");
  } catch {
    return false;
  }
})();
const DESKTOP = { width: 1280, height: 900 };
const RUN = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
/** The Kinescope IFrame API script the step screen loads (`@ds/event-page` `kinescope-iframe-api.ts`). */
const KINESCOPE_IFRAME_API_SRC = "https://player.kinescope.io/latest/iframe.player.js";
/** Handoff budget: Kinescope's processing plus at most one 5 min sweep period (EARS-49), with slack. */
const HANDOFF_DONE_MS = 15 * 60_000;
/** How long a refused video is watched for a clock that must not move. */
const REFUSAL_WATCH_MS = 30_000;

const STEPS = {
  first: "Разбор случая: начало",
  second: "Разбор случая: продолжение",
} as const;

interface Reply {
  status: number;
  etag: string | null;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** One admin API call from the admin origin: CSRF + `Idempotency-Key` on a write. */
async function api(
  page: Page,
  method: "GET" | "POST",
  path: string,
  payload?: unknown,
  ifMatch?: string | null,
): Promise<Reply> {
  return page.evaluate(
    async ({ method, path, payload, ifMatch }) => {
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
      if (payload !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(payload);
      }
      const res = await fetch(path, { method, credentials: "include", headers, body });
      return { status: res.status, etag: res.headers.get("etag"), json: await res.json().catch(() => null) };
    },
    { method, path, payload, ifMatch },
  );
}

async function ok(reply: Promise<Reply>, what: string): Promise<Reply> {
  const r = await reply;
  expect(r.status, `${what} → ${JSON.stringify(r.json)}`).toBeLessThan(300);
  return r;
}

interface Course {
  slug: string;
  stepIds: [string, string];
}

/**
 * Staff build the course through the admin API, upload the video into both
 * `video` steps on the lesson composition screen, watch the handoff reach
 * `done`, and publish.
 */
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
  const direction = await ok(api(page, "POST", `${A}/directions`, { title: `Кардиология V-27 ${RUN}` }), "direction");
  const expert = await ok(
    api(page, "POST", `${A}/experts`, { familyName: "Лекторов", givenName: "Иван", patronymic: "Петрович", professionalRole: "Кардиолог" }),
    "expert",
  );
  const project = await ok(
    api(page, "POST", `${A}/projects`, { title: "Проверка видео уроков", stage: "running", defaultAudience: "doctors" }),
    "project",
  );
  const projectId = project.json.id as string;
  // The titles name the Kinescope folders and video titles (EARS-54, EARS-55):
  // «E2E V-27» marks the run's own material in the stage project.
  const school = await ok(
    api(page, "POST", `${A}/learning/schools`, {
      directionId: direction.json.id,
      leadExpertId: expert.json.id,
      projectId,
      slug: `school-v27-${RUN}`,
      title: `E2E V-27 ${RUN}`,
    }),
    "school",
  );
  const slug = `v27-${RUN}`;
  const course = await ok(
    api(page, "POST", `${A}/learning/courses`, { schoolId: school.json.id, projectId, slug, title: "Видео урока под DRM" }),
    "course",
  );
  const courseId = course.json.id as string;
  const mod = await ok(api(page, "POST", `${A}/learning/modules`, { courseId, title: "Модуль проверки" }), "module");
  const lesson = await ok(
    api(page, "POST", `${A}/learning/lessons`, { moduleId: mod.json.id, projectId, title: "Урок с видео Kinescope" }),
    "lesson",
  );
  const lessonId = lesson.json.id as string;
  const videoStep = async (title: string) =>
    (
      await ok(
        api(page, "POST", `${A}/learning/steps`, {
          lessonId,
          type: "video",
          title,
          durationMin: 1,
          payload: { durationSec: LESSON_VIDEO_DURATION_SEC },
        }),
        `video step ${title}`,
      )
    ).json.id as string;
  const stepIds: [string, string] = [await videoStep(STEPS.first), await videoStep(STEPS.second)];
  const opt = (text: string, correct: boolean) => ({ text, correct });
  await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId,
      type: "test",
      title: "Итоговый тест",
      durationMin: 5,
      payload: { kind: "exit", questions: [{ text: "Что показал разбор?", options: [opt("Ничего", false), opt("Ход лечения", true)] }] },
    }),
    "exit test",
  );

  // EARS-46 — every state the lesson composition screen reads for the two steps.
  const seen = new Map<string, string[]>(stepIds.map((id) => [id, []]));
  page.on("response", async (r: Response) => {
    if (r.request().method() !== "GET" || !new URL(r.url()).pathname.endsWith(`/learning/lessons/${lessonId}`)) return;
    const body = await r.json().catch(() => null);
    for (const step of body?.steps ?? []) {
      const states = seen.get(step.id);
      const state = step.videoUpload?.state;
      if (states && state && states.at(-1) !== state) states.push(state);
    }
  });

  // EARS-45 — the staff member picks the file and uploads it, step by step.
  await page.goto(`/learning/lessons/${lessonId}`);
  for (const stepId of stepIds) {
    const field = page.getByTestId(`step-${stepId}-video`);
    await expect(field.getByText("Видео ещё не загружали.")).toBeVisible();
    await field.locator('input[type="file"]').setInputFiles(LESSON_VIDEO_PATH);
    const started = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().includes(`/learning/steps/${stepId}/video-uploads`),
    );
    await field.getByRole("button", { name: "Загрузить видео" }).click();
    expect((await started).status(), "the upload start").toBe(201);
    await expect(field.getByText(/Передаётся в Kinescope|Kinescope обрабатывает видео|Готово — видео играет в уроке/)).toBeVisible({
      timeout: 60_000,
    });
  }

  // EARS-4 — the lesson is refused publish while a video is still with Kinescope.
  const first = page.getByTestId(`step-${stepIds[0]}-video`);
  if (!(await first.getByText("Готово — видео играет в уроке").isVisible())) {
    await page.getByRole("button", { name: "Опубликовать урок" }).click();
    await expect(page.getByTestId("publish-refusal")).toContainText("видео ещё не готово в Kinescope — дождитесь «Готово».");
  }

  // EARS-47 / EARS-49 — the sweep learns `done` (stage receives no webhook);
  // the field re-reads every 20 s while Kinescope has the video.
  for (const stepId of stepIds) {
    await expect(page.getByTestId(`step-${stepId}-video`).getByText("Готово — видео играет в уроке")).toBeVisible({
      timeout: HANDOFF_DONE_MS,
    });
  }
  for (const stepId of stepIds) {
    const states = seen.get(stepId) ?? [];
    expect(states.at(-1), `step ${stepId} states ${states.join(" → ")}`).toBe("done");
    // Every state seen is in handoff order; `done` was preceded by Kinescope holding the video.
    const order = ["uploading", "sending", "processing", "done"];
    expect(states.map((s) => order.indexOf(s))).toEqual([...states.map((s) => order.indexOf(s))].sort((a, b) => a - b));
    expect(states.some((s) => s === "sending" || s === "processing"), `step ${stepId} states ${states.join(" → ")}`).toBe(true);
  }

  // The steps' sources are now the Kinescope videos (EARS-44, EARS-47).
  const read = await ok(api(page, "GET", `${A}/learning/lessons/${lessonId}`), "lesson read");
  for (const stepId of stepIds) {
    const step = (read.json.steps as { id: string; source: { provider: string; embedRef: string } | null }[]).find((s) => s.id === stepId);
    expect(step?.source?.provider).toBe("kinescope");
  }
  await page.reload();
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(page.getByRole("button", { name: "Снять с публикации" })).toBeVisible();
  const c = await ok(api(page, "GET", `${A}/learning/courses/${courseId}`), "course read");
  await ok(api(page, "POST", `${A}/learning/courses/${courseId}/publish`, undefined, c.etag), "course publish");
  await admin.close();
  return { slug, stepIds };
}

interface Mounted {
  url: string;
  token: string | null;
}

/**
 * Loads the Kinescope IFrame API into the step page and wraps the factory's
 * `create`: it records what the step screen passes and, given `swapToken`,
 * plays the video with that token instead of the step read's.
 */
async function armKinescope(page: Page, swapToken: string | null) {
  await page.addScriptTag({ url: KINESCOPE_IFRAME_API_SRC });
  await page.waitForFunction(() => Boolean((window as any).Kinescope?.IframePlayer)); // eslint-disable-line @typescript-eslint/no-explicit-any
  await page.evaluate((swap) => {
    const w = window as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const factory = w.Kinescope.IframePlayer;
    const create = factory.create.bind(factory);
    w.__v27Mounted = [];
    factory.create = (elementId: string, options: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const item = options?.playlist?.[0];
      w.__v27Mounted.push({ url: options?.url ?? "", token: item?.drm?.auth?.token ?? null });
      if (swap && item?.drm?.auth) item.drm.auth.token = swap;
      return create(elementId, options);
    };
  }, swapToken);
}

async function mounted(page: Page): Promise<Mounted> {
  await expect.poll(() => page.evaluate(() => ((window as any).__v27Mounted ?? []).length)).toBe(1); // eslint-disable-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).__v27Mounted[0] as Mounted); // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** The `vid` claim of a platform DRM token (a compact JWT; the payload is not secret). */
function tokenVideoId(token: string): string {
  const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { vid?: string };
  return payload.vid ?? "";
}

interface Progress {
  positionSec: number;
  watchedPercent: number;
  done: boolean;
}

/** Every accepted position fact of one step: the server's clamped position, watched share and the step's `done`. */
function watchFacts(page: Page, stepId: string): Progress[] {
  const seen: Progress[] = [];
  page.on("response", async (r) => {
    if (r.request().method() !== "POST" || !r.url().endsWith("/v1/me/learning/facts")) return;
    const sent = r.request().postDataJSON() as { kind?: string; stepId?: string } | null;
    if (sent?.kind !== "position" || sent.stepId !== stepId || r.status() >= 300) return;
    const body = (await r.json().catch(() => null)) as {
      progress: { positionSec: number; watchedPercent: number } | null;
      changed: { itemKind: string; itemId: string; status: string }[];
    } | null;
    if (!body?.progress) return;
    seen.push({
      ...body.progress,
      done: body.changed.some((c) => c.itemKind === "step" && c.itemId === stepId && c.status === "done"),
    });
  });
  return seen;
}

/** Kinescope's own requests the player makes (the licence requests among them), for the record and the refusal. */
function watchKinescope(page: Page): string[] {
  const seen: string[] = [];
  page.on("response", (r) => {
    const host = new URL(r.url()).hostname;
    if (!/(^|\.)kinescope\.io$/.test(host) || /\.(js|css|woff2?|png|svg|jpe?g|webp|ts|m4s|mp4|m3u8)(\?|$)/.test(r.url())) return;
    seen.push(`${r.status()} ${r.request().method()} ${host}${new URL(r.url()).pathname}`);
  });
  return seen;
}

test.describe("024 V-27 — lesson video on Kinescope on the stage main slot", () => {
  test.skip(
    !DRM_CALLBACK_SLOT,
    "the stage Kinescope project's strict DRM callback is the main slot's API (024-design §10.5); this stand is not it",
  );

  test("024 EARS-4, 44…47, 49…52: staff upload a video into a step, the handoff reaches «Готово» and the lesson publishes; a doctor plays it under strict DRM to «Просмотрено 100 %»; the same video with another video's token does not play", async ({
    browser,
  }) => {
    test.setTimeout(30 * 60_000);
    const course = await authorCourse(browser);
    const doctor = { email: `e2e-4582-${RUN}@ds.test`, password: `Doc-${RUN}-aA1!` };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const context = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP, httpCredentials: standHttpCredentials() });
    const page = await context.newPage();
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    const kinescope = watchKinescope(page);
    const stepUrl = (id: string) => `${DOCTOR_URL}/courses/${course.slug}/steps/${id}`;
    const watched = page.getByText(/^Просмотрено 100\s%$/);
    const [firstId, secondId] = course.stepIds;

    // EARS-50/51/52 — step 1 with its own token: the clock moves, the share grows to 100 %.
    const first = watchFacts(page, firstId);
    await page.goto(stepUrl(firstId));
    await expect(page.getByRole("heading", { name: STEPS.first })).toBeVisible();
    await armKinescope(page, null);
    await expect(page.getByRole("button", { name: "Смотреть видео" })).toBeEnabled();
    await page.getByRole("button", { name: "Смотреть видео" }).click();
    const own = await mounted(page);
    const firstVideo = own.url.split("/").pop() ?? "";
    expect(own.token, "the step read carries a DRM token (EARS-50)").toBeTruthy();
    expect(tokenVideoId(own.token!)).toBe(firstVideo);
    await expect(page.getByTestId("recording-player-kinescope")).toBeVisible();
    await expect(watched).toBeVisible({ timeout: 90_000 });
    expect(first.length, "position facts of step 1").toBeGreaterThanOrEqual(2);
    expect(first.map((p) => p.watchedPercent)).toEqual([...first.map((p) => p.watchedPercent)].sort((a, b) => a - b));
    expect(first.at(-1)?.watchedPercent).toBe(100);
    expect(first.some((p) => p.positionSec > 0 && p.watchedPercent > 0 && p.watchedPercent < 100), "a share between 0 and 100 %").toBe(true);
    expect(first.some((p) => p.done), "the step counted").toBe(true);
    await expect(page.getByRole("link", { name: "Дальше" })).toBeVisible();
    test.info().annotations.push({ type: "kinescope (own token)", description: kinescope.join(" | ") });

    // EARS-51 — step 2's video with step 1's genuine token: refused, the clock never moves.
    kinescope.length = 0;
    const refused = watchFacts(page, secondId);
    await page.goto(stepUrl(secondId));
    await expect(page.getByRole("heading", { name: STEPS.second })).toBeVisible();
    await armKinescope(page, own.token);
    await page.getByRole("button", { name: "Смотреть видео" }).click();
    const foreign = await mounted(page);
    const secondVideo = foreign.url.split("/").pop() ?? "";
    expect(secondVideo).not.toBe(firstVideo);
    expect(tokenVideoId(foreign.token!)).toBe(secondVideo);
    await page.waitForTimeout(REFUSAL_WATCH_MS);
    expect(refused.filter((p) => p.positionSec > 0), "no position past 0 s with a foreign token").toEqual([]);
    await expect(watched).toHaveCount(0);
    test.info().annotations.push({ type: "kinescope (foreign token)", description: kinescope.join(" | ") });

    // The control: the same step with its own token plays — the refusal was the token's.
    kinescope.length = 0;
    const control = watchFacts(page, secondId);
    await page.goto(stepUrl(secondId));
    await armKinescope(page, null);
    await page.getByRole("button", { name: "Смотреть видео" }).click();
    expect((await mounted(page)).url).toBe(foreign.url);
    await expect(watched).toBeVisible({ timeout: 90_000 });
    expect(control.at(-1)?.watchedPercent).toBe(100);
    test.info().annotations.push({ type: "kinescope (control)", description: kinescope.join(" | ") });
    await context.close();
  });
});
