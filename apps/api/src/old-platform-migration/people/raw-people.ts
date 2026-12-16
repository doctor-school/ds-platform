import type pg from "pg";

import {
  missingRawColumns,
  rawTableName,
  readRawTable,
  type RawTable,
} from "../raw-layer.js";
import {
  PeopleRefusal,
  type RawPeople,
  type RawRow,
} from "./source-records.js";

const LINKS = [
  "telegram_link",
  "instagram_link",
  "youtube_link",
  "website_link",
] as const;

type TableKey = Exclude<keyof RawPeople, "exchangeLinked">;

/**
 * #4490 — the raw layer's part of the people domain: which columns of which
 * table are read.
 */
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

/** Reads the people-domain raw rows; refuses before reading when a table or column is missing. */
export async function readRawPeople(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawPeople> {
  const missing = await missingRawColumns(
    client,
    prefix,
    Object.values(RAW_PEOPLE_TABLES),
  );
  if (missing.length > 0)
    throw new PeopleRefusal(`missing raw column(s): ${missing.join(", ")}`);
  const read = (key: TableKey, where = ""): Promise<RawRow[]> =>
    readRawTable(client, prefix, RAW_PEOPLE_TABLES[key], where);
  const linked = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${rawTableName(prefix, RAW_PEOPLE_TABLES.exchange)}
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
