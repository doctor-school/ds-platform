import type pg from "pg";

import {
  PeopleRefusal,
  type RawPeople,
  type RawRow,
} from "./source-records.js";

/**
 * #4490 — the raw layer's part of the people domain: which columns of which
 * table are read. Only these are selected, so the run never holds a payload
 * body or a service column in memory.
 */
interface RawTable {
  readonly schema: "bubble" | "directual";
  readonly table: string;
  readonly columns: readonly string[];
}

const LINKS = [
  "telegram_link",
  "instagram_link",
  "youtube_link",
  "website_link",
] as const;

type TableKey = Exclude<keyof RawPeople, "exchangeLinked">;

export const RAW_PEOPLE_TABLES: Readonly<Record<TableKey, RawTable>> = {
  bubbleUsers: {
    schema: "bubble",
    table: "users",
    columns: [
      "unique id",
      "email",
      "phone",
      "add_emails",
      "add_phones",
      "lastName",
      "firstName",
      "middleName",
      "birthday",
      "gender",
      "city",
      "city_text",
      "specialties",
      "work_places",
      "positions",
      "associations",
      ...LINKS,
      "Creation Date",
      "Modified Date",
    ],
  },
  webUsers: {
    schema: "directual",
    table: "webuser",
    columns: [
      "id",
      "bubble_id",
      "email",
      "phone",
      "add_emails",
      "add_phones",
      "lastName",
      "firstName",
      "middleName",
      "birth_date",
      "gender",
      "city",
      "city_text",
      "specialties",
      "work_places",
      "positions",
      "associations",
      ...LINKS,
      "isBlocked",
      "delete",
      "@dateCreated_2",
      "@dateChanged_2",
    ],
  },
  allUsers: {
    schema: "directual",
    table: "all_users",
    columns: [
      "id",
      "unique_id",
      "email",
      "phone",
      "add_emails",
      "add_phones",
      "surname",
      "name",
      "middle",
      "birthday",
      "gender",
      "city",
      "specialties",
      "work_places",
      "work_places_kate",
      "positions",
      "associations",
      ...LINKS,
      "@dateCreated",
      "@dateChanged",
    ],
  },
  newUsers: {
    schema: "directual",
    table: "new_users",
    columns: ["id", "email", "@dateCreated", "@dateChanged"],
  },
  looseUsers: {
    schema: "directual",
    table: "loose_users",
    columns: [
      "id",
      "ids",
      "fail_mail",
      "phone",
      "lastName",
      "firstName",
      "secondName",
      "@dateCreated_2",
      "@dateChanged_2",
    ],
  },
  exchange: {
    schema: "directual",
    table: "exchange_datawebhookdata",
    columns: [
      "id",
      "ids",
      "all_user_link",
      "emails",
      "phones",
      "family_name",
      "first_name",
      "second_name",
      "sex",
      "city",
      "@dateCreated",
      "@dateChanged",
    ],
  },
  response: {
    schema: "directual",
    table: "response",
    columns: ["id", "response", "@dateCreated", "@dateChanged"],
  },
  cities: { schema: "directual", table: "city", columns: ["id", "fullName"] },
  specialities: {
    schema: "directual",
    table: "speciality",
    columns: ["id", "title"],
  },
  positions: {
    schema: "directual",
    table: "position",
    columns: ["id", "title"],
  },
  workPlaces: { schema: "directual", table: "work_place", columns: ["title"] },
  associations: {
    schema: "directual",
    table: "association",
    columns: ["id", "title"],
  },
  additionalEmails: {
    schema: "directual",
    table: "additional_user_email",
    columns: ["id", "email"],
  },
  additionalPhones: {
    schema: "directual",
    table: "additional_user_phone",
    columns: ["id", "phone"],
  },
  supplierCards: {
    schema: "bubble",
    table: "depricated_contacs_suppliers",
    columns: ["supplier", "email", "phone"],
  },
  speakers: {
    schema: "bubble",
    table: "speakers",
    columns: ["unique id", "user"],
  },
};

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function assertTables(
  client: pg.ClientBase,
  prefix: string,
): Promise<void> {
  const { rows } = await client.query<{ s: string; t: string; c: string }>(
    `SELECT table_schema AS s, table_name AS t, column_name AS c
       FROM information_schema.columns
      WHERE table_schema = ANY($1::text[])`,
    [[`${prefix}bubble`, `${prefix}directual`]],
  );
  const present = new Set(rows.map((r) => `${r.s}.${r.t}.${r.c}`));
  const missing = Object.values(RAW_PEOPLE_TABLES).flatMap((t) =>
    t.columns
      .filter((c) => !present.has(`${prefix}${t.schema}.${t.table}.${c}`))
      .map((c) => `raw_${t.schema}.${t.table}.${c}`),
  );
  if (missing.length > 0)
    throw new PeopleRefusal(`missing raw column(s): ${missing.join(", ")}`);
}

/** Reads the people-domain raw rows; refuses before reading when a table or column is missing. */
export async function readRawPeople(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawPeople> {
  await assertTables(client, prefix);
  const from = (t: RawTable) => `${ident(prefix + t.schema)}.${ident(t.table)}`;
  const read = async (key: TableKey, where = ""): Promise<RawRow[]> => {
    const t = RAW_PEOPLE_TABLES[key];
    const { rows } = await client.query<Record<string, string>>(
      `SELECT ${t.columns
        .map((c) => `coalesce(${ident(c)}, '') AS ${ident(c)}`)
        .join(", ")} FROM ${from(t)} ${where}`,
    );
    return rows;
  };
  const linked = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${from(RAW_PEOPLE_TABLES.exchange)}
      WHERE coalesce(btrim("all_user_link"), '') <> ''`,
  );
  return {
    bubbleUsers: await read("bubbleUsers"),
    webUsers: await read("webUsers"),
    allUsers: await read("allUsers"),
    newUsers: await read("newUsers"),
    looseUsers: await read("looseUsers"),
    exchange: await read(
      "exchange",
      `WHERE coalesce(btrim("all_user_link"), '') = ''`,
    ),
    exchangeLinked: linked.rows[0]!.n,
    response: await read("response"),
    cities: await read("cities"),
    specialities: await read("specialities"),
    positions: await read("positions"),
    workPlaces: await read("workPlaces"),
    associations: await read("associations"),
    additionalEmails: await read("additionalEmails"),
    additionalPhones: await read("additionalPhones"),
    supplierCards: await read("supplierCards"),
    speakers: await read("speakers"),
  };
}
