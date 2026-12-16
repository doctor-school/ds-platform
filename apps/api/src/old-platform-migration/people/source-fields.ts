import {
  cleanseText,
  email,
  fullNameFields,
  phone,
  serviceJunk,
  sourceDate,
  whitespace,
  type DateSource,
  type FullName,
  type RuleTrace,
} from "../cleansing/value-rules.js";

/**
 * #4490 — one raw cell → one cleansed person field. Every function reads the
 * value rules of the cleansing step and counts into a `Tally`: the rule that
 * changed a value, and the field whose filled cell gave no value. A tally
 * holds rule and field ids only.
 */
export class Tally {
  readonly corrections = new Map<string, number>();
  readonly unparsed = new Map<string, number>();

  correction(rule: string): void {
    this.corrections.set(rule, (this.corrections.get(rule) ?? 0) + 1);
  }

  /** Counts each trace whose rule changed its value. */
  traces(traces: readonly RuleTrace[]): void {
    for (const t of traces) if (t.result !== t.source) this.correction(t.rule);
  }

  unparsedField(field: string): void {
    this.unparsed.set(field, (this.unparsed.get(field) ?? 0) + 1);
  }
}

/** Trimmed, with a service-junk value empty; the rules that changed it are counted. */
function plain(value: string, tally: Tally): string {
  if (value === "") return "";
  const w = whitespace(value);
  const j = serviceJunk(w.result);
  tally.traces([w, j]);
  return j.result;
}

export interface EmailCell {
  readonly value: string;
  /** The cell held something and it is no address. */
  readonly invalid: boolean;
}

export function emailCell(
  cell: string,
  tally: Tally,
  field: string,
): EmailCell {
  const v = plain(cell, tally);
  if (v === "") return { value: "", invalid: false };
  const t = email(v);
  if (t.result === "") {
    tally.unparsedField(field);
    return { value: "", invalid: true };
  }
  tally.traces([t]);
  return { value: t.result, invalid: false };
}

export function phoneCell(cell: string, tally: Tally, field: string): string {
  const v = plain(cell, tally);
  if (v === "") return "";
  const t = phone(v);
  if (t.result === "") tally.unparsedField(field);
  else tally.traces([t]);
  return t.result;
}

/** The three name fields; null when nothing is left of them. */
export function nameCells(fields: FullName, tally: Tally): FullName | null {
  const text = (v: string) => {
    const c = cleanseText(v);
    tally.traces(c.traces);
    return c.value;
  };
  const cleansed: FullName = {
    surname: text(fields.surname),
    given: text(fields.given),
    patronymic: text(fields.patronymic),
  };
  const name = fullNameFields(cleansed).result;
  if (
    name.surname !== cleansed.surname ||
    name.given !== cleansed.given ||
    name.patronymic !== cleansed.patronymic
  )
    tally.correction("full-name");
  return name.surname === "" && name.given === "" && name.patronymic === ""
    ? null
    : name;
}

// ── dates ─────────────────────────────────────────────────────────────────────

/** A birth year outside this range is a typing error, not a date. */
export const BIRTH_YEAR_MIN = 1900;
export const BIRTH_YEAR_MAX = 2026;

const DATE_ONLY = /^(\d{4})-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
/** An empty value written as a date. */
const EPOCH_DAY = "1970-01-01";
const HALF_DAY = 12 * 3_600_000;
const MOSCOW_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** A real calendar day within the birth-year range, not the epoch. */
function plausibleDay(day: string): boolean {
  const m = DATE_ONLY.exec(day);
  if (!m) return false;
  const year = Number(m[1]);
  const d = new Date(`${day}T00:00:00Z`);
  return (
    day !== EPOCH_DAY &&
    !Number.isNaN(d.getTime()) &&
    d.toISOString().startsWith(day) &&
    year >= BIRTH_YEAR_MIN &&
    year <= BIRTH_YEAR_MAX
  );
}

/**
 * A birth date → `YYYY-MM-DD`. The bases hold the instant of midnight in the
 * person's own zone, so a Bubble date and an ISO instant are the day of the
 * nearest UTC midnight: from 12:00 UTC on, midnight was east of Greenwich and
 * the day is the next one. A bare ISO date is that day.
 */
export function birthDateCell(
  cell: string,
  source: DateSource,
  tally: Tally,
): string | null {
  const v = plain(cell, tally);
  if (v === "") return null;
  let day = "";
  if (DATE_ONLY.test(v)) day = v;
  else {
    const at = ISO_INSTANT.test(v) ? new Date(v) : sourceDate(source, v).result;
    if (at !== null && !Number.isNaN(at.getTime()))
      day = new Date(at.getTime() + HALF_DAY).toISOString().slice(0, 10);
  }
  if (plausibleDay(day)) return day;
  tally.unparsedField("birth-date");
  return null;
}

/**
 * The least age at the registration: students of medical colleges register at
 * 16. A younger one is the default date of a form.
 */
export const REGISTRATION_AGE_MIN = 16;

/** Was a person of this birth date (`YYYY-MM-DD`) at least that old on the Moscow day of `registeredAt`? */
export function ofAgeAt(birthDate: string, registeredAt: Date): boolean {
  const year = Number(birthDate.slice(0, 4)) + REGISTRATION_AGE_MIN;
  return `${year}${birthDate.slice(4)}` <= MOSCOW_DAY.format(registeredAt);
}

export function systemDate(
  source: DateSource,
  cell: string,
  tally: Tally,
): Date | null {
  if (cell.trim() === "") return null;
  const d = sourceDate(source, cell).result;
  if (d === null) tally.unparsedField("source-date");
  return d;
}

// ── gender ────────────────────────────────────────────────────────────────────

export type PersonGender = "female" | "male";

const GENDER = new Map<string, PersonGender>([
  ["female", "female"],
  ["male", "male"],
  ["женщина", "female"],
  ["мужчина", "male"],
]);

export function genderCell(cell: string, tally: Tally): PersonGender | null {
  const v = plain(cell, tally);
  if (v === "") return null;
  const g = GENDER.get(v.toLowerCase());
  if (g === undefined) tally.unparsedField("gender");
  return g ?? null;
}

// ── social links ──────────────────────────────────────────────────────────────

export const SOCIAL_KEYS = [
  "telegram",
  "instagram",
  "youtube",
  "website",
] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];
export type SocialLinks = Partial<Record<SocialKey, string>>;

const TELEGRAM_HANDLE = /^@([A-Za-z][A-Za-z0-9_]{3,31})$/;
const INSTAGRAM_HANDLE =
  /^@?([A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?)$/;

function httpUrl(v: string): string {
  if (!/^https?:\/\//i.test(v) || !URL.canParse(v)) return "";
  return new URL(v).hostname.includes(".") ? v : "";
}

/** An http(s) URL as written; a Telegram `@handle` or an Instagram handle → its URL; anything else is unset. */
export function socialCells(
  cells: Readonly<Record<SocialKey, string>>,
  tally: Tally,
): SocialLinks {
  const out: SocialLinks = {};
  for (const k of SOCIAL_KEYS) {
    const v = plain(cells[k], tally);
    if (v === "") continue;
    let url = httpUrl(v);
    if (url === "" && k === "telegram") {
      const m = TELEGRAM_HANDLE.exec(v);
      if (m) url = `https://t.me/${m[1]}`;
    }
    if (url === "" && k === "instagram") {
      const m = INSTAGRAM_HANDLE.exec(v);
      if (m) url = `https://www.instagram.com/${m[1]}`;
    }
    if (url === "") {
      tally.unparsedField(`social-${k}`);
      continue;
    }
    if (url !== v) tally.correction("social-handle");
    out[k] = url;
  }
  return out;
}

// ── list cells ────────────────────────────────────────────────────────────────

/** A cell listing row ids, however it is bracketed or quoted. */
export function idList(cell: string): string[] {
  return cell.split(/[\s,;"'[\]{}]+/).filter((v) => v !== "");
}

export interface ListedContact {
  readonly value: string;
  /** The source marks the entry as the person's main one. */
  readonly main: boolean;
}

const unmarked = (values: readonly string[]): ListedContact[] =>
  values
    .map((s) => ({ value: s.trim(), main: false }))
    .filter((c) => c.value !== "");

/** The contacts of a parsed JSON value: `{ value, is_main }` objects or plain strings; the main entry first. */
export function listedContacts(parsed: unknown): ListedContact[] {
  const main: ListedContact[] = [];
  const rest: ListedContact[] = [];
  for (const e of Array.isArray(parsed) ? parsed : [parsed]) {
    if (typeof e === "string" || typeof e === "number")
      rest.push(...unmarked([String(e)]));
    else if (typeof e === "object" && e !== null) {
      const { value, is_main } = e as { value?: unknown; is_main?: unknown };
      if (typeof value !== "string" && typeof value !== "number") continue;
      const [c] = unmarked([String(value)]);
      if (c === undefined) continue;
      if (is_main === true) main.push({ ...c, main: true });
      else rest.push(c);
    }
  }
  return [...main, ...rest];
}

export const contactValues = (parsed: unknown): string[] =>
  listedContacts(parsed).map((c) => c.value);

/**
 * A contact list cell: `{}`, a JSON list (`listedContacts`) or a
 * comma-separated text.
 */
export function contactEntries(cell: string): ListedContact[] {
  const v = cell.trim();
  if (!/^[[{"]/.test(v)) return unmarked(v.split(/[,;\n]/));
  try {
    return listedContacts(JSON.parse(v));
  } catch {
    return unmarked(v.split(/[,;\n]/));
  }
}

export const contactList = (cell: string): string[] =>
  contactEntries(cell).map((c) => c.value);

/**
 * The person's own main address among the listed ones: the one marked main,
 * or the only one when none is. `several` — more than one could be it, so
 * none is taken; `value` may still be no address, for `emailCell` to count.
 */
export function mainEmail(listed: readonly ListedContact[]): {
  readonly value: string;
  readonly several: boolean;
} {
  const marked = listed.filter((c) => c.main);
  const pool = marked.length > 0 ? marked : listed;
  const valid = new Set(
    pool.map((c) => email(c.value).result).filter((v) => v !== ""),
  );
  if (valid.size > 1) return { value: "", several: true };
  return { value: [...valid][0] ?? pool[0]?.value ?? "", several: false };
}
