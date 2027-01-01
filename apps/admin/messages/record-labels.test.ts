import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import ru from "./ru.json";

const t = createTranslator({ locale: "ru", messages: ru });

it("044 EARS-36: the card button names both its visible row number and the participant", () => {
  const name = "Иванова Мария Петровна";
  expect(t("congressRoster.rowLabel", { number: 41, name })).toBe(
    `41 · ${name}`,
  );
});

it("046 EARS-27: the submission button names its visible position and the topic", () => {
  const title = "Лечение аритмии";
  expect(t("congressSubmissions.rowLabel", { number: 42, title })).toBe(
    `42 · ${title}`,
  );
});

it("048 EARS-32, EARS-47: original links keep the visible action, kind, date and new tab notice", () => {
  for (const [platform, kind] of [
    ["telegram", "post"],
    ["vk", "post"],
    ["vk", "video"],
  ] as const) {
    const action = t(`feedPosts.openOriginal.${platform}`);
    const entry = t(`feedPosts.kindsInLabel.${kind}`);
    const date = "13 мая 2026 г., 11:30";
    expect(
      t("feedPosts.openOriginalLabel", { action, kind: entry, date }),
    ).toBe(`${action} — ${entry} от ${date}, откроется в новой вкладке`);
  }
});
