import {
  CreateOrganisationRequestSchema,
  CreateProjectRequestSchema,
  OrganisationDescriptionSchema,
  OrganisationWebsiteUrlSchema,
  type ProjectStage,
} from "@ds/schemas";
import type pg from "pg";

import {
  bubbleExport,
  parseBubbleDate,
  parseDirectualDate,
} from "../cleansing/source-dates.js";
import {
  caseFold,
  comparisonKey,
  quotesDashes,
  whitespace,
} from "../cleansing/value-rules.js";
import { ImportRefusal } from "../import-run.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";

/** #4612 — the raw layer's part of the old partners and projects. */
export const RAW_PROJECT_TABLES = {
  partners: {
    schema: "bubble",
    table: "partners",
    columns: [
      "unique id",
      "title",
      "description",
      "website",
      "Creation Date",
      "Modified Date",
    ],
  },
  projects: {
    schema: "bubble",
    table: "projects",
    columns: [
      "unique id",
      "title",
      "archive",
      "desc",
      "short_desc",
      "partners",
      "Slug",
      "Creation Date",
      "Modified Date",
    ],
  },
  partnerLinks: {
    schema: "bubble",
    table: "partners_projects",
    columns: [
      "unique id",
      "partner",
      "project",
      "type",
      "Creation Date",
      "Modified Date",
    ],
  },
  partnerTypes: {
    schema: "bubble",
    table: "partnertypes",
    columns: ["unique id", "title"],
  },
  directualProjects: {
    schema: "directual",
    table: "project",
    columns: [
      "id",
      "title",
      "archive",
      "desc",
      "short_desc",
      "partners",
      "@dateChanged",
    ],
  },
  directualPartnerLinks: {
    schema: "directual",
    table: "partners_projects",
    columns: ["id", "partner", "type", "@dateChanged"],
  },
} as const satisfies Record<string, RawTable>;

export type RawProjects = Readonly<
  Record<keyof typeof RAW_PROJECT_TABLES, readonly RawCells[]>
>;

export async function readRawProjects(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawProjects> {
  const t = RAW_PROJECT_TABLES;
  const missing = await missingRawColumns(client, prefix, Object.values(t));
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  return {
    partners: await readRawTable(client, prefix, t.partners),
    projects: await readRawTable(client, prefix, t.projects),
    partnerLinks: await readRawTable(client, prefix, t.partnerLinks),
    partnerTypes: await readRawTable(client, prefix, t.partnerTypes),
    directualProjects: await readRawTable(client, prefix, t.directualProjects),
    directualPartnerLinks: await readRawTable(
      client,
      prefix,
      t.directualPartnerLinks,
    ),
  };
}

/** A source value as DS can hold it, or why it cannot. */
export type OldValue =
  | { readonly value: string }
  | { readonly value: null; readonly reason: "empty" | "too-long" | "not-url" };

interface Dated {
  /** Null: the source has no readable date. */
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}

export interface OldPartner extends SourceRecordKey, Dated {
  readonly entity: "partners";
  readonly title: OldValue;
  /** Two partners with one key are one organisation. */
  readonly titleKey: string;
  readonly description: OldValue;
  readonly website: OldValue;
}

export interface OldProject extends SourceRecordKey, Dated {
  readonly entity: "projects" | "project";
  readonly title: OldValue;
  readonly titleKey: string;
  readonly description: OldValue;
  readonly stage: ProjectStage;
  /** What the page address is made from. */
  readonly slugText: string;
  /** Ids of the partner links, in the order of the source. */
  readonly partnerLinks: readonly string[];
}

/** A row of `partners_projects`: one partner of one event or project. */
export interface OldPartnerLink extends SourceRecordKey, Dated {
  readonly entity: "partners_projects";
  /** Bubble names the partner by its title, Directual by its id. */
  readonly partner: { readonly titleKey: string } | { readonly id: string };
  /** The label of the type. Undefined: the row names a type that does not exist. */
  readonly type: string | undefined;
  /** The row names a project of its own. */
  readonly namesProject: boolean;
}

export interface OldPartnerType extends SourceRecordKey {
  readonly entity: "partnertypes";
  readonly title: string;
}

export interface OldProjects {
  /** The number of raw rows; the sums of the report are held against it. */
  readonly rows: Readonly<Record<keyof RawProjects, number>>;
  readonly partners: readonly OldPartner[];
  /** Bubble's projects and the ones only Directual has. */
  readonly projects: readonly OldProject[];
  /** Directual rows of projects Bubble has: Bubble's row is carried. */
  readonly mirroredProjects: number;
  readonly links: readonly OldPartnerLink[];
  readonly types: readonly OldPartnerType[];
}

const cell = (r: RawCells, column: string) => (r[column] ?? "").trim();

/** Case does not part two titles, and nothing else is folded (lead decision, 2026-12-29). */
export const titleKey = (title: string) =>
  caseFold(whitespace(title).result).result;

/** Titles with one key may name one thing: quotes, dashes, spaces, case and ё/е are folded. For a list, never for a match. */
export const similarTitleKey = (title: string) =>
  comparisonKey(quotesDashes(whitespace(title).result).result).value.replace(
    /["'\s]/g,
    "",
  );

interface Bound {
  safeParse(value: string): { success: boolean };
}
const within = (
  bound: Bound,
  value: string,
  reason: "too-long" | "not-url",
): OldValue =>
  value === ""
    ? { value: null, reason: "empty" }
    : bound.safeParse(value).success
      ? { value }
      : { value: null, reason };

const website = (text: string) =>
  within(
    OrganisationWebsiteUrlSchema,
    text.replace(/^https?:\/\//i, "https://"),
    "not-url",
  );

/** The first filled of the two description columns. */
const projectDescription = (r: RawCells) =>
  within(
    CreateProjectRequestSchema.shape.description,
    cell(r, "desc") || cell(r, "short_desc"),
    "too-long",
  );
const projectTitle = (r: RawCells) =>
  within(
    CreateProjectRequestSchema.shape.title,
    whitespace(cell(r, "title")).result,
    "too-long",
  );

/** Bubble writes «да» / «нет», Directual `true` / `false`. */
const STAGE: ReadonlyMap<string, ProjectStage> = new Map([
  ["", "running"],
  ["нет", "running"],
  ["false", "running"],
  ["да", "completed"],
  ["true", "completed"],
]);

function stages(
  table: string,
  rows: readonly RawCells[],
): (r: RawCells) => ProjectStage {
  const read = (r: RawCells) => STAGE.get(cell(r, "archive").toLowerCase());
  const unknown = rows.filter((r) => read(r) === undefined).length;
  if (unknown > 0)
    throw new ImportRefusal(
      `${unknown} row(s) of ${table} have an unknown archive flag`,
    );
  return (r) => read(r)!;
}

const idList = (text: string) => [
  ...new Set(text.split(/[\s,;|"'[\]]+/).filter((id) => id !== "")),
];

/** The creation instant inside an old id. */
function idInstant(id: string): Date | null {
  const m = /^(\d{13})x/.exec(id);
  return m === null ? null : new Date(Number(m[1]));
}

/** The raw rows → cleansed records. Pure. */
export function buildProjects(raw: RawProjects): OldProjects {
  const bubble = (table: string, rows: readonly RawCells[]) => {
    const zone = bubbleExport(`raw_bubble.${table}`, rows, ImportRefusal);
    return (r: RawCells) => {
      const modifiedAt = parseBubbleDate(cell(r, "Modified Date"), zone);
      return {
        system: "bubble" as const,
        id: cell(r, "unique id"),
        createdAt: parseBubbleDate(cell(r, "Creation Date"), zone),
        updatedAt: modifiedAt,
        modifiedAt,
      };
    };
  };
  const directual = (r: RawCells) => {
    const id = cell(r, "id");
    // `@dateCreated` is the time of the sync, so the id gives the date.
    const createdAt = idInstant(id);
    return {
      system: "directual" as const,
      id,
      createdAt,
      updatedAt: createdAt,
      modifiedAt: parseDirectualDate(cell(r, "@dateChanged")),
    };
  };

  const partnerKey = bubble("partners", raw.partners);
  const partners = raw.partners.map((r): OldPartner => {
    const title = whitespace(cell(r, "title")).result;
    return {
      ...partnerKey(r),
      entity: "partners",
      title: within(
        CreateOrganisationRequestSchema.shape.title,
        title,
        "too-long",
      ),
      titleKey: titleKey(title),
      description: within(
        OrganisationDescriptionSchema,
        cell(r, "description"),
        "too-long",
      ),
      website: website(cell(r, "website")),
    };
  });

  const inBubble = new Set(raw.projects.map((r) => cell(r, "unique id")));
  const onlyDirectual = raw.directualProjects.filter(
    (r) => !inBubble.has(cell(r, "id")),
  );
  const projectKey = bubble("projects", raw.projects);
  const bubbleStage = stages("raw_bubble.projects", raw.projects);
  const directualStage = stages("raw_directual.project", onlyDirectual);
  const text = (r: RawCells) => ({
    title: projectTitle(r),
    titleKey: titleKey(cell(r, "title")),
    description: projectDescription(r),
    partnerLinks: idList(cell(r, "partners")),
  });
  const projects = [
    ...raw.projects.map((r): OldProject => ({
      ...projectKey(r),
      ...text(r),
      entity: "projects",
      stage: bubbleStage(r),
      slugText: `legacy-${cell(r, "Slug") || cell(r, "unique id")}`,
    })),
    ...onlyDirectual.map((r): OldProject => ({
      ...directual(r),
      ...text(r),
      entity: "project",
      stage: directualStage(r),
      slugText: `legacy-${cell(r, "id")}`,
    })),
  ];

  const types = raw.partnerTypes.map((r): OldPartnerType => ({
    system: "bubble",
    entity: "partnertypes",
    id: cell(r, "unique id"),
    // A dictionary row; the register parks its dates.
    modifiedAt: null,
    title: cell(r, "title"),
  }));
  const typeTitle = new Map(types.map((t) => [t.id, t.title]));
  const linkKey = bubble("partners_projects", raw.partnerLinks);
  const links = [
    ...raw.partnerLinks.map((r): OldPartnerLink => ({
      ...linkKey(r),
      entity: "partners_projects",
      partner: { titleKey: titleKey(cell(r, "partner")) },
      type: cell(r, "type"),
      namesProject: cell(r, "project") !== "",
    })),
    ...raw.directualPartnerLinks.map((r): OldPartnerLink => {
      const type = cell(r, "type");
      return {
        ...directual(r),
        entity: "partners_projects",
        partner: { id: cell(r, "partner") },
        type: type === "" ? "" : typeTitle.get(type),
        namesProject: false,
      };
    }),
  ];
  for (const records of [partners, projects, links, types])
    assertDistinctIds(records);
  const count = (rows: readonly RawCells[]) => rows.length;
  return {
    rows: {
      partners: count(raw.partners),
      projects: count(raw.projects),
      partnerLinks: count(raw.partnerLinks),
      partnerTypes: count(raw.partnerTypes),
      directualProjects: count(raw.directualProjects),
      directualPartnerLinks: count(raw.directualPartnerLinks),
    },
    partners,
    projects,
    mirroredProjects: raw.directualProjects.filter((r) =>
      inBubble.has(cell(r, "id")),
    ).length,
    links,
    types,
  };
}
