import { NOT_FOUND_COPY, type NotFoundVariant } from "./not-found";

/**
 * #1652 — the words of the failed-page state (owner copy, 2026-12-29). A failure
 * picks one variant at random, and a variant's heading and line always go
 * together. The labels are the same on both storefronts.
 */
export const SERVER_ERROR_COPY = {
  variants: [
    {
      title: "Нам самим нужна минута на осмотр",
      text: "Страница не открылась, и дело в нас, а не в вас. Нажмите «Повторить» или загляните чуть позже.",
    },
    {
      title: "Сервер взял больничный",
      text: "Обещает скоро выйти. Нажмите «Повторить» или начните с главной.",
    },
  ],
  retry: "Повторить",
  home: NOT_FOUND_COPY.home,
  pageTitle: "Не получилось загрузить страницу — Doctor.School",
} as const satisfies {
  variants: readonly NotFoundVariant[];
  [key: string]: unknown;
};
