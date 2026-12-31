import { describe, expect, it } from "vitest";

import {
  dateTimeDay,
  dateTimeProblem,
  dateTimeText,
  dateTimeValue,
  editDateTimeText,
  withDateTimeDay,
} from "./date-time-mask";

/** `|` marks the caret, `[…]` the selection the edit replaces. */
function edit(before: string, key: string): string {
  const open = before.indexOf("[");
  const marks = /[[\]|]/gu;
  const text = before.replace(marks, "");
  const selected = open >= 0 ? open : before.indexOf("|");
  let from = selected;
  let to = open >= 0 ? before.indexOf("]") - 1 : from;
  let inputType = "insertText";
  let typed = key;
  if (key === "Backspace" || key === "Delete") {
    typed = "";
    inputType =
      key === "Delete" ? "deleteContentForward" : "deleteContentBackward";
    if (from === to) {
      if (key === "Backspace") from -= 1;
      else to += 1;
    }
  }
  const next = text.slice(0, from) + typed + text.slice(to);
  const after = editDateTimeText(text, next, from + typed.length, {
    inputType,
    selectedFrom: selected,
  });
  return `${after.text.slice(0, after.caret)}|${after.text.slice(after.caret)}`;
}

/** Types the characters one after another. */
const type = (before: string, keys: string): string =>
  [...keys].reduce((text, key) => edit(text, key), before);

describe("the text of a 24-hour date and time (007 EARS-26, #5207)", () => {
  it("007 EARS-26: typed digits get their separators, and typed separators are taken too", () => {
    expect(type("|", "2")).toBe("2|");
    expect(type("|", "23")).toBe("23.|");
    expect(type("|", "230420311000")).toBe("23.04.2031 10:00|");
    expect(type("|", "23.04.2031 10:00")).toBe("23.04.2031 10:00|");
    expect(type("|", "3.4.2031 9:05")).toBe("03.04.2031 09:05|");
    expect(type("|", "ab2x3")).toBe("23.|");
    expect(type("23.04.2031 10:00|", "7")).toBe("23.04.2031 10:00|");
  });

  it("007 EARS-26: a correction in the middle changes its own part and leaves the caret beside it", () => {
    expect(edit("2|3.04.2031 10:00", "4")).toBe("24|.04.2031 10:00");
    expect(edit("23.04.2031 |10:00", "1")).toBe("23.04.2031 1|0:00");
    expect(type("23.04.2031 |10:00", "18")).toBe("23.04.2031 18|:00");
    expect(type("23.04.2031 |10:00", "1830")).toBe("23.04.2031 18:30|");
    expect(type("23.04.2031 [10]:00", "18")).toBe("23.04.2031 18|:00");
    expect(type("23.[04.2031] 10:00", "052032")).toBe("23.05.2032| 10:00");
    expect(type("[23.04.2031 10:00]", "01")).toBe("01.|");
  });

  it("007 EARS-26: deleting in the middle keeps the other parts, and deleting from the end clears the field", () => {
    expect(edit("23|.04.2031 10:00", "Backspace")).toBe("2|.04.2031 10:00");
    expect(edit("23.|04.2031 10:00", "Backspace")).toBe("23|.04.2031 10:00");
    expect(edit("23|.04.2031 10:00", "Delete")).toBe("23.|04.2031 10:00");
    expect(edit("23.[04.2031] 10:00", "Backspace")).toBe("23.|. 10:00");
    expect(edit("23.|", "Backspace")).toBe("23|");
    expect(type("23|", "0")).toBe("23.0|");
    expect(edit("[23.04.2031 10:00]", "Backspace")).toBe("|");
    expect(edit("2|", "Backspace")).toBe("|");
  });

  it("007 EARS-26: a pasted date and time is read whole; a pasted date keeps the hours", () => {
    for (const pasted of [
      "23.04.2031 18:00",
      "23.04.2031, 18:00",
      " 23.4.2031 18:00 ",
      "2031-04-23T18:00",
      "2031-04-23 18:00:30",
    ]) {
      expect(edit("|", pasted)).toBe("23.04.2031 18:00|");
      expect(edit("01.0|1.2030 10:00", pasted)).toBe("23.04.2031 18:00|");
    }
    expect(edit("|", "23.04.2031")).toBe("23.04.2031 |");
    expect(edit("01.01.2030 10:0|0", "2031-04-23")).toBe("23.04.2031| 10:00");
    // The digit that both texts start with belongs to the paste.
    expect(edit("[24.04.2031 18:00]", "25.04.2031")).toBe("25.04.2031| 18:00");
    expect(edit("[24.04.2031 18:00]", "2")).toBe("2|");
    expect(edit("01.01.2030 [18:00]", "19:30")).toBe("01.01.2030 19:30|");
    expect(edit("01.01.2030 |10:00", "18:30")).toBe("01.01.2030 18:30|");
  });

  it("007 EARS-26: a paste that would be misread stays as it is and gives no value", () => {
    // 6 PM must not become 06:00, the month must not become the day, UTC is not local.
    for (const pasted of [
      "04/05/2031, 06:00 PM",
      "05.04.2031 6:00 PM",
      "2031-04-23T18:00Z",
      "23.04.2031 10:00 24.04.2031 18:00",
      "завтра",
    ]) {
      expect(edit("|", pasted)).toBe(`${pasted}|`);
      expect(dateTimeValue(pasted)).toBe(pasted);
      expect(dateTimeProblem(pasted)).toBe("unfinished");
    }
    // It is corrected by hand like any text, and replaced as a whole.
    expect(edit("05.04.2031 6:00 PM|", "Backspace")).toBe("05.04.2031 6:00 P|");
    expect(type("[завтра]", "23")).toBe("23.|");
  });

  it("007 EARS-26: a whole value set without a beforeinput is read whole, whatever it begins with", () => {
    const set = (previous: string, next: string) =>
      editDateTimeText(previous, next, next.length).text;
    // `2` is common to both: the rest alone would read as the 4th of April.
    expect(set("23.04.2031 18:00", "24.04.2031 18:00")).toBe(
      "24.04.2031 18:00",
    );
    expect(set("24.04.2031 18:00", "23.04.2031 18:00")).toBe(
      "23.04.2031 18:00",
    );
    expect(set("23.04.2031 18:00", "2031-04-24T18:00")).toBe(
      "24.04.2031 18:00",
    );
    // A date alone keeps the hours, as a paste of it does.
    expect(set("23.04.2031 18:00", "24.04.2031")).toBe("24.04.2031 18:00");
    expect(set("23.04.2031 18:00", "2031-04-24")).toBe("24.04.2031 18:00");
  });

  it("007 EARS-26: any real time set over any other without a beforeinput is the new one", () => {
    // A fixed seed (mulberry32): the same pairs in every run.
    let seed = 5207;
    const below = (limit: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
    };
    const minutes = (Date.UTC(2100, 0, 1) - Date.UTC(2000, 0, 1)) / 60_000;
    const anyTime = () =>
      new Date(Date.UTC(2000, 0, 1) + below(minutes) * 60_000)
        .toISOString()
        .slice(0, 16);
    const wrong: string[] = [];
    for (let pair = 0; pair < 5000; pair += 1) {
      const previous = dateTimeText(anyTime());
      const next = dateTimeText(anyTime());
      const { text } = editDateTimeText(previous, next, next.length);
      if (text !== next) wrong.push(`${previous} -> ${next}: ${text}`);
    }
    expect(wrong).toEqual([]);
  });

  it("007 EARS-26: without a beforeinput one typed or deleted character is still only that", () => {
    const after = (previous: string, next: string, caret: number) => {
      const { text, caret: at } = editDateTimeText(previous, next, caret);
      return `${text.slice(0, at)}|${text.slice(at)}`;
    };
    expect(after("23.04.2031 10:00", "23.04.2031 810:00", 12)).toBe(
      "23.04.2031 8|0:00",
    );
    expect(after("23.04.2031 10:00", "23.04.2031 10:007", 17)).toBe(
      "23.04.2031 10:00|",
    );
    // What is left reads as a whole time too, and is not one yet.
    expect(after("23.04.2031 10:00", "2.04.2031 10:00", 1)).toBe(
      "2|.04.2031 10:00",
    );
    expect(after("3.04.2031 10:00", "23.04.2031 10:00", 1)).toBe(
      "2|3.04.2031 10:00",
    );
  });

  it("007 EARS-26: a dropped text is taken as a pasted one, though the caret stands before it", () => {
    const drop = (before: string, dropped: string) => {
      const at = before.indexOf("|");
      const previous = before.replace("|", "");
      const next = previous.slice(0, at) + dropped + previous.slice(at);
      const { text, caret } = editDateTimeText(previous, next, at, {
        inputType: "insertFromDrop",
        selectedFrom: at,
      });
      return `${text.slice(0, caret)}|${text.slice(caret)}`;
    };
    for (const before of ["|", "01.01.2030 10:00|", "01.0|1.2030 10:00"]) {
      expect(drop(before, "24.04.2031 18:00")).toBe("24.04.2031 18:00|");
      expect(drop(before, "2031-04-24T18:00")).toBe("24.04.2031 18:00|");
    }
    expect(drop("01.0|1.2030 10:00", "24.04.2031")).toBe("24.04.2031| 10:00");
    // Not read, not lost: the form refuses it.
    expect(drop("|", "05.04.2031 6:00 PM")).toBe("05.04.2031 6:00 PM|");
    expect(drop("23.04.|", "завтра")).toBe("23.04.завтра|");
  });

  it("007 EARS-26: what the browser restores by undo is taken as it is", () => {
    expect(
      editDateTimeText("23.04.", "23.", 3, { inputType: "historyUndo" }),
    ).toEqual({
      text: "23.",
      caret: 3,
    });
  });

  it("007 EARS-26: the value is YYYY-MM-DDTHH:mm for a real time and the typed text otherwise", () => {
    expect(dateTimeValue("23.04.2031 18:00")).toBe("2031-04-23T18:00");
    expect(dateTimeText("2031-04-23T18:00")).toBe("23.04.2031 18:00");
    expect(dateTimeValue("29.02.2032 00:00")).toBe("2032-02-29T00:00");
    for (const text of ["", "23.", "31.02.2031 10:00", "23.04.2031 25:00"]) {
      expect(dateTimeValue(text)).toBe(text);
      expect(dateTimeText(text)).toBe(text);
    }
  });

  it("007 EARS-26: an impossible time and an unfinished one are told apart", () => {
    expect(dateTimeProblem("")).toBeNull();
    expect(dateTimeProblem("2031-04-23T18:00")).toBeNull();
    for (const text of [
      "31.02.2031 10:00",
      "29.02.2031 10:00",
      "23.13.2031 10:00",
      "00.04.2031 10:00",
      "23.04.0031 10:00",
      "23.04.2031 25:00",
      "23.04.2031 24:00",
      "23.04.2031 10:60",
    ]) {
      expect(dateTimeProblem(text), text).toBe("impossible");
    }
    for (const text of [
      "2",
      "23.04.2031 ",
      "23.04.2031 1",
      "3.04.2031 10:00",
    ]) {
      expect(dateTimeProblem(text), text).toBe("unfinished");
    }
  });

  it("007 EARS-26: a day of the calendar changes the day and leaves the hours as typed", () => {
    expect(withDateTimeDay("23.04.2031 18:30", "2031-05-01")).toBe(
      "01.05.2031 18:30",
    );
    expect(withDateTimeDay("23.04.2031 1", "2031-05-01")).toBe("01.05.2031 1");
    expect(withDateTimeDay("", "2031-05-01")).toBe("01.05.2031 ");
    expect(withDateTimeDay("завтра", "2031-05-01")).toBe("01.05.2031 ");
    expect(dateTimeDay("23.04.2031 1")).toBe("2031-04-23");
    expect(dateTimeDay("31.02.2031 10:00")).toBe("");
    expect(dateTimeDay("23.")).toBe("");
  });
});
