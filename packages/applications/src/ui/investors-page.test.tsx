import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INVESTOR_REQUEST_CONSENT_VERSION_TAG } from "@ds/schemas";

import { investorsCopy as copy } from "../investors-copy";
import { InvestorsPage } from "./investors-page";

type Call = { url: string; init: RequestInit };
let calls: Call[];
let answerPost: () => Promise<Response>;

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

beforeEach(() => {
  calls = [];
  answerPost = () => json(201, { id: "0193b6c2-6c1a-7000-8000-000000000001" });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return answerPost();
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const posts = () => calls.filter((c) => c.init.method === "POST");
const keyOf = (c: Call) =>
  (c.init.headers as Record<string, string>)["idempotency-key"];
const bodyOf = (c: Call) => JSON.parse(String(c.init.body)) as unknown;

const page = () => render(<InvestorsPage homeHref="/" />);
const field = (name: RegExp) => screen.getByLabelText(name);
const submit = () => screen.getByRole("button", { name: copy.form.submit });
const consent = () =>
  screen.getByRole("checkbox", { name: copy.form.consent.label });

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field(/^Организация/), "ООО «Партнёр А»");
  await user.type(field(/^ФИО/), "Иванова Анна Сергеевна");
  await user.type(field(/^Рабочая почта/), "a.ivanova@partner-a.ru");
  await user.click(consent());
}

describe("034 InvestorsPage", () => {
  it("EARS-1: the header, the investor path at «понял модель», «Как это работает», «Что получает инвестор», «Как оформляются отношения» and «Следующий шаг» — and no slice-2 block", () => {
    page();
    expect(
      screen.getByRole("heading", { level: 1, name: "Инвесторам" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Как устроено участие: вы входите в проект — эксперты производят обучение — врачи учатся.",
      ),
    ).toBeInTheDocument();
    const path = screen.getByRole("list", { name: copy.header.pathLabel });
    expect(
      within(path)
        .getAllByRole("listitem")
        .map((li) => li.textContent?.replace("→", "").trim()),
    ).toEqual([
      "узнал",
      "понял модель · вы здесь",
      "проверил доверие",
      "договор вне платформы",
      "работает в кабинете",
    ]);
    expect(within(path).getByText("понял модель · вы здесь")).toHaveAttribute(
      "aria-current",
      "step",
    );

    const how = screen.getByRole("region", { name: "Как это работает" });
    expect(
      within(how)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([
      "Вы инвестируете в проект",
      "Эксперты производят обучение",
      "Вы видите результат",
    ]);
    expect(
      within(how).getByText(/собраны в разделе «Проекты»/),
    ).toBeInTheDocument();
    expect(
      within(how).getByText("Условия участия — в коммерческом предложении."),
    ).toBeInTheDocument();

    const gains = screen.getByRole("region", { name: "Что получает инвестор" });
    expect(
      within(gains)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([
      "Аналитика внимания врачей",
      "Состав аудитории",
      "Опросы и исследования",
      "Один партнёр у проекта",
    ]);

    const deal = screen.getByRole("region", {
      name: "Как оформляются отношения",
    });
    expect(
      within(deal).getByText(/договором вне платформы/),
    ).toBeInTheDocument();
    expect(
      within(within(deal).getByRole("list"))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["договор", "→ учёт по проекту", "→ отчёт"]);

    const next = screen.getByRole("region", { name: "Следующий шаг" });
    expect(
      within(next).getByRole("heading", {
        name: "Обсудить проект — оставить заявку",
      }),
    ).toBeInTheDocument();

    const text = document.body.textContent ?? "";
    for (const banned of [
      /Во что можно зайти сейчас/,
      /Организация, не персона/,
      /Скачать КП/,
      /кабинет организации/i,
      /оплат/i,
      /\d[\d ]* врачей/,
    ])
      expect(text).not.toMatch(banned);
  });

  it("EARS-11: «Следующий шаг» shows «Во что инвестировать — Проекты» linking to /projects and no link to a page the Academy lacks", () => {
    page();
    const next = screen.getByRole("region", { name: "Следующий шаг" });
    const projects = within(next).getByRole("link", { name: "Проекты" });
    expect(projects).toHaveAttribute("href", "/projects");
    expect(projects.parentElement?.textContent).toBe(
      "Во что инвестировать — Проекты",
    );

    // The only page links are the breadcrumb home, «Проекты» and the consent's policy.
    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((h) => h.includes("projects"))).toEqual(["/projects"]);
    for (const h of hrefs)
      expect(h).not.toMatch(/partners|licen|cabinet|account/i);
    const text = document.body.textContent ?? "";
    for (const banned of [
      /Кто уже инвестирует/,
      /Партнёры/,
      /Документы и лицензия/,
    ])
      expect(text).not.toMatch(banned);
  });

  it("EARS-3: every visitor sees the form without an account — required fields, the «необязательно» marks and «Отправить заявку»", () => {
    page();
    expect(
      screen.getByText(
        "Команда Академии ответит и соберёт коммерческое предложение.",
      ),
    ).toBeInTheDocument();
    for (const [label, optional] of [
      [/^Организация/, false],
      [/^ФИО/, false],
      [/^Роль в организации/, true],
      [/^Рабочая почта/, false],
      [/^Телефон/, true],
      [/^Задача/, true],
    ] as const) {
      const input = field(label);
      const tag = document.querySelector(`label[for="${input.id}"]`);
      if (optional) {
        expect(tag?.textContent).toMatch(/необязательно/);
        expect(input).not.toBeRequired();
      } else {
        expect(tag?.textContent).not.toMatch(/необязательно/);
        expect(input).toBeRequired();
      }
    }
    expect(field(/^Рабочая почта/)).toHaveAttribute("type", "email");
    expect(submit()).toBeEnabled();
    expect(screen.queryByText(/Войти/)).toBeNull();
  });

  it("EARS-4: the consent is unticked, with its line and the policy link", () => {
    page();
    expect(consent()).not.toBeChecked();
    expect(
      screen.getByText(
        /Данные нужны, чтобы команда Академии связалась с вами по заявке\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Политика персональных данных и согласия",
      }),
    ).toHaveAttribute("href", "/documents/privacy-policy");
  });

  it("EARS-5: an empty organisation is reported next to the field, takes focus and the rest of the input is kept; nothing is sent", async () => {
    const user = userEvent.setup();
    page();
    await user.type(field(/^ФИО/), "Иванова Анна Сергеевна");
    await user.type(field(/^Рабочая почта/), "a.ivanova@partner-a.ru");
    await user.type(field(/^Задача/), "Курс по ортобиологии");
    await user.click(consent());
    await user.click(submit());

    expect(field(/^Организация/)).toHaveFocus();
    expect(field(/^Организация/)).toHaveAttribute("aria-invalid", "true");
    expect(field(/^Организация/)).toHaveAccessibleDescription(
      copy.errors.required,
    );
    expect(field(/^ФИО/)).toHaveValue("Иванова Анна Сергеевна");
    expect(field(/^Задача/)).toHaveValue("Курс по ортобиологии");
    expect(consent()).toBeChecked();
    expect(posts()).toHaveLength(0);
  });

  it("EARS-5: an unticked consent is refused before sending with its own error", async () => {
    const user = userEvent.setup();
    page();
    await user.type(field(/^Организация/), "ООО «Партнёр А»");
    await user.type(field(/^ФИО/), "Иванова Анна Сергеевна");
    await user.type(field(/^Рабочая почта/), "a.ivanova@partner-a.ru");
    await user.click(submit());
    expect(
      screen.getByText("Отметьте согласие — без него заявку не отправить."),
    ).toBeInTheDocument();
    expect(consent()).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("EARS-5: a malformed work email is reported and nothing is sent", async () => {
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.clear(field(/^Рабочая почта/));
    await user.type(field(/^Рабочая почта/), "a.ivanova@partner");
    await user.click(submit());
    expect(field(/^Рабочая почта/)).toHaveAccessibleDescription(
      "Похоже, в адресе опечатка",
    );
    expect(field(/^Рабочая почта/)).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("EARS-5: a server refusal with field errors lands next to the same field", async () => {
    answerPost = () =>
      json(400, {
        problems: [{ code: "CONSENT_VERSION_NOT_CURRENT", field: "consent" }],
      });
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.click(submit());
    expect(
      await screen.findByText(copy.errors.consentStale),
    ).toBeInTheDocument();
    expect(consent()).toHaveFocus();
    expect(field(/^Организация/)).toHaveValue("ООО «Партнёр А»");
  });

  it("EARS-7: a network failure keeps the input, shows the failure with «Попробовать ещё раз», and the retry carries the same key", async () => {
    answerPost = () => Promise.reject(new TypeError("network"));
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.click(submit());
    const banner = await screen.findByTestId("investor-unavailable");
    expect(banner).toHaveTextContent(
      "Не удалось отправить — сервер недоступен. Введённое сохранено.",
    );
    expect(field(/^Организация/)).toHaveValue("ООО «Партнёр А»");

    answerPost = () =>
      json(201, { id: "0193b6c2-6c1a-7000-8000-000000000001" });
    await user.click(
      within(banner).getByRole("button", { name: "Попробовать ещё раз" }),
    );
    await screen.findByText("Запрос отправлен");
    expect(posts()).toHaveLength(2);
    expect(keyOf(posts()[1]!)).toBe(keyOf(posts()[0]!));
  });

  it("EARS-7: one submission is one request — an edit after the failure retries under the same key, and a 422 IDEMPOTENCY_KEY_REUSED settles as sent", async () => {
    answerPost = () => Promise.reject(new TypeError("network"));
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.click(submit());
    const banner = await screen.findByTestId("investor-unavailable");

    await user.type(field(/^Задача/), "Проект под травматологов");
    answerPost = () =>
      json(422, { problems: [{ code: "IDEMPOTENCY_KEY_REUSED" }] });
    await user.click(
      within(banner).getByRole("button", { name: "Попробовать ещё раз" }),
    );
    await screen.findByText("Запрос отправлен");
    expect(posts()).toHaveLength(2);
    expect(keyOf(posts()[1]!)).toBe(keyOf(posts()[0]!));
  });

  it("EARS-7: a 5xx is the same failure state", async () => {
    answerPost = () => json(503, {});
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.click(submit());
    expect(
      await screen.findByTestId("investor-unavailable"),
    ).toBeInTheDocument();
  });

  it("EARS-7: while in flight «Отправить заявку» is disabled, so a double tap sends one request", async () => {
    let release!: () => void;
    answerPost = () =>
      new Promise((resolve) => {
        release = () =>
          resolve(
            new Response(
              JSON.stringify({ id: "0193b6c2-6c1a-7000-8000-000000000001" }),
              {
                status: 201,
                headers: { "content-type": "application/json" },
              },
            ),
          );
      });
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.click(submit());
    await waitFor(() => expect(posts()).toHaveLength(1));
    const busy = screen.getByRole("button", { name: copy.form.sending });
    expect(busy).toBeDisabled();
    await user.click(busy);
    expect(posts()).toHaveLength(1);
    release();
    await screen.findByText("Запрос отправлен");
  });

  it("EARS-8: a success replaces the form with «Запрос отправлен» and the picked text; «Отправить ещё одну заявку» opens an empty form with a new key", async () => {
    const user = userEvent.setup();
    page();
    await fillValid(user);
    await user.type(field(/^Задача/), "Курс");
    await user.click(submit());

    const post = posts()[0]!;
    expect(post.url).toBe("/v1/public/applications/investor");
    expect(bodyOf(post)).toEqual({
      contact: {
        organisation: "ООО «Партнёр А»",
        fullName: "Иванова Анна Сергеевна",
        email: "a.ivanova@partner-a.ru",
      },
      payload: { task: "Курс" },
      consent: {
        accepted: true,
        versionTag: INVESTOR_REQUEST_CONSENT_VERSION_TAG,
      },
    });
    expect(keyOf(post)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    const sent = await screen.findByTestId("investor-sent");
    expect(
      within(sent).getByRole("heading", { name: "Запрос отправлен" }),
    ).toHaveFocus();
    expect(sent).toHaveTextContent(
      "Команда Академии свяжется с вами и подготовит коммерческое предложение. Письмо «Заявка получена» придёт на указанную почту.",
    );
    expect(screen.queryByRole("button", { name: copy.form.submit })).toBeNull();

    await user.click(
      within(sent).getByRole("button", { name: "Отправить ещё одну заявку" }),
    );
    expect(field(/^Организация/)).toHaveValue("");
    expect(consent()).not.toBeChecked();
    await fillValid(user);
    await user.click(submit());
    await screen.findByTestId("investor-sent");
    expect(posts()).toHaveLength(2);
    expect(keyOf(posts()[1]!)).not.toBe(keyOf(posts()[0]!));
  });

  it("EARS-13: the page lays out without a fixed-width block — the form grid and the blocks stack on a narrow screen", () => {
    const { container } = page();
    const tokens = [...container.querySelectorAll("[class]")].flatMap((el) =>
      el.getAttribute("class")!.split(/\s+/),
    );
    // No fixed width that would force a horizontal page scroll, and no
    // three- or four-column grid below the `layout` breakpoint (the canvas «m»
    // layout: the steps and the fields stack, the gains go two by two).
    expect(
      tokens.filter((t) => /^(min-)?w-\[|^grid-cols-[3-9]$/.test(t)),
    ).toEqual([]);
    for (const el of container.querySelectorAll(
      "input:not([type=checkbox]), textarea",
    ))
      expect(el.className).toMatch(/\bw-full\b/);
    for (const el of container.querySelectorAll("input, textarea, button"))
      expect(el).not.toHaveAttribute("tabindex", "-1");
    // The canvas «m» layout switches at 900px — the `layout:` breakpoint.
    expect(
      tokens.filter((t) => /^md:(grid|grid-cols-|flex-row)/.test(t)),
    ).toEqual([]);
    expect(tokens).toEqual(
      expect.arrayContaining(["layout:grid-cols-3", "layout:grid-cols-4"]),
    );
  });

  it("EARS-13: the header follows the canvas sizing — the title 2xl on a phone up to 4xl, the lead body-compact to lead in a 2xl measure", () => {
    page();
    const title = screen.getByRole("heading", {
      level: 1,
      name: copy.header.title,
    });
    expect(title.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["text-2xl", "md:text-3xl", "lg:text-4xl"]),
    );
    expect(title.className).not.toMatch(/(^|\s)text-3xl(\s|$)/);
    const lead = screen.getByText(copy.header.lead);
    expect(lead.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        "max-w-2xl",
        "text-body-compact",
        "md:text-lead",
        "mt-4",
      ]),
    );
  });
});
