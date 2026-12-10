import { expect, it } from "vitest";
import { composeEmail } from "./email-layout.js";

it("EARS-29: a code-bearing email never renders an optional navigation action", () => {
  const message = composeEmail({
    subject: "482916 — code",
    preheader: "Enter your code",
    intro: "Your code:",
    code: { value: "482916", expiry: "One hour" },
    paragraphs: ["Enter it in the requesting tab."],
    action: { label: "Login", url: "https://academy.example.test/login" },
    footer: ["Ignore if not requested."],
  });
  for (const body of [message.html, message.text]) {
    expect(body).not.toMatch(/<a[\s>]|https?:\/\//);
    expect(body).toContain("482916");
    expect(body).toContain("One hour");
  }
});

// 007 EARS-20 (#4430) — the «было → стало» block, the owner's Stage-A pick
// «Блоком» (#4412): the previous value struck through and muted, the new one
// bold, between the intro and the paragraphs; `Было:` / `Стало:` lines in text.
it("007 EARS-20: a change block renders «Было» struck through and «Стало» bold in HTML, and two lines in text", () => {
  const message = composeEmail({
    subject: "s",
    preheader: "p",
    intro: "Вступление.",
    change: { was: "28 августа <старое>", now: "11 сентября" },
    paragraphs: ["Абзац."],
    footer: ["Команда Doctor.School"],
  });
  expect(message.text).toBe(
    [
      "Здравствуйте!",
      "",
      "Вступление.",
      "",
      "Было: 28 августа <старое>",
      "Стало: 11 сентября",
      "",
      "Абзац.",
      "",
      "Команда Doctor.School",
    ].join("\n"),
  );
  const html = message.html;
  expect(html).toMatch(
    />Было<\/td>\s*<td[^>]*text-decoration:line-through;[^>]*color:#6b7280;[^>]*>28 августа &lt;старое&gt;<\/td>/,
  );
  expect(html).toMatch(
    />Стало<\/td>\s*<td[^>]*><strong>11 сентября<\/strong><\/td>/,
  );
  // Between the intro and the first paragraph.
  const block = html.indexOf(">Было<");
  expect(block).toBeGreaterThan(html.indexOf("Вступление."));
  expect(block).toBeLessThan(html.indexOf("Абзац."));
});

it("007 EARS-20: a letter without a change block renders neither row", () => {
  const message = composeEmail({
    subject: "s",
    preheader: "p",
    intro: "Вступление.",
    paragraphs: ["Абзац."],
    footer: ["Команда Doctor.School"],
  });
  for (const body of [message.html, message.text]) {
    expect(body).not.toContain("Было");
    expect(body).not.toContain("Стало");
  }
});

// 007 EARS-21 (#4549) — a preface (the organisers' message in the cancellation
// letter) is set apart from the paragraphs: a blank line closes it in the text
// part; in HTML its entries are paragraph rows like any other.
it("007 EARS-21: a preface is closed by a blank line in text and renders as paragraph rows in HTML", () => {
  const message = composeEmail({
    subject: "s",
    preheader: "p",
    intro: "Вступление.",
    preface: ["Заголовок:", "Строка <один>."],
    paragraphs: ["Абзац."],
    footer: ["Команда Doctor.School"],
  });
  expect(message.text).toBe(
    [
      "Здравствуйте!",
      "",
      "Вступление.",
      "",
      "Заголовок:",
      "Строка <один>.",
      "",
      "Абзац.",
      "",
      "Команда Doctor.School",
    ].join("\n"),
  );
  const html = message.html;
  expect(html).toContain(">Заголовок:</td>");
  expect(html).toContain(">Строка &lt;один&gt;.</td>");
  expect(html.indexOf("Строка &lt;один&gt;.")).toBeLessThan(
    html.indexOf("Абзац."),
  );
});
