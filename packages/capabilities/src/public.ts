import { z } from "zod";

import { capabilityFiles, topicSections } from "./content";
import issueStates from "./issue-states.json" with { type: "json" };
import {
  DOCTOR_SITE,
  type DoctorSite,
  type Place,
  doctorSiteNote,
  fillPlaces,
  placesFor,
} from "./places";
import {
  type CapabilityRecord,
  type CapabilitySection,
  readCapabilities,
} from "./schema";

/** The five states of 051 EARS-4, in the order of the «Статус» filter. */
export const SHOWN_STATES = [
  { id: "works", label: "Работает" },
  { id: "limit", label: "Нельзя" },
  { id: "in_work", label: "В работе" },
  { id: "planned", label: "В планах" },
  { id: "absent", label: "Пока нет" },
] as const;
export type ShownState = (typeof SHOWN_STATES)[number]["id"];

/** A record as the browser may see it: no `source` (051 EARS-3). */
export interface PublicCapability {
  id: string;
  topic: string;
  topicTitle: string;
  places: Place[];
  question: string;
  state: ShownState;
  /** The Issue of the record is closed: the answer is to be checked. */
  outOfDate: boolean;
  answer: string;
  steps?: string[];
  warning?: string;
  words: string[];
  related: string[];
  help?: string;
}

export interface PublicCapabilities {
  /** In the declared order of topics. */
  records: PublicCapability[];
  sections: readonly CapabilitySection[];
  places: Place[];
  /** `null` once the doctor site is served at the main address. */
  doctorSiteNote: string | null;
  /** The states of the Issues were not read: every planned record is «В планах». */
  statesUnknown: boolean;
}

const snapshotSchema = z.record(
  z.string().regex(/^[1-9]\d*$/),
  z.enum(["in_work", "open", "closed"]),
);
type Snapshot = z.infer<typeof snapshotSchema>;

/**
 * All or nothing (051 EARS-12): a snapshot that lacks an Issue a record names was
 * not read in full, and a missing «closed» would pass for a plan.
 */
function readSnapshot(
  raw: unknown,
  records: readonly CapabilityRecord[],
): Snapshot | null {
  const parsed = snapshotSchema.safeParse(raw);
  if (!parsed.success || !Object.keys(parsed.data).length) return null;
  const complete = records.every(
    ({ source }) =>
      source.issue === undefined || String(source.issue) in parsed.data,
  );
  return complete ? parsed.data : null;
}

function shownState(
  record: CapabilityRecord,
  snapshot: Snapshot | null,
): Pick<PublicCapability, "state" | "outOfDate"> {
  if (record.state !== "missing")
    return { state: record.state, outOfDate: false };
  if (record.source.issue === undefined)
    return { state: "absent", outOfDate: false };
  const issue = snapshot?.[String(record.source.issue)];
  return {
    state: issue === "in_work" ? "in_work" : "planned",
    outOfDate: issue === "closed",
  };
}

export function projectCapabilities(input: {
  records: readonly CapabilityRecord[];
  sections: readonly CapabilitySection[];
  snapshot: unknown;
  doctorSite: DoctorSite;
}): PublicCapabilities {
  const { records, sections, doctorSite } = input;
  const snapshot = readSnapshot(input.snapshot, records);
  const fill = (text: string) => fillPlaces(text, doctorSite);
  const places = placesFor(doctorSite);
  const topicTitles = new Map(
    sections.flatMap((s) => s.topics.map((t) => [t.id, t.title] as const)),
  );
  return {
    // Field by field, so that a new stored field stays inside until it is named here.
    records: records.map((record) => ({
      id: record.id,
      topic: record.topic,
      topicTitle: topicTitles.get(record.topic) ?? "",
      places: places.filter((place) => record.place.includes(place.id)),
      question: fill(record.question),
      ...shownState(record, snapshot),
      answer: fill(record.answer),
      ...(record.steps ? { steps: record.steps.map(fill) } : {}),
      ...(record.warning ? { warning: fill(record.warning) } : {}),
      words: record.words.map(fill),
      related: record.related,
      ...(record.help ? { help: record.help } : {}),
    })),
    sections,
    places,
    doctorSiteNote: doctorSiteNote(doctorSite),
    statesUnknown: snapshot === null,
  };
}

/** What the admin page shows. Server side only: the caller holds the sources. */
export function publicCapabilities(): PublicCapabilities {
  return projectCapabilities({
    records: readCapabilities(capabilityFiles, topicSections),
    sections: topicSections,
    snapshot: issueStates,
    doctorSite: DOCTOR_SITE,
  });
}
