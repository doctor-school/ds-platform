// #4827 — the rows behind the states of an Academy expert page (031-design,
// «Slices», the golden seed line) that no other golden row shows.
//
// They hang on `golden.experts.published`, who already speaks in both live rooms
// and in the upcoming and the recorded эфир, so the live-room census of the
// calendar stays as it is.

import type { NewEventRecording } from "../../schema/event-recordings.js";
import type { NewEvent } from "../../schema/events.js";
import type {
  NewEventDirection,
  NewEventExpert,
} from "../../schema/taxonomy.js";
import { golden, GOLDEN_GROUP, goldenUuid, SEED_EVENT_KINDS } from "./ids.js";
import { shiftFromNow } from "./now.js";
import type { GoldenExpertRow } from "./programme.js";
import { goldenDirectionId } from "./volume.js";

/** First ordinal of these rows in every group: above the hand-numbered ones. */
const ORDINAL = 100;

/** Newest first. With `pastWithRecording` the expert has 12 past broadcasts. */
const PAST_TITLES = [
  "Антикоагулянты после стентирования: разбор трёх случаев",
  "Сердечная недостаточность с сохранённой фракцией выброса",
  "Как читать суточное мониторирование ЭКГ",
  "Резистентная гипертензия: с чего начать поиск причины",
  "Липидный профиль: цели терапии и их достижение",
  "Фибрилляция предсердий впервые: первые сутки",
  "Кардиомиопатии: что видно на эхокардиографии",
  "Боль в груди на амбулаторном приёме",
  "Кардиореабилитация после инфаркта",
  "Клапанные пороки: когда направлять к хирургу",
  "Синкопе: порядок обследования",
] as const;

/** Inside the first five of the page, so the state needs no paging (EARS-4). */
const WITHOUT_RECORDING = 1;

export interface GoldenExpertPage {
  experts: GoldenExpertRow[];
  events: NewEvent[];
  eventExperts: NewEventExpert[];
  eventDirections: NewEventDirection[];
  eventRecordings: NewEventRecording[];
}

export function buildGoldenExpertPage(
  now: Date,
  created: Date,
): GoldenExpertPage {
  const at = (days: number) => shiftFromNow(now, { days });

  const base = {
    school: "Doctor.School",
    durationMin: 60,
    description:
      "Событие золотого набора для страницы эксперта. Данные детерминированы и привязаны к закреплённому GOLDEN_NOW.",
    origin: "platform",
    participationFormat: "online",
    seatsLeft: null,
    version: 1,
    recordStatus: "active",
  } as const;

  const past = PAST_TITLES.map((title, i): NewEvent => {
    const days = -45 - i * 28;
    const doctors = i % 2 === 0;
    return {
      ...base,
      specialties: ["Кардиология"],
      id: goldenUuid(GOLDEN_GROUP.events, ORDINAL + 1 + i),
      slug: `golden-expert-page-past-${i + 1}`,
      title,
      startsAt: at(days),
      liveAt: at(days),
      state: "ended",
      kindId: doctors ? SEED_EVENT_KINDS.vebinar.id : SEED_EVENT_KINDS.efir.id,
      audience: doctors ? "doctors" : "experts",
      createdAt: at(days - 30),
      updatedAt: at(days + 1),
    };
  });

  const cancelled: NewEvent = {
    ...base,
    specialties: ["Кардиология"],
    id: golden.expertPage.cancelled.id,
    slug: golden.expertPage.cancelled.slug,
    title: "Отменённый эфир эксперта (эталон)",
    startsAt: at(10),
    state: "cancelled",
    cancelledFrom: "published",
    cancellationReason: "speaker",
    cancellationPublicText: "Спикер не сможет выйти в эфир в этот день.",
    kindId: SEED_EVENT_KINDS.vebinar.id,
    audience: "doctors",
    createdAt: created,
    updatedAt: at(-2),
  };

  const events = [cancelled, ...past];
  const link = { status: "active", version: 1 } as const;

  return {
    experts: [
      {
        id: golden.experts.nameOnly.id,
        slug: golden.experts.nameOnly.slug,
        familyName: "Соколовская",
        givenName: "Вера",
        status: "published",
        firstPublishedAt: at(-50),
        version: 1,
        createdAt: created,
        updatedAt: at(-50),
      },
    ],
    events,
    eventExperts: events.map((event, i) => ({
      ...link,
      id: goldenUuid(GOLDEN_GROUP.eventExperts, ORDINAL + i),
      eventId: event.id as string,
      expertId: golden.experts.published.id,
      programRole: i % 3 === 2 ? "moderator" : "speaker",
      role: i % 3 === 2 ? null : "Спикер",
      position: 0,
      createdAt: event.createdAt as Date,
      updatedAt: event.createdAt as Date,
    })),
    eventDirections: events.map((event, i) => ({
      ...link,
      id: goldenUuid(GOLDEN_GROUP.eventDirections, ORDINAL + i),
      eventId: event.id as string,
      directionId: goldenDirectionId("cardiology"),
      createdAt: event.createdAt as Date,
      updatedAt: event.createdAt as Date,
    })),
    eventRecordings: past.flatMap((event, i) =>
      i === WITHOUT_RECORDING
        ? []
        : [
            {
              id: goldenUuid(GOLDEN_GROUP.eventRecordings, ORDINAL + i),
              eventId: event.id as string,
              kind: "edited" as const,
              provider: "rutube" as const,
              embedRef: `golden-expert-page-recording-${i + 1}`,
              durationSec: 2700 + i * 300,
              status: "published" as const,
              firstPublishedAt: shiftFromNow(event.startsAt as Date, {
                days: 5,
              }),
              version: 1,
              createdAt: shiftFromNow(event.startsAt as Date, { days: 1 }),
              updatedAt: shiftFromNow(event.startsAt as Date, { days: 5 }),
            },
          ],
    ),
  };
}
