import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DateTimeInput, type DateTimeInputProps } from "./date-time-input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "./form";

afterEach(cleanup);

function Field({
  initial = "",
  onValue,
  ...props
}: Partial<DateTimeInputProps> & {
  initial?: string;
  onValue?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="at">Начало</label>
      <DateTimeInput
        id="at"
        calendarLabel="Открыть календарь"
        {...props}
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue?.(next);
        }}
      />
    </>
  );
}

const field = () => screen.getByRole<HTMLInputElement>("textbox");
const calendar = () => screen.getByRole("button");
const picker = () =>
  document.querySelector<HTMLInputElement>('input[type="date"]')!;

describe("DateTimeInput (#5207)", () => {
  it("007 EARS-26: a stored value reads дд.мм.гггг чч:мм, and an empty field shows the hint", () => {
    const { unmount } = render(<Field initial="2031-04-23T18:00" />);
    expect(screen.getByLabelText("Начало")).toHaveValue("23.04.2031 18:00");
    unmount();
    render(<Field />);
    expect(field()).toHaveAttribute("placeholder", "дд.мм.гггг чч:мм");
  });

  it("007 EARS-26: typed digits become a value, and a correction leaves the caret where it was made", async () => {
    const user = userEvent.setup();
    const values: string[] = [];
    render(<Field onValue={(value) => values.push(value)} />);
    await user.type(field(), "230420311000");
    expect(field()).toHaveValue("23.04.2031 10:00");
    expect(values.at(-1)).toBe("2031-04-23T10:00");
    await user.type(field(), "8", {
      initialSelectionStart: 12,
      initialSelectionEnd: 12,
    });
    expect(field()).toHaveValue("23.04.2031 18:00");
    expect(field().selectionStart).toBe(13);
    expect(values.at(-1)).toBe("2031-04-23T18:00");
    // A letter changes nothing, the caret included.
    await user.type(field(), "x", {
      initialSelectionStart: 4,
      initialSelectionEnd: 4,
    });
    expect(field()).toHaveValue("23.04.2031 18:00");
    expect(field().selectionStart).toBe(4);
  });

  it("007 EARS-26: a paste over the selected text is taken whole, whatever it begins with", async () => {
    const user = userEvent.setup();
    render(<Field initial="2031-04-24T18:00" />);
    await user.tripleClick(field());
    await user.paste("25.04.2031");
    expect(field()).toHaveValue("25.04.2031 18:00");
  });

  it("007 EARS-26: a value set by a script or dropped in is the value of the field", () => {
    const onValue = vi.fn();
    render(<Field initial="2031-04-23T18:00" onValue={onValue} />);
    fireEvent.input(field(), { target: { value: "24.04.2031 18:00" } });
    expect(field()).toHaveValue("24.04.2031 18:00");
    expect(onValue).toHaveBeenLastCalledWith("2031-04-24T18:00");
    cleanup();

    render(<Field onValue={onValue} />);
    // The browser selects what was dropped.
    fireEvent.input(field(), {
      target: { value: "25.04.2031 18:00", selectionStart: 0 },
      inputType: "insertFromDrop",
    });
    expect(field()).toHaveValue("25.04.2031 18:00");
    expect(onValue).toHaveBeenLastCalledWith("2031-04-25T18:00");
  });

  it("007 EARS-26: a key that leads to no real time does not go in, and what is unfinished is its own value", async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Field onValue={onValue} />);
    await user.type(field(), "3102");
    expect(field()).toHaveValue("31.0");
    expect(onValue).toHaveBeenLastCalledWith("31.0");
    await user.type(field(), "32031");
    expect(field()).toHaveValue("31.03.2031 ");
    onValue.mockClear();
    await user.type(field(), "2", {
      initialSelectionStart: 4,
      initialSelectionEnd: 4,
    });
    expect(field()).toHaveValue("31.03.2031 ");
    expect(field().selectionStart).toBe(4);
    expect(onValue).not.toHaveBeenCalled();
  });

  it("007 EARS-26: a refused paste leaves the value and the selection as they were", async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Field initial="2031-04-24T18:00" onValue={onValue} />);
    for (const text of ["04/23/2031, 06:00 PM", "31.02.2031 10:00", "19:30"]) {
      await user.tripleClick(field());
      await user.paste(text);
      expect(field()).toHaveValue("24.04.2031 18:00");
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, 16]);
    }
    fireEvent.input(field(), { target: { value: "31.02.2031 18:00" } });
    expect(field()).toHaveValue("24.04.2031 18:00");
    expect(onValue).not.toHaveBeenCalled();
  });

  it("007 EARS-26: a stored time of another century is shown and survives a correction beside its year", async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Field initial="1999-04-23T18:00" onValue={onValue} />);
    expect(field()).toHaveValue("23.04.1999 18:00");
    await user.type(field(), "9", {
      initialSelectionStart: 12,
      initialSelectionEnd: 12,
    });
    await user.type(field(), "7", {
      initialSelectionStart: 1,
      initialSelectionEnd: 1,
    });
    expect(field()).toHaveValue("27.04.1999 19:00");
    expect(onValue).toHaveBeenLastCalledWith("1999-04-27T19:00");
  });

  it("007 EARS-26: the button opens the browser's calendar, and a chosen day leaves the hours", () => {
    render(<Field initial="2031-04-23T18:00" />);
    const showPicker = vi.fn();
    picker().showPicker = showPicker;
    expect(picker()).toHaveValue("2031-04-23");
    fireEvent.click(calendar());
    expect(showPicker).toHaveBeenCalledOnce();
    fireEvent.change(picker(), { target: { value: "2031-05-01" } });
    expect(field()).toHaveValue("01.05.2031 18:00");
    // «Очистить» of the calendar is not a day.
    fireEvent.change(picker(), { target: { value: "" } });
    expect(field()).toHaveValue("01.05.2031 18:00");
    // The calendar also offers years the field does not take.
    fireEvent.change(picker(), { target: { value: "2150-05-01" } });
    expect(field()).toHaveValue("01.05.2031 18:00");
    expect(picker()).toHaveValue("2031-05-01");
  });

  it("007 EARS-26: the calendar is reached by name and by Tab, and its hidden field by neither", async () => {
    const user = userEvent.setup();
    render(<Field />);
    expect(calendar()).toHaveAccessibleName("Открыть календарь");
    await user.tab();
    expect(field()).toHaveFocus();
    await user.tab();
    expect(calendar()).toHaveFocus();
    await user.tab();
    expect(document.body).toHaveFocus();
    expect(picker()).toHaveAttribute("aria-hidden", "true");
  });

  it("007 EARS-26: a disabled or read-only field offers no calendar", () => {
    const { rerender } = render(<Field disabled />);
    expect(field()).toBeDisabled();
    expect(calendar()).toBeDisabled();
    rerender(<Field readOnly />);
    expect(calendar()).toBeDisabled();
  });

  it("007 EARS-26: the field is left only when the focus leaves its calendar button too", async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<Field onBlur={onBlur} />);
    await user.tab();
    await user.tab();
    expect(onBlur).not.toHaveBeenCalled();
    await user.tab();
    expect(onBlur).toHaveBeenCalledOnce();
  });

  it("007 EARS-26: in a form the label, the ref, the hint and the refusal belong to the text field", async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLInputElement>();
    render(<Field ref={ref} />);
    expect(ref.current).toBe(field());
    cleanup();

    function InForm() {
      const form = useForm({ mode: "onTouched", defaultValues: { at: "" } });
      return (
        <Form {...form}>
          <FormField
            control={form.control}
            name="at"
            rules={{ validate: (value) => value !== "23." || "Не целиком" }}
            render={({ field: bound }) => (
              <FormItem>
                <FormLabel>Начало</FormLabel>
                <FormControl>
                  <DateTimeInput {...bound} calendarLabel="Открыть календарь" />
                </FormControl>
                <FormMessage>По Москве</FormMessage>
              </FormItem>
            )}
          />
        </Form>
      );
    }
    render(<InForm />);
    expect(screen.getByLabelText("Начало")).toBe(field());
    expect(field()).toHaveAccessibleDescription("По Москве");
    await user.type(field(), "23");
    await user.tab();
    await user.tab();
    expect(await screen.findByRole("alert")).toHaveTextContent("Не целиком");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveValue("23.");
  });
});
