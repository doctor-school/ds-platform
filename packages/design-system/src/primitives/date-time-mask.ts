/**
 * The text of a 24-hour date and time, `дд.мм.гггг чч:мм` (#5207), co-located with
 * `<DateTimeInput>`. A native `datetime-local` is drawn in the language of the
 * browser, so an English one shows AM and PM; this text reads the same everywhere.
 *
 * The VALUE is `YYYY-MM-DDTHH:mm` for a time that exists. Any other text is its own
 * value, so a form refuses it with a reason ({@link dateTimeProblem}) instead of
 * taking a half-typed field for an empty one, and what was typed is never lost.
 */
export const DATE_TIME_PLACEHOLDER = "дд.мм.гггг чч:мм";

/** Day, month, year, hour, minute: their widths and what stands between them. */
const WIDTHS = [2, 2, 4, 2, 2] as const;
const SEPARATORS = [".", ".", " ", ":"] as const;
const LAST = WIDTHS.length - 1;

const VALUE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u;
const WHOLE = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/u;
/** A text with the separators at their places; any part may be short or empty. */
const LAID_OUT =
  /^\d{0,2}(?:\.\d{0,2}(?:\.\d{0,4}(?: \d{0,2}(?::\d{0,2})?)?)?)?$/u;

// What a paste is read from, whatever the caret. Seconds are dropped. A zone, AM or
// PM and slashes are not read: they would change the hour or swap day and month.
const PASTED_TIME = String.raw`(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?`;
const PASTED_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/u;
const PASTED_ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
const PASTED = new RegExp(String.raw`^(\S+?)(?:,?\s+|T)${PASTED_TIME}$`, "u");

const pad = (part: string) => part.padStart(2, "0");

function isRealDay(year: string, month: string, day: string): boolean {
  if (Number(year) < 1000) return false;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  // An engine may roll 31 February over to March instead of refusing it.
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === `${year}-${month}-${day}`
  );
}

/** The text of a value; a text that is no value stands for itself. */
export function dateTimeText(value: string): string {
  const match = VALUE.exec(value);
  if (!match) return value;
  const [, year, month, day, hour, minute] = match;
  return `${day}.${month}.${year} ${hour}:${minute}`;
}

/** `YYYY-MM-DDTHH:mm` of a text that names a real time, the text itself otherwise. */
export function dateTimeValue(text: string): string {
  const match = WHOLE.exec(text);
  if (!match) return text;
  const [, day, month, year, hour, minute] = match as unknown as string[];
  return isRealDay(year!, month!, day!) &&
    Number(hour) < 24 &&
    Number(minute) < 60
    ? `${year}-${month}-${day}T${hour}:${minute}`
    : text;
}

/**
 * Why a value names no time: a date or an hour that does not exist, or a text that is
 * not whole. `null` for a real time and for an empty field, whose rule is the form's.
 */
export function dateTimeProblem(
  value: string,
): "impossible" | "unfinished" | null {
  if (value === "") return null;
  const text = dateTimeText(value);
  if (!WHOLE.test(text)) return "unfinished";
  return VALUE.test(dateTimeValue(text)) ? null : "impossible";
}

/** The day of a text as `YYYY-MM-DD`; `""` while it names none. */
export function dateTimeDay(text: string): string {
  const [day = "", month = "", year = ""] = LAID_OUT.test(text)
    ? text.split(/[. :]/u)
    : [];
  return /^\d{2}\.\d{2}\.\d{4}$/u.test(`${day}.${month}.${year}`) &&
    isRealDay(year, month, day)
    ? `${year}-${month}-${day}`
    : "";
}

/** The text with another day (`YYYY-MM-DD`) and the hours as they were typed. */
export function withDateTimeDay(text: string, isoDay: string): string {
  const [year, month, day] = isoDay.split("-");
  const time = LAID_OUT.test(text) ? text.split(" ")[1] : "";
  return `${day}.${month}.${year} ${time ?? ""}`;
}

function pastedDay(text: string): string | null {
  const iso = PASTED_ISO_DAY.exec(text);
  if (iso) return text;
  const match = PASTED_DAY.exec(text);
  return match ? `${match[3]}-${pad(match[2]!)}-${pad(match[1]!)}` : null;
}

/** A pasted date and time as this field writes it, or `null`. */
function pastedWhole(text: string): string | null {
  const match = PASTED.exec(text);
  const day = match && pastedDay(match[1]!);
  return day
    ? withDateTimeDay("", day) + `${pad(match[2]!)}:${match[3]}`
    : null;
}

export interface DateTimeEdit {
  text: string;
  caret: number;
}

/**
 * What the field shows after one edit of the browser: `previous` is the text before,
 * `next` and `caret` are what the browser made of it.
 *
 * A digit goes into the part the caret stands in: it fills a short part and replaces
 * a digit of a full one, so no other part ever moves. A separator is put in as soon
 * as a part is full, and stays while there is anything after it.
 */
export function editDateTimeText(
  previous: string,
  next: string,
  caret: number,
  {
    inputType = "",
    selectedFrom,
  }: {
    inputType?: string;
    /**
     * Where the selection began before the edit: a paste may begin like the old text.
     * Not known when a script set the text, which sends no `beforeinput`.
     */
    selectedFrom?: number | undefined;
  } = {},
): DateTimeEdit {
  // The browser selects what was dropped, so the caret it gives stands before it.
  const grown = next.length - previous.length;
  if (
    inputType === "insertFromDrop" &&
    next.slice(0, caret) + next.slice(caret + grown) === previous
  ) {
    caret += grown;
  }
  const asIs = { text: next, caret };
  if (inputType.startsWith("history")) return asIs;

  // The one stretch that changed: `removed` gave way to `typed`.
  let before = previous;
  let suffix = next.slice(caret);
  if (!previous.endsWith(suffix)) {
    before = "";
    suffix = "";
  }
  const end = before.length - suffix.length;
  const limit = Math.min(caret, end, selectedFrom ?? caret);
  let start = 0;
  while (start < limit && before[start] === next[start]) start += 1;
  const typed = before === previous ? next.slice(start, caret) : next;
  const removed = before.slice(start, end);

  if (typed.length > 1) {
    // Without `selectedFrom` a beginning common to both texts may belong to the new
    // one: the rest of `24.04.2031` after `23.04.2031` would read as the 4th.
    const read = selectedFrom === undefined ? [next, typed] : [typed];
    for (const pasted of read) {
      const whole = pastedWhole(pasted.trim());
      if (whole) return { text: whole, caret: whole.length };
      const day = pastedDay(pasted.trim());
      if (day) {
        const text = withDateTimeDay(previous, day);
        const time = text.length > "дд.мм.гггг ".length;
        return { text, caret: time ? "дд.мм.гггг".length : text.length };
      }
    }
    if (/[^\d.,:\s]/u.test(typed)) return asIs;
  }

  // The separators of a removed stretch stay while something stands after it.
  const kept = suffix === "" ? "" : removed.replace(/\d/gu, "");
  const base = before.slice(0, start) + kept + suffix;
  if (!LAID_OUT.test(base)) {
    const whole = pastedWhole(next);
    return whole ? { text: whole, caret: whole.length } : asIs;
  }
  if (typed === "") {
    if (!/\d/u.test(base)) return { text: "", caret: 0 };
    const over = inputType === "deleteContentForward" && kept === removed;
    return { text: base, caret: over ? start + kept.length : start };
  }

  const parts = base.split(/[. :]/u);
  let part = base.slice(0, start).split(/[. :]/u).length - 1;
  let at = base.slice(0, start).split(/[. :]/u)[part]!.length;
  const goOn = () => {
    part += 1;
    at = 0;
    parts[part] ??= "";
  };
  for (const char of typed) {
    if (/\d/u.test(char)) {
      if (at === WIDTHS[part]) {
        if (part === LAST) {
          // A digit too many: a key press is ignored, a paste is not cut short.
          if (typed.length > 1) return asIs;
          continue;
        }
        goOn();
      }
      const text = parts[part]!;
      const full = text.length === WIDTHS[part];
      parts[part] = text.slice(0, at) + char + text.slice(full ? at + 1 : at);
      at += 1;
      if (at === WIDTHS[part] && part === parts.length - 1 && part < LAST) {
        goOn();
      }
    } else if (
      /[.,:/\-\s]/u.test(char) &&
      at > 0 &&
      at === parts[part]!.length &&
      part < LAST
    ) {
      // «3.» is the third day.
      if (WIDTHS[part] === 2) parts[part] = pad(parts[part]!);
      goOn();
    }
  }
  const join = (count: number) =>
    parts
      .slice(0, count)
      .map((text, i) => text + (SEPARATORS[i] ?? ""))
      .join("");
  const text = join(parts.length - 1) + parts[parts.length - 1]!;
  return /\d/u.test(text)
    ? { text, caret: join(part).length + at }
    : { text: "", caret: 0 };
}
