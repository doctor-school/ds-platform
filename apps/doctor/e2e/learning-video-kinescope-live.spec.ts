import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";
import {
  LESSON_VIDEO_DURATION_SEC,
  LESSON_VIDEO_PATH,
} from "@ds/e2e/lesson-video";
import {
  PLAYER_SIGNAL_BINDING,
  watchOwnSite,
  watchProvider,
  type PlayerSignal,
} from "@ds/e2e/provider-evidence";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import {
  chromium,
  expect,
  test,
  type Browser,
  type Page,
  type Response,
} from "@playwright/test";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 V-27, stage main part (#4582 AC 3) — lesson video on Kinescope on the
 * REAL admin → NestJS → private bucket → Kinescope → doctor host path, with the
 * encrypted stage Kinescope project whose strict DRM callback is the main
 * slot's `POST /v1/integrations/kinescope/drm-auth` (024-design §10.5).
 *
 * Staff author a one-lesson course through the admin API (no fixture SQL) — two
 * `video` steps and an exit test — and upload the 25 s test video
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
 * answered `200`; the player's own licence request (`license.kinescope.io/…/
 * <video>/acquire/widevine`) is answered `200` too. The refusal: step 2's own
 * video is mounted with step 1's genuine token — «the same video with a token of
 * another video» — and its clock never moves (no position fact past 0 s, the
 * step not counted) while its licence request is refused with a 4xx (`drm-auth`
 * answered 403); the same step with its own token then plays to 100 % with a
 * `200` licence, so the refusal is the token's and not the video's.
 *
 * The token swap happens in the page, at the one seam the platform owns: the
 * test loads the Kinescope IFrame API script itself and wraps the factory's
 * `create` before the step screen asks for it (`loadKinescopeFactory` reuses a
 * factory already on `window`), recording the options it is given and, for the
 * negative, replacing `playlist[0].drm.auth.token`. Nothing else of the player,
 * Kinescope or the API is stubbed.
 *
 * SLOT CONDITION — 024-design §10.5 «Verification split»: strict DRM playback
 * end to end is checked on the stage main slot after the merge, since only
 * `main` is the stage project's callback. Stage slots share one signing key and
 * `drm-auth` is stateless, so a PR slot's play would verify on `main` too — but
 * it would prove `main`'s `drm-auth`, never the PR slot's own; the PR slot's
 * share is the upload, the handoff and the V-24 `drm-auth` contract. The test
 * therefore runs only when `E2E_API_URL` (the slot's API origin the runner
 * hands every live leg) is the `api-main.` host, and SKIPS everywhere else — a
 * PR slot, a local stand.
 *
 * PLAYER BROWSER — the stage project's videos are Widevine-encrypted, and
 * Playwright's bundled Chromium carries no Widevine CDM (Shaka 6001
 * «ERR-DRM-UNSUPPORTED», no licence request). The doctor's context therefore
 * runs in Google Chrome (`channel: "chrome"`, installed by the stage workflow's
 * `playwright install … chrome`) without Playwright's default
 * `--disable-component-update`, which keeps Chrome from loading its CDM. A
 * separate precondition test asserts Widevine in exactly that launch; it does
 * not need the DRM callback, so it runs on every slot and FAILS (never skips)
 * when the CDM is missing.
 *
 * Data: the run's course, module, lesson, three steps, two uploads and doctor
 * are its own; the school (with its direction, expert and project) is one
 * test-owned school, `e2e-v27-lesson-video`, found by its unique slug or created
 * on the first run. No golden course is read or changed. Kinescope keeps what
 * each run sends: two 25 s videos (~240 KB masters) — in the project root today;
 * once the EARS-54 folder layout (#4591) ships, under the one school folder
 * «Курсы / E2E V-27 / <course> / <module> / <lesson>». Nothing in the product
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
    return new URL(process.env.E2E_API_URL ?? "").hostname.startsWith(
      "api-main.",
    );
  } catch {
    return false;
  }
})();
const DESKTOP = { width: 1280, height: 900 };
const RUN = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
/** The Kinescope IFrame API script the step screen loads (`@ds/room` `kinescope-iframe-api.ts`). */
const KINESCOPE_IFRAME_API_SRC =
  "https://player.kinescope.io/latest/iframe.player.js";
/**
 * Handoff budget, ONE for both uploads (they are sent one after the other and
 * Kinescope processes them side by side): Kinescope's processing plus at most
 * one sweep period (EARS-49; a minute on a slot, #5178), with slack. One shared deadline keeps a slow
 * handoff a named D16 failure well inside the `stage-suite` job budget.
 */
const HANDOFF_DONE_MS = 15 * 60_000;
/** How long a refused video is watched, from its refused licence, for a clock that must not move. */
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
      const res = await fetch(path, {
        method,
        credentials: "include",
        headers,
        body,
      });
      return {
        status: res.status,
        etag: res.headers.get("etag"),
        json: await res.json().catch(() => null),
      };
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

/** The test-owned school every run's course goes under (unique slug, so a lookup finds it). */
const SCHOOL_SLUG = "e2e-v27-lesson-video";

/**
 * Finds the test-owned school by its slug, or creates it (with its own
 * direction, expert and project) on the first run. Each run's course, module and
 * lesson are its own; the one school keeps the runs under one «Курсы / E2E V-27»
 * Kinescope folder once the EARS-54 layout ships, not a new school folder a run.
 * A concurrent first run that wins the create leaves this one's create refused
 * on the slug; the re-read then finds the winner's school.
 */
async function testSchool(
  page: Page,
): Promise<{ schoolId: string; projectId: string }> {
  const A = "/v1/admin";
  type School = { id: string; slug: string; projectId: string };
  const find = async () =>
    (
      (await ok(api(page, "GET", `${A}/learning/schools`), "schools")).json
        .data as School[]
    ).find((s) => s.slug === SCHOOL_SLUG);
  let school = await find();
  let created = "";
  if (!school) {
    const direction = await ok(
      api(page, "POST", `${A}/directions`, {
        title: `Кардиология V-27 ${RUN}`,
      }),
      "direction",
    );
    const expert = await ok(
      api(page, "POST", `${A}/experts`, {
        familyName: "Лекторов",
        givenName: "Иван",
        patronymic: "Петрович",
        professionalRole: "Кардиолог",
      }),
      "expert",
    );
    const project = await ok(
      api(page, "POST", `${A}/projects`, {
        title: "Проверка видео уроков",
        stage: "running",
        defaultAudience: "doctors",
      }),
      "project",
    );
    // The title names the school's Kinescope folder (EARS-54, EARS-55): «E2E V-27»
    // marks the test's own material in the stage project.
    const reply = await api(page, "POST", `${A}/learning/schools`, {
      directionId: direction.json.id,
      leadExpertId: expert.json.id,
      projectId: project.json.id,
      slug: SCHOOL_SLUG,
      title: "E2E V-27",
    });
    created = `${reply.status} ${JSON.stringify(reply.json)}`;
    school = await find();
  }
  expect(
    school,
    `the test school «${SCHOOL_SLUG}» (create → ${created})`,
  ).toBeTruthy();
  return { schoolId: school!.id, projectId: school!.projectId };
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
  const { schoolId, projectId } = await testSchool(page);
  const slug = `v27-${RUN}`;
  const course = await ok(
    api(page, "POST", `${A}/learning/courses`, {
      schoolId,
      projectId,
      slug,
      title: "Видео урока под DRM",
    }),
    "course",
  );
  const courseId = course.json.id as string;
  const mod = await ok(
    api(page, "POST", `${A}/learning/modules`, {
      courseId,
      title: "Модуль проверки",
    }),
    "module",
  );
  const lesson = await ok(
    api(page, "POST", `${A}/learning/lessons`, {
      moduleId: mod.json.id,
      projectId,
      title: "Урок с видео Kinescope",
    }),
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
  const stepIds: [string, string] = [
    await videoStep(STEPS.first),
    await videoStep(STEPS.second),
  ];
  const opt = (text: string, correct: boolean) => ({ text, correct });
  await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId,
      type: "test",
      title: "Итоговый тест",
      durationMin: 5,
      payload: {
        kind: "exit",
        questions: [
          {
            text: "Что показал разбор?",
            options: [opt("Ничего", false), opt("Ход лечения", true)],
          },
        ],
      },
    }),
    "exit test",
  );

  // EARS-46 — every state the lesson composition screen reads for the two steps.
  const seen = new Map<string, string[]>(stepIds.map((id) => [id, []]));
  page.on("response", async (r: Response) => {
    if (
      r.request().method() !== "GET" ||
      !new URL(r.url()).pathname.endsWith(`/learning/lessons/${lessonId}`)
    )
      return;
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
      (r) =>
        r.request().method() === "POST" &&
        r.url().includes(`/learning/steps/${stepId}/video-uploads`),
    );
    await field.getByRole("button", { name: "Загрузить видео" }).click();
    expect((await started).status(), "the upload start").toBe(201);
    await expect(
      field.getByText(
        /Передаётся в Kinescope|Kinescope обрабатывает видео|Готово — видео играет в уроке/,
      ),
    ).toBeVisible({
      timeout: 60_000,
    });
  }

  // EARS-4 — the lesson is refused publish while a video is still with Kinescope.
  // Step 2 was sent last, so it is the one still with Kinescope if any is; when
  // both already read «Готово» no refusal is due, and the run says so rather
  // than letting a green D16 hide a check it did not make.
  const notDone = [];
  for (const stepId of stepIds)
    if (
      !(await page
        .getByTestId(`step-${stepId}-video`)
        .getByText("Готово — видео играет в уроке")
        .isVisible())
    )
      notDone.push(stepId);
  if (notDone.length > 0) {
    await page.getByRole("button", { name: "Опубликовать урок" }).click();
    await expect(page.getByTestId("publish-refusal")).toContainText(
      "видео ещё не готово в Kinescope — дождитесь «Готово».",
    );
  } else {
    const why =
      "not checked: both videos were already «Готово» when the uploads ended";
    test
      .info()
      .annotations.push({ type: "EARS-4 refused publish", description: why });
    console.log(`V-27 EARS-4 refused publish: ${why}`);
  }

  // EARS-47 / EARS-49 — the sweep learns `done` (stage receives no webhook);
  // the field re-reads every 20 s while Kinescope has the video.
  const handoffDeadline = Date.now() + HANDOFF_DONE_MS;
  for (const stepId of stepIds) {
    await expect(
      page
        .getByTestId(`step-${stepId}-video`)
        .getByText("Готово — видео играет в уроке"),
    ).toBeVisible({
      timeout: Math.max(1_000, handoffDeadline - Date.now()),
    });
  }
  for (const stepId of stepIds) {
    const states = seen.get(stepId) ?? [];
    expect(states.at(-1), `step ${stepId} states ${states.join(" → ")}`).toBe(
      "done",
    );
    // Every state seen is in handoff order; `done` was preceded by Kinescope holding the video.
    const order = ["uploading", "sending", "processing", "done"];
    expect(states.map((s) => order.indexOf(s))).toEqual(
      [...states.map((s) => order.indexOf(s))].sort((a, b) => a - b),
    );
    expect(
      states.some((s) => s === "sending" || s === "processing"),
      `step ${stepId} states ${states.join(" → ")}`,
    ).toBe(true);
  }

  // The steps' sources are now the Kinescope videos (EARS-44, EARS-47).
  const read = await ok(
    api(page, "GET", `${A}/learning/lessons/${lessonId}`),
    "lesson read",
  );
  for (const stepId of stepIds) {
    const step = (
      read.json.steps as {
        id: string;
        source: { provider: string; embedRef: string } | null;
      }[]
    ).find((s) => s.id === stepId);
    expect(step?.source?.provider).toBe("kinescope");
  }
  await page.reload();
  await page.getByRole("button", { name: "Опубликовать урок" }).click();
  await expect(
    page.getByRole("button", { name: "Снять с публикации" }),
  ).toBeVisible();
  const c = await ok(
    api(page, "GET", `${A}/learning/courses/${courseId}`),
    "course read",
  );
  await ok(
    api(
      page,
      "POST",
      `${A}/learning/courses/${courseId}/publish`,
      undefined,
      c.etag,
    ),
    "course publish",
  );
  await admin.close();
  return { slug, stepIds };
}

interface Mounted {
  url: string;
  token: string | null;
}

/** The slice of the Kinescope IFrame API and of the step screen's options the test touches. */
interface KinescopeOptions {
  url?: string;
  playlist?: { drm?: { auth?: { token?: string } } }[];
}
interface KinescopeEventLike {
  data?: unknown;
}
interface KinescopePlayerLike {
  Events?: Record<string, string>;
  on?: (type: string, handler: (event: KinescopeEventLike) => void) => unknown;
}
interface KinescopeWindow {
  Kinescope?: {
    IframePlayer?: {
      create: (elementId: string, options: KinescopeOptions) => unknown;
    };
  };
  __v27Mounted?: Mounted[];
  /** The page binding {@link observeDoctorPage} exposes for the player's timeline. */
  __v27Player?: (line: string) => void;
}

/** The Kinescope IFrame API events the timeline records (those the factory's `Events` names). */
const PLAYER_EVENTS = [
  "Ready",
  "Loaded",
  "Play",
  "Playing",
  "Waiting",
  "Ended",
  "Error",
  "Destroy",
] as const;

/**
 * Loads the Kinescope IFrame API into the step page and wraps the factory's
 * `create`: it records what the step screen passes and, given `swapToken`,
 * plays the video with that token instead of the step read's. The wrap also
 * reports the player's timeline to {@link observeDoctorPage} — the created
 * player's own events (an `Error` with its payload), a rejected `create`, the
 * first `TimeUpdate` and the moment the step screen shows its unavailability
 * state — so a failed run names which of the player's failure inputs fired
 * (the player's `Error`, a rejected factory, or the load watchdog when neither
 * came and `create` never resolved). The clock, the end and an `Error` also go to
 * the provider record (`@ds/e2e/provider-evidence`, #4844). Listening adds handlers
 * beside the step screen's; it changes nothing the screen reads.
 */
async function armKinescope(page: Page, swapToken: string | null) {
  await page.addScriptTag({ url: KINESCOPE_IFRAME_API_SRC });
  await page.waitForFunction(() =>
    Boolean((window as KinescopeWindow).Kinescope?.IframePlayer),
  );
  await page.evaluate(
    ({ swap, events, binding }) => {
      const w = window as KinescopeWindow;
      const signal = (s: PlayerSignal) =>
        (window as unknown as Record<string, (s: PlayerSignal) => void>)[
          binding
        ]?.(s);
      const factory = w.Kinescope!.IframePlayer!;
      const create = factory.create.bind(factory);
      const seen: Mounted[] = [];
      w.__v27Mounted = seen;
      const note = (line: string) => w.__v27Player?.(line);
      const payload = (value: unknown) => {
        try {
          return (JSON.stringify(value) ?? "").slice(0, 400);
        } catch {
          return String(value).slice(0, 400);
        }
      };
      new MutationObserver((_, observer) => {
        if (
          document.querySelector('[data-testid="recording-player-unavailable"]')
        ) {
          note("the step screen shows «Видео временно недоступно»");
          observer.disconnect();
        }
      }).observe(document.body, { childList: true, subtree: true });
      factory.create = (elementId, options) => {
        const item = options?.playlist?.[0];
        seen.push({
          url: options?.url ?? "",
          token: item?.drm?.auth?.token ?? null,
        });
        if (swap && item?.drm?.auth) item.drm.auth.token = swap;
        note("create");
        const created = create(elementId, options);
        Promise.resolve(created).then(
          (player) => {
            const p = player as KinescopePlayerLike;
            note("create resolved");
            const names = p?.Events ?? {};
            for (const name of events) {
              const type = names[name];
              if (type)
                p.on?.(type, (e) =>
                  note(name === "Error" ? `Error ${payload(e?.data)}` : name),
                );
            }
            let clock = false;
            if (names.TimeUpdate)
              p.on?.(names.TimeUpdate, (e) => {
                if (!clock) note("first TimeUpdate");
                clock = true;
                const sec = (e?.data as { currentTime?: unknown } | undefined)
                  ?.currentTime;
                if (typeof sec === "number") signal({ kind: "clock", sec });
              });
            if (names.Ended)
              p.on?.(names.Ended, () => signal({ kind: "ended" }));
            if (names.Error)
              p.on?.(names.Error, (e) => {
                // The payload names its code, category and the HTTP answer behind it.
                const error = (e?.data ?? {}) as {
                  code?: unknown;
                  category?: unknown;
                  context?: { httpStatus?: unknown };
                };
                const status = error.context?.httpStatus;
                signal({
                  kind: "error",
                  ...(typeof error.code === "string"
                    ? { code: error.code }
                    : {}),
                  ...(typeof error.category === "string"
                    ? { category: error.category }
                    : {}),
                  ...(typeof status === "number" ? { httpStatus: status } : {}),
                });
              });
          },
          (error: unknown) =>
            note(
              `create rejected: ${(error as Error)?.message ?? payload(error)}`,
            ),
        );
        return created;
      };
    },
    {
      swap: swapToken,
      events: PLAYER_EVENTS,
      binding: PLAYER_SIGNAL_BINDING,
    },
  );
}

async function mounted(page: Page): Promise<Mounted> {
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as KinescopeWindow).__v27Mounted?.length ?? 0,
      ),
    )
    .toBe(1);
  return page.evaluate(() => (window as KinescopeWindow).__v27Mounted![0]!);
}

/** The `vid` claim of a platform DRM token (a compact JWT; the payload is not secret). */
function tokenVideoId(token: string): string {
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
  ) as { vid?: string };
  return payload.vid ?? "";
}

/**
 * The doctor's player browser: Google Chrome with its Widevine CDM. Playwright
 * launches Chrome with `--disable-component-update`, which keeps the CDM
 * component from loading, so that one default is dropped.
 */
function launchPlayerBrowser(): Promise<Browser> {
  return chromium.launch({
    channel: "chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-component-update"],
  });
}

/** The key system the page is granted for Widevine, or why not. */
function widevine(page: Page): Promise<string> {
  return page.evaluate(async () => {
    try {
      const access = await navigator.requestMediaKeySystemAccess(
        "com.widevine.alpha",
        [
          {
            initDataTypes: ["cenc"],
            videoCapabilities: [
              { contentType: 'video/mp4; codecs="avc1.42E01E"' },
            ],
            audioCapabilities: [
              { contentType: 'audio/mp4; codecs="mp4a.40.2"' },
            ],
          },
        ],
      );
      return access.keySystem;
    } catch (error) {
      return `unavailable: ${(error as Error).message}`;
    }
  });
}

/** Widevine in the doctor's player page — a loud failure, never a skip. */
async function expectWidevine(page: Page): Promise<void> {
  await expect
    .poll(() => widevine(page), {
      message: "Google Chrome's Widevine CDM for the Kinescope DRM player",
      timeout: 60_000,
    })
    .toBe("com.widevine.alpha");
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
    if (
      r.request().method() !== "POST" ||
      !r.url().endsWith("/v1/me/learning/facts")
    )
      return;
    const sent = r.request().postDataJSON() as {
      kind?: string;
      stepId?: string;
    } | null;
    if (
      sent?.kind !== "position" ||
      sent.stepId !== stepId ||
      r.status() >= 300
    )
      return;
    const body = (await r.json().catch(() => null)) as {
      progress: { positionSec: number; watchedPercent: number } | null;
      changed: { itemKind: string; itemId: string; status: string }[];
    } | null;
    if (!body?.progress) return;
    seen.push({
      ...body.progress,
      done: body.changed.some(
        (c) =>
          c.itemKind === "step" && c.itemId === stepId && c.status === "done",
      ),
    });
  });
  return seen;
}

/** A URL as host + path: no query string, no fragment (they can carry tokens). */
function hostPath(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return raw.split(/[?#]/)[0] ?? "";
  }
}

/** Free text (a console line, an error payload) with URL queries and JWTs removed. */
function scrub(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/g, "$1")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "<jwt>")
    .slice(0, 400);
}

const KINESCOPE_HOST = /(^|\.)kinescope\.io$/;
/** Lines printed per phase and kind. */
const PRINTED_LINES = 60;
/** Media segments and static assets: many, and their status says little — kept only when refused. */
const KINESCOPE_ASSET =
  /\.(js|css|woff2?|png|svg|jpe?g|webp|ts|m4s|mp4|m4v|m4a)$/;

/**
 * Everything the doctor's page shows of the play, by phase: Kinescope's
 * requests (the licence requests among them, and any refused or failed one),
 * a refused DS API call, the console errors and warnings of the page and of the
 * Kinescope frame, and the player timeline {@link armKinescope} reports. All of
 * it is host + path or scrubbed text — no query string, no token — stamped with
 * the seconds since the phase began (the step screen's Kinescope watchdog,
 * `KINESCOPE_PLAYER_LOAD_TIMEOUT_MS`, is a deadline from the mount to the IFrame
 * API handshake — `create` resolving). `record`
 * prints a phase on the way; `flush` prints every phase not yet printed, and the
 * test calls it in `finally`, so a FAILED run still names what it saw.
 */
async function observeDoctorPage(page: Page) {
  const seen: {
    phase: string;
    kind: "request" | "player";
    line: string;
    /** Seconds since the phase began: the player's load watchdog is a deadline. */
    at: number;
  }[] = [];
  const printed = new Set<string>();
  let phase = "sign-in";
  let began = Date.now();
  const push = (kind: "request" | "player", line: string) =>
    seen.push({ phase, kind, line, at: (Date.now() - began) / 1000 });
  await page.exposeFunction("__v27Player", (line: string) =>
    push("player", scrub(line)),
  );
  page.on("response", (r) => {
    const url = new URL(r.url());
    const kinescope = KINESCOPE_HOST.test(url.hostname);
    const refusedApi = url.pathname.startsWith("/v1/") && r.status() >= 400;
    if (!kinescope && !refusedApi) return;
    if (kinescope && KINESCOPE_ASSET.test(url.pathname) && r.status() < 400)
      return;
    push(
      "request",
      `${r.status()} ${r.request().method()} ${hostPath(r.url())}`,
    );
  });
  page.on("requestfailed", (r) => {
    if (!KINESCOPE_HOST.test(new URL(r.url()).hostname)) return;
    push(
      "request",
      `FAILED ${r.method()} ${hostPath(r.url())} (${r.failure()?.errorText ?? "?"})`,
    );
  });
  page.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    const from = hostPath(m.location().url ?? "").split("/")[0] || "page";
    push("player", `console ${m.type()} [${from}] ${scrub(m.text())}`);
  });
  page.on("pageerror", (e) => push("player", `pageerror ${scrub(e.message)}`));

  const of = (p: string, kind: "request" | "player") =>
    seen.filter((o) => o.phase === p && o.kind === kind);
  const print = (p: string) => {
    printed.add(p);
    for (const [kind, label] of [
      ["request", "kinescope"],
      ["player", "player"],
    ] as const) {
      const all = of(p, kind).map((o) => `+${o.at.toFixed(1)} s ${o.line}`);
      // A chatty player must not drown the run log: the first lines carry the cause.
      const text =
        [
          ...all.slice(0, PRINTED_LINES),
          ...(all.length > PRINTED_LINES
            ? [`+${all.length - PRINTED_LINES} more`]
            : []),
        ].join(" | ") || "none";
      test
        .info()
        .annotations.push({ type: `${label} (${p})`, description: text });
      console.log(`V-27 ${label} (${p}): ${text}`);
    }
  };
  return {
    /** Starts a phase: what is seen from now on is filed under it. */
    phase(next: string) {
      phase = next;
      began = Date.now();
    },
    /** Kinescope's (and refused DS API) requests of one phase, `<status> <method> <host><path>`. */
    requests: (p: string) => of(p, "request").map((o) => o.line),
    /** The player timeline of one phase ({@link armKinescope}), in order. */
    player: (p: string) => of(p, "player").map((o) => o.line),
    record: print,
    /** Prints every phase seen and not yet printed (the failing one among them). */
    flush() {
      for (const p of new Set(seen.map((o) => o.phase)))
        if (!printed.has(p)) print(p);
    },
  };
}

// Not gated on the slot: it needs no DRM callback, only the player browser, so
// every slot's run proves the runner's Chrome can play the stage project's video.
test("024 V-27 precondition: the doctor's player browser, Google Chrome, grants Widevine (com.widevine.alpha) for the Kinescope DRM player", async () => {
  const chrome = await launchPlayerBrowser();
  try {
    const context = await chrome.newContext({
      httpCredentials: standHttpCredentials(),
    });
    const page = await context.newPage();
    await page.goto(`${DOCTOR_URL}/`);
    await expectWidevine(page);
    test.info().annotations.push({
      type: "player browser",
      description: `Google Chrome ${chrome.version()}`,
    });
  } finally {
    await chrome.close();
  }
});

/** The answers to the player's licence requests for one Kinescope video, in order. */
function licences(requests: string[], videoId: string): number[] {
  const licence = new RegExp(
    `^(\\d{3}) POST license\\.kinescope\\.io/.*/${videoId}/acquire/`,
  );
  return requests.flatMap((line) => {
    const match = licence.exec(line);
    return match ? [Number(match[1])] : [];
  });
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
    // A failed call of our own site anywhere in this test, the authoring included,
    // rules an outage of Kinescope out (#4844). EARS-4 asks for one refused publish.
    const ownSite = watchOwnSite(
      DOCTOR_URL,
      (method, path) =>
        method === "POST" && /\/learning\/lessons\/[^/]+\/publish$/.test(path),
    );
    ownSite.watch(browser);
    const course = await authorCourse(browser);
    const doctor = {
      email: `e2e-4582-${RUN}@ds.test`,
      password: `Doc-${RUN}-aA1!`,
    };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const chrome = await launchPlayerBrowser();
    ownSite.watch(chrome);
    let evidence: Awaited<ReturnType<typeof observeDoctorPage>> | null = null;
    try {
      const context = await chrome.newContext({
        locale: "ru-RU",
        viewport: DESKTOP,
        httpCredentials: standHttpCredentials(),
      });
      const page = await context.newPage();
      await signInPageThroughHost(page, DOCTOR_URL, doctor);
      ownSite.signedIn();
      await expectWidevine(page);
      evidence = await observeDoctorPage(page);
      const seen = evidence;
      // Each wait for Kinescope's player below is a `step` of this record, so a
      // failure there says whether Kinescope itself failed (#4844).
      const kinescope = await watchProvider(page, "Kinescope", ownSite);
      const stepUrl = (id: string) =>
        `${DOCTOR_URL}/courses/${course.slug}/steps/${id}`;
      const watched = page.getByText(/^Просмотрено 100\s%$/);
      const [firstId, secondId] = course.stepIds;

      // EARS-50/51/52 — step 1 with its own token: the clock moves, the share grows to 100 %.
      seen.phase("own token");
      const first = watchFacts(page, firstId);
      await page.goto(stepUrl(firstId));
      await expect(
        page.getByRole("heading", { name: STEPS.first }),
      ).toBeVisible();
      kinescope.reset();
      await kinescope.step("own token: the player script", () =>
        armKinescope(page, null),
      );
      await expect(
        page.getByRole("button", { name: "Смотреть видео" }),
      ).toBeEnabled();
      await page.getByRole("button", { name: "Смотреть видео" }).click();
      const own = await mounted(page);
      const firstVideo = own.url.split("/").pop() ?? "";
      expect(
        own.token,
        "the step read carries a DRM token (EARS-50)",
      ).toBeTruthy();
      expect(tokenVideoId(own.token!)).toBe(firstVideo);
      await expect(
        page.getByTestId("recording-player-kinescope"),
      ).toBeVisible();
      await kinescope.step("own token: the video plays", () =>
        expect(watched).toBeVisible({ timeout: 90_000 }),
      );
      // The fact answers are read asynchronously; the last one may trail the label.
      await expect.poll(() => first.at(-1)?.watchedPercent ?? 0).toBe(100);
      expect(first.length, "position facts of step 1").toBeGreaterThanOrEqual(
        2,
      );
      expect(first.map((p) => p.watchedPercent)).toEqual(
        [...first.map((p) => p.watchedPercent)].sort((a, b) => a - b),
      );
      expect(first.at(-1)?.watchedPercent).toBe(100);
      expect(
        first.some(
          (p) =>
            p.positionSec > 0 && p.watchedPercent > 0 && p.watchedPercent < 100,
        ),
        "a share between 0 and 100 %",
      ).toBe(true);
      expect(
        first.some((p) => p.done),
        "the step counted",
      ).toBe(true);
      await expect(page.getByRole("link", { name: "Дальше" })).toBeVisible();
      seen.record("own token");
      // Strict mode: Kinescope released the licence only after `drm-auth` answered 200.
      expect(
        licences(seen.requests("own token"), firstVideo),
        "the licence for step 1's video",
      ).toContain(200);

      // EARS-51 — step 2's video with step 1's genuine token: refused, the clock never moves.
      seen.phase("foreign token");
      const refused = watchFacts(page, secondId);
      await page.goto(stepUrl(secondId));
      await expect(
        page.getByRole("heading", { name: STEPS.second }),
      ).toBeVisible();
      kinescope.reset();
      await kinescope.step("foreign token: the player script", () =>
        armKinescope(page, own.token),
      );
      await page.getByRole("button", { name: "Смотреть видео" }).click();
      const foreign = await mounted(page);
      const secondVideo = foreign.url.split("/").pop() ?? "";
      expect(secondVideo).not.toBe(firstVideo);
      expect(tokenVideoId(foreign.token!)).toBe(secondVideo);
      // The watch starts at the refusal, not at the mount: a player page still
      // loading has been refused nothing yet (#4658).
      await kinescope.step("foreign token: the licence request", () =>
        expect
          .poll(
            () => licences(seen.requests("foreign token"), secondVideo).length,
            { message: "a licence request was made", timeout: 90_000 },
          )
          .toBeGreaterThan(0),
      );
      await page.waitForTimeout(REFUSAL_WATCH_MS);
      // Which failure input the refusal reached (#4632): the player's own
      // `Error` after the IFrame API handshake, or none — recorded explicitly.
      const timeline = seen.player("foreign token");
      const handshake = timeline.indexOf("create resolved");
      const errorAfter =
        handshake < 0
          ? undefined
          : timeline.slice(handshake + 1).find((l) => l.startsWith("Error"));
      const errorLine =
        handshake < 0
          ? "no handshake (`create` never resolved)"
          : errorAfter
            ? `yes — ${errorAfter}`
            : "no";
      test.info().annotations.push({
        type: "player Error after the handshake (foreign token)",
        description: errorLine,
      });
      console.log(
        `V-27 foreign token: player Error after the IFrame API handshake: ${errorLine}`,
      );
      expect(
        refused.filter((p) => p.positionSec > 0),
        "no position past 0 s with a foreign token",
      ).toEqual([]);
      await expect(watched).toHaveCount(0);
      seen.record("foreign token");
      // `drm-auth` refused the token (403), so Kinescope refused the licence.
      const foreignLicences = licences(
        seen.requests("foreign token"),
        secondVideo,
      );
      expect(
        foreignLicences.every((status) => status >= 400 && status < 500),
        `licence answers ${foreignLicences.join(", ")}`,
      ).toBe(true);

      // The control: the same step with its own token plays — the refusal was the token's.
      seen.phase("control");
      const control = watchFacts(page, secondId);
      await page.goto(stepUrl(secondId));
      kinescope.reset();
      await kinescope.step("control: the player script", () =>
        armKinescope(page, null),
      );
      await page.getByRole("button", { name: "Смотреть видео" }).click();
      expect((await mounted(page)).url).toBe(foreign.url);
      await kinescope.step("control: the video plays", () =>
        expect(watched).toBeVisible({ timeout: 90_000 }),
      );
      await expect.poll(() => control.at(-1)?.watchedPercent ?? 0).toBe(100);
      seen.record("control");
      expect(
        licences(seen.requests("control"), secondVideo),
        "the licence for step 2's video",
      ).toContain(200);
    } finally {
      // A failed assertion still prints what the page saw of the failing phase.
      evidence?.flush();
      await chrome.close();
    }
  });
});
