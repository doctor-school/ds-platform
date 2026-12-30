// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEARNING_REVIEW_TEXT_MAX,
  type LearningOwnReview,
  type LearningOwnReviews,
  type LearningSchoolReviews,
} from "@ds/schemas";

import { SchoolReviews } from "./school-reviews";

// 023 EARS-18, EARS-20 — «Отзывы выпускников» of
// `design-source/doctor-school.dc.html`: the open form of a graduate, the own
// review with its state, the list by ten and its states.

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const SCHOOL = { id: uuid(1), slug: "orto" };

const own = (n: number, over: Partial<LearningOwnReview> = {}): LearningOwnReview => ({
  courseId: uuid(100 + n),
  stars: 4,
  text: `Отзыв о курсе ${n}`,
  state: "pending",
  submittedAt: `2026-12-2${n}T10:00:00.000Z`,
  ...over,
});
const done = (...reviews: (LearningOwnReview | null)[]): LearningOwnReviews => ({
  courses: reviews.map((review, i) => ({
    courseId: uuid(101 + i),
    title: `Курс ${i + 1}`,
    review,
  })),
});
const list = (count: number, from = 0): LearningSchoolReviews => {
  const size = Math.min(10, count - from);
  return {
    average: count ? 4.8 : null,
    count,
    data: Array.from({ length: size }, (_, i) => ({
      id: uuid(1000 + from + i),
      text: `Текст ${from + i + 1}`,
      specialty: "Кардиология",
      city: "Казань",
    })),
    nextCursor: from + size < count ? `c${from + size}` : null,
  };
};

type Answer = unknown | number | Promise<unknown>;
function api(routes: Record<string, Answer | (() => Answer)>) {
  const bodies: unknown[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    const route = routes[key];
    const answer = await (typeof route === "function" ? route() : route);
    return typeof answer === "number" || answer === undefined
      ? new Response("{}", { status: (answer as number) ?? 404 })
      : new Response(JSON.stringify(answer), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return { bodies, calls: () => fn.mock.calls.map(([u, i]) => `${i?.method} ${u}`) };
}
const PUT = (n: number) => `PUT /v1/me/learning/courses/${uuid(100 + n)}/review`;
const LIST = "GET /v1/learning/schools/orto/reviews";
const OWN = `GET /v1/me/learning/schools/${SCHOOL.id}/reviews`;

const mount = (
  read: { list: LearningSchoolReviews; own: LearningOwnReviews | null } | null,
  graduate = (read?.own?.courses.length ?? 0) > 0,
) => render(
    <SchoolReviews
      school={SCHOOL}
      graduate={graduate}
      initial={read}
      signInHref="/login?returnTo=%2Fschools%2Forto"
    />,
  );

const field = () => screen.getByLabelText("Что курс дал вам в практике");
const star = (n: number) => screen.getByRole("button", { name: `Оценка ${n} из 5` });
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const items = () => screen.getAllByTestId("school-review").map((i) => i.textContent);

afterEach(() => vi.unstubAllGlobals());

describe("the published reviews", () => {
  it("EARS-20: the average, the count and the two latest with the specialty and the city", () => {
    mount({ list: list(26), own: done() });
    expect(screen.getByText(/4,8 из 5 · 26 отзывов/)).toBeInTheDocument();
    expect(items()).toEqual([
      "«Текст 1»Кардиология, Казань",
      "«Текст 2»Кардиология, Казань",
    ]);
  });

  it("EARS-20: a whole average keeps its decimal", () => {
    mount({ list: { ...list(1), average: 5 }, own: done() });
    expect(screen.getByText(/5,0 из 5 · 1 отзыв$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Все отзывы →" })).toBeNull();
  });

  it("EARS-20: an author without a specialty or a city shows what there is, without both «врач»", () => {
    const l = list(2);
    l.data[0] = { ...l.data[0]!, specialty: null };
    l.data[1] = { ...l.data[1]!, specialty: null, city: null };
    mount({ list: l, own: done() });
    expect(items()).toEqual(["«Текст 1»Казань", "«Текст 2»врач"]);
  });

  it("EARS-20: «Все отзывы →» opens the list by ten, «Показать ещё» adds the rest", async () => {
    api({ [`${LIST}?cursor=c10`]: list(12, 10) });
    mount({ list: list(12), own: done() });
    press("Все отзывы →");
    expect(items()).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Все отзывы →" })).toBeNull();
    press("Показать ещё 2 · осталось 2");
    await waitFor(() => expect(items()).toHaveLength(12));
    expect(screen.queryByRole("button", { name: /Показать ещё/ })).toBeNull();
  });

  it("EARS-20: a failed next page keeps the list and can be asked again", async () => {
    let n = 0;
    api({ [`${LIST}?cursor=c10`]: () => (n++ ? list(12, 10) : 500) });
    mount({ list: list(12), own: done() });
    press("Все отзывы →");
    press(/Показать ещё/);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось загрузить ещё отзывы");
    expect(items()).toHaveLength(10);
    press(/Показать ещё/);
    await waitFor(() => expect(items()).toHaveLength(12));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("EARS-20: without reviews a visitor reads when one can be left, a graduate has the open form", () => {
    const { unmount } = mount({ list: list(0), own: done() });
    expect(screen.getByText(/Отзыв можно оставить после прохождения курса/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    unmount();
    mount({ list: list(0), own: done(null) });
    expect(screen.getByText("Отзывов пока нет — ваш может стать первым.")).toBeInTheDocument();
    expect(field()).toBeInTheDocument();
  });

  it("EARS-20: a failed read is an alert, «Повторить» brings the list and the form", async () => {
    let n = 0;
    const net = api({ [LIST]: () => (n++ ? list(26) : 503), [OWN]: done(null) });
    mount(null, true);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить отзывы. Остальная страница работает.",
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    press("Повторить");
    await waitFor(() => expect(net.calls()).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Повторить" })).toBeEnabled());
    press("Повторить");
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(field()).toBeInTheDocument();
  });

  it("EARS-20: a failed read of the own reviews keeps the list; the alert stands in the place of the form and «Повторить» brings it", async () => {
    let n = 0;
    const net = api({ [OWN]: () => (n++ ? done(null) : 503) });
    mount({ list: list(26), own: null }, true);
    expect(items()).toHaveLength(2);
    expect(screen.getByText(/4,8 из 5 · 26 отзывов/)).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Не удалось загрузить ваш отзыв. Остальная страница работает.");
    expect(
      alert.compareDocumentPosition(screen.getAllByTestId("school-review")[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    press("Повторить");
    await waitFor(() => expect(screen.getByRole("button", { name: "Повторить" })).toBeEnabled());
    expect(items()).toHaveLength(2);
    press("Повторить");
    await waitFor(() => expect(field()).toBeInTheDocument());
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Отзывы выпускников" })).toHaveFocus());
    expect(net.calls()).toEqual([OWN, OWN]);
  });

  it("EARS-20: a session that ended before the retry of the own reviews reads as a guest", async () => {
    api({ [OWN]: 401 });
    mount({ list: list(2), own: null }, true);
    press("Повторить");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(items()).toHaveLength(2);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("EARS-20: the retried list stays when only the own reviews fail again", async () => {
    api({ [LIST]: list(2), [OWN]: 503 });
    mount(null, true);
    press("Повторить");
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось загрузить ваш отзыв");
  });

  it("EARS-20: a visitor's retry never asks for own reviews", async () => {
    const net = api({ [LIST]: list(2) });
    mount(null, false);
    press("Повторить");
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(net.calls()).toEqual([LIST]);
  });
});

describe("the section after a change", () => {
  it("EARS-20: an ended session leaves the retried list readable, without the form", async () => {
    api({ [LIST]: list(2), [OWN]: 401 });
    mount(null, true);
    press("Повторить");
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("EARS-20: the focus goes to the first added review also after the list was read again", async () => {
    api({
      [`${LIST}?cursor=c10`]: list(12, 10),
      [PUT(1)]: own(1, { text: "Новый" }),
      [LIST]: list(12),
    });
    mount({ list: list(12), own: done(own(1, { state: "published" })) });
    const more = async () => {
      press(/Показать ещё/);
      await waitFor(() => expect(items()).toHaveLength(12));
      // The focus is set in an effect that may run after the list is on the page.
      await waitFor(() => expect(screen.getAllByTestId("school-review")[10]).toHaveFocus());
    };
    press("Все отзывы →");
    await more();
    press("Изменить отзыв");
    fireEvent.change(field(), { target: { value: "Новый" } });
    press("Отправить отзыв");
    await waitFor(() => expect(items()).toHaveLength(10));
    await more();
  });
});

describe("the graduate's review", () => {
  it("EARS-18: the form stands over the reviews at once, with the one done course named", () => {
    mount({ list: list(26), own: done(null) });
    expect(screen.getByText("«Курс 1»")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Отмена" })).toBeNull();
    expect(
      field().compareDocumentPosition(screen.getAllByTestId("school-review")[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("EARS-18: an empty send names both fields and sends nothing", () => {
    const net = api({});
    mount({ list: list(0), own: done(null) });
    press("Отправить отзыв");
    expect(screen.getByText("Поставьте оценку — от одной до пяти звёзд.")).toBeInTheDocument();
    expect(screen.getByText("Напишите отзыв — хватит одного предложения.")).toBeInTheDocument();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(star(1)).toHaveFocus();
    expect(net.calls()).toEqual([]);
  });

  it("EARS-18: a text over the limit is not sent and says by how much", () => {
    const net = api({});
    mount({ list: list(0), own: done(null) });
    fireEvent.click(star(5));
    fireEvent.change(field(), { target: { value: "я".repeat(LEARNING_REVIEW_TEXT_MAX + 3) } });
    press("Отправить отзыв");
    expect(screen.getByText(/длиннее 2000 символов. Сократите его на 3/)).toBeInTheDocument();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveFocus();
    expect(net.calls()).toEqual([]);
  });

  it("EARS-18: white space around a text at the limit is not counted: no error, and the trimmed text is sent", async () => {
    const text = "я".repeat(LEARNING_REVIEW_TEXT_MAX);
    const net = api({ [PUT(1)]: own(1, { stars: 5, text }) });
    mount({ list: list(0), own: done(null) });
    fireEvent.click(star(5));
    fireEvent.change(field(), { target: { value: `${text}\n\n` } });
    expect(screen.queryByText(/длиннее 2000 символов/)).toBeNull();
    expect(field()).not.toHaveAttribute("aria-invalid", "true");
    fireEvent.change(field(), { target: { value: `${text}я\n\n` } });
    expect(screen.getByText(/Сократите его на 1\./)).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: `${text}\n\n` } });
    press("Отправить отзыв");
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    expect(net.bodies).toEqual([{ stars: 5, text }]);
  });

  it("EARS-18: a send after the session ended asks to sign in in a new tab, keeps the text, and the same button sends it afterwards", async () => {
    let n = 0;
    api({ [PUT(1)]: () => (n++ ? own(1) : 401) });
    mount({ list: list(0), own: done(null) });
    fireEvent.click(star(4));
    fireEvent.change(field(), { target: { value: "Текст" } });
    press("Отправить отзыв");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Вы вышли из аккаунта. Войдите в новой вкладке и отправьте отзыв ещё раз — текст останется здесь.",
    );
    expect(alert).not.toHaveTextContent("Отзыв не отправился");
    const link = within(alert).getByRole("link", { name: "Войти" });
    expect(link).toHaveAttribute("href", "/login?returnTo=%2Fschools%2Forto");
    expect(link).toHaveAttribute("target", "_blank");
    expect(field()).toHaveValue("Текст");
    expect(star(4)).toHaveAttribute("aria-pressed", "true");
    press("Отправить отзыв");
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("EARS-18: a sent review stands «На проверке» in place of the form and is not in the list", async () => {
    const net = api({ [PUT(1)]: own(1, { stars: 5, text: "Стал увереннее" }) });
    mount({ list: list(2), own: done(null) });
    fireEvent.click(star(5));
    fireEvent.change(field(), { target: { value: "  Стал увереннее " } });
    press("Отправить отзыв");
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    expect(net.bodies).toEqual([{ stars: 5, text: "Стал увереннее" }]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("img", { name: "Ваша оценка: 5 из 5" })).toBeInTheDocument();
    expect(items().join()).not.toContain("Стал увереннее");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Ваш отзыв о курсе" })).toHaveFocus());
  });

  it("EARS-18: a failed send keeps the text and the stars, and a second press sends once", async () => {
    let n = 0;
    const net = api({ [PUT(1)]: () => (n++ ? own(1) : 500) });
    mount({ list: list(0), own: done(null) });
    fireEvent.click(star(4));
    fireEvent.change(field(), { target: { value: "Текст" } });
    press("Отправить отзыв");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Отзыв не отправился. Текст сохранён — попробуйте ещё раз.",
    );
    expect(field()).toHaveValue("Текст");
    expect(star(4)).toHaveAttribute("aria-pressed", "true");
    press("Отправить отзыв");
    expect(screen.getByRole("button", { name: "Отправить отзыв" })).toBeDisabled();
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    expect(net.calls()).toHaveLength(2);
  });

  it.each([
    ["pending", "На проверке", /появится на этой странице после проверки/],
    ["published", "Опубликован", /Отзыв виден всем/],
    ["rejected", "Не опубликован", /не прошёл проверку и виден только вам/],
  ] as const)("EARS-18: the own review shows its state: %s", (state, chip, note) => {
    mount({ list: list(2), own: done(own(1, { state })) });
    expect(screen.getByText(chip)).toBeInTheDocument();
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Изменить отзыв" })).toBeInTheDocument();
  });

  it("EARS-18: a changed published review is said to leave the page, and the list is read again", async () => {
    const net = api({ [PUT(1)]: own(1, { text: "Новый" }), [LIST]: list(1) });
    mount({ list: list(2), own: done(own(1, { state: "published" })) });
    press("Изменить отзыв");
    expect(field()).toHaveValue("Отзыв о курсе 1");
    expect(star(4)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/снова пройдёт проверку, до неё он не виден/)).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: "Новый" } });
    press("Отправить отзыв");
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(net.calls()).toEqual([PUT(1), LIST]);
  });

  it("EARS-18: «Отмена» brings the stored review back unchanged", () => {
    mount({ list: list(0), own: done(own(1, { state: "rejected" })) });
    press("Изменить отзыв");
    fireEvent.change(field(), { target: { value: "Черновик" } });
    press("Отмена");
    expect(screen.getByText("Отзыв о курсе 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Изменить отзыв" })).toHaveFocus();
  });

  it("EARS-18: with several done courses the form chooses among those not reviewed, and «Отзыв о другом курсе» opens the next", async () => {
    api({ [PUT(2)]: own(2) });
    mount({ list: list(0), own: done(null, null, null) });
    const select = screen.getByLabelText("О каком курсе");
    expect(within(select).getAllByRole("option")).toHaveLength(3);
    fireEvent.change(select, { target: { value: uuid(102) } });
    fireEvent.click(star(3));
    fireEvent.change(field(), { target: { value: "Текст" } });
    press("Отправить отзыв");
    expect(await screen.findByText("«Курс 2»")).toBeInTheDocument();
    press("Отзыв о другом курсе");
    expect(
      within(screen.getByLabelText("О каком курсе"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Курс 1", "Курс 3"]);
    expect(field()).toHaveValue("");
    // One form at a time: no button may drop the text being written.
    expect(screen.queryByRole("button", { name: "Изменить отзыв" })).toBeNull();
    expect(star(3)).toHaveAttribute("aria-pressed", "false");
  });

  it("EARS-18: «Отмена» closes the form of another course and brings the own review's buttons back", () => {
    mount({ list: list(0), own: done(own(1), null) });
    press("Отзыв о другом курсе");
    expect(screen.queryByRole("button", { name: "Изменить отзыв" })).toBeNull();
    press("Отмена");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Изменить отзыв" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отзыв о другом курсе" })).toHaveFocus();
  });

  it("EARS-18: every reviewed course keeps its review and state; with none left there is no other course to offer", () => {
    mount({ list: list(0), own: done(own(1), own(2, { state: "published" })) });
    expect(screen.getAllByRole("button", { name: "Изменить отзыв" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Отзыв о другом курсе" })).toBeNull();
  });
});
