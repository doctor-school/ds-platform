import { EXPERT_PERSON_NAME_MAX } from "@ds/db";
import type pg from "pg";

import { bubbleExport } from "../cleansing/source-dates.js";
import {
  cleanseText,
  fullNameFields,
  serviceJunk,
  sourceDate,
  type FullName,
} from "../cleansing/value-rules.js";
import { bubbleUserFinder, byCodeUnit } from "../people/source-records.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";

/** A reason the run cannot start: table and column names and counts, never a value of a row. */
export class SpeakersRefusal extends Error {
  override readonly name = "SpeakersRefusal";
}

/** #4611 — the raw layer's part of the speakers domain. */
export const RAW_SPEAKER_TABLES = {
  speakers: {
    schema: "bubble",
    table: "speakers",
    columns: [
      "unique id",
      "title",
      "description",
      "user",
      "Creation Date",
      "Modified Date",
    ],
  },
  bubbleUsers: {
    schema: "bubble",
    table: "users",
    columns: ["unique id", "email", "speaker", "regalia"],
  },
  webUsers: {
    schema: "directual",
    table: "webuser",
    columns: ["id", "bubble_id", "regalia", "@dateChanged_2"],
  },
} as const satisfies Record<string, RawTable>;

export type RawSpeakers = Readonly<
  Record<keyof typeof RAW_SPEAKER_TABLES, readonly RawCells[]>
>;

export async function readRawSpeakers(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawSpeakers> {
  const t = RAW_SPEAKER_TABLES;
  const missing = await missingRawColumns(client, prefix, Object.values(t));
  if (missing.length > 0)
    throw new SpeakersRefusal(`missing raw column(s): ${missing.join(", ")}`);
  return {
    speakers: await readRawTable(client, prefix, t.speakers),
    bubbleUsers: await readRawTable(client, prefix, t.bubbleUsers),
    webUsers: await readRawTable(client, prefix, t.webUsers),
  };
}

export type NameProblem = "name-incomplete" | "name-too-long";

/** One old speaker, cleansed. */
export interface Speaker {
  /** Bubble's `unique id`. */
  readonly id: string;
  /** Null exactly when there is a `problem`: no expert can be made of the title. */
  readonly name: FullName | null;
  readonly problem: NameProblem | null;
  /** The regalia: the speaker's own, else the old user's, else WebUser's; "" — none. */
  readonly credentials: string;
  /** The source names an account, resolved or not. */
  readonly hasUser: boolean;
  /** The Bubble user it names. */
  readonly bubbleUser: string | null;
  readonly createdAt: Date | null;
  readonly modifiedAt: Date | null;
}

const cell = (r: RawCells, column: string) => r[column] ?? "";
/** Editorial text: trimmed, its quotes and line breaks as written; junk is none. */
const text = (value: string) => serviceJunk(value.trim()).result;

/** «Surname Given Patronymic»: the first word, the second, the rest. */
function speakerName(title: string): Pick<Speaker, "name" | "problem"> {
  const [surname = "", given = "", ...rest] =
    cleanseText(title).value.split(" ");
  const name = fullNameFields({
    surname,
    given,
    patronymic: rest.join(" "),
  }).result;
  if (name.surname === "" || name.given === "")
    return { name: null, problem: "name-incomplete" };
  if (Object.values(name).some((p) => [...p].length > EXPERT_PERSON_NAME_MAX))
    return { name: null, problem: "name-too-long" };
  return { name, problem: null };
}

/** The raw rows → the speakers, by id. Pure. */
export function buildSpeakers(raw: RawSpeakers): Speaker[] {
  const findUser = bubbleUserFinder(raw.bubbleUsers);
  // The same link from the other side (`users.speaker`), where the speaker's own names nobody.
  const named = new Map<string, Set<string>>();
  for (const u of raw.bubbleUsers) {
    const speaker = cell(u, "speaker").trim();
    if (speaker !== "")
      named.set(
        speaker,
        (named.get(speaker) ?? new Set()).add(cell(u, "unique id")),
      );
  }
  const userRegalia = new Map(
    raw.bubbleUsers.map((u) => [
      cell(u, "unique id"),
      text(cell(u, "regalia")),
    ]),
  );
  const webRegalia = new Map<
    string,
    { text: string; at: number; id: string }
  >();
  for (const w of raw.webUsers) {
    const user = cell(w, "bubble_id").trim();
    const own = {
      text: text(cell(w, "regalia")),
      at:
        sourceDate("directual", cell(w, "@dateChanged_2")).result?.getTime() ??
        -Infinity,
      id: cell(w, "id"),
    };
    if (user === "" || own.text === "") continue;
    const held = webRegalia.get(user);
    if (
      held === undefined ||
      own.at > held.at ||
      (own.at === held.at && own.id < held.id)
    )
      webRegalia.set(user, own);
  }
  const dates = bubbleExport(
    "raw_bubble.speakers",
    raw.speakers,
    SpeakersRefusal,
  );
  const speakers = raw.speakers.map((r): Speaker => {
    const id = cell(r, "unique id");
    const others = [...(named.get(id) ?? [])];
    const bubbleUser =
      findUser(cell(r, "user")) ?? (others.length === 1 ? others[0]! : null);
    return {
      id,
      ...speakerName(cell(r, "title")),
      credentials:
        text(cell(r, "description")) ||
        (bubbleUser === null
          ? ""
          : userRegalia.get(bubbleUser) ||
            webRegalia.get(bubbleUser)?.text ||
            ""),
      hasUser: cell(r, "user").trim() !== "" || others.length > 0,
      bubbleUser,
      createdAt: sourceDate(dates, cell(r, "Creation Date")).result,
      modifiedAt: sourceDate(dates, cell(r, "Modified Date")).result,
    };
  });
  speakers.sort((a, b) => byCodeUnit(a.id, b.id));
  if (speakers.some((s, i) => s.id === "" || s.id === speakers[i - 1]?.id))
    throw new SpeakersRefusal("an empty or repeated id in raw_bubble.speakers");
  return speakers;
}
