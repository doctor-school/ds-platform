import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import { SaveRefusal, SaveRefusalLine } from "./save-refusal";

// jsdom has no layout, so it ships no `scrollIntoView`.
const scrollIntoView = vi.fn();
const native = Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView = scrollIntoView;
beforeEach(() => scrollIntoView.mockClear());
afterAll(() => {
  Element.prototype.scrollIntoView = native;
});

describe.each([
  ["SaveRefusal", SaveRefusal],
  ["SaveRefusalLine", SaveRefusalLine],
])("#4718 %s", (_name, Refusal) => {
  it("scrolls itself into view and takes the focus on appearing and on every new attempt", async () => {
    const { rerender } = render(
      <>
        <Refusal data-testid="refusal" attempt={1}>
          Причина
        </Refusal>
        <button type="button">Сохранить</button>
      </>,
    );
    const refusal = screen.getByTestId("refusal");
    expect(refusal).toHaveFocus();
    expect(scrollIntoView.mock.contexts).toEqual([refusal]);

    const again = (attempt: number) =>
      rerender(
        <>
          <Refusal data-testid="refusal" attempt={attempt}>
            Причина
          </Refusal>
          <button type="button">Сохранить</button>
        </>,
      );
    act(() => screen.getByRole("button").focus());
    again(1);
    expect(screen.getByRole("button")).toHaveFocus();
    again(2);
    expect(refusal).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    await settled();
  });
});

/** Radix hands the focus back, and jsdom reports a moved selection, a task later. */
const settled = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 20)));

/** A list whose dialog closes on every answer; a refusal shows above the list. */
function Panel({ kind }: { kind: "dialog" | "alertdialog" }) {
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<object | null>(null);
  const answers = (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setRefusal({});
        }}
      >
        Отказ
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setRefusal(null);
        }}
      >
        Успех
      </button>
    </>
  );
  return (
    <>
      {refusal ? (
        <SaveRefusal data-testid="refusal" attempt={refusal}>
          Причина
        </SaveRefusal>
      ) : null}
      {kind === "dialog" ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger>Открыть</DialogTrigger>
          <DialogContent>
            <DialogTitle>Связь</DialogTitle>
            <DialogDescription>Изменить связь</DialogDescription>
            {answers}
          </DialogContent>
        </Dialog>
      ) : (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger>Открыть</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>Связь</AlertDialogTitle>
            <AlertDialogDescription>Отозвать связь</AlertDialogDescription>
            {answers}
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}

describe.each(["dialog", "alertdialog"] as const)(
  "#4753 the focus after a closed %s",
  (kind) => {
    const closed = async () => {
      await waitFor(() =>
        expect(screen.queryByRole(kind)).not.toBeInTheDocument(),
      );
      await settled();
    };
    const answer = async (name: string) => {
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Открыть" }));
      await user.click(screen.getByRole("button", { name }));
      await closed();
    };

    it("stays on the refusal the dialog closed on, the second time as well", async () => {
      render(<Panel kind={kind} />);
      await answer("Отказ");
      expect(screen.getByTestId("refusal")).toHaveFocus();
      await answer("Отказ");
      expect(screen.getByTestId("refusal")).toHaveFocus();
    });

    it("returns to the trigger on success and on cancel, also with an earlier refusal on the page", async () => {
      render(<Panel kind={kind} />);
      const trigger = screen.getByRole("button", { name: "Открыть" });
      await answer("Успех");
      expect(trigger).toHaveFocus();

      await answer("Отказ");
      const user = userEvent.setup();
      await user.click(trigger);
      await user.keyboard("{Escape}");
      await closed();
      expect(screen.getByTestId("refusal")).toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  },
);
