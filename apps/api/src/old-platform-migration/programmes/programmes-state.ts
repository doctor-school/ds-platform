import type pg from "pg";

import {
  accountMatcher,
  readAccountRows,
  readOldUsers,
} from "../account-match.js";
import { groupBy } from "../count-by.js";
import { readOldFiles } from "../files/old-files.js";
import { mergeSurvivors } from "../merge-survivors.js";
import {
  readAuthorships,
  readCarriedTo,
  type Authorship,
} from "../row-history.js";
import { readCarried } from "../source-traces.js";
import type { AccountName, ExpertRow } from "./programme-people.js";
import type {
  DayRow,
  DsState,
  EventRow,
  FileLink,
  PersonLink,
  ProjectPersonLink,
  ProjectRow,
  RecordingRow,
  ReferenceRow,
  SectionRow,
  TalkRow,
} from "./programmes-plan.js";

/** The columns the plan compares, by their field names in it. */
const FIELDS = {
  event_experts: { program_role: "programRole", role: "role" },
  project_experts: { role: "role" },
  programme_days: { date: "date" },
  programme_sections: { starts_at: "startsAt", title: "title" },
  programme_talks: {
    starts_at: "startsAt",
    ends_at: "endsAt",
    topic: "topic",
    organisation_id: "organisationId",
  },
  programme_section_moderators: {},
  programme_talk_speakers: {},
  event_recordings: {},
} as const satisfies Record<string, Record<string, string>>;

const FILE_LINKS = {
  programmeFiles: "event_programme_files",
  photos: "event_photos",
} as const;

/** The stored rows the plan reads and what earlier runs carried. */
export async function readDsState(client: pg.ClientBase): Promise<DsState> {
  const rowsOf = async <R>(text: string) =>
    (await client.query(text)).rows as R[];
  const wrote = await readAuthorships(client, FIELDS);
  const own = async <R extends Authorship & { readonly id: string }>(
    table: keyof typeof FIELDS,
    columns: string,
  ): Promise<R[]> =>
    (
      await rowsOf<Omit<R, keyof Authorship> & { id: string }>(
        `SELECT id, ${columns} FROM ${table}`,
      )
    ).map((r) => ({ ...r, ...wrote(table, r.id) }) as unknown as R);
  const history = await readHistory(client);

  const events = await rowsOf<EventRow>(
    `SELECT id, starts_at AS "startsAt", record_status = 'retired' AS retired FROM events`,
  );
  const projects = await rowsOf<ProjectRow>(`SELECT id, status FROM projects`);
  const survivor = await mergeSurvivors(client, "expert");
  /** Links of a merged expert are the survivor's. */
  const standing = <R extends { readonly expertId: string }>(rows: R[]): R[] =>
    rows.map((r) => ({ ...r, expertId: survivor(r.expertId) }));

  const eventExperts = standing(
    await own<PersonLink>(
      "event_experts",
      `event_id AS "eventId", expert_id AS "expertId", program_role AS "programRole",
       role, position, status = 'active' AS active`,
    ),
  );
  const projectExperts = standing(
    await own<ProjectPersonLink>(
      "project_experts",
      `project_id AS "projectId", expert_id AS "expertId", role, status = 'active' AS active`,
    ),
  );
  const days = await own<DayRow>(
    "programme_days",
    `event_id AS "parentId", date::text AS date, position, record_status = 'active' AS active`,
  );
  const sections = await own<SectionRow>(
    "programme_sections",
    `day_id AS "parentId", starts_at AS "startsAt", title, position,
     record_status = 'active' AS active`,
  );
  const talks = await own<TalkRow>(
    "programme_talks",
    `section_id AS "parentId", starts_at AS "startsAt", ends_at AS "endsAt", topic,
     organisation_id AS "organisationId", position, record_status = 'active' AS active`,
  );
  const references = async (
    table: "programme_section_moderators" | "programme_talk_speakers",
    parent: string,
  ) =>
    standing(
      await own<ReferenceRow>(
        table,
        `${parent} AS "parentId", expert_id AS "expertId", position,
         record_status = 'active' AS active`,
      ),
    );
  const fileLinks = (table: (typeof FILE_LINKS)[keyof typeof FILE_LINKS]) =>
    rowsOf<FileLink>(
      `SELECT id, event_id AS "eventId", file_id AS "fileId", position FROM ${table}`,
    );

  return {
    events,
    projects,
    eventProjects: await rowsOf(
      `SELECT event_id AS "eventId", project_id AS "projectId"
         FROM event_projects WHERE status = 'active' ORDER BY project_id`,
    ),
    people: await readPeople(client, survivor, history.draftOf),
    eventExperts,
    projectExperts,
    days,
    sections,
    talks,
    moderators: await references("programme_section_moderators", "section_id"),
    speakers: await references("programme_talk_speakers", "talk_id"),
    programmeFiles: await fileLinks("event_programme_files"),
    photos: await fileLinks("event_photos"),
    madeFileLinks: history.madeFileLinks,
    recordings: (
      await own<RecordingRow>(
        "event_recordings",
        `event_id AS "eventId", poster_file_id AS "posterFileId", poster_ref AS "posterRef",
         deleted_at IS NULL AS active`,
      )
    ).map((r) => ({ ...r, hadPoster: history.hadPoster.has(r.id) })),
    files: await readOldFiles(client),
    carried: {
      events: await readCarriedTo(client, "events", events),
      projects: await readCarriedTo(client, "projects", projects),
      organisations: await readCarried(client, "organisations"),
      speakers: await readCarried(client, "experts"),
      eventExperts: await readCarriedTo(client, "event_experts", eventExperts),
      projectExperts: await readCarriedTo(
        client,
        "project_experts",
        projectExperts,
      ),
      days: await readCarriedTo(client, "programme_days", days),
      sections: await readCarriedTo(client, "programme_sections", sections),
      talks: await readCarriedTo(client, "programme_talks", talks),
      // A link goes with its file, so its crosswalk row may lead to none.
      programmeFiles: await readCarried(client, "event_programme_files"),
    },
  };
}

async function readPeople(
  client: pg.ClientBase,
  survivor: (id: string) => string,
  draftOf: ReadonlyMap<string, string>,
): Promise<DsState["people"]> {
  const accounts = await readAccountRows(client);
  const account = accounts.survivor;
  const matcher = async (system: "bubble" | "directual", entity: string) =>
    accountMatcher({
      ...accounts,
      sources: await readOldUsers(client, { system, entity }),
    });
  const bubble = await matcher("bubble", "users");
  const directual = await matcher("directual", "webuser");
  const experts = await client.query<ExpertRow>(
    `SELECT id, user_id AS "accountId", family_name AS "familyName", given_name AS "givenName",
            patronymic, status = 'retired' AS retired,
            content_removed_at IS NOT NULL AS removed
       FROM experts ORDER BY id`,
  );
  const speakers = await client.query<{ source: string; target: string }>(
    `SELECT source_id AS source, target_id AS target FROM migration_crosswalk
      WHERE source_system = 'bubble' AND source_entity = 'speakers'
        AND target_table = 'experts'`,
  );
  const names = await client.query<AccountName & { id: string }>(
    `SELECT id, surname, first_name AS "firstName", patronymic
       FROM users WHERE surname IS NOT NULL AND first_name IS NOT NULL`,
  );
  const cards = new Set(speakers.rows.map((r) => r.target));
  return {
    experts: experts.rows.map((e) => ({
      ...e,
      accountId: e.accountId === null ? null : account(e.accountId),
    })),
    expertOfSpeaker: new Map(
      speakers.rows.map((r) => [r.source, survivor(r.target)]),
    ),
    draftOf: new Map(
      [...draftOf]
        // The expert of an old speaker is no draft of this import.
        .filter(([, expert]) => !cards.has(expert))
        .map(([user, expert]) => [account(user), survivor(expert)]),
    ),
    accountOf: {
      bubbleUser: bubble.byOldUser,
      webUser: directual.byOldUser,
      address: bubble.byAddress,
    },
    names: new Map(names.rows.map(({ id, ...name }) => [id, name])),
  };
}

/**
 * What the ledger alone knows, in one scan: the file links earlier runs made
 * (a link is deleted when its file goes), the recordings that had a poster, and
 * the experts an import made for an account.
 */
async function readHistory(client: pg.ClientBase): Promise<{
  readonly madeFileLinks: DsState["madeFileLinks"];
  readonly hadPoster: ReadonlySet<string>;
  readonly draftOf: ReadonlyMap<string, string>;
}> {
  const { rows } = await client.query<{
    type: string;
    id: string;
    event: string | null;
    file: string | null;
    account: string | null;
  }>(
    `SELECT event_type AS type, metadata->'pk'->>'id' AS id,
            metadata->'diff'->'event_id'->>'new' AS event,
            metadata->'diff'->'file_id'->>'new' AS file,
            metadata->'diff'->'user_id'->>'new' AS account
       FROM audit_ledger
      WHERE event_type = ANY($1::text[])
        AND CASE WHEN event_type LIKE 'data.event\\_recordings.%'
                 THEN coalesce(metadata->'diff'->'poster_file_id'->>'new',
                               metadata->'diff'->'poster_file_id'->>'old') IS NOT NULL
                 ELSE metadata->>'source' = 'migration' END`,
    [
      [
        ...Object.values(FILE_LINKS).map((t) => `data.${t}.insert`),
        "data.event_recordings.insert",
        "data.event_recordings.update",
        "data.experts.insert",
      ],
    ],
  );
  const by = groupBy(rows, (r) => r.type.split(".")[1]!);
  const links = (table: string) =>
    new Set((by.get(table) ?? []).map((r) => `${r.event} ${r.file}`));
  return {
    madeFileLinks: {
      programmeFiles: links(FILE_LINKS.programmeFiles),
      photos: links(FILE_LINKS.photos),
    },
    hadPoster: new Set((by.get("event_recordings") ?? []).map((r) => r.id)),
    draftOf: new Map(
      (by.get("experts") ?? []).flatMap((r) =>
        r.account === null ? [] : [[r.account, r.id] as const],
      ),
    ),
  };
}
