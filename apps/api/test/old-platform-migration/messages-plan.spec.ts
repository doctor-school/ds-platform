import { describe, expect, it } from "vitest";

import { accountMatcher } from "../../src/old-platform-migration/account-match.js";
import { ImportRefusal } from "../../src/old-platform-migration/import-run.js";
import {
  buildLetters,
  type RawMessages,
} from "../../src/old-platform-migration/messages/message-records.js";
import { planMessages } from "../../src/old-platform-migration/messages/messages-plan.js";
import { messagesReport } from "../../src/old-platform-migration/messages/messages-report.js";
import type { Carried } from "../../src/old-platform-migration/source-traces.js";

/** #4613 — old letters → log rows, pure; every value is made up. */
const DIRECTUAL = "Tue Jun 06 15:24:29 UTC 2023";
const CHANGED = "Wed Jun 07 10:00:00 UTC 2023";
const AT = new Date("2023-06-06T15:24:29Z");
const CHANGED_AT = new Date("2023-06-07T10:00:00Z");

const raw = (over: Partial<RawMessages>): RawMessages => ({
  sendmail: [],
  maillog: [],
  sendler: [],
  sendlerLog: [],
  ...over,
});
const sendmail = (id: string, over: Record<string, string> = {}) => ({
  id,
  to: "a@x.example",
  theme: "Тема",
  "@dateCreated": DIRECTUAL,
  "@dateChanged": CHANGED,
  ...over,
});
const maillog = (id: string, over: Record<string, string> = {}) => ({
  id,
  emailTo: "a@x.example",
  title: "Тема",
  dateCreated: "2023-06-06T15:24:29Z",
  "@dateChanged": CHANGED,
  ...over,
});
const mailing = (id: string, over: Record<string, string> = {}) => ({
  id,
  user: "w1",
  newsletter: "n1",
  resend_id: `r-${id}`,
  email_sent: "true",
  email_delivered: "",
  email_bounced: "",
  "@dateCreated": DIRECTUAL,
  "@dateChanged": CHANGED,
  ...over,
});
/** `n` letters of one subject, each to its own address. */
const toMany = (n: number, theme: string, from = 0) =>
  Array.from({ length: n }, (_, i) =>
    sendmail(`${theme}-${from + i}`, { to: `p${from + i}@x.example`, theme }),
  );
const templates = (r: RawMessages) => [
  ...new Set(buildLetters(r).map((l) => l.template)),
];
const accounts = accountMatcher({
  users: [
    { id: "acc-a", email: "a@x.example", open: true },
    { id: "acc-b", email: null, open: true },
    { id: "acc-c", email: null, open: true },
    { id: "acc-gone", email: "gone@x.example", open: false },
  ],
  contacts: [
    { userId: "acc-b", value: "b@x.example" },
    { userId: "acc-b", value: "shared@x.example" },
    { userId: "acc-c", value: "shared@x.example" },
  ],
  sources: new Map([["w1", "acc-a"]]),
  survivor: (id) => id,
});
const plan = (r: RawMessages, carried = new Map<string, Carried>()) =>
  planMessages({ letters: buildLetters(r), accounts, carried });

describe("#4613 old letters: the template", () => {
  it("#4613: a subject 20 different addresses received is kept, one of 19 is not", () => {
    expect(templates(raw({ sendmail: toMany(20, "Вебинар 2024") }))).toEqual([
      "legacy:Вебинар 2024",
    ]);
    expect(templates(raw({ sendmail: toMany(19, "Вебинар 2024") }))).toEqual([
      "legacy:other",
    ]);
  });

  it("#4613: addresses count, not letters: a repeated one in another case, an empty one and a non-address add nothing", () => {
    const rows = [
      ...toMany(19, "Тема"),
      sendmail("again", { to: " P0@X.example " }),
      sendmail("empty", { to: "" }),
      sendmail("label", { to: "нет" }),
    ];
    expect(templates(raw({ sendmail: rows }))).toEqual(["legacy:other"]);
  });

  it("#4613: both tables count together, and the subject is trimmed", () => {
    const rows = raw({
      sendmail: toMany(19, " Тема "),
      maillog: [maillog("m", { emailTo: "last@x.example" })],
    });
    expect(templates(rows)).toEqual(["legacy:Тема"]);
  });

  it("#4613: a subject with an @ or an empty one is never kept", () => {
    for (const theme of ["Письмо для p@x.example", "  "])
      expect(templates(raw({ sendmail: toMany(25, theme) }))).toEqual([
        "legacy:other",
      ]);
  });

  it("#4613: a mailing takes the template of its campaign, or legacy:other when the campaign is absent", () => {
    const [known, lost] = buildLetters(
      raw({
        sendler: [{ id: "n1", template_id: "t-7" }],
        sendlerLog: [mailing("1"), mailing("2", { newsletter: "n9" })],
      }),
    );
    expect(known!.template).toBe("legacy:t-7");
    expect(lost!.template).toBe("legacy:other");
  });
});

describe("#4613 old letters: the rows", () => {
  it("#4613: a letter of either table is sent at its own time and has no provider message id", () => {
    const { rows } = plan(
      raw({ sendmail: [sendmail("1")], maillog: [maillog("1")] }),
    );
    expect(rows).toHaveLength(2);
    for (const r of rows)
      expect(r).toMatchObject({
        personId: "acc-a",
        letter: {
          status: "sent",
          sentAt: AT,
          statusAt: AT,
          providerMessageId: null,
          modifiedAt: CHANGED_AT,
        },
      });
  });

  it("#4613: a mailing: a bounce wins over a delivery, a delivery over a send, no flag or only false ones is queued", () => {
    const { rows } = plan(
      raw({
        sendlerLog: [
          mailing("1", { email_delivered: "true", email_bounced: "true" }),
          mailing("2", { email_delivered: "true" }),
          mailing("3"),
          mailing("4", { email_sent: "" }),
          mailing("5", {
            email_sent: "false",
            email_delivered: "false",
            email_bounced: "false",
          }),
        ],
      }),
    );
    expect(rows.map((r) => r.letter.status)).toEqual([
      "bounced",
      "delivered",
      "sent",
      "queued",
      "queued",
    ]);
    expect(rows[0]!.letter).toMatchObject({
      sentAt: AT,
      statusAt: CHANGED_AT,
      providerMessageId: "r-1",
    });
  });

  it("#4613: a flag that is neither true, false nor empty refuses the run and is not quoted", () => {
    const build = () =>
      buildLetters(
        raw({ sendlerLog: [mailing("1", { email_sent: "secret" })] }),
      );
    expect(build).toThrow(ImportRefusal);
    expect(build).not.toThrow(/secret/);
  });

  it("#4613: an empty or repeated id refuses the run", () => {
    for (const rows of [[sendmail("")], [sendmail("1"), sendmail("1")]])
      expect(() => buildLetters(raw({ sendmail: rows }))).toThrow(
        ImportRefusal,
      );
  });

  it("#4613: every letter is written, carried already or not carried for one reason", () => {
    const p = plan(
      raw({
        sendmail: [
          sendmail("account"),
          sendmail("contact", { to: "b@x.example" }),
          sendmail("empty", { to: "" }),
          sendmail("shared", { to: "shared@x.example" }),
          sendmail("unknown", { to: "nobody@x.example" }),
          sendmail("erased", { to: "gone@x.example" }),
          sendmail("date", { "@dateCreated": "2023-06-06" }),
          sendmail("before"),
        ],
        maillog: [maillog("date", { dateCreated: DIRECTUAL })],
        sendlerLog: [
          mailing("known"),
          mailing("unknown", { user: "w9" }),
          mailing("nobody", { user: "" }),
        ],
      }),
      new Map([
        ["directual:sendmail:before", { targetId: "m", modifiedAt: null }],
      ]),
    );
    const report = messagesReport(p, true);
    expect(report.sendmail).toEqual({
      read: 8,
      written: 2,
      carried: 1,
      notCarried: {
        "no-address": 1,
        "address-shared": 1,
        "recipient-unknown": 1,
        "account-erased": 1,
        "date-unreadable": 1,
      },
    });
    expect(report.maillog).toMatchObject({
      read: 1,
      notCarried: { "date-unreadable": 1 },
    });
    expect(report.sendler_log).toMatchObject({
      read: 3,
      written: 1,
      notCarried: { "recipient-unknown": 2 },
    });
    expect(report.recipients).toEqual({ email: 1, contact: 1, source: 1 });
    expect(report.writes).toEqual({
      messages: 3,
      crosswalk: 3,
      crosswalkTouched: 1,
    });
    expect(JSON.stringify(report)).not.toContain("@x.example");
    expect(JSON.stringify(report)).not.toContain("Тема");
  });

  it("#4613: a carried letter is not planned again, whoever holds its address now", () => {
    const p = plan(
      raw({ sendmail: [sendmail("1", { to: "nobody@x.example" })] }),
      new Map([
        ["directual:sendmail:1", { targetId: "m", modifiedAt: CHANGED_AT }],
      ]),
    );
    expect(p).toMatchObject({ rows: [], touched: [] });
    expect(messagesReport(p, false).sendmail.carried).toBe(1);
  });
});
