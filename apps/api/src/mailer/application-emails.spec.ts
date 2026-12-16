import { describe, expect, it } from "vitest";
import { applicationReceiptMessage } from "./notice-emails.js";

/**
 * 033 EARS-12 — the applicant's queue email. The builder takes nothing but the
 * projects link (033-design «Placement», decision 19), so the body can carry
 * no topic, name, company or contact. The copy is the owner's Stage-A pick on
 * #4029 (2026-11-26).
 */
describe("033 queue email", () => {
  const projectsUrl = "https://academy.ds.test/projects";

  it("EARS-12: the «Заявка получена» receipt carries the approved generic text and the Academy projects link, and nothing else", () => {
    const message = applicationReceiptMessage(projectsUrl);
    expect(message.subject).toBe("Академия Doctor.School — заявка получена");
    // The preheader is the html's hidden preview line.
    expect(message.html).toContain("Заявка получена");
    for (const line of [
      "Ваша заявка получена. Администратор Академии рассмотрит её и свяжется с вами.",
      "Пока заявка на рассмотрении, посмотрите проекты Академии.",
      "Проекты Академии",
      projectsUrl,
      "Команда Академии Doctor.School",
    ]) {
      expect(message.text).toContain(line);
      expect(message.html).toContain(line);
    }
    // One link only — the projects page.
    expect(message.html.match(/href="/g)).toHaveLength(1);
  });
});
