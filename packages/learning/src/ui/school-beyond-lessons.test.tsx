// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LearningSchoolMentoring, LearningSchoolRead } from "@ds/schemas";

import { SchoolScreen } from "./school-screen";
import { CONFIG } from "./__tests__/fixtures";
import { soonSchool } from "./__tests__/school-soon";

// 023 EARS-15…EARS-17 (#4022) — the school screen beyond lessons: the place of
// the events section, who sees the mentoring button and what a send leaves, and
// the community. The events block itself is `@ds/events-storefront`'s.

const SCHOOL_ID = "00000000-0000-4000-a000-000000000001";
const ACTION = "Хочу к наставнику";
const OPENS = "Наставничество открывается после полного прохождения курса";
const REQUEST = {
  id: "00000000-0000-4000-a000-000000000002",
  schoolId: SCHOOL_ID,
  requestedAt: "2026-12-29T21:30:00.000Z",
};
const NO_REVIEWS = {
  list: { average: null, count: 0, data: [], nextCursor: null },
  own: { courses: [] },
};

function read(
  mentoring: Partial<LearningSchoolMentoring> | null,
  over: Partial<LearningSchoolRead["school"]> = {},
): LearningSchoolRead {
  return {
    school: {
      id: SCHOOL_ID,
      slug: "orto",
      title: "Школа ортобиологии",
      description: "",
      facts: [],
      soonNote: null,
      communityUrl: null,
      mentoringOffer: "Разборы ваших случаев",
      internshipOffer: "Стажировка по итогам курса",
      status: "open",
      courseCount: 0,
      lessonCount: 0,
      ...over,
    },
    direction: null,
    expert: {
      slug: "petrov",
      name: "Пётр Петров",
      role: "Ортопед",
      credentials: null,
      affiliation: null,
      photoUrl: null,
    },
    signedIn: mentoring?.eligible !== null,
    interested: null,
    mentoring: mentoring && {
      eligibility: "course-done",
      eligible: true,
      request: null,
      ...mentoring,
    },
    clubEventIds: [],
    courses: [],
  };
}

const show = (r: LearningSchoolRead) =>
  render(
    <SchoolScreen
      config={CONFIG}
      reviews={NO_REVIEWS}
      read={r}
      events={
        <section aria-label="Вебинары-разборы">
          <h2>Вебинары-разборы</h2>
        </section>
      }
    />,
  );
const section = () =>
  within(screen.getByRole("region", { name: "Наставничество и стажировка" }));

/** The send answers these, one after another. */
function answers(...replies: { status: number; body?: unknown }[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = replies.shift()!;
    return new Response(JSON.stringify(next.body ?? {}), {
      status: next.status,
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("023 — the school screen beyond lessons", () => {
  it("023 EARS-15, EARS-17: events, mentoring, reviews and community follow in the canvas order; a soon school keeps its own events line", () => {
    const { unmount } = show(read({}, { communityUrl: "https://t.me/orto" }));
    const headings = () =>
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    const beyond = [
      "Вебинары-разборы",
      "Наставничество и стажировка",
      "Отзывы выпускников",
      "Сообщество школы",
    ];
    expect(headings()).toEqual(beyond);
    unmount();
    show(soonSchool(read({}, { communityUrl: "https://t.me/orto" })));
    expect(headings()).toEqual(["Курсы школы", ...beyond]);
    expect(screen.getByText(/Событий школы пока нет/)).toBeInTheDocument();
  });

  it("023 EARS-16: a school without an offer has no mentoring section", () => {
    show(read(null, { mentoringOffer: null, internshipOffer: null }));
    expect(screen.queryByText("Наставничество и стажировка")).toBeNull();
    expect(screen.queryByText(ACTION)).toBeNull();
  });

  it("023 EARS-16: the texts are the school's own, either offer alone too; the leading expert is no one's «Наставник школы»", () => {
    const { unmount } = show(read({}));
    expect(section().getByText("Разборы ваших случаев")).toBeInTheDocument();
    expect(section().getByText("Для лучших выпускников")).toBeInTheDocument();
    expect(
      section().getByRole("link", { name: "Пётр Петров Ортопед" }),
    ).toHaveAttribute("href", "/experts/petrov");
    expect(document.body).not.toHaveTextContent("Наставник школы");
    unmount();
    show(read({}, { internshipOffer: null }));
    expect(section().queryByText("Для лучших выпускников")).toBeNull();
    expect(section().getByRole("button", { name: ACTION })).toBeEnabled();
  });

  it("023 EARS-16: under `course-done` a guest and a doctor without a done course read what opens mentoring, with no button", () => {
    for (const eligible of [null, false]) {
      const { unmount } = show(read({ eligible }));
      expect(section().getByText(OPENS)).toBeInTheDocument();
      expect(screen.queryByText(ACTION)).toBeNull();
      unmount();
    }
  });

  it("023 EARS-16: under `any-doctor` a guest's button leads to the sign-in and back to the school", () => {
    show(read({ eligibility: "any-doctor", eligible: null }));
    expect(section().getByRole("link", { name: ACTION })).toHaveAttribute(
      "href",
      `/login?returnTo=${encodeURIComponent("/schools/orto")}`,
    );
  });

  it("023 EARS-16: a sent request takes the button's place with its Moscow date and the focus, and stands there from the read", async () => {
    const fetch = answers({ status: 200, body: REQUEST });
    const { unmount } = show(read({}));
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    expect(await screen.findByText("Заявка отправлена")).toBeInTheDocument();
    // 21:30 UTC is the next day in Moscow.
    expect(section().getByText(/30 декабря 2026/)).toBeInTheDocument();
    expect(screen.queryByText(ACTION)).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId("school-mentoring-sent")).toHaveFocus(),
    );
    expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
      ["POST", `/v1/me/learning/schools/${SCHOOL_ID}/mentoring-requests`],
    ]);
    unmount();
    show(read({ request: REQUEST }));
    expect(section().getByText("Заявка отправлена")).toBeInTheDocument();
    expect(screen.getByTestId("school-mentoring-sent")).not.toHaveFocus();
  });

  it("023 EARS-16: a failed send keeps the button under an alert, and the next one goes through", async () => {
    answers({ status: 500 }, { status: 200, body: REQUEST });
    show(read({}));
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Заявка не отправилась",
    );
    await waitFor(() =>
      expect(section().getByRole("button", { name: ACTION })).toBeEnabled(),
    );
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    expect(await screen.findByText("Заявка отправлена")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("023 EARS-16: a session ended since the page was served leads to the sign-in; a setting changed since then closes the button", async () => {
    answers({ status: 401 });
    const { unmount } = show(read({}));
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    expect(
      within(await screen.findByRole("alert")).getByRole("link", { name: "Войти" }),
    ).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent("/schools/orto")}`);
    unmount();
    answers({ status: 403, body: { errorCode: "MENTORING_NOT_ELIGIBLE" } });
    show(read({ eligibility: "any-doctor" }));
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    const opens = await screen.findByText(OPENS);
    // The focus moves in an effect, after the text is on the page.
    await waitFor(() => expect(opens).toHaveFocus());
    expect(screen.queryByText(ACTION)).toBeNull();
    cleanup();
    // Another refusal says nothing about the course.
    answers({ status: 403, body: { errorCode: "CSRF_TOKEN_INVALID" } });
    show(read({}));
    fireEvent.click(section().getByRole("button", { name: ACTION }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Заявка не отправилась",
    );
    expect(screen.queryByText(OPENS)).toBeNull();
  });

  it("023 EARS-17: the community is titled by the school and opens in a new tab; without a link there is none", () => {
    const { unmount } = show(read(null, { communityUrl: "https://t.me/orto" }));
    const community = within(
      screen.getByRole("region", { name: "Сообщество школы" }),
    );
    expect(community.getByText(/^Сообщество «Школа ортобиологии»/)).toBeInTheDocument();
    const link = community.getByRole("link");
    expect(link).toHaveAttribute("href", "https://t.me/orto");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener");
    unmount();
    show(read(null));
    expect(screen.queryByText("Сообщество школы")).toBeNull();
  });
});
