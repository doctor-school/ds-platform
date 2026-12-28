// ADR-0016 design §2.18 (#4610) — the programme of one event: the upcoming volume
// congress. One day, two sections, four talks; people are the event's own experts and
// one speaker the old platform names whom no expert was found for.

import type {
  NewEventProgrammeFile,
  NewProgrammeDay,
  NewProgrammeSection,
  NewProgrammeSectionModerator,
  NewProgrammeTalk,
  NewProgrammeTalkSpeaker,
} from "../../schema/event-programme.js";
import { FIRST_PROGRAMME_FILE_POSITION } from "../../schema/event-programme.js";
import type { NewEventExpert } from "../../schema/taxonomy.js";
import { GOLDEN_VOLUME_CONGRESSES } from "./congress-volume.js";
import { GOLDEN_GROUP, goldenUuid } from "./ids.js";
import { goldenDateOnly } from "./now.js";
import {
  type GoldenEventRow,
  ordinalFromEventProgrammeKey,
} from "./programme.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";

const MS_MINUTE = 60_000;

/** `expert` is an index into the event's experts, taken round; `source` an unmatched person. */
type Person = { expert: number } | { source: { id: string; name: string } };

const SECTIONS: readonly {
  title: string;
  hall: string;
  /** Minutes from the event's start. */
  from: number;
  moderators: readonly Person[];
  talks: readonly {
    topic: string;
    from: number;
    minutes: number | null;
    speakers: readonly Person[];
  }[];
}[] = [
  {
    title: "Сердечная недостаточность: от поликлиники до стационара",
    hall: "Большой зал",
    from: 0,
    moderators: [{ expert: 0 }],
    talks: [
      {
        topic:
          "Ранняя диагностика сердечной недостаточности на амбулаторном приёме",
        from: 0,
        minutes: 20,
        speakers: [{ expert: 0 }, { expert: 1 }],
      },
      {
        topic: "Железодефицит при сердечной недостаточности: кого обследовать",
        from: 20,
        minutes: 20,
        speakers: [
          {
            source: {
              id: "1700000000000x100000000000000001",
              name: "Соловьёва Марина Аркадьевна",
            },
          },
          { expert: 1 },
        ],
      },
    ],
  },
  {
    title: "Разбор клинических случаев",
    hall: "Малый зал",
    from: 45,
    moderators: [{ expert: 1 }],
    talks: [
      {
        topic: "Фибрилляция предсердий у пациента старше 80 лет",
        from: 45,
        minutes: 15,
        speakers: [{ expert: 0 }],
      },
      {
        topic: "Дискуссия и вопросы",
        from: 60,
        minutes: null,
        speakers: [],
      },
    ],
  },
];

export interface GoldenEventProgramme {
  programmeDays: NewProgrammeDay[];
  programmeSections: NewProgrammeSection[];
  programmeTalks: NewProgrammeTalk[];
  programmeSectionModerators: NewProgrammeSectionModerator[];
  programmeTalkSpeakers: NewProgrammeTalkSpeaker[];
}

export function buildGoldenEventProgramme(
  events: readonly GoldenEventRow[],
  eventExperts: readonly NewEventExpert[],
): GoldenEventProgramme {
  const event = events.find(
    (row) => row.id === GOLDEN_VOLUME_CONGRESSES.upcoming.id,
  )!;
  const startMs = event.startsAt.getTime();
  const at = (minutes: number) => new Date(startMs + minutes * MS_MINUTE);
  const stamps = { createdAt: event.createdAt!, updatedAt: event.createdAt! };
  const experts = [
    ...new Set(
      eventExperts
        .filter((link) => link.eventId === event.id)
        .sort((a, b) => a.position - b.position)
        .map((link) => link.expertId),
    ),
  ];
  const id = (group: number, ordinal: number) =>
    goldenUuid(group, GOLDEN_VOLUME_ORDINAL_BASE + ordinal);
  const reference = (person: Person) =>
    "expert" in person
      ? { expertId: experts[person.expert % experts.length]! }
      : {
          sourceSystem: "bubble" as const,
          sourceEntity: "users",
          sourceId: person.source.id,
          sourceName: person.source.name,
        };

  const day: NewProgrammeDay = {
    id: id(GOLDEN_GROUP.programmeDays, 0),
    eventId: event.id!,
    date: goldenDateOnly(event.startsAt),
    position: 0,
    ...stamps,
  };
  const rows: GoldenEventProgramme = {
    programmeDays: [day],
    programmeSections: [],
    programmeTalks: [],
    programmeSectionModerators: [],
    programmeTalkSpeakers: [],
  };
  SECTIONS.forEach((section, s) => {
    const sectionId = id(GOLDEN_GROUP.programmeSections, s);
    rows.programmeSections.push({
      id: sectionId,
      dayId: day.id!,
      startsAt: at(section.from),
      title: section.title,
      hall: section.hall,
      position: s,
      ...stamps,
    });
    section.moderators.forEach((person, position) => {
      rows.programmeSectionModerators.push({
        id: id(
          GOLDEN_GROUP.programmeSectionModerators,
          rows.programmeSectionModerators.length,
        ),
        sectionId,
        ...reference(person),
        position,
        ...stamps,
      });
    });
    section.talks.forEach((talk, position) => {
      const talkId = id(
        GOLDEN_GROUP.programmeTalks,
        rows.programmeTalks.length,
      );
      rows.programmeTalks.push({
        id: talkId,
        sectionId,
        startsAt: at(talk.from),
        endsAt: talk.minutes === null ? null : at(talk.from + talk.minutes),
        topic: talk.topic,
        position,
        ...stamps,
      });
      talk.speakers.forEach((person, speakerPosition) => {
        rows.programmeTalkSpeakers.push({
          id: id(
            GOLDEN_GROUP.programmeTalkSpeakers,
            rows.programmeTalkSpeakers.length,
          ),
          talkId,
          ...reference(person),
          position: speakerPosition,
          ...stamps,
        });
      });
    });
  });
  return rows;
}

/** The link of every event to its programme file; `fileKey` becomes `file_id` (`plan.ts`). */
export type GoldenEventProgrammeFileRow = Omit<
  NewEventProgrammeFile,
  "fileId"
> & { fileKey: string };

export function goldenEventProgrammeFiles(
  events: readonly GoldenEventRow[],
): GoldenEventProgrammeFileRow[] {
  return events.flatMap(({ id, programPdfKey: fileKey, createdAt }) =>
    fileKey
      ? {
          id: goldenUuid(
            GOLDEN_GROUP.eventProgrammeFiles,
            ordinalFromEventProgrammeKey(fileKey)!,
          ),
          eventId: id!,
          fileKey,
          position: FIRST_PROGRAMME_FILE_POSITION,
          createdAt,
        }
      : [],
  );
}
