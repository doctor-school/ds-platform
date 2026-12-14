import { fullName, type FullName } from "../cleansing/value-rules.js";
import {
  contactValues,
  listedContacts,
  type ListedContact,
} from "./source-fields.js";

/**
 * #4490 — `raw_directual.response`: one stored payload whose cell is a JSON
 * list of people (name parts, an e-mail that may stand inside the full-name
 * text, a phone, a gender). One entry is one person of the 2024 intake.
 */
export interface ResponseEntry {
  readonly name: FullName;
  /** Main: marked so, or the only address of the e-mail field. */
  readonly emails: readonly ListedContact[];
  readonly phones: readonly string[];
  readonly gender: string;
  readonly city: string;
  /** Some value carries a word of its own meaning «test». */
  readonly test: boolean;
}

const EMAIL_IN_TEXT = /[^\s<>(),;:"'|]+@[^\s<>(),;:"'|]+/g;
const TEST_MARKER = /(?<!\p{L})(?:test|тест|тестовый|тестовая)(?!\p{L})/iu;

/** Field names by meaning, compared on their letters only. */
const KEYS = {
  surname: ["lastname", "surname", "familyname"],
  given: ["firstname", "givenname"],
  patronymic: ["middlename", "secondname", "middle", "patronymic"],
  full: ["fullname", "name", "fio"],
  email: ["email", "emails", "mail"],
  phone: ["phone", "phones", "tel"],
  gender: ["gender", "sex"],
  city: ["city"],
} as const;

function parseEntry(entry: Readonly<Record<string, unknown>>): ResponseEntry {
  const fields = new Map(
    Object.entries(entry).map(([k, v]) => [
      k.toLowerCase().replace(/[^\p{L}]/gu, ""),
      v,
    ]),
  );
  const values = (names: readonly string[]) =>
    names.flatMap((n) => contactValues(fields.get(n)));
  const first = (names: readonly string[]) =>
    (values(names)[0] ?? "").replace(EMAIL_IN_TEXT, " ").trim();
  const texts = [...fields.values()].flatMap(contactValues);

  let name: FullName = {
    surname: first(KEYS.surname),
    given: first(KEYS.given),
    patronymic: first(KEYS.patronymic),
  };
  // `name` beside a surname is the given name; alone it is the full one.
  if (name.surname === "" && name.given === "")
    name = fullName(first(KEYS.full)).result ?? name;
  else if (name.given === "") name = { ...name, given: first(["name"]) };
  const field = KEYS.email.flatMap((n) => listedContacts(fields.get(n)));
  const listed = new Set(field.map((c) => c.value));
  const inText = new Set(
    texts
      .flatMap((t) => t.match(EMAIL_IN_TEXT) ?? [])
      .filter((v) => !listed.has(v)),
  );
  return {
    name,
    emails: [
      ...(listed.size === 1 ? [{ value: [...listed][0]!, main: true }] : field),
      ...[...inText].map((value) => ({ value, main: false })),
    ],
    phones: values(KEYS.phone),
    gender: first(KEYS.gender),
    city: first(KEYS.city),
    test: texts.some((t) => TEST_MARKER.test(t)),
  };
}

/** The entries of one `response` cell in list order; null when it holds no list of objects. */
export function responseEntries(cell: string): ResponseEntry[] | null {
  let parsed: unknown = cell;
  // Directual may store the list as a JSON text inside a JSON string.
  for (let i = 0; i < 2 && typeof parsed === "string"; i++)
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  const list: unknown = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null
      ? Object.values(parsed).find(Array.isArray)
      : undefined;
  if (
    !Array.isArray(list) ||
    !list.every((e) => typeof e === "object" && e !== null && !Array.isArray(e))
  )
    return null;
  return (list as Record<string, unknown>[]).map(parseEntry);
}
