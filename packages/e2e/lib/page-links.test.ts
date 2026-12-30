import { NOT_FOUND_COPY } from "@ds/storefront-shell/not-found-copy";
import { describe, expect, it } from "vitest";

import {
  collectTargets,
  isGone,
  judgeAnswer,
  judgeScreen,
  type Answer,
  type LinkOrigins,
} from "./page-links.js";

/**
 * The pure half of the link walk (staging/regression-contour tech spec §6.3):
 * which links of a page it opens, and what an answer proves.
 */
const ORIGINS: LinkOrigins = {
  academy: "https://academy-main.stage.test",
  doctor: "https://doctor-main.stage.test",
  login: "https://login-main.stage.test",
};
const SOURCE = `${ORIGINS.academy}/webinars?month=2026-12`;

const collect = (...hrefs: string[]) => collectTargets(hrefs, SOURCE, ORIGINS);
const urls = (...hrefs: string[]) =>
  collect(...hrefs).targets.map((t) => t.url);

describe("collectTargets", () => {
  it("resolves a link against the page that shows it", () => {
    expect(urls("/projects", "?month=2027-01")).toEqual([
      `${ORIGINS.academy}/projects`,
      `${ORIGINS.academy}/webinars?month=2027-01`,
    ]);
  });

  it("keeps the links to the other storefront and to the sign-in host", () => {
    expect(
      collect(`${ORIGINS.doctor}/events`, `${ORIGINS.login}/register`).targets,
    ).toMatchObject([
      { host: "doctor", label: "doctor /events" },
      { host: "login", label: "login /register" },
    ]);
  });

  it("reads a production address of ours as the same page of this stand", () => {
    expect(
      urls(
        "https://academy.doctor.school",
        "https://doctor.school/events/x?a=1",
        "https://login.doctor.school/reset",
      ),
    ).toEqual([
      `${ORIGINS.academy}/`,
      `${ORIGINS.doctor}/events/x?a=1`,
      `${ORIGINS.login}/reset`,
    ]);
  });

  it("knows a production address of ours without https and with www", () => {
    expect(
      urls("http://doctor.school/events", "https://www.doctor.school/feed"),
    ).toEqual([`${ORIGINS.doctor}/events`, `${ORIGINS.doctor}/feed`]);
  });

  it("leaves out other sites, mail, phone and scripts", () => {
    const { targets, excluded } = collect(
      "https://yandex.ru/legal",
      "https://doctor-main.stage.test.evil.test/events",
      "mailto:support@doctor.school",
      "tel:+70000000000",
      "javascript:void(0)",
      "http://",
    );
    expect(targets).toEqual([]);
    expect(excluded).toEqual([]);
  });

  it("asks one address once, whatever fragment the links carry", () => {
    expect(urls("/projects#a", "/projects", "/projects#b")).toEqual([
      `${ORIGINS.academy}/projects`,
    ]);
  });

  it("treats the sign-in transaction of a form link as no part of its address", () => {
    const { targets } = collect(
      `${ORIGINS.login}/register?authRequest=V2_1`,
      `${ORIGINS.login}/register?authRequest=V2_2`,
    );
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      key: `${ORIGINS.login}/register`,
      url: `${ORIGINS.login}/register?authRequest=V2_1`,
    });
    expect(targets[0]!.label).not.toContain("V2_1");
  });

  it("never requests an address that changes state, and says why", () => {
    const { targets, excluded } = collect(
      "/auth/sign-out",
      "/auth/callback?code=1",
      `${ORIGINS.doctor}/logout`,
      "/unsubscribe/token",
      "/webinars/logout-of-pain",
    );
    expect(targets.map((t) => t.label)).toEqual([
      "academy /webinars/logout-of-pain",
    ]);
    expect(excluded.map((e) => e.label)).toEqual([
      "academy /auth/sign-out",
      "academy /auth/callback?code=1",
      "doctor /logout",
      "academy /unsubscribe/token",
    ]);
    for (const { reason } of excluded) expect(reason).not.toBe("");
  });
});

const page = (main: string, tail = "") =>
  `<!DOCTYPE html><html><head><title>t</title></head><body>${main}${tail}</body></html>`;

const answer = (over: Partial<Answer> = {}): Answer => ({
  status: 200,
  contentType: "text/html; charset=utf-8",
  finalUrl: `${ORIGINS.academy}/projects`,
  body: page('<main><h1 class="x"><span>Проекты</span></h1></main>'),
  ...over,
});
const ASKED = `${ORIGINS.academy}/projects`;
const judge = (over: Partial<Answer> = {}, signInFormAllowed = true) =>
  judgeAnswer(answer(over), {
    signInFormAllowed,
    askedUrl: ASKED,
    origins: ORIGINS,
  });

describe("judgeScreen", () => {
  const FORM = `${ORIGINS.login}/login?authRequest=V2_1`;
  const PAGE = `${ORIGINS.academy}/webinars/x/room`;
  const screen = (over: object, url = PAGE, signInFormAllowed = false) =>
    judgeScreen(
      { caught: null, heading: "", failed: false, text: true, ...over },
      url,
      "why",
      { signInFormAllowed, askedUrl: PAGE, origins: ORIGINS },
    );

  it("passes a page that shows content, a room without an h1 included", () => {
    expect(screen({}).verdict).toBe("ok");
    expect(screen({ heading: "Проекты", failed: true }).verdict).toBe("ok");
  });

  it("refuses the screens Next's boundaries put up, by the boundary", () => {
    const missing = screen({ caught: "not-found", heading: "Any words" });
    expect(missing.verdict).toBe("broken");
    expect(isGone(missing)).toBe(true);
    const failed = screen({ caught: "error", heading: "Any words" });
    expect(failed.verdict).toBe("broken");
    expect(isGone(failed)).toBe(false);
  });

  it("refuses a failed read shown instead of the page, and an empty page", () => {
    expect(screen({ failed: true }).verdict).toBe("broken");
    expect(screen({ text: false }).verdict).toBe("broken");
  });

  it("refuses the sign-in form to a signed-in doctor only", () => {
    expect(screen({ heading: "Вход" }, FORM).verdict).toBe("broken");
    expect(screen({ heading: "Вход" }, FORM, true).verdict).toBe("ok");
    expect(screen({ heading: "Сброс пароля" }, FORM).verdict).toBe("ok");
  });
});

describe("judgeAnswer", () => {
  it("passes a page with a heading", () => {
    expect(judge().verdict).toBe("ok");
  });

  it.each([404, 410, 403, 500, 503])(
    "refuses status %i and names it",
    (status) => {
      expect(judge({ status })).toMatchObject({
        verdict: "broken",
        answer: expect.stringContaining(String(status)),
      });
    },
  );

  it("passes a file that answers, whatever its bytes are", () => {
    expect(judge({ contentType: "application/pdf", body: "" }).verdict).toBe(
      "ok",
    );
  });

  it.each(NOT_FOUND_COPY.variants.map((v) => v.title))(
    "refuses a 200 that shows the not-found screen «%s»",
    (title) => {
      expect(judge({ body: page(`<h1>${title}</h1>`) })).toMatchObject({
        verdict: "broken",
        gone: true,
      });
    },
  );

  it("refuses a 200 whose stream ended in notFound()", () => {
    const streamed = page(
      '<!--$?--><template id="B:0"></template><p>Загрузка</p><!--/$-->',
      '<script>self.__next_f.push([1,"7:E{\\"digest\\":\\"NEXT_HTTP_ERROR_FALLBACK;404\\"}\\n"])</script>',
    );
    expect(judge({ body: streamed })).toMatchObject({
      verdict: "broken",
      gone: true,
    });
  });

  it("does not mistake the not-found screen every page carries in its scripts", () => {
    const { title } = NOT_FOUND_COPY.variants[0];
    expect(
      judge({
        body: page(
          "<h1>Проекты</h1>",
          `<script>self.__next_f.push([1,"<h1>${title}</h1>"])</script>`,
        ),
      }).verdict,
    ).toBe("ok");
  });

  it("leaves a 200 whose stream carries a server error to the browser", () => {
    expect(
      judge({
        body: page(
          "<h1>Проекты</h1>",
          '<script>self.__next_f.push([1,"9:E{\\"digest\\":\\"2338062671\\"}\\n"])</script>',
        ),
      }).verdict,
    ).toBe("open");
  });

  it.each(["", "<h1> </h1>", "<h1><!-- --></h1>"])(
    "leaves a 200 with no heading text to the browser (%j)",
    (main) => {
      expect(judge({ body: page(main) }).verdict).toBe("open");
    },
  );

  it("passes a guest's gated link that ends on the sign-in form, and refuses it for a signed-in doctor", () => {
    const form = {
      finalUrl: `${ORIGINS.login}/login?authRequest=V2_1`,
      body: page("<h1>Вход</h1>"),
    };
    expect(judge(form, true).verdict).toBe("ok");
    const refused = judge(form, false);
    expect(refused).toMatchObject({
      verdict: "broken",
      answer: expect.stringContaining("sign-in form"),
    });
    expect(isGone(refused)).toBe(false);
  });

  it("lets a signed-in doctor reach the sign-in host's other forms, which answer under the same address", () => {
    expect(
      judge(
        {
          finalUrl: `${ORIGINS.login}/login?authRequest=V2_1`,
          body: page("<h1>Сброс пароля</h1>"),
        },
        false,
      ).verdict,
    ).toBe("ok");
  });

  it("only an address that is not there can have vanished: never a server error", () => {
    expect(isGone(judge({ status: 404 }))).toBe(true);
    expect(isGone(judge({ status: 410 }))).toBe(true);
    expect(isGone(judge({ status: 500 }))).toBe(false);
    expect(isGone(judge())).toBe(false);
  });

  it("names the page a link landed on when it is not the asked one", () => {
    expect(judge()).toEqual({ verdict: "ok" });
    expect(judge({ finalUrl: `${ASKED}#top` })).toEqual({ verdict: "ok" });
    expect(judge({ finalUrl: `${ORIGINS.academy}/` })).toEqual({
      verdict: "ok",
      landed: "academy /",
    });
    expect(judge({ finalUrl: `${ORIGINS.doctor}/projects` })).toEqual({
      verdict: "ok",
      landed: "doctor /projects",
    });
  });

  it("refuses a link of ours that ends outside our hosts", () => {
    expect(judge({ finalUrl: "https://elsewhere.test/x" })).toMatchObject({
      verdict: "broken",
      answer: expect.stringContaining("https://elsewhere.test"),
      gone: false,
    });
  });
});
