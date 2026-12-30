import { CreateEventExpertRequestSchema } from "@ds/schemas";

import { comparisonKey, whitespace } from "../cleansing/value-rules.js";

/** The roles of a person of an old event, read from the labels of the cell. */
export interface OldRoles {
  readonly programRole: "speaker" | "moderator";
  /** The labels that say more than speaker or moderator; the per-event caption. */
  readonly caption: string | null;
  readonly captionTooLong: boolean;
  /** «Научный руководитель проекта»: the curator of the project. */
  readonly leadsProject: boolean;
  /** That label or «Куратор школы»: a curator of the project of the event. */
  readonly curates: boolean;
  /** A label no rule knows: a speaker, with the label for a caption. */
  readonly unknown: boolean;
}

const key = (label: string) => comparisonKey(label).value;
const PLAIN = {
  speaker: new Set(["спикер", "speaker"]),
  moderator: new Set(["модератор", "moderator"]),
};
const LEAD = /руководител|project lead/;
const SCHOOL_CURATOR = /куратор|curator/;
const CHAIR = /председател|модератор|chair|moderator/;
const OTHER_SPEAKER = /спикер|преподавател|резидент|speaker|teacher|resident/;

/** The comma list of `event_people.role`; an empty one is a speaker (register). */
export function oldRoles(text: string): OldRoles {
  const labels = text
    .split(",")
    .map((l) => whitespace(l).result)
    .filter((l) => l !== "");
  const keys = labels.map(key);
  const own = labels.filter(
    (_, i) => !PLAIN.speaker.has(keys[i]!) && !PLAIN.moderator.has(keys[i]!),
  );
  const caption = [...new Set(own)].join(", ");
  const fits =
    CreateEventExpertRequestSchema.shape.role.safeParse(caption).success;
  const leadsProject = keys.some((k) => LEAD.test(k));
  return {
    programRole: keys.some((k) => CHAIR.test(k)) ? "moderator" : "speaker",
    caption: caption === "" || !fits ? null : caption,
    captionTooLong: !fits,
    leadsProject,
    curates: leadsProject || keys.some((k) => SCHOOL_CURATOR.test(k)),
    unknown: keys.some(
      (k) =>
        ![LEAD, SCHOOL_CURATOR, CHAIR, OTHER_SPEAKER].some((r) => r.test(k)),
    ),
  };
}
