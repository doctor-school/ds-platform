import { ADMIN_ORIGIN, signInAsAdmin } from "@ds/e2e/admin-events";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
import { expect, test } from "@playwright/test";
import { requireLiveStandEnv } from "./support/live-stand-env";
import {
  chooseSpecialty,
  finishOneDownloadCourse,
  sectionState,
} from "./support/school-live";

/**
 * 023 EARS-15, EARS-16, EARS-17 (#4022) — «A graduate asks for a mentor → the
 * confirmation stays after a reload → staff see the request in the school
 * editor» on the REAL doctor host → NestJS → Postgres → admin path, over the
 * golden volume schools (`packages/db/src/seed/golden/learning-mentoring.ts`):
 *  - the first school (`course-done`): a fresh doctor without a done course reads
 *    what opens mentoring and is refused by the API; after the one-download
 *    course a send whose answer is lost keeps the button, the next one leaves the
 *    confirmation, and it stands there after a reload. Its four scheduled clubs
 *    are listed for a doctor of another specialty; the community opens in a new tab;
 *  - the second school (`any-doctor`): a doctor with nothing done may ask, a
 *    guest's button leads to the sign-in and back, and the section shows four of
 *    its six scheduled clubs;
 *  - the third school shows its ended clubs, having no scheduled one;
 *  - staff find both requests first in the lists of the school editor.
 * 1280 px and 390 px with no horizontal scroll, axe clean.
 *
 * Canvas: `design-source/doctor-school.dc.html`, «Вебинары-разборы»,
 * «Наставничество и стажировка», «Сообщество школы».
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER,
 * E2E_LEARNING_VOLUME_SCHOOL_SLUGS (three schools) and the stage
 * agent admin (E2E_STAGE_ADMIN_EMAIL, DS_STAGE_AGENT_ADMIN_PASSWORD,
 * DS_STAGE_AGENT_ADMIN_TOTP_SECRET) — the slot's `live/doctor/learning` leg
 * hands all of them; D25 of the key-journey register.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts school-mentoring
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_LEARNING_VOLUME_SCHOOL_SLUGS",
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
]);

// The slot reports are published: keep the staff sign-in and the doctors' emails out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SLUGS = (process.env.E2E_LEARNING_VOLUME_SCHOOL_SLUGS ?? "").split(",");
const COURSE_DONE = SLUGS[0]!;
const ANY_DOCTOR = SLUGS[1]!;
const ENDED = SLUGS[2]!;
const schoolUrl = (slug: string) => `${DOCTOR_URL}/schools/${slug}`;
const DESKTOP = { width: 1280, height: 900 };
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const EVENTS = 'section[aria-labelledby="school-events"]';
const MENTORING = 'section[aria-labelledby="school-mentoring"]';
const COMMUNITY = 'section[aria-labelledby="school-community"]';
const ACTION = "Хочу к наставнику";
const OPENS = "Наставничество открывается после полного прохождения курса";

test.describe("023 — the school beyond lessons", () => {
  test("023 EARS-15, EARS-16, EARS-17: a graduate asks for a mentor, the confirmation stays after a reload and staff see the request in the school editor; the clubs and the community are the school's own", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const doctor = {
      email: `e2e-4022-${RUN}@ds.test`,
      password: `Doc-${Date.now()}-aA1!`,
    };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const context = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP });
    const page = await context.newPage();
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    await page.goto(schoolUrl(COURSE_DONE));
    await chooseSpecialty(page, "Кардиология");
    await page.reload();

    const mentoring = page.locator(MENTORING);
    const button = mentoring.getByRole("button", { name: ACTION });
    const sent = mentoring.getByTestId("school-mentoring-sent");
    /** The events the section shows; a card may lead to its event twice. */
    const shown = async () =>
      new Set(
        await page
          .locator(EVENTS)
          .locator('a[href^="/events/"]')
          .evaluateAll((links) =>
            links.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
          ),
      ).size;

    // EARS-15 — the school's four scheduled clubs, most of them of another
    // specialty than the doctor's, and the way to the events page.
    await expect.poll(shown).toBe(4);
    await expect(
      page.locator(EVENTS).getByRole("link", { name: "Все события" }),
    ).toHaveAttribute("href", "/events");
    // EARS-17 — the community of the school.
    const community = page.locator(COMMUNITY).getByRole("link");
    await expect(community).toHaveAttribute("target", "_blank");
    await expect(community).toHaveAttribute("href", /^https:\/\//);

    // EARS-16 — nothing done: what opens mentoring stands for the button, and the API refuses.
    await expect(mentoring.getByText(OPENS)).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(
      await page.evaluate(async (slug) => {
        const read = await fetch(`/v1/learning/schools/${slug}`);
        const { school } = (await read.json()) as { school: { id: string } };
        const res = await fetch(
          `/v1/me/learning/schools/${school.id}/mentoring-requests`,
          { method: "POST", credentials: "include" },
        );
        return ((await res.json()) as { errorCode: string }).errorCode;
      }, COURSE_DONE),
    ).toBe("MENTORING_NOT_ELIGIBLE");
    await sectionState(page, {
      "events-4": EVENTS,
      "mentoring-not-met": MENTORING,
      community: COMMUNITY,
    });

    // The graduate: a send whose answer is lost keeps the button …
    await finishOneDownloadCourse(page, COURSE_DONE);
    await page.reload();
    await expect(button).toBeEnabled();
    await sectionState(page, { "mentoring-open": MENTORING });
    const endpoint = /\/mentoring-requests$/;
    await context.route(endpoint, async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    });
    await button.click();
    await expect(mentoring.getByRole("alert")).toBeVisible();
    await expect(button).toBeEnabled();
    await sectionState(page, { "mentoring-failed": MENTORING });
    await context.unroute(endpoint);
    // … and the repeat answers the request already stored.
    await button.click();
    await expect(sent).toBeVisible();
    await expect(sent).toBeFocused();
    await expect(button).toHaveCount(0);
    await page.reload();
    await expect(sent).toContainText("Заявка отправлена");
    await sectionState(page, { "mentoring-sent": MENTORING });

    // A school open to any doctor: the same doctor has done nothing there. Four
    // of its six clubs stand in the section, and it has no community.
    await page.goto(schoolUrl(ANY_DOCTOR));
    await expect.poll(shown).toBe(4);
    await expect(page.locator(COMMUNITY)).toHaveCount(0);
    await button.click();
    await expect(sent).toBeVisible();

    // A school whose clubs have all ended shows them, and no other event.
    await page.goto(schoolUrl(ENDED));
    await expect.poll(shown).toBe(3);
    await sectionState(page, { "events-ended": EVENTS });

    // A guest: the statement at the first school, the sign-in and back at the second.
    const guests = await browser.newContext({ locale: "ru-RU", viewport: DESKTOP });
    const guest = await guests.newPage();
    await guest.goto(schoolUrl(COURSE_DONE));
    await expect(guest.locator(MENTORING).getByText(OPENS)).toBeVisible();
    await guest.goto(schoolUrl(ANY_DOCTOR));
    await expect(
      guest.locator(MENTORING).getByRole("link", { name: ACTION }),
    ).toHaveAttribute(
      "href",
      `/login?returnTo=${encodeURIComponent(`/schools/${ANY_DOCTOR}`)}`,
    );

    // EARS-26 — staff read both requests first in the lists of the school editor.
    const staff = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: DESKTOP,
      httpCredentials: standHttpCredentials(),
    });
    const admin = await staff.newPage();
    await signInAsAdmin(admin, {
      email: process.env.E2E_STAGE_ADMIN_EMAIL ?? "",
      password: process.env.DS_STAGE_AGENT_ADMIN_PASSWORD ?? "",
      totpSecret: process.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET ?? "",
    });
    for (const slug of [COURSE_DONE, ANY_DOCTOR]) {
      const title = await page.evaluate(async (s) => {
        const read = await fetch(`/v1/learning/schools/${s}`);
        return ((await read.json()) as { school: { title: string } }).school.title;
      }, slug);
      await admin.goto("/learning/schools");
      // By the list's search: the course journeys of the run add schools of their own,
      // and the list is paged (#4950).
      const search = admin.getByRole("searchbox", { name: "Поиск школы" });
      await search.fill(slug);
      await search.press("Enter");
      await admin.getByRole("link", { name: title, exact: true }).first().click();
      const requests = admin.getByTestId("mentoring-requests");
      await expect(
        requests.getByRole("table").getByRole("row").nth(1),
      ).toContainText(doctor.email);
    }

    await staff.close();
    await guests.close();
    await context.close();
  });
});
