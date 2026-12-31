import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  deleteJourneyAccounts,
  openRulesEditor,
  retireRequiredEventsCourse,
} from "@ds/e2e/admin-events";
import { registerSignedInAccount } from "@ds/e2e/host-sign-in";
import { expectPhoneKeyboardReach } from "@ds/e2e/keyboard-walk";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-34, EARS-19, EARS-18 (#4272, V-10) — the exit test in the six
 * question formats on the REAL admin → NestJS → Postgres → doctor-host path:
 *
 *  - staff author a one-lesson course whose exit test holds one question of
 *    each format — `choice`, `multi`, `statement`, `order`, `match`,
 *    `image-choice` (its image uploaded with its alt text) — each with an
 *    explanation, the `choice` question naming the lesson's second step — a
 *    video — as its corrective step, and publish it through the admin API
 *    (no fixture SQL);
 *  - reject: a doctor answers every question wrong in its own control — the
 *    «выше» / «ниже» buttons of `order` left in the served order, `match`
 *    paired off by one — and the result fails with «Пройденные шаги
 *    сохранены.» and lists every question «Неверно» with the doctor's answer,
 *    the correct answer and the explanation; the `choice` row alone offers
 *    «Разбор по этой ошибке» with the video's title and «Посмотреть разбор»,
 *    which leads to that step (EARS-19, #4014);
 *  - accept: «Повторить тест», every question right — `order` sorted with the
 *    buttons from the keyboard, `match` tapped left → right — passes at 100 %
 *    with every question «Верно»;
 *  - staff take the only lesson back: the published course shows the empty
 *    state «Уроки появятся здесь, когда курс будет опубликован.» (EARS-14).
 *
 * Canvas: the «Тест» state of `design-source/doctor-lesson.dc.html` (формат /
 * ответ / вопросов в результате), the owner's Stage-A pick (#4272
 * c.7279880625). Desktop 1280 px and phone 390 px, axe clean and
 * reached by the Tab key (EARS-25) on every question; `E2E_THEME=dark` runs the same journey in the dark theme. The
 * course's rules free the step order and complete the lesson on the passed
 * test, so the corrective video after the test opens from the result and the
 * lesson completes without watching it.
 *
 * Harness: the `learning-path-live.spec.ts` stand (api, doctor host, sign-in
 * host) plus the admin host at `E2E_ADMIN_URL`; the staff member of
 * `openRulesEditor` (`@ds/e2e/admin-events`): the stage agent admin on a slot,
 * an account granted with IDP_SERVICE_TOKEN and IDP_PROJECT_ID on a local stand.
 *   E2E_SHOT_DIR=.github/ui-evidence/4272 pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-question-formats
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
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
const SLUG = `formats-${RUN}`;

async function shoot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}${DARK ? "-dark" : ""}.png`), fullPage: true });
}

// A long word in an answer control wraps inside it at phone width, never spills.
async function noSpill(page: Page) {
  const spills = await page
    .getByRole("group")
    .locator("button")
    .evaluateAll((els) =>
      els
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent ?? ""),
    );
  expect(spills).toEqual([]);
}

// A word of a realistic length (up to 20 letters, «Бета-адреноблокатор») in a
// match item never breaks mid-word at phone width: a line may end only at a
// space or after the word's own hyphen («Бета-» / «адреноблокатор»), never
// «адреноблокат» / «ор» — the browser's hyphenation is not relied on.
async function wordsBreakOnlyAtHyphens(page: Page) {
  const broken = await page
    .getByRole("group", { name: "Пункты для сопоставления" })
    .locator("button > span:last-child")
    .evaluateAll((els) =>
      els.flatMap((el) => {
        const node = el.firstChild;
        const t = node?.textContent ?? "";
        if (!node) return [];
        const blank = (c: string | undefined) => c === undefined || c.trim() === "";
        const range = document.createRange();
        let top: number | null = null;
        const bad: string[] = [];
        for (let i = 0; i < t.length; i++) {
          if (blank(t[i])) continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getClientRects()[0];
          if (!rect) continue;
          const y = Math.round(rect.top);
          let s0 = i;
          while (s0 > 0 && !blank(t[s0 - 1])) s0--;
          let e0 = i;
          while (e0 < t.length && !blank(t[e0])) e0++;
          if (top !== null && y > top + 2 && s0 < i && t[i - 1] !== "-" && e0 - s0 <= 20) bad.push(t.slice(s0, e0));
          top = y;
        }
        return bad;
      }),
    );
  expect(broken).toEqual([]);
}

async function axeClean(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // #2189 / #2180 — the same shared-shell leaf exclusions as learning-path-live.spec.ts.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

interface Reply {
  status: number;
  etag: string | null;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** One admin API call from the admin origin: CSRF + `Idempotency-Key` on a write; `file` sends multipart. */
async function api(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  payload?: unknown,
  ifMatch?: string | null,
  file?: { base64: string; name: string; type: string; alt: string },
): Promise<Reply> {
  return page.evaluate(
    async ({ method, path, payload, ifMatch, file }) => {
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
      if (file) {
        const form = new FormData();
        const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
        form.append("alt", file.alt);
        form.append("file", new Blob([bytes], { type: file.type }), file.name);
        body = form;
      } else if (payload !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(payload);
      }
      const res = await fetch(path, { method, credentials: "include", headers, body });
      return { status: res.status, etag: res.headers.get("etag"), json: await res.json().catch(() => null) };
    },
    { method, path, payload, ifMatch, file },
  );
}

async function ok(reply: Promise<Reply>, what: string): Promise<Reply> {
  const r = await reply;
  expect(r.status, `${what} → ${JSON.stringify(r.json)}`).toBeLessThan(300);
  return r;
}

/** A one-pixel PNG (the admin composition spec's): the question image above the text. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const CHOICE = { text: "Когда после пластики ПКС допустим бег по прямой?", wrong: "Через 6 недель", right: "Не раньше 9 месяцев" };
const MULTI = { text: "Что снижает эффект PRP-терапии?", right: ["НПВС в последние дни", "Гепарин в пробирке"], wrong: ["Витамин D"] };
const STATEMENT = { text: "Паратгормон напрямую активирует остеокласты.", truth: false };
const ORDER = { text: "Расставьте этапы лечения перелома кисти", items: ["Иммобилизация лонгетой", "Рентген-контроль", "Контрольная КТ"] };
const MATCH = {
  // The golden seed's pairs: «Бета-адреноблокатор» is the longest realistic word.
  text: "Сопоставьте препарат и его класс",
  pairs: [
    ["Бисопролол", "Бета-адреноблокатор"],
    ["Амлодипин", "Блокатор кальциевых каналов"],
    ["Периндоприл", "Ингибитор АПФ"],
  ] as const,
};
const IMAGE = { text: "Какой тейп работает как амортизатор?", wrong: "Кинезиотейп", right: "Динамический тейп", alt: "Тейп на тыльной стороне кисти" };
const EXPLAIN = (n: number) => `Пояснение к вопросу ${n}.`;
/** EARS-19 — the `choice` question's corrective step, the lesson's second step. */
const FIX = { title: "Разбор: возврат к бегу после пластики ПКС", durationMin: 3 };

/** The staff member of the file; its course taken off the storefront at the end (a course has no delete). */
let editor: Page | undefined;
let course: { id: string; lessonId: string } | undefined;
const emails: string[] = [];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const staff = await openRulesEditor(browser);
  editor = staff.page;
  emails.push(...staff.emails);
});
test.afterAll(async () => {
  test.setTimeout(120_000);
  try {
    if (editor) await retireRequiredEventsCourse(editor, course);
  } finally {
    await editor?.context().close();
    await deleteJourneyAccounts(emails);
  }
});

/** One published course of one lesson: the six-format exit test, the image uploaded. */
async function authorCourse(page: Page): Promise<{ id: string; lessonId: string }> {
  const A = "/v1/admin";
  const direction = await ok(api(page, "POST", `${A}/directions`, { title: `Спортивная медицина ${RUN}` }), "direction");
  const expert = await ok(
    api(page, "POST", `${A}/experts`, {
      familyName: `Тейпова${RUN}`,
      givenName: "Анна",
      professionalRole: "Спортивный врач",
      credentials: "к. м. н.",
      affiliation: "Академия Doctor.School",
      bio: "Ведёт школу спортивной медицины.",
    }),
    "expert",
  );
  const project = await ok(
    api(page, "POST", `${A}/projects`, { title: `Школа спортивной медицины ${RUN}`, stage: "running", defaultAudience: "doctors" }),
    "project",
  );
  const projectId = project.json.id as string;
  const school = await ok(
    api(page, "POST", `${A}/learning/schools`, {
      directionId: direction.json.id,
      leadExpertId: expert.json.id,
      projectId,
      slug: `school-${RUN}`,
      title: `Школа спортивной медицины ${RUN}`,
    }),
    "school",
  );
  const course = await ok(
    api(page, "POST", `${A}/learning/courses`, { schoolId: school.json.id, projectId, slug: SLUG, title: `Возврат в спорт ${RUN}` }),
    "course",
  );
  const courseId = course.json.id as string;
  const mod = await ok(api(page, "POST", `${A}/learning/modules`, { courseId, title: "Модуль 1" }), "module");
  const lesson = await ok(
    api(page, "POST", `${A}/learning/lessons`, { moduleId: mod.json.id, projectId, title: "Травма кисти" }),
    "lesson",
  );
  const opt = (text: string, correct: boolean) => ({ text, correct });
  const test = await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 5,
      payload: { kind: "exit", questions: [{ text: "Черновик", options: [opt("А", true), opt("Б", false)] }] },
    }),
    "test",
  );
  // The corrective step: a video after the test in the same lesson.
  const fix = await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "video",
      title: FIX.title,
      durationMin: FIX.durationMin,
      payload: { durationSec: FIX.durationMin * 60 },
    }),
    "corrective video",
  );
  await ok(
    api(page, "PUT", `${A}/learning/steps/${fix.json.id}/source`, { provider: "youtube", embedRef: "dQw4w9WgXcQ" }, fix.etag),
    "corrective video source",
  );
  const step = await ok(
    api(page, "PATCH", `${A}/learning/steps/${test.json.id}`, {
      payload: {
        kind: "exit",
        questions: [
          { format: "choice", context: "Пациентка 34 лет, пластика ПКС", text: CHOICE.text, options: [opt(CHOICE.wrong, false), opt(CHOICE.right, true)], correctiveText: EXPLAIN(1), correctiveStepId: fix.json.id },
          { format: "multi", text: MULTI.text, options: [opt(MULTI.right[0], true), opt(MULTI.wrong[0], false), opt(MULTI.right[1], true)], correctiveText: EXPLAIN(2) },
          { format: "statement", text: STATEMENT.text, statementTrue: STATEMENT.truth, correctiveText: EXPLAIN(3) },
          { format: "order", context: "Баскетболист: травма на паркете", text: ORDER.text, items: ORDER.items, correctiveText: EXPLAIN(4) },
          { format: "match", text: MATCH.text, pairs: MATCH.pairs.map(([left, right]) => ({ left, right })), correctiveText: EXPLAIN(5) },
          { format: "image-choice", text: IMAGE.text, options: [opt(IMAGE.wrong, false), opt(IMAGE.right, true)], correctiveText: EXPLAIN(6) },
        ],
      },
    }, test.etag),
    "six-format test",
  );
  const image = (step.json.questions as { id: string; format: string }[]).find((q) => q.format === "image-choice")!;
  await ok(
    api(page, "PUT", `${A}/learning/questions/${image.id}/media`, undefined, step.etag ?? `W/"${step.json.version}"`, {
      base64: PNG,
      name: "tape.png",
      type: "image/png",
      alt: IMAGE.alt,
    }),
    "question image",
  );
  // Free order (the video after the test opens from the result) and the lesson
  // done on the passed test (the corrective video is not watched here).
  const rules = await ok(api(page, "GET", `${A}/learning/rules/course/${courseId}`), "course rules");
  await ok(
    api(
      page,
      "PUT",
      `${A}/learning/rules/course/${courseId}`,
      { values: { ...rules.json.values, order: "free", "completion.lesson": { condition: "test-passed", test: "exit" } } },
      rules.etag,
    ),
    "course rules",
  );
  const read = await ok(api(page, "GET", `${A}/learning/lessons/${lesson.json.id}`), "lesson read");
  await ok(api(page, "POST", `${A}/learning/lessons/${lesson.json.id}/publish`, undefined, read.etag), "lesson publish");
  const c = await ok(api(page, "GET", `${A}/learning/courses/${courseId}`), "course read");
  await ok(api(page, "POST", `${A}/learning/courses/${courseId}/publish`, undefined, c.etag), "course publish");
  return { id: courseId, lessonId: lesson.json.id as string };
}

const FORMAT_OF: [string, string][] = [
  [CHOICE.text, "choice"],
  [MULTI.text, "multi"],
  [STATEMENT.text, "statement"],
  [ORDER.text, "order"],
  [MATCH.text, "match"],
  [IMAGE.text, "image-choice"],
];

/** The format of the question on screen (the draw may serve them in any order). */
async function shownFormat(page: Page): Promise<string> {
  for (const [text, format] of FORMAT_OF) if (await page.getByText(text, { exact: true }).isVisible()) return format;
  throw new Error("no known question on screen");
}

const pick = (page: Page, text: string) => page.getByRole("radiogroup").getByText(text, { exact: true }).click();

/** Answers the question on screen right or wrong in its own control; returns its format. */
async function answer(page: Page, right: boolean, evidence: boolean): Promise<string> {
  const format = await shownFormat(page);
  const submit = page.getByRole("button", { name: "Ответить" });
  await expect(submit).toBeEnabled({ enabled: format === "order" });
  switch (format) {
    case "choice":
      await pick(page, right ? CHOICE.right : CHOICE.wrong);
      break;
    case "image-choice":
      await expect(page.getByRole("img", { name: IMAGE.alt })).toBeVisible();
      await pick(page, right ? IMAGE.right : IMAGE.wrong);
      break;
    case "statement":
      await pick(page, right === STATEMENT.truth ? "Верно" : "Неверно");
      break;
    case "multi":
      for (const text of right ? MULTI.right : MULTI.wrong)
        await page.getByRole("group", { name: "Варианты ответа" }).getByText(text, { exact: true }).click();
      break;
    case "order": {
      const list = page.getByRole("list", { name: "Порядок действий" });
      await expect(list.getByRole("listitem")).toHaveCount(ORDER.items.length);
      // The served order is never the correct one; a wrong answer keeps it.
      if (right) {
        // Sorted from the keyboard: focus «выше», Enter, the focus follows the item.
        for (let target = 0; target < ORDER.items.length; target++) {
          const texts = await list.getByRole("listitem").allTextContents();
          const at = texts.findIndex((t) => t.endsWith(ORDER.items[target]!));
          if (at === target) continue;
          await page.getByRole("button", { name: `Поднять выше: ${ORDER.items[target]}` }).focus();
          for (let k = at; k > target; k--) await page.keyboard.press("Enter");
        }
        await expect(list.getByRole("listitem")).toHaveText(ORDER.items.map((t, i) => `${i + 1}${t}`));
      }
      break;
    }
    case "match": {
      await expect(page.getByText(`Осталось сопоставить: ${MATCH.pairs.length}`)).toBeVisible();
      const tap = (text: string) => page.getByRole("button", { name: new RegExp(`^${text} — `) }).click();
      for (let i = 0; i < MATCH.pairs.length; i++) {
        await tap(MATCH.pairs[i]![0]);
        await tap(MATCH.pairs[right ? i : (i + 1) % MATCH.pairs.length]![1]);
      }
      await expect(page.getByRole("button", { name: new RegExp(`^${MATCH.pairs[0][1]} — в паре \\d`) })).toBeVisible();
      break;
    }
  }
  await expect(submit).toBeEnabled();
  if (evidence) {
    await axeClean(page);
    await shoot(page, `question-${format}-1280`);
    await page.setViewportSize(PHONE);
    await noSpill(page);
    if (format === "match") await wordsBreakOnlyAtHyphens(page);
    await axeClean(page);
    await expectPhoneKeyboardReach(page, `question-${format}`);
    await shoot(page, `question-${format}-390`);
    await page.setViewportSize(DESKTOP);
  }
  await submit.click();
  return format;
}

test("024 EARS-34/19/18, EARS-14 — a doctor answers an exit test of the six question formats wrong, sees every question's result, then passes it; the course whose only lesson staff take back says its lessons will appear", async ({ browser }) => {
  test.setTimeout(300_000);
  course = await authorCourse(editor!);

  const doctor = { email: `e2e-4272-${RUN}@ds.test`, password: `Doc-${RUN}-aA1!` };
  emails.push(doctor.email);
  const page = await registerSignedInAccount(browser, "doctor", DOCTOR_URL, doctor);
  const context = page.context();
  if (DARK) await context.addInitScript(DARK_INIT);
  await page.setViewportSize(DESKTOP);
  await page.goto(`${DOCTOR_URL}/courses/${SLUG}`);
  await page.getByRole("link", { name: "Начать курс" }).click();
  await expect(page.getByText(/^Шаг 1 из 2 · Тест · 6 вопросов · порог \d+\s%$/)).toBeVisible();

  // Reject: every question wrong, in its own control.
  await page.getByRole("button", { name: "Начать тест" }).click();
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) {
    await expect(page.getByText(`Вопрос ${i + 1} из 6`)).toBeVisible();
    seen.push(await answer(page, false, true));
  }
  expect([...seen].sort()).toEqual(["choice", "image-choice", "match", "multi", "order", "statement"]);
  await expect(page.getByText(/^Тест не сдан: 0\s% при пороге \d+\s%\. Пройденные шаги сохранены\.$/)).toBeVisible();
  const results = page.getByRole("region", { name: "Ответы по вопросам" });
  const rows = results.locator("ol > li");
  await expect(rows).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const row = rows.nth(i);
    // The verdict badge, not a statement answer «Неверно» in the row's fields.
    await expect(row.locator("span", { hasText: /^Неверно$/ })).toBeVisible();
    await expect(row.locator("dt", { hasText: "Ваш ответ" })).toBeVisible();
    await expect(row.locator("dt", { hasText: "Правильный ответ" })).toBeVisible();
    await expect(row.locator("dt", { hasText: "Пояснение" })).toBeVisible();
  }
  // Each answer in its format's own form.
  const field = (text: string, term: string) =>
    rows.filter({ hasText: text }).locator("dt", { hasText: term }).locator("xpath=following-sibling::dd[1]");
  // A statement answer reads as a sentence, never the bare verdict word.
  await expect(field(STATEMENT.text, "Ваш ответ")).toHaveText("Утверждение верно");
  await expect(field(STATEMENT.text, "Правильный ответ")).toHaveText("Утверждение неверно");
  // The image-choice row shows the question's image, loaded from the result's signed URL.
  const resultImage = rows.filter({ hasText: IMAGE.text }).getByRole("img", { name: IMAGE.alt });
  await expect(resultImage).toBeVisible();
  // The rows are drawn before the image has arrived from the media store: wait for its pixels.
  await expect
    .poll(() => resultImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  await expect(rows.getByRole("img")).toHaveCount(1);
  await expect(field(MULTI.text, "Правильный ответ")).toHaveText(MULTI.right.join("\n"), { useInnerText: true });
  await expect(field(ORDER.text, "Правильный ответ")).toHaveText(ORDER.items.map((t, i) => `${i + 1}. ${t}`).join("\n"), { useInnerText: true });
  await expect(field(MATCH.text, "Правильный ответ")).toHaveText(MATCH.pairs.map(([l, r]) => `${l} — ${r}`).join("\n"), { useInnerText: true });
  await expect(field(IMAGE.text, "Правильный ответ")).toHaveText(IMAGE.right);
  for (let n = 1; n <= 6; n++) await expect(results.getByText(EXPLAIN(n), { exact: true })).toBeVisible();
  // EARS-19 — the wrong `choice` answer offers its corrective step, named by
  // its title and length; no other row (none carries one) does.
  const fixRow = rows.filter({ hasText: CHOICE.text });
  await expect(fixRow.getByText("Разбор по этой ошибке")).toBeVisible();
  await expect(fixRow.getByText(FIX.title, { exact: true })).toBeVisible();
  await expect(results.getByText("Разбор по этой ошибке")).toHaveCount(1);
  const fixLink = fixRow.getByRole("link", { name: "Посмотреть разбор" });
  await expect(results.getByRole("link", { name: "Посмотреть разбор" })).toHaveCount(1);
  await axeClean(page);
  await shoot(page, "result-failed-1280");
  await page.setViewportSize(PHONE);
  await axeClean(page);
  await expectPhoneKeyboardReach(page, "result-failed");
  await shoot(page, "result-failed-390");
  await page.setViewportSize(DESKTOP);
  // «Посмотреть разбор» leads to the corrective step's own screen (opened in a
  // second tab, so this result stays for the retry below).
  const href = await fixLink.getAttribute("href");
  expect(href).toBeTruthy();
  const fixPage = await context.newPage();
  await fixPage.goto(new URL(href!, page.url()).toString());
  await expect(fixPage.getByText(/^Шаг 2 из 2 · Микролекция · видео/)).toBeVisible();
  await expect(fixPage.getByRole("heading", { level: 2, name: FIX.title })).toBeVisible();
  await shoot(fixPage, "corrective-step-1280");
  await fixPage.close();

  // Accept: «Повторить тест», every question right.
  await page.getByRole("button", { name: "Повторить тест" }).click();
  for (let i = 0; i < 6; i++) {
    await expect(page.getByText(`Вопрос ${i + 1} из 6`)).toBeVisible();
    await answer(page, true, false);
  }
  await expect(page.getByText(/^Тест сдан: 100\s% при пороге \d+\s%$/)).toBeVisible();
  // The lesson's video is not watched: the step is passed, the lesson is not done (EARS-23).
  await expect(page.getByText("Шаг пройден")).toBeVisible();
  await expect(rows).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    await expect(rows.nth(i).locator("span", { hasText: /^Верно$/ })).toBeVisible();
    await expect(rows.nth(i).locator("dt", { hasText: "Правильный ответ" })).toHaveCount(0);
  }
  await axeClean(page);
  await shoot(page, "result-passed-1280");
  await page.setViewportSize(PHONE);
  await axeClean(page);
  await expectPhoneKeyboardReach(page, "result-passed");
  await shoot(page, "result-passed-390");

  // EARS-14 — staff take the only lesson back: the published course is empty.
  const lessonPath = `/v1/admin/learning/lessons/${course.lessonId}`;
  const lesson = await ok(api(editor!, "GET", lessonPath), "lesson read");
  await ok(api(editor!, "POST", `${lessonPath}/unpublish`, undefined, lesson.etag), "lesson unpublish");
  expect((await page.goto(`${DOCTOR_URL}/courses/${SLUG}`))?.status()).toBe(200);
  await expect(page.getByText("Уроки появятся здесь, когда курс будет опубликован.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Урок \d+, шаг \d+\./ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^(Начать курс|Продолжить)/ })).toHaveCount(0);
  await axeClean(page);
  await expectPhoneKeyboardReach(page, "course-empty");
  await shoot(page, "course-empty-390");
  await page.setViewportSize(DESKTOP);
  await axeClean(page);
  await shoot(page, "course-empty-1280");
  await context.close();
});
