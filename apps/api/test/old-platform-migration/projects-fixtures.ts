import {
  buildProjects,
  type RawProjects,
} from "../../src/old-platform-migration/projects/project-records.js";
import type {
  DsState,
  OrganisationState,
  ProjectState,
  ProjectLinkState,
} from "../../src/old-platform-migration/projects/projects-plan.js";

/** #4612 — synthetic builders of the projects import specs; every value is made up. */

/** The export of the fixtures renders zone +07; an id holds the creation instant. */
export const CREATED = "Mar 28, 2023 3:47 pm";
export const CREATED_AT = new Date("2023-03-28T08:47:00Z");
export const CHANGED = "Apr 2, 2023 1:00 am";
export const CHANGED_AT = new Date("2023-04-01T18:00:00Z");
export const LATER = "May 1, 2024 12:30 pm";
export const LATER_AT = new Date("2024-05-01T05:30:00Z");
export const id = (name: string) => `${CREATED_AT.getTime()}x${name}`;

const dates = { "Creation Date": CREATED, "Modified Date": CHANGED };
type Cells = Record<string, string>;

export const partner = (name: string, title: string, over: Cells = {}) => ({
  "unique id": id(name),
  title,
  ...dates,
  ...over,
});
export const project = (name: string, title: string, over: Cells = {}) => ({
  "unique id": id(name),
  title,
  archive: "нет",
  Slug: name,
  ...dates,
  ...over,
});
export const partnerLink = (
  name: string,
  partnerTitle: string,
  type = "",
  over: Cells = {},
) => ({
  "unique id": id(name),
  partner: partnerTitle,
  type,
  ...dates,
  ...over,
});
export const directualProject = (
  name: string,
  title: string,
  over: Cells = {},
) => ({
  id: id(name),
  title,
  archive: "false",
  "@dateChanged": "Wed Jun 07 10:00:00 UTC 2023",
  ...over,
});
export const TYPES = [
  "Стратегический партнер",
  "Генеральный партнер",
  "Партнер мероприятия",
  "Партнер отдельной передачи",
  "Партнер проекта",
  "не подтвержен",
].map((title, i) => ({ "unique id": id(`type${i}`), title }));

export const rawProjects = (over: Partial<RawProjects> = {}): RawProjects => ({
  partners: [],
  projects: [],
  partnerLinks: [],
  partnerTypes: TYPES,
  directualProjects: [],
  directualPartnerLinks: [],
  ...over,
});
export const old = (over: Partial<RawProjects> = {}) =>
  buildProjects(rawProjects(over));

export const LEVELS = [
  { id: "l-strategic", slug: "strategic", title: "Стратегический партнёр" },
  { id: "l-general", slug: "general", title: "Генеральный партнёр" },
  { id: "l-event", slug: "event", title: "Партнёр мероприятия" },
  { id: "l-single", slug: "single-broadcast", title: "Партнёр трансляции" },
];

const ours = { made: true, edited: new Set<string>(), version: 1 };
export const organisation = (
  key: string,
  title: string,
  over: Partial<OrganisationState> = {},
): OrganisationState => ({
  ...ours,
  id: key,
  title,
  description: null,
  websiteUrl: null,
  status: "draft",
  createdAt: CREATED_AT,
  investor: true,
  ...over,
});
export const dsProject = (
  key: string,
  title: string,
  over: Partial<ProjectState> = {},
): ProjectState => ({
  ...ours,
  id: key,
  title,
  description: null,
  stage: "running",
  status: "draft",
  ...over,
});
export const dsLink = (
  key: string,
  projectId: string,
  organisationId: string,
  over: Partial<ProjectLinkState> = {},
): ProjectLinkState => ({
  ...ours,
  id: key,
  projectId,
  organisationId,
  partnershipLevelId: null,
  note: null,
  status: "active",
  ...over,
});

/** A crosswalk row of an earlier run, by the entity and the name of its source record. */
export const held = (
  rows: Record<string, string>,
  modifiedAt: Date = CHANGED_AT,
) =>
  new Map(
    Object.entries(rows).map(([key, targetId]) => {
      const [system, entity, name] = key.split(":") as [string, string, string];
      return [`${system}:${entity}:${id(name)}`, { targetId, modifiedAt }];
    }),
  );
export const ds = (over: Partial<DsState> = {}): DsState => ({
  organisations: [],
  projects: [],
  links: [],
  levels: LEVELS,
  carried: {
    organisations: new Map(),
    projects: new Map(),
    links: new Map(),
    levels: new Map(),
  },
  ...over,
});
