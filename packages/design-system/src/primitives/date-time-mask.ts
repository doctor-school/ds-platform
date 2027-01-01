/**
 * The text of a 24-hour date and time, `дд.мм.гггг чч:мм` (#5207), co-located with
 * `<DateTimeInput>`. A native `datetime-local` is drawn in the language of the
 * browser, so an English one shows AM and PM; this text reads the same everywhere.
 *
 * The text can at any moment become a date and a time that exist
 * ({@link canBeDateTime}): an edit after which it could not is not taken. So the one
 * thing left to refuse in a form is a text that is not whole yet
 * ({@link dateTimeProblem}).
 *
 * The VALUE is `YYYY-MM-DDTHH:mm` for a whole text. Any other text is its own value,
 * so a form does not take a half-typed field for an empty one, and what was typed is
 * never lost.
 */
export const DATE_TIME_PLACEHOLDER = "дд.мм.гггг чч:мм";

/** Day, month, year, hour, minute: their widths and what stands between them. */
const WIDTHS = [2, 2, 4, 2, 2] as const;
const SEPARATORS = [".", ".", " ", ":"] as const;
const SEPARATOR = /[. :]/u;
const LAST = WIDTHS.length - 1;

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => pad(String(from + i)));
/** What can be typed into each part, the smallest first. */
const VALUES = [
  range(1, 31),
  range(1, 12),
  range(2000, 2099),
  range(0, 23),
  range(0, 59),
] as const;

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

function pad(part: string): string {
  return part.padStart(2, "0");
}

function isRealDay(year: string, month: string, day: string): boolean {
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  // An engine may roll 31 February over to March instead of refusing it.
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === `${year}-${month}-${day}`
  );
}

/** What a part can become when digits are added to it, at any place of it. */
function optionsOf(digits: string, part: number): readonly string[] {
  const shape = new RegExp(`^\\d*${[...digits].join("\\d*")}\\d*$`, "u");
  return VALUES[part]!.filter((full) => shape.test(full));
}

/** Whether one option of every part together make a date and a time that exist. */
function someExists(options: readonly (readonly string[])[]): boolean {
  const [days, months, years, hours, minutes] = options as [
    readonly string[],
    readonly string[],
    readonly string[],
    readonly string[],
    readonly string[],
  ];
  // A month that has a day has every earlier one too.
  const day = days[0];
  return (
    day !== undefined &&
    hours.length > 0 &&
    minutes.length > 0 &&
    months.some((month) => years.some((year) => isRealDay(year, month, day)))
  );
}

/**
 * Whether digits can be added to the text so that it is a date and a time that exist,
 * from 2000 to 2099. A text with digits deleted from it still can.
 */
export function canBeDateTime(text: string): boolean {
  if (!LAID_OUT.test(text)) return false;
  const parts = text.split(SEPARATOR);
  return someExists(
    WIDTHS.map((_, part) => optionsOf(parts[part] ?? "", part)),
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
 * Why a value is no time: it is not whole. `null` for a real time of any year and for
 * an empty field, whose rule is the form's.
 */
export function dateTimeProblem(value: string): "unfinished" | null {
  return value === "" || VALUE.test(dateTimeValue(dateTimeText(value)))
    ? null
    : "unfinished";
}

/** The day of a text as `YYYY-MM-DD`; `""` while it names none. */
export function dateTimeDay(text: string): string {
  const [day = "", month = "", year = ""] = LAID_OUT.test(text)
    ? text.split(SEPARATOR)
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

export interface DateTimeEdit {
  text: string;
  caret: number;
}

/**
 * What a pasted text makes of the field: a date with a time is the new text, a day
 * alone keeps the hours. `null` for any other text.
 */
function pasted(previous: string, text: string): DateTimeEdit | null {
  const match = PASTED.exec(text);
  const day = pastedDay(match ? match[1]! : text);
  if (!day) return null;
  if (match) {
    const whole = withDateTimeDay("", day) + `${pad(match[2]!)}:${match[3]}`;
    return { text: whole, caret: whole.length };
  }
  const whole = withDateTimeDay(previous, day);
  const time = whole.length > "дд.мм.гггг ".length;
  return { text: whole, caret: time ? "дд.мм.гггг".length : whole.length };
}

/**
 * What the field shows after one edit of the browser, or `null` when the edit is not
 * taken and the field keeps its text, its caret and its selection. `previous` is the
 * text before, `next` and `caret` are what the browser made of it.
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
): DateTimeEdit | null {
  if (inputType.startsWith("history")) {
    // A stored time of another century may be what comes back.
    return canBeDateTime(next) || VALUE.test(dateTimeValue(next))
      ? { text: next, caret }
      : null;
  }
  // The browser selects what was dropped, so the caret it gives stands before it.
  const grown = next.length - previous.length;
  if (
    inputType === "insertFromDrop" &&
    next.slice(0, caret) + next.slice(caret + grown) === previous
  ) {
    caret += grown;
  }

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
    const edit =
      (selectedFrom === undefined ? pasted(previous, next.trim()) : null) ??
      pasted(previous, typed.trim());
    return edit && canBeDateTime(edit.text) ? edit : null;
  }

  // The separators of a removed stretch stay while something stands after it.
  const kept = suffix === "" ? "" : removed.replace(/\d/gu, "");
  const base = before.slice(0, start) + kept + suffix;
  if (typed === "") {
    if (!/\d/u.test(base)) return { text: "", caret: 0 };
    const over = inputType === "deleteContentForward" && kept === removed;
    return { text: base, caret: over ? start + kept.length : start };
  }
  return LAID_OUT.test(base) ? typeKey(base, start, typed) : null;
}

/** One typed character at the caret, which stands at no selection. */
function typeKey(
  base: string,
  caret: number,
  key: string,
): DateTimeEdit | null {
  const parts = base.split(SEPARATOR);
  const left = base.slice(0, caret).split(SEPARATOR);
  let part = left.length - 1;
  let at = left[part]!.length;
  const goOn = () => {
    part += 1;
    at = 0;
    parts[part] ??= "";
  };
  /** Whether the part can be one of these beside the others, which stay as they are. */
  const fits = (values: readonly string[]) =>
    someExists(
      WIDTHS.map((width, i) => {
        if (i === part) return values;
        const other = parts[i] ?? "";
        return other.length === width ? [other] : optionsOf(other, i);
      }),
    );

  if (/\d/u.test(key)) {
    if (at === WIDTHS[part]) {
      if (part === LAST) return null;
      goOn();
    }
    const old = parts[part]!;
    const head = old.slice(0, at) + key;
    const rest = old.slice(old.length === WIDTHS[part] ? at + 1 : at);
    const zero = `0${key}`;
    const values = VALUES[part]!.filter((full) => full.startsWith(head));
    if (fits(values.filter((full) => full.endsWith(rest)))) {
      parts[part] = head + rest;
      at += 1;
    } else if (rest !== "") {
      // 19 with 2 over the 1 is 20: the digits after the key give way to it.
      const smallest = values.find((full) => fits([full]));
      if (!smallest) return null;
      parts[part] = smallest;
      at += 1;
    } else if (old === "" && VALUES[part]!.includes(zero) && fits([zero])) {
      parts[part] = zero;
      at = zero.length;
    } else {
      return null;
    }
    if (at === WIDTHS[part] && part === parts.length - 1 && part < LAST) goOn();
  } else {
    // A separator ends a part: «3.» is the third day.
    const old = parts[part]!;
    const full = pad(old);
    if (
      !/[.,:/\-\s]/u.test(key) ||
      part === LAST ||
      at === 0 ||
      at < old.length ||
      full.length < WIDTHS[part]! ||
      !fits([full])
    ) {
      return null;
    }
    parts[part] = full;
    goOn();
  }

  const join = (count: number) =>
    parts
      .slice(0, count)
      .map((text, i) => text + (SEPARATORS[i] ?? ""))
      .join("");
  return {
    text: join(parts.length - 1) + parts[parts.length - 1]!,
    caret: join(part).length + at,
  };
}
