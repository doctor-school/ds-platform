import { expect, type Page } from "@playwright/test";
import { stageStaff } from "./rules-editor-session";

/**
 * 024 V-36 (#4880) — what the two required-events journeys (the doctor's and
 * the staff's) stand on: events in the states a requirement goes through and a
 * published course whose lessons are one-question tests. Every row is written
 * by the production admin API under the signed-in `learning_rules_editor`; no
 * fixture SQL. {@link retireRequiredEventsCourse} and
 * {@link deleteJourneyAccounts} take away what a journey made.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENTS = "/v1/admin/events";
const LEARNING = "/v1/admin/learning";

export interface AdminReply<T> {
  status: number;
  json: T;
}

/** One admin API call from the signed-in admin page; a write carries CSRF, a fresh key and, with `version`, `If-Match`. */
export async function adminCall<T = { id: string; version: number }>(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; version?: number; multipart?: boolean } = {},
): Promise<AdminReply<T>> {
  return page.evaluate(
    async ({ method, path, body, version, multipart }) => {
      const headers: Record<string, string> = { accept: "application/json" };
      if (method !== "GET") {
        const csrf =
          document.cookie
            .split("; ")
            .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
            ?.split("=")[1] ?? "";
        headers["x-ds-admin-csrf"] = decodeURIComponent(csrf);
        headers["idempotency-key"] = crypto.randomUUID();
      }
      if (version !== undefined) headers["if-match"] = `W/"${version}"`;
      let sent: BodyInit | null = null;
      if (multipart) {
        const form = new FormData();
        form.append("payload", JSON.stringify(body));
        sent = form;
      } else if (body !== undefined) {
        headers["content-type"] = "application/json";
        sent = JSON.stringify(body);
      }
      const res = await fetch(path, {
        method,
        credentials: "include",
        headers,
        body: sent,
      });
      return {
        status: res.status,
        json: (await res.json().catch(() => null)) as T,
      };
    },
    { method, path, ...options },
  );
}

async function done<T = { id: string; version: number }>(
  page: Page,
  ...[method, path, options]: [
    Parameters<typeof adminCall>[1],
    string,
    Parameters<typeof adminCall>[3]?,
  ]
): Promise<T> {
  const r = await adminCall<T>(page, method, path, options);
  expect(
    r.status,
    `${method} ${path} → ${JSON.stringify(r.json)}`,
  ).toBeLessThan(300);
  return r.json;
}

/** A command on the row's current version. */
async function command(
  page: Page,
  path: string,
  verb: string,
  body?: unknown,
): Promise<void> {
  const { version } = await done(page, "GET", path);
  await done(page, "POST", `${path}/${verb}`, { version, body });
}

export type JourneyEventState =
  "draft" | "published" | "live" | "ended" | "cancelled";

export interface JourneyEvent {
  id: string;
  slug: string;
  title: string;
}

/** The lifecycle commands that lead from a new draft to the state. */
const PATH_TO: Record<JourneyEventState, readonly string[]> = {
  draft: [],
  published: ["publish"],
  live: ["publish", "open"],
  ended: ["publish", "open", "close"],
  cancelled: ["publish", "cancel"],
};

/**
 * An event for doctors, of the seeded «Эфир» kind, brought to `state`. It is
 * added to `made` as soon as it exists, so that a lifecycle step that throws
 * leaves it to {@link retireRequiredEventsCourse}.
 */
export async function authorJourneyEvent(
  page: Page,
  input: {
    title: string;
    startsInMs?: number;
    durationMin?: number;
    state?: JourneyEventState;
  },
  made: JourneyEvent[],
): Promise<JourneyEvent> {
  const kinds = await done<{ data: { id: string; title: string }[] }>(
    page,
    "GET",
    "/v1/admin/event-kinds?pageSize=100",
  );
  const startsAt = Date.now() + (input.startsInMs ?? 7 * DAY_MS);
  const { id, slug } = await done<JourneyEvent>(page, "POST", EVENTS, {
    multipart: true,
    body: {
      title: input.title,
      school: "Кардиология",
      // Moscow wall-clock, as the event form sends it.
      startsAtMsk: new Date(startsAt + 3 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 16),
      durationMin: input.durationMin ?? 90,
      kindId: kinds.data.find((k) => k.title === "Эфир")!.id,
      participationFormat: "online",
      audience: "doctors",
    },
  });
  const event = { id, slug, title: input.title };
  made.push(event);
  await moveJourneyEvent(page, id, PATH_TO[input.state ?? "published"]);
  return event;
}

/** Runs the 007 lifecycle commands in turn. */
export async function moveJourneyEvent(
  page: Page,
  id: string,
  verbs: readonly string[],
): Promise<void> {
  for (const verb of verbs)
    await command(
      page,
      `${EVENTS}/${id}`,
      verb,
      verb === "cancel" ? { reason: "speaker" } : undefined,
    );
}

/** A published copy that stands as the replacement of a cancelled event (007 EARS-23), added to `made` as above. */
export async function replaceJourneyEvent(
  page: Page,
  cancelled: JourneyEvent,
  made: JourneyEvent[],
  startsInMs = 9 * DAY_MS,
): Promise<JourneyEvent> {
  const { version } = await done(page, "GET", `${EVENTS}/${cancelled.id}`);
  const { id, slug } = await done<JourneyEvent>(
    page,
    "POST",
    `${EVENTS}/${cancelled.id}/copy`,
    {
      version,
      body: {
        startsAt: new Date(Date.now() + startsInMs).toISOString(),
        asReplacement: true,
      },
    },
  );
  const copy = { id, slug, title: cancelled.title };
  made.push(copy);
  await moveJourneyEvent(page, id, ["publish"]);
  return copy;
}

/** The desk's «Присутствовал» of a registered doctor on the event's first day (044 EARS-34). */
export async function markJourneyPresence(
  page: Page,
  event: JourneyEvent,
  email: string,
  present = true,
): Promise<void> {
  const roster = await done<{
    congressDays: string[];
    items: { registrationId: string; email: string | null }[];
  }>(
    page,
    "GET",
    `${EVENTS}/${event.id}/roster?q=${encodeURIComponent(email)}`,
  );
  const row = roster.items.find((r) => r.email === email);
  expect(row, `${email} on the roster of «${event.title}»`).toBeDefined();
  await done(
    page,
    "PUT",
    `${EVENTS}/${event.id}/registrations/${row!.registrationId}/attendance/${roster.congressDays[0]}`,
    { body: { present } },
  );
}

export interface JourneyCourse {
  id: string;
  slug: string;
  title: string;
  schoolId: string;
  /** In order; the last `drafts` of them are left unpublished. */
  lessonIds: string[];
}

/** A published course of one module; each lesson is one exit test of one question. */
export async function authorJourneyCourse(
  page: Page,
  input: {
    run: string;
    lessons: readonly string[];
    /** How many of the last lessons stay unpublished. */
    drafts?: number;
    documentKind?: "certificate" | "none";
  },
): Promise<JourneyCourse> {
  const { run } = input;
  const direction = await done(page, "POST", "/v1/admin/directions", {
    body: { title: `Ортопедия ${run}` },
  });
  const expert = await done(page, "POST", "/v1/admin/experts", {
    body: {
      familyName: `Учебная${run}`,
      givenName: "Анна",
      professionalRole: "Ортопед",
      credentials: "к. м. н.",
      affiliation: "Академия Doctor.School",
      bio: "Ведёт школу ортопедии.",
    },
  });
  const project = await done(page, "POST", "/v1/admin/projects", {
    body: {
      title: `Школа ортопедии ${run}`,
      stage: "running",
      defaultAudience: "doctors",
    },
  });
  const school = await done(page, "POST", `${LEARNING}/schools`, {
    body: {
      directionId: direction.id,
      leadExpertId: expert.id,
      projectId: project.id,
      slug: `school-required-${run}`,
      title: `Школа ортопедии ${run}`,
    },
  });
  const slug = `required-${run}`;
  const title = `Травма колена ${run}`;
  const course = await done(page, "POST", `${LEARNING}/courses`, {
    body: {
      schoolId: school.id,
      projectId: project.id,
      slug,
      title,
      documentKind: input.documentKind ?? "certificate",
    },
  });
  const module = await done(page, "POST", `${LEARNING}/modules`, {
    body: { courseId: course.id, title: "Колено" },
  });
  const lessonIds: string[] = [];
  for (const lessonTitle of input.lessons) {
    const lesson = await done(page, "POST", `${LEARNING}/lessons`, {
      body: { moduleId: module.id, projectId: project.id, title: lessonTitle },
    });
    await done(page, "POST", `${LEARNING}/steps`, {
      body: {
        lessonId: lesson.id,
        type: "test",
        title: "Итоговый тест",
        durationMin: 3,
        payload: {
          kind: "exit",
          questions: [
            {
              text: "Какой тест первым?",
              options: [
                { text: "Лахмана", correct: true },
                { text: "Апли", correct: false },
              ],
            },
          ],
        },
      },
    });
    lessonIds.push(lesson.id);
  }
  for (const id of lessonIds.slice(0, lessonIds.length - (input.drafts ?? 0)))
    await command(page, `${LEARNING}/lessons/${id}`, "publish");
  await command(page, `${LEARNING}/courses/${course.id}`, "publish");
  return { id: course.id, slug, title, schoolId: school.id, lessonIds };
}

/** Puts an event into a lesson through the API, for the state a journey starts from. */
export async function addJourneyLessonEvent(
  page: Page,
  lessonId: string,
  event: JourneyEvent,
  participation: "optional" | "required" = "required",
): Promise<void> {
  const { version } = await done(
    page,
    "GET",
    `${LEARNING}/lessons/${lessonId}`,
  );
  await done(page, "POST", `${LEARNING}/lessons/${lessonId}/events`, {
    version,
    body: { eventId: event.id, participation },
  });
}

/**
 * Takes the events and the course off the storefronts: neither has a delete, so
 * both leave by their own lifecycle. The events go first, a live one is on every
 * doctor's screen; what fails is reported once the rest has been tried.
 */
export async function retireRequiredEventsCourse(
  page: Page,
  course: { id: string } | undefined,
  events: readonly JourneyEvent[] = [],
): Promise<void> {
  const errors: unknown[] = [];
  const attempt = async (step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  };
  const verbs: Record<string, string[]> = {
    published: ["open", "close", "hide"],
    live: ["close", "hide"],
    ended: ["hide"],
  };
  for (const { id } of events)
    await attempt(async () => {
      const { state } = await done<{ state: string }>(
        page,
        "GET",
        `${EVENTS}/${id}`,
      );
      await moveJourneyEvent(page, id, verbs[state] ?? []);
    });
  if (course)
    await attempt(() =>
      command(page, `${LEARNING}/courses/${course.id}`, "unpublish"),
    );
  if (errors.length > 0)
    throw new AggregateError(
      errors,
      `not taken off the storefronts: ${errors.map(String).join("; ")}`,
    );
}

/**
 * Deletes the journey's own accounts at the stand's IdP, each found by its exact
 * email. On a slot they stay, as every live journey's do: their names are unique
 * and the IdP service token never reaches that run.
 */
export async function deleteJourneyAccounts(
  emails: readonly string[],
): Promise<void> {
  if (stageStaff()) return;
  const issuer = process.env.IDP_ISSUER!.replace(/\/$/, "");
  const headers = {
    authorization: `Bearer ${process.env.IDP_SERVICE_TOKEN}`,
    "content-type": "application/json",
  };
  for (const email of emails) {
    const search = await fetch(`${issuer}/v2/users`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        queries: [{ emailQuery: { emailAddress: email } }],
      }),
    });
    expect(search.status, `find the account ${email}`).toBe(200);
    const { result = [] } = (await search.json()) as {
      result?: { userId: string; human?: { email?: { email: string } } }[];
    };
    for (const user of result) {
      if (user.human?.email?.email.toLowerCase() !== email.toLowerCase())
        continue;
      const gone = await fetch(`${issuer}/v2/users/${user.userId}`, {
        method: "DELETE",
        headers,
      });
      expect(gone.status, `delete the account ${email}`).toBe(200);
    }
  }
}
