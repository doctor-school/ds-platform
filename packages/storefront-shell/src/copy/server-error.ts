import { NOT_FOUND_COPY } from "./not-found";

/**
 * #1652 — the words of the failed-page state. The line and the retry are the
 * event page's failed read (`@ds/event-page` `EVENT_PAGE_COPY.error`), the title
 * is its title said of a page; the way home is the not-found state's.
 */
export const SERVER_ERROR_COPY = {
  title: "Не получилось загрузить страницу",
  text: "Сервер не ответил. Проверьте соединение и попробуйте снова.",
  retry: "Повторить",
  home: NOT_FOUND_COPY.home,
  pageTitle: "Не получилось загрузить страницу — Doctor.School",
} as const;
