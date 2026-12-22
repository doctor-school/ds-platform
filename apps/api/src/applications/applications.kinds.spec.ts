import { describe, expect, it } from "vitest";

import {
  APPLICATION_KIND_TABLE,
  TIMED_RETENTION_KINDS,
} from "./applications.kinds.js";

/** 033 EARS-31, EARS-32 — the `support` entry of the kinds table (#4613). */
describe("033 — the support kind's table entry", () => {
  const { support } = APPLICATION_KIND_TABLE;

  it("EARS-31: the subject line is the subject, else the number, else the kind — never a piece of the message", () => {
    const message = "Не приходит письмо для входа";
    expect(
      support.subjectLine({ subject: "Сертификат", number: "1042", message }),
    ).toBe("Сертификат");
    expect(support.subjectLine({ number: "1042", message })).toBe(
      "Обращение № 1042",
    );
    expect(support.subjectLine({ message })).toBe("Обращение в поддержку");
  });

  it("EARS-31: the kind has no intake, no consent and no receipt", () => {
    expect(support).toMatchObject({
      intake: null,
      consentPurpose: null,
      consentDocumentSlug: null,
      consentVersionTag: null,
      receiptTo: null,
    });
  });

  it("EARS-32: the time-based retention covers every kind but support", () => {
    expect([...TIMED_RETENTION_KINDS].sort()).toEqual([
      "author",
      "clinical_case",
      "investor",
      "partnership",
    ]);
  });
});
