import { describe, expect, it } from "vitest";

import { accountMatcher } from "../../src/old-platform-migration/account-match.js";
import { ImportRefusal } from "../../src/old-platform-migration/import-run.js";
import {
  buildRequests,
  type RawRequests,
} from "../../src/old-platform-migration/requests/request-records.js";
import {
  planRequests,
  type CarriedRequest,
} from "../../src/old-platform-migration/requests/requests-plan.js";
import { requestsReport } from "../../src/old-platform-migration/requests/requests-report.js";
import { bubbleId } from "./people-fixtures.js";

/** #4613 — old support requests → applications, pure; every value is made up. */
const raw = (over: Partial<RawRequests>): RawRequests => ({
  feedback: [],
  questions: [],
  bubbleUsers: [
    { "unique id": "u1", email: "One@x.example" },
    { "unique id": "u2", email: "gone@x.example" },
    { "unique id": "u3", email: "before@x.example" },
  ],
  ...over,
});
const feedback = (id: string, over: Record<string, string> = {}) => ({
  id,
  email: "typed@x.example",
  email_user_base: "",
  theme: '{"value": "Сертификат"}',
  text: "Не открывается сертификат",
  fio: "Тест Тестов",
  phone: "",
  "@dateCreated": "Wed Jun 05 09:00:00 UTC 2024",
  "@dateChanged": "Thu Jun 06 09:00:00 UTC 2024",
  ...over,
});
/** The export is written in zone +07. */
const question = (id: string, over: Record<string, string> = {}) => ({
  "unique id": bubbleId(id),
  id: "1042",
  email: "typed@x.example",
  phone: "8 900 000-00-00",
  username: "Тест",
  message: "Не приходит письмо",
  status: "В процессе",
  Creator: "",
  "Creation Date": "Mar 28, 2023 3:47 pm",
  "Modified Date": "Mar 29, 2023 3:47 pm",
  ...over,
});
const accounts = accountMatcher({
  users: [
    { id: "acc-1", email: "one@x.example", open: true },
    { id: "acc-2", email: null, open: true },
    { id: "acc-gone", email: "gone@x.example", open: false },
    { id: "acc-3", email: "after@x.example", open: true },
    { id: "acc-4", email: "before@x.example", open: true },
  ],
  contacts: [
    { userId: "acc-1", value: "shared@x.example" },
    { userId: "acc-2", value: "shared@x.example" },
  ],
  sources: new Map([
    ["u1", "acc-1"],
    ["u2", "acc-gone"],
    ["u3", "acc-3"],
  ]),
  survivor: (id) => id,
});
const plan = (r: RawRequests, carried = new Map<string, CarriedRequest>()) =>
  planRequests({ ...buildRequests(r), accounts, carried });
const only = (r: RawRequests) => {
  const { rows } = plan(r);
  expect(rows).toHaveLength(1);
  return rows[0]!.values;
};

describe("#4613 old support requests: the rows", () => {
  it("#4613: a feedback form lands closed at its own time, with no notice and no consent", () => {
    const at = new Date("2024-06-05T09:00:00Z");
    expect(only(raw({ feedback: [feedback("1")] }))).toEqual({
      kind: "support",
      status: "closed",
      outcome: "accepted",
      applicantUserId: null,
      payload: {
        subject: "Сертификат",
        message: "Не открывается сертификат",
      },
      contact: { name: "Тест Тестов", email: "typed@x.example" },
      subjectLine: "Сертификат",
      submittedAt: at,
      statusChangedAt: at,
      closedAt: at,
      teamNotice: "imported",
      receiptNotice: "not_applicable",
    });
  });

  it("#4613: the theme: the value of its JSON, a text that is no JSON as it is, none when empty", () => {
    const subject = (theme: string) => {
      const v = only(raw({ feedback: [feedback("1", { theme })] }));
      return [(v.payload as { subject?: string }).subject, v.subjectLine];
    };
    expect(subject('{"value": " Баллы "}')).toEqual(["Баллы", "Баллы"]);
    expect(subject("Баллы")).toEqual(["Баллы", "Баллы"]);
    expect(subject("2024")).toEqual(["2024", "2024"]);
    for (const empty of ["", "{}", '{"value": ""}', '{"value": null}'])
      expect(subject(empty)).toEqual([undefined, "Обращение в поддержку"]);
  });

  it("#4613: an open question is new, an answered one closed at its last change; the number is kept", () => {
    const open = only(raw({ questions: [question("a")] }));
    expect(open).toMatchObject({
      status: "new",
      outcome: null,
      closedAt: null,
      statusChangedAt: null,
      submittedAt: new Date("2023-03-28T08:47:00Z"),
      payload: { number: "1042", message: "Не приходит письмо" },
      contact: {
        name: "Тест",
        email: "typed@x.example",
        phone: "8 900 000-00-00",
      },
      subjectLine: "Обращение № 1042",
    });
    const closed = new Date("2023-03-29T08:47:00Z");
    expect(
      only(raw({ questions: [question("a", { status: "Одобрено" })] })),
    ).toMatchObject({
      status: "closed",
      outcome: "accepted",
      closedAt: closed,
      statusChangedAt: closed,
    });
  });

  it("#4613: a question sent from a device with a wrong clock keeps the dates of the server, and the report counts it", () => {
    const wrongClock = (id: string, createdAt: string) =>
      question(id, {
        "unique id": bubbleId(id, createdAt),
        status: "Одобрено",
      });
    const p = plan(
      raw({
        questions: [
          ...Array.from({ length: 121 }, (_, i) => question(`ok${i}`)),
          wrongClock("fast1", "2023-03-28T08:57:00Z"),
          wrongClock("fast2", "2023-03-28T08:58:00Z"),
          wrongClock("fast3", "2023-03-28T09:00:00Z"),
          wrongClock("slow", "2023-03-23T08:47:00Z"),
        ],
      }),
    );
    const off = p.rows.filter((r) => r.request.closed);
    expect(off).toHaveLength(4);
    for (const { values } of off)
      expect(values).toMatchObject({
        submittedAt: new Date("2023-03-28T08:47:00Z"),
        closedAt: new Date("2023-03-29T08:47:00Z"),
      });
    expect(requestsReport(p, true)).toMatchObject({
      support_questions: { read: 125, written: 125 },
      questionsWithOtherOffset: 4,
    });
  });

  it("#4613: any other status refuses the run by count and does not quote it", () => {
    const build = () =>
      buildRequests(
        raw({
          questions: [
            question("a", { status: "Тайна" }),
            question("b", { status: "" }),
          ],
        }),
      );
    expect(build).toThrow(ImportRefusal);
    expect(build).toThrow(/^2 /);
    expect(build).not.toThrow(/Тайна/);
  });
});

describe("#4613 old support requests: the applicant", () => {
  const applicant = (r: RawRequests) => only(r).applicantUserId;

  it("#4613: a feedback form belongs to the account of email_user_base, never of the typed address", () => {
    const of = (email_user_base: string) =>
      applicant(
        raw({
          feedback: [
            feedback("1", { email: "one@x.example", email_user_base }),
          ],
        }),
      );
    expect(of("ONE@x.example")).toBe("acc-1");
    for (const nobody of ["", "shared@x.example", "nobody@x.example"])
      expect(of(nobody)).toBeNull();
  });

  it("#4613: a question belongs to the account of the old user whose e-mail Creator holds; a label is nobody", () => {
    const of = (Creator: string) =>
      applicant(raw({ questions: [question("a", { Creator })] }));
    expect(of(" one@X.example")).toBe("acc-1");
    for (const nobody of ["", "(App admin)", "u1", "nobody@x.example"])
      expect(of(nobody)).toBeNull();
  });

  it("#4613: a question follows the old user, not the account that signs in with the old user's address now", () => {
    expect(
      applicant(
        raw({ questions: [question("a", { Creator: "before@x.example" })] }),
      ),
    ).toBe("acc-3");
  });
});

describe("#4613 old support requests: not carried, re-run, report", () => {
  it("#4613: a row that cannot be stored whole is counted by its reason, never cut", () => {
    const p = plan(
      raw({
        feedback: [
          feedback("ok"),
          feedback("erased", { email_user_base: "gone@x.example" }),
          feedback("no-text", { text: "  " }),
          feedback("long", { text: "а".repeat(4001) }),
          feedback("no-contact", { fio: "", email: "" }),
          feedback("long-contact", { fio: "а".repeat(321) }),
          feedback("date", { "@dateCreated": "2024-06-05" }),
        ],
        questions: [
          question("erased", { Creator: "gone@x.example" }),
          question("closed", { status: "Одобрено", "Modified Date": "" }),
        ],
      }),
    );
    const r = requestsReport(p, true);
    expect(r.feedback_form_ds).toEqual({
      read: 7,
      written: 1,
      carried: 0,
      notCarried: {
        "account-erased": 1,
        "date-unreadable": 1,
        "message-empty": 1,
        "contact-empty": 1,
        "payload-invalid": 1,
        "contact-invalid": 1,
      },
    });
    expect(r.support_questions).toMatchObject({
      read: 2,
      written: 0,
      notCarried: { "account-erased": 1, "date-unreadable": 1 },
    });
    for (const value of ["x.example", "Тест", "Сертификат"])
      expect(JSON.stringify(r)).not.toContain(value);
  });

  it("#4613: a carried request only gets an empty applicant, never after its erasure", () => {
    const row = feedback("1", { email_user_base: "one@x.example" });
    const carried = (over: Partial<CarriedRequest>) =>
      new Map([
        [
          "directual:feedback_form_ds:1",
          {
            targetId: "app",
            modifiedAt: new Date("2024-06-06T09:00:00Z"),
            applicantUserId: null,
            erased: false,
            ...over,
          },
        ],
      ]);
    const again = (over: Partial<CarriedRequest>, r = row) =>
      plan(raw({ feedback: [r] }), carried(over));
    expect(again({})).toMatchObject({
      rows: [],
      applicants: [{ applicationId: "app", userId: "acc-1" }],
      touched: [],
    });
    for (const p of [
      again({ applicantUserId: "acc-2" }),
      again({ erased: true }),
      again({}, feedback("1", { email_user_base: "gone@x.example" })),
    ])
      expect(p).toMatchObject({ rows: [], applicants: [] });
  });

  it("#4613: the report says how many requests are open and whose account is known", () => {
    const r = requestsReport(
      plan(
        raw({
          feedback: [
            feedback("1", { email_user_base: "one@x.example" }),
            feedback("2", { email_user_base: "shared@x.example" }),
          ],
          questions: [question("a"), question("b", { status: "Одобрено" })],
        }),
      ),
      false,
    );
    expect(r.writes).toEqual({
      applications: 4,
      open: 1,
      applicants: 0,
      crosswalk: 4,
      crosswalkTouched: 0,
    });
    expect(r.applicants).toEqual({
      known: 1,
      "no-address": 2,
      "address-shared": 1,
      "account-unknown": 0,
    });
  });
});
