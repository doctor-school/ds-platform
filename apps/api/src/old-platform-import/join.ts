import { personKey } from "./person-key.js";
import {
  byLatestFirst,
  parseBubbleDate,
  parseDirectualDate,
} from "../old-platform-migration/cleansing/source-dates.js";

type Row = Readonly<Record<string, string>>;

/**
 * 043-design §4 — the person fields the two exports share, as
 * `[WebUser column, Bubble column]`. The per-field rule of EARS-2 runs over
 * these; a column an export lacks reads as empty. The writers of EARS-8…12
 * parse and store them; the join only chooses the value.
 */
export const JOINED_FIELDS = {
  email: ["email", "email"],
  lastName: ["lastName", "lastName"],
  firstName: ["firstName", "firstName"],
  middleName: ["middleName", "middleName"],
  phone: ["phone", "phone"],
  birthDate: ["birth_date", "birthday"],
  gender: ["gender", "gender"],
  city: ["city", "city_text"],
  workPlaces: ["work_places", "work_places"],
  positions: ["positions", "positions"],
  associations: ["associations", "associations"],
  telegramLink: ["telegram_link", "telegram_link"],
  instagramLink: ["instagram_link", "instagram_link"],
  youtubeLink: ["youtube_link", "youtube_link"],
  websiteLink: ["website_link", "website_link"],
  profilePhoto: ["profilePhoto", "profilePhoto"],
  specialties: ["specialties", "specialty"],
  addEmails: ["add_emails", "add_emails"],
  addPhones: ["add_phones", "add_phones"],
} as const satisfies Record<string, readonly [string, string]>;
export type JoinedField = keyof typeof JOINED_FIELDS;

/** One person of the union: a Bubble user and/or `WebUser` rows. */
export interface JoinedPerson {
  readonly bubbleUserId: string | null;
  /** The person's `WebUser` ids, the row taken first leading. */
  readonly webUserIds: readonly string[];
  readonly fields: Readonly<Record<JoinedField, string>>;
  /** The earliest creation date over the person's rows. */
  readonly createdAt: Date | null;
  /** The latest modification date over the person's rows (EARS-13). */
  readonly modifiedAt: Date | null;
  /** The source rows, for the slices that read beyond the shared fields. */
  readonly bubbleRow: Row | null;
  readonly webUserRows: readonly Row[];
}

export interface JoinResult {
  readonly people: readonly JoinedPerson[];
  /** `WebUser` rows by how they joined (043-design §7 `joined`). */
  readonly joined: {
    readonly byBubbleId: number;
    readonly byEmail: number;
    readonly webUserOnly: number;
  };
  /** Second and later `WebUser` rows folded into one Bubble user. */
  readonly mergedWebUserRows: number;
}

const value = (row: Row | null, column: string): string =>
  (row?.[column] ?? "").trim() === "" ? "" : row![column]!;

const minDate = (dates: (Date | null)[]): Date | null =>
  dates.reduce<Date | null>(
    (m, d) => (d === null ? m : m === null || d < m ? d : m),
    null,
  );

const maxDate = (dates: (Date | null)[]): Date | null =>
  dates.reduce<Date | null>(
    (m, d) => (d === null ? m : m === null || d > m ? d : m),
    null,
  );

function person(bubbleRow: Row | null, webUserRows: Row[]): JoinedPerson {
  // EARS-2: the `WebUser` row with the later Modified Date is taken first.
  const ordered = webUserRows
    .map((row, i) => ({
      row,
      i,
      at: parseDirectualDate(row["@dateChanged"] ?? ""),
    }))
    .sort((a, b) => byLatestFirst(a.at, b.at) || a.i - b.i)
    .map((r) => r.row);

  const fields = {} as Record<JoinedField, string>;
  for (const [field, [webUserColumn, bubbleColumn]] of Object.entries(
    JOINED_FIELDS,
  ) as [JoinedField, readonly [string, string]][]) {
    // Per field: the first non-empty `WebUser` value, else Bubble's.
    fields[field] =
      ordered.map((r) => value(r, webUserColumn)).find((v) => v !== "") ??
      value(bubbleRow, bubbleColumn);
  }

  return {
    bubbleUserId: bubbleRow?.["unique id"] ?? null,
    webUserIds: ordered.map((r) => r["id"] ?? ""),
    fields,
    createdAt: minDate([
      parseBubbleDate(bubbleRow?.["Creation Date"] ?? ""),
      ...ordered.map((r) => parseDirectualDate(r["@dateCreated"] ?? "")),
    ]),
    modifiedAt: maxDate([
      parseBubbleDate(bubbleRow?.["Modified Date"] ?? ""),
      ...ordered.map((r) => parseDirectualDate(r["@dateChanged"] ?? "")),
    ]),
    bubbleRow,
    webUserRows: ordered,
  };
}

/**
 * 043 EARS-2 — joins `WebUser` rows to Bubble users: first by `bubble_id`
 * equal to the Bubble `unique id`, then, for a row still unjoined, by equal
 * person key (EARS-3); an unjoined row is a person of its own. Every Bubble
 * user is a person, with or without `WebUser` rows. When several Bubble users
 * share the key a row matches, the row joins the most recently modified one —
 * EARS-3 folds those users into one person afterwards.
 */
export function joinPeople(
  bubbleUsers: readonly Row[],
  webUsers: readonly Row[],
): JoinResult {
  const byId = new Map<string, number>();
  const byKey = new Map<string, number>();
  bubbleUsers.forEach((b, i) => {
    const id = (b["unique id"] ?? "").trim();
    if (id !== "" && !byId.has(id)) byId.set(id, i);
    const key = personKey(b["email"] ?? "");
    if (key === null) return;
    const held = byKey.get(key);
    if (
      held === undefined ||
      byLatestFirst(
        parseBubbleDate(b["Modified Date"] ?? ""),
        parseBubbleDate(bubbleUsers[held]!["Modified Date"] ?? ""),
      ) < 0
    )
      byKey.set(key, i);
  });

  const attached: Row[][] = bubbleUsers.map(() => []);
  const own: Row[] = [];
  const joined = { byBubbleId: 0, byEmail: 0, webUserOnly: 0 };

  const unjoined: Row[] = [];
  for (const w of webUsers) {
    const i = byId.get((w["bubble_id"] ?? "").trim());
    if (i === undefined) unjoined.push(w);
    else {
      attached[i]!.push(w);
      joined.byBubbleId++;
    }
  }
  for (const w of unjoined) {
    const key = personKey(w["email"] ?? "");
    const i = key === null ? undefined : byKey.get(key);
    if (i === undefined) {
      own.push(w);
      joined.webUserOnly++;
    } else {
      attached[i]!.push(w);
      joined.byEmail++;
    }
  }

  const mergedWebUserRows = attached.reduce(
    (n, rows) => n + Math.max(0, rows.length - 1),
    0,
  );
  return {
    people: [
      ...bubbleUsers.map((b, i) => person(b, attached[i]!)),
      ...own.map((w) => person(null, [w])),
    ],
    joined,
    mergedWebUserRows,
  };
}
