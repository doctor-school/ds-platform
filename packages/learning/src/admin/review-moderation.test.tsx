// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LearningReviewAdmin, LearningReviewList } from "@ds/schemas";

import { ReviewModerationScreen } from "./review-moderation";
import { fakeTransport, refusal } from "./__tests__/fixtures";

// 023 EARS-19 — the moderation queue: the text with the line it is published
// with, publish and reject under the version read, the stale refusal.

const review = (n: number, over: Partial<LearningReviewAdmin> = {}): LearningReviewAdmin => ({
  id: `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  schoolTitle: "Школа ортобиологии",
  courseTitle: `Курс ${n}`,
  stars: 4,
  text: `Текст ${n}`,
  specialty: "Кардиология",
  city: "Казань",
  state: "pending",
  submittedAt: "2026-12-28T09:00:00.000Z",
  version: n,
  ...over,
});
const page = (
  data: LearningReviewAdmin[],
  over: Partial<LearningReviewList> = {},
): LearningReviewList => ({ data, total: data.length, page: 1, pageSize: 20, ...over });

function mount(
  pages: LearningReviewList[],
  over: Record<string, unknown> = {},
) {
  let n = 0;
  const reviews = vi.fn(async (_state: string, _page: number) => pages[Math.min(n++, pages.length - 1)]!);
  const transport = fakeTransport({ reviews, ...over } as never);
  render(<ReviewModerationScreen transport={transport} />);
  return { transport, reviews };
}
const item = async (text: string) =>
  within((await screen.findByText(text)).closest("li")!);

describe("the reviews queue", () => {
  it("EARS-19: a review shows its school, course, stars, text and the line it is published with", async () => {
    mount([page([review(1), review(2, { specialty: null, city: null })])]);
    const first = await item("Текст 1");
    expect(first.getByText("Курс 1")).toBeInTheDocument();
    expect(first.getByText("Школа ортобиологии")).toBeInTheDocument();
    expect(first.getByRole("img", { name: "Оценка: 4 из 5" })).toBeInTheDocument();
    expect(first.getByText("Подпись на странице: Кардиология, Казань")).toBeInTheDocument();
    expect((await item("Текст 2")).getByText("Подпись на странице: врач")).toBeInTheDocument();
    expect(screen.getByText("Ждут проверки: 2")).toBeInTheDocument();
  });

  it.each([
    ["Опубликовать", "publishReview", "Отзыв опубликован."],
    ["Не публиковать", "rejectReview", "Отзыв не опубликован. Врач может изменить его и отправить снова."],
  ] as const)("EARS-19: «%s» names the version read, says what happened and reads the queue again", async (label, method, notice) => {
    const command = vi.fn(async () => review(1));
    const { reviews } = mount([page([review(1), review(2)]), page([review(2)])], { [method]: command });
    fireEvent.click((await item("Текст 1")).getByRole("button", { name: label }));
    expect(await screen.findByRole("status")).toHaveTextContent(notice);
    expect(command).toHaveBeenCalledWith(review(1).id, 1);
    await waitFor(() => expect(screen.queryByText("Текст 1")).toBeNull());
    expect(reviews).toHaveBeenCalledTimes(2);
  });

  it("EARS-19: a review changed meanwhile is refused and its new text is shown, never published unseen", async () => {
    const publishReview = vi.fn(async () => {
      throw refusal("PRECONDITION_FAILED", [], 412);
    });
    mount([page([review(1)]), page([review(1, { text: "Новый текст", version: 5 })])], { publishReview });
    fireEvent.click((await item("Текст 1")).getByRole("button", { name: "Опубликовать" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/изменил отзыв/);
    expect(await screen.findByText("Новый текст")).toBeInTheDocument();
    expect(publishReview).toHaveBeenCalledTimes(1);
  });

  it("EARS-19: another refusal keeps the review in the queue", async () => {
    mount([page([review(1)])], {
      rejectReview: vi.fn(async () => {
        throw refusal("INTERNAL", [], 500);
      }),
    });
    fireEvent.click((await item("Текст 1")).getByRole("button", { name: "Не публиковать" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Не удалось/);
    expect(screen.getByText("Текст 1")).toBeInTheDocument();
  });

  it("EARS-19: an empty queue says so; a failed read can be asked again", async () => {
    let n = 0;
    const reviews = vi.fn(async () => {
      if (n++ === 0) throw refusal("INTERNAL", [], 500);
      return page([]);
    });
    mount([], { reviews });
    fireEvent.click(await screen.findByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Все отзывы проверены")).toBeInTheDocument();
  });

  it("EARS-19: deciding the last review of a page leads to the page before it", async () => {
    const reviews = vi.fn(async (_state: string, p: number) =>
      p === 1
        ? page([review(1)], { total: reviews.mock.calls.length > 2 ? 20 : 21 })
        : reviews.mock.calls.length > 2
          ? page([], { total: 20, page: 2 })
          : page([review(21)], { total: 21, page: 2 }),
    );
    mount([], { reviews, publishReview: vi.fn(async () => review(21)) });
    await screen.findByText("Текст 1");
    fireEvent.click(screen.getByRole("button", { name: /Вперёд/ }));
    fireEvent.click((await item("Текст 21")).getByRole("button", { name: "Опубликовать" }));
    expect(await screen.findByText("Текст 1")).toBeInTheDocument();
    expect(reviews).toHaveBeenLastCalledWith("pending", 1);
  });

  const showPublished = async () => {
    const select = await screen.findByLabelText("Состояние");
    expect(select).toHaveValue("pending");
    fireEvent.change(select, { target: { value: "published" } });
  };

  it("EARS-19: the state filter opens the published reviews; each can only be taken down, at the version read", async () => {
    const rejectReview = vi.fn(async () => review(7));
    const reviews = vi.fn(async (state: string) =>
      state === "pending"
        ? page([review(1)])
        : rejectReview.mock.calls.length
          ? page([])
          : page([review(7, { state: "published" })]),
    );
    mount([], { reviews, rejectReview });
    await screen.findByText("Текст 1");
    await showPublished();
    const shown = await item("Текст 7");
    expect(screen.queryByText("Текст 1")).toBeNull();
    expect(reviews).toHaveBeenLastCalledWith("published", 1);
    expect(screen.getByText("Опубликовано: 1")).toBeInTheDocument();
    expect(shown.queryByRole("button", { name: "Опубликовать" })).toBeNull();
    expect(shown.queryByRole("button", { name: "Не публиковать" })).toBeNull();
    fireEvent.click(shown.getByRole("button", { name: "Снять с публикации" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Отзыв снят с публикации. Врач может изменить его и отправить снова.",
    );
    expect(rejectReview).toHaveBeenCalledWith(review(7).id, 7);
    expect(await screen.findByText("Опубликованных отзывов нет")).toBeInTheDocument();
  });

  it("EARS-19: a published review changed meanwhile is not taken down unseen", async () => {
    let n = 0;
    const reviews = vi.fn(async (state: string) =>
      state === "pending" || n++ ? page([]) : page([review(7, { state: "published" })]),
    );
    mount([], {
      reviews,
      rejectReview: vi.fn(async () => {
        throw refusal("PRECONDITION_FAILED", [], 412);
      }),
    });
    await showPublished();
    fireEvent.click((await item("Текст 7")).getByRole("button", { name: "Снять с публикации" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/изменил отзыв/);
    await waitFor(() => expect(screen.queryByText("Текст 7")).toBeNull());
  });
});
