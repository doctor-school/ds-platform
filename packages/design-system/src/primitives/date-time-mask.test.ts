import { describe, expect, it } from "vitest";

import {
  canBeDateTime,
  dateTimeDay,
  dateTimeProblem,
  dateTimeText,
  dateTimeValue,
  editDateTimeText,
  withDateTimeDay,
} from "./date-time-mask";

/** `|` marks the caret, `[…]` the selection the edit replaces; a refused key moves neither. */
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
      // Nothing to delete: the browser sends no edit.
      if (from < 0 || to > text.length) return before;
    }
  }
  const next = text.slice(0, from) + typed + text.slice(to);
  const after = editDateTimeText(text, next, from + typed.length, {
    inputType,
    selectedFrom: selected,
  });
  return after
    ? `${after.text.slice(0, after.caret)}|${after.text.slice(after.caret)}`
    : before;
}

/** Types the characters one after another. */
const type = (before: string, keys: string): string =>
  [...keys].reduce((text, key) => edit(text, key), before);

/** mulberry32: the same numbers in every run. */
function seeded(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}
const MINUTES = (Date.UTC(2100, 0, 1) - Date.UTC(2000, 0, 1)) / 60_000;
/** `YYYY-MM-DDTHH:mm` of any minute from 2000 to 2099. */
const anyTime = (below: (limit: number) => number): string =>
  new Date(Date.UTC(2000, 0, 1) + below(MINUTES) * 60_000)
    .toISOString()
    .slice(0, 16);

/**
 * The rule said again without the mask: digits can be added to every part so that the
 * whole is a date and a time from 2000 to 2099.
 */
function completable(text: string): boolean {
  const laidOut = /^\d{0,2}(\.\d{0,2}(\.\d{0,4}( \d{0,2}(:\d{0,2})?)?)?)?$/u;
  if (!laidOut.test(text)) return false;
  const [day = "", month = "", year = "", hour = "", minute = ""] =
    text.split(/[. :]/u);
  const within = (part: string, full: number, width = 2) => {
    let found = 0;
    for (const digit of String(full).padStart(width, "0")) {
      if (digit === part[found]) found += 1;
    }
    return found === part.length;
  };
  const any = (from: number, to: number, check: (full: number) => boolean) => {
    for (let full = from; full <= to; full += 1) if (check(full)) return true;
    return false;
  };
  const length = (m: number, y: number) =>
    m === 2 ? (y % 4 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
  return (
    any(0, 23, (h) => within(hour, h)) &&
    any(0, 59, (m) => within(minute, m)) &&
    any(1, 12, (m) => {
      if (!within(month, m)) return false;
      return any(2000, 2099, (y) => {
        if (!within(year, y, 4)) return false;
        return any(1, length(m, y), (d) => within(day, d));
      });
    })
  );
}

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

  it("007 EARS-26: a key that leads to no existing date or time does not go in", () => {
    for (const [before, keys] of [
      ["0|", "0"],
      ["3|", "2456789"],
      ["31.|", "2469"],
      ["30.0|", "02"],
      ["31.1|", "13456789"],
      ["23.04.|", "013456789"],
      ["23.04.2|", "123456789"],
      ["29.02.203|", "01345789"],
      ["23.04.2031 2|", "456789"],
      ["23.04.2031 10:5|", ". :x"],
      // A separator ends a short part only when that makes a whole one.
      ["0|", ". "],
      ["23.04.203|", ". "],
    ] as const) {
      for (const key of keys) {
        expect(edit(before, key), `${before} + ${key}`).toBe(before);
      }
    }
    // The next key that does lead somewhere goes on from there.
    expect(type("|", "3102")).toBe("31.0|");
    expect(type("|", "31023")).toBe("31.03.|");
    expect(type("|", "29022031")).toBe("29.02.203|");
    expect(type("|", "290220316")).toBe("29.02.2036 |");
    expect(type("|", "230420312530")).toBe("23.04.2031 23:0|");
    // Over a selection the key that does not go in removes nothing either.
    expect(edit("31.[03].2031 10:00", "2")).toBe("31.[03].2031 10:00");
    expect(edit("[23.04.2031] 10:00", "x")).toBe("[23.04.2031] 10:00");
  });

  it("007 EARS-26: a first digit that can only be the second one gets its zero", () => {
    expect(type("|", "4")).toBe("04.|");
    expect(type("|", "44")).toBe("04.04.|");
    expect(type("23.04.2031 |", "9")).toBe("23.04.2031 09:|");
    expect(type("23.04.2031 09:|", "7")).toBe("23.04.2031 09:07|");
    expect(type("[23].04.2031 10:00", "4")).toBe("04|.04.2031 10:00");
    // No 30 or 31 February, so this is the third day.
    expect(type("|.02.2031 10:00", "3")).toBe("03|.02.2031 10:00");
    // 2 April is a date, 31 February is not.
    expect(type("02.|", "4")).toBe("02.04.|");
    expect(type("31.|", "2")).toBe("31.|");
  });

  it("007 EARS-26: overtyping makes the later digits of its own part the smallest that fit, and changes no other part", () => {
    expect(edit("23.04.2031 |19:00", "2")).toBe("23.04.2031 2|0:00");
    expect(type("23.04.2031 |19:00", "23")).toBe("23.04.2031 23|:00");
    expect(edit("23.04.2031 |13:00", "2")).toBe("23.04.2031 2|3:00");
    expect(edit("|28.04.2031 10:00", "3")).toBe("3|0.04.2031 10:00");
    expect(edit("|20.04.2031 10:00", "0")).toBe("0|1.04.2031 10:00");
    expect(edit("23.|09.2031 10:00", "1")).toBe("23.1|0.2031 10:00");
    expect(edit("29.02.20|32 10:00", "1")).toBe("29.02.201|2 10:00");
    expect(edit("29.02.20|36 10:00", "4")).toBe("29.02.204|0 10:00");
    // The digits left after a deletion give way the same.
    expect(edit("23.04.2031 [1]9:00", "2")).toBe("23.04.2031 2|0:00");
    expect(edit("23.04.2031 |9:00", "1")).toBe("23.04.2031 1|9:00");
    for (const [before, keys] of [
      ["31.0|3.2031 10:00", "02469"],
      ["29.02.203|2 10:00", "01345789"],
      ["|15.02.2031 10:00", "3456789"],
      ["23.04.|2031 10:00", "013456789"],
      ["23.04.2031 |10:00", "3456789"],
      ["23.04.2031 10:|00", "6789"],
    ] as const) {
      for (const key of keys) {
        expect(edit(before, key), `${before} + ${key}`).toBe(before);
      }
    }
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
    // What goes into the gap obeys the rule of any key.
    expect(type("2|.04.2031 10:00", "4")).toBe("24|.04.2031 10:00");
    expect(type("3|.04.2031 10:00", "1")).toBe("3|.04.2031 10:00");
    expect(type("23.04.2|31 10:00", "1")).toBe("23.04.2|31 10:00");
    expect(type("23.04.2|31 10:00", "0")).toBe("23.04.20|31 10:00");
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
  });

  it("007 EARS-26: a paste that is no whole real date and time and no real day changes nothing", () => {
    for (const pasted of [
      // 6 PM must not become 06:00, the month must not become the day, UTC is not local.
      "04/05/2031, 06:00 PM",
      "05.04.2031 6:00 PM",
      "2031-04-23T18:00Z",
      "23.04.2031 10:00 24.04.2031 18:00",
      "завтра",
      "31.02.2031 10:00",
      "29.02.2031",
      "2031-02-29T10:00",
      "23.04.2031 24:00",
      "23.04.1999 10:00",
      "23.04.2100",
      "23.04.2031 1",
      "19:30",
      "23.",
    ]) {
      for (const before of [
        "|",
        "01.0|1.2030 10:00",
        "[24.04.2031 18:00]",
        "01.01.2030 [18:00]",
      ]) {
        expect(edit(before, pasted), `${before} + ${pasted}`).toBe(before);
      }
    }
  });

  it("007 EARS-26: a whole value set without a beforeinput is read whole, whatever it begins with", () => {
    const set = (previous: string, next: string) =>
      editDateTimeText(previous, next, next.length)?.text;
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
    expect(set("23.04.2031 18:00", "")).toBe("");
    // 31 February is refused, not read as the 1st from what follows the common `3`.
    expect(set("30.04.2031 18:00", "31.02.2031 18:00")).toBeUndefined();
    expect(set("23.04.2031 18:00", "23.04.2031 25:00")).toBeUndefined();
    expect(set("", "04/23/2031, 06:00 PM")).toBeUndefined();
  });

  it("007 EARS-26: any real time set over any other without a beforeinput is the new one", () => {
    const below = seeded(5207);
    const wrong: string[] = [];
    for (let pair = 0; pair < 5000; pair += 1) {
      const previous = dateTimeText(anyTime(below));
      const next = dateTimeText(anyTime(below));
      const text = editDateTimeText(previous, next, next.length)?.text;
      if (text !== next) wrong.push(`${previous} -> ${next}: ${text}`);
    }
    expect(wrong).toEqual([]);
  });

  it("007 EARS-26: without a beforeinput one typed or deleted character is still only that", () => {
    const after = (previous: string, next: string, caret: number) => {
      const edited = editDateTimeText(previous, next, caret);
      if (!edited) return null;
      const { text, caret: at } = edited;
      return `${text.slice(0, at)}|${text.slice(at)}`;
    };
    expect(after("23.04.2031 10:00", "23.04.2031 210:00", 12)).toBe(
      "23.04.2031 2|0:00",
    );
    expect(after("23.04.2031 10:00", "23.04.2031 810:00", 12)).toBeNull();
    expect(after("23.04.2031 10:00", "23.04.2031 10:007", 17)).toBeNull();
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
      const edited = editDateTimeText(previous, next, at, {
        inputType: "insertFromDrop",
        selectedFrom: at,
      });
      if (!edited) return before;
      const { text, caret } = edited;
      return `${text.slice(0, caret)}|${text.slice(caret)}`;
    };
    for (const before of ["|", "01.01.2030 10:00|", "01.0|1.2030 10:00"]) {
      expect(drop(before, "24.04.2031 18:00")).toBe("24.04.2031 18:00|");
      expect(drop(before, "2031-04-24T18:00")).toBe("24.04.2031 18:00|");
    }
    expect(drop("01.0|1.2030 10:00", "24.04.2031")).toBe("24.04.2031| 10:00");
    for (const before of ["|", "23.04.|", "01.0|1.2030 10:00"]) {
      for (const dropped of ["05.04.2031 6:00 PM", "31.02.2031", "завтра"]) {
        expect(drop(before, dropped), `${before} + ${dropped}`).toBe(before);
      }
    }
  });

  it("007 EARS-26: what the browser restores by undo is taken when the field could hold it", () => {
    const undo = (previous: string, next: string) =>
      editDateTimeText(previous, next, 3, { inputType: "historyUndo" });
    expect(undo("23.04.", "23.")).toEqual({ text: "23.", caret: 3 });
    expect(undo("", "23.04.1999 10:00")?.text).toBe("23.04.1999 10:00");
    expect(undo("31.0", "31.02.")).toBeNull();
    expect(undo("31.0", "31.0x")).toBeNull();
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

  it("007 EARS-26: a stored time of any year is shown, stays the value and lets its other parts change", () => {
    for (const [value, text] of [
      ["1999-04-23T18:00", "23.04.1999 18:00"],
      ["2100-04-23T18:00", "23.04.2100 18:00"],
      ["0999-04-23T18:00", "23.04.0999 18:00"],
      ["9999-12-31T23:59", "31.12.9999 23:59"],
    ] as const) {
      expect(dateTimeText(value)).toBe(text);
      expect(dateTimeValue(text)).toBe(value);
      expect(dateTimeProblem(value)).toBeNull();
    }
    expect(edit("2|3.04.1999 18:00", "4")).toBe("24|.04.1999 18:00");
    expect(edit("23.04.1999 |18:00", "2")).toBe("23.04.1999 2|0:00");
    // 1999 has no 29 February, and its year gives way to one from 2000 to 2099.
    expect(edit("29.0|3.1999 18:00", "2")).toBe("29.0|3.1999 18:00");
    expect(type("23.04.|1999 18:00", "2031")).toBe("23.04.2031| 18:00");
    expect(edit("23.04.1999| 18:00", "Backspace")).toBe("23.04.199| 18:00");
  });

  it("007 EARS-26: a value that names no time is unfinished, an empty one is the form's to judge", () => {
    for (const value of ["", "2031-04-23T18:00"]) {
      expect(dateTimeProblem(value), value).toBeNull();
    }
    for (const value of [
      "2",
      "23.04.2031 ",
      "23.04.2031 1",
      "3.04.2031 10:00",
      // The field gives none of these; a wrong value from elsewhere is refused too.
      "31.02.2031 10:00",
      "2031-02-31T10:00",
      "23.04.2031 24:00",
      "завтра",
    ]) {
      expect(dateTimeProblem(value), value).toBe("unfinished");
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

  it("007 EARS-26: «can become a date and a time» is the same as the rule said in the test", () => {
    const below = seeded(1);
    const digits = (limit: number) =>
      Array.from({ length: below(limit + 1) }, () => below(10)).join("");
    const counts = { yes: 0, no: 0 };
    for (let round = 0; round < 2000; round += 1) {
      const parts = [2, 2, 4, 2, 2].map((width) => digits(width));
      const text = parts
        .slice(0, 1 + below(5))
        .map((part, i) => part + [".", ".", " ", ":", ""][i])
        .join("");
      expect(canBeDateTime(text), text).toBe(completable(text));
      counts[completable(text) ? "yes" : "no"] += 1;
    }
    expect(Math.min(counts.yes, counts.no)).toBeGreaterThan(200);
  });

  it("007 EARS-26: the digits of any real time typed one by one into an empty field give it", () => {
    const below = seeded(2);
    for (let round = 0; round < 1000; round += 1) {
      const text = dateTimeText(anyTime(below));
      expect(type("|", text.replace(/\D/gu, ""))).toBe(`${text}|`);
      expect(type(`[${dateTimeText(anyTime(below))}]`, text)).toBe(`${text}|`);
    }
  });

  it("007 EARS-26: after any sequence of edits the text can still become a real time, and one key changes one part only", () => {
    const below = seeded(3);
    const pick = <T>(from: readonly T[]): T => from[below(from.length)]!;
    const partsOf = (text: string) => text.split(/[. :]/u);
    for (let round = 0; round < 3000; round += 1) {
      const start = round % 2 ? dateTimeText(anyTime(below)) : "";
      let text = start;
      let from = below(text.length + 1);
      let to = from;
      const log = [start];
      for (let step = 0; step < 20; step += 1) {
        // Mostly on from where the caret is, sometimes elsewhere or over a selection.
        const move = below(10);
        if (move < 3) from = to = below(text.length + 1);
        if (move === 0) to = from + below(text.length - from + 1);
        const kind = below(20);
        const pasted = dateTimeText(anyTime(below));
        const key =
          kind < 12
            ? String(below(10))
            : kind < 14
              ? pick([".", " ", ":", "x"])
              : kind < 16
                ? "Backspace"
                : kind < 18
                  ? "Delete"
                  : pick([
                      pasted,
                      pasted.slice(0, 10),
                      pasted.slice(0, 13),
                      `31.02.${pasted.slice(6)}`,
                      `${pasted} PM`,
                    ]);
        const marked =
          from === to
            ? `${text.slice(0, from)}|${text.slice(from)}`
            : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
        log.push(`${marked} + ${key}`);
        const after = edit(marked, key);
        if (after === marked) continue;
        const next = after.replace("|", "");
        const where = log.join("\n");
        if (!completable(next)) expect.fail(`${where}\n${after}`);
        if (/^(?:\d|Backspace|Delete)$/u.test(key) && from === to) {
          const old = partsOf(text);
          const changed = partsOf(next).filter(
            (part, i) => part !== (old[i] ?? ""),
          );
          if (changed.length > 1) expect.fail(`${where}\n${after}`);
        }
        text = next;
        from = to = after.indexOf("|");
        if (from < 0) expect.fail(`no caret\n${where}\n${after}`);
      }
    }
  });
});
