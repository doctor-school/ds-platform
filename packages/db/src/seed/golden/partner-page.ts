// #5006 — the rows behind the states of an Academy partner page (032-design,
// «Slices», the golden seed line) that no volume partner shows.
//
// Events come from the rows the seed already has, so no calendar census moves:
// the full partner takes both live rooms and the broadcasts of the expert page,
// the others take volume events that no volume partner is linked to (odd
// ordinals: `buildEventPartners` links the even ones). Those are named by their
// place in the season grid, the same event at every pin.
//
// Projects likewise: the twelve volume projects take two of these partners as
// further, never primary, ones, so their cards stay as they were; only the
// eight that carry the other partners are new.

import type { NewEvent } from "../../schema/events.js";
import {
  type NewEventOrganisation,
  type NewOrganisationRoleAssignment,
  type NewProject,
  type NewProjectExpert,
  type NewProjectOrganisation,
  SEED_ORGANISATION_ROLES,
} from "../../schema/taxonomy.js";
import { VOLUME_PROJECTS } from "./content.js";
import { golden, GOLDEN_GROUP, goldenUuid } from "./ids.js";
import { shiftFromNow } from "./now.js";
import { partnerLogoKey, type GoldenPartnerRow } from "./programme.js";
import {
  GOLDEN_VOLUME_ORDINAL_BASE,
  goldenPartnerId,
  goldenVolumeExpertId,
} from "./volume.js";

/** First ordinal of these rows in every group: above the hand-numbered ones. */
const ORDINAL = 100;

/** The volume partner: 20 projects and 18 past events, two «Показать ещё» each. */
const VOLUME_PAST_EVENTS = 18;
/** The full partner: the new projects and six volume ones, 14 in all. */
const FULL_VOLUME_PROJECTS = 6;

/** The experts of the new projects: volume experts 8 to 23. */
const FIRST_EXPERT = 7;

type Stage = "running" | "soon" | "completed";
const PROJECTS: readonly (readonly [
  title: string,
  description: string,
  stage?: Stage,
])[] = [
  [
    "Инсульт: первые часы",
    "Разборы маршрута пациента с острым нарушением мозгового кровообращения: от вызова скорой до решения о реперфузии.",
  ],
  [
    "Диабет и сердце",
    "Совместный проект эндокринологов и кардиологов о ведении пациента с двумя диагнозами.",
  ],
  [
    "Клуб функциональной диагностики",
    "Встречи врачей, которые читают ЭКГ, спирометрию и суточное мониторирование каждый день.",
  ],
  [
    "Антибиотики по показаниям",
    "Проект о том, как выбирать антибактериальную терапию и когда от неё отказаться.",
  ],
  [
    "Реабилитация после операции",
    "Программы восстановления после больших операций: что назначить, как оценить результат.",
  ],
  [
    "Онконастороженность на приёме",
    "Симптомы, которые нельзя пропустить, и порядок направления на обследование.",
  ],
  [
    "Женское здоровье 40+",
    "Менопауза, остеопороз и сердечно-сосудистый риск в одном цикле встреч.",
    "soon",
  ],
  [
    "Почка под наблюдением",
    "Как не потерять пациента с хронической болезнью почек между терапевтом и нефрологом.",
    "completed",
  ],
];

const LONG_NAME =
  "Межобластная ассоциация специалистов по восстановительному лечению, медицинской реабилитации и профилактике заболеваний опорно-двигательного аппарата и суставов";

const DESCRIPTION =
  "Проводит совместные образовательные проекты для врачей и экспертов: клинические разборы, циклы встреч и практикумы.";

export interface GoldenPartnerPage {
  partners: GoldenPartnerRow[];
  roleAssignments: NewOrganisationRoleAssignment[];
  projects: NewProject[];
  projectExperts: NewProjectExpert[];
  projectPartners: NewProjectOrganisation[];
  eventPartners: NewEventOrganisation[];
}

export function buildGoldenPartnerPage(
  now: Date,
  created: Date,
  sources: {
    expertPageEvents: readonly NewEvent[];
    volumeEvents: readonly NewEvent[];
  },
): GoldenPartnerPage {
  const at = (days: number) => shiftFromNow(now, { days });
  const own = golden.partnerPage;
  const roles = SEED_ORGANISATION_ROLES;

  type Key = keyof typeof own;
  const specs: Record<
    Key,
    Partial<GoldenPartnerRow> & {
      title: string;
      roles: readonly { id: string }[];
    }
  > = {
    full: {
      title: "Клиника «Северный мост»",
      roles: [roles.investor, roles.clinicalBase],
      description: DESCRIPTION,
      logoKey: partnerLogoKey(ORDINAL),
      websiteUrl: "https://severny-most.example",
    },
    volume: {
      title: "Фонд «Медицинская перспектива»",
      roles: [roles.investor],
      description: DESCRIPTION,
      logoKey: partnerLogoKey(ORDINAL + 1),
    },
    nameOnly: {
      title: "Общество клинической практики",
      roles: [roles.professionalAssociation],
    },
    noLogo: {
      title: "Учебный центр «Интервал»",
      roles: [roles.educationalLicensee],
      description: DESCRIPTION,
    },
    logoHidden: {
      title: "Медицинский центр «Ладога»",
      roles: [roles.clinicalBase],
      description: DESCRIPTION,
      logoKey: partnerLogoKey(ORDINAL + 4),
      publicLogoVisible: false,
    },
    eventsOnly: {
      title: "Компания «Верба Мед»",
      roles: [roles.investor],
      description: DESCRIPTION,
      logoKey: partnerLogoKey(ORDINAL + 5),
    },
    longName: { title: LONG_NAME, roles: [roles.professionalAssociation] },
    nameHidden: {
      title: "Партнёр со скрытым названием (эталон)",
      roles: [roles.investor],
      publicNameVisible: false,
    },
    catalogueHidden: {
      title: "Партнёр вне каталога (эталон)",
      roles: [roles.investor],
      description: DESCRIPTION,
      catalogueHidden: true,
    },
  };
  const keys = Object.keys(own) as Key[];

  const link = { status: "active", version: 1, createdAt: created } as const;
  /** The role of a link is one the organisation holds (030 EARS-4). */
  const partnerLink = (key: Key, isPrimary: boolean) => ({
    ...link,
    organisationId: own[key].id,
    roleId: specs[key].roles[0]!.id,
    isPrimary,
    updatedAt: created,
  });

  const projectId = (i: number) =>
    goldenUuid(GOLDEN_GROUP.projects, ORDINAL + i);
  const volumeProjectId = (i: number) =>
    goldenUuid(GOLDEN_GROUP.projects, GOLDEN_VOLUME_ORDINAL_BASE + i);

  // Five of the new projects name one more state each.
  const THIRD: readonly (Key | undefined)[] = [
    "noLogo",
    "logoHidden",
    "longName",
    "nameHidden",
    "catalogueHidden",
  ];
  const projectLinks: { project: string; key: Key; primary: boolean }[] = [
    ...PROJECTS.flatMap((_, i) => {
      const project = projectId(i);
      const third = THIRD[i];
      // The project card names the first partner only: here a hidden one (EARS-33).
      const hiddenFirst = third === "catalogueHidden";
      return [
        { project, key: "volume" as Key, primary: !hiddenFirst },
        { project, key: "full" as Key, primary: false },
        ...(third ? [{ project, key: third, primary: hiddenFirst }] : []),
      ];
    }),
    ...VOLUME_PROJECTS.flatMap((_, i) => {
      const project = volumeProjectId(i);
      return [
        { project, key: "volume" as Key, primary: false },
        ...(i < FULL_VOLUME_PROJECTS
          ? [{ project, key: "full" as Key, primary: false }]
          : []),
      ];
    }),
  ];

  const volumeEvent = (index: number) => sources.volumeEvents[index]!;
  const eventLinks: { event: NewEvent["id"]; key: Key; joins?: true }[] = [
    ...[
      golden.events.live.id,
      golden.events.academyLive.id,
      golden.events.upcoming.id,
      golden.events.doctorCongress.id,
      golden.events.pastWithRecording.id,
      ...sources.expertPageEvents.map((event) => event.id),
    ].map((event) => ({ event, key: "full" as Key })),
    // Steps of 18 keep the ordinal odd and alternate the two audiences.
    ...Array.from({ length: VOLUME_PAST_EVENTS }, (_, i) => ({
      event: volumeEvent(21 + i * 18).id,
      key: "volume" as Key,
    })),
    ...[33, 35, 53].map((i) => ({
      event: volumeEvent(i).id,
      key: "eventsOnly" as Key,
    })),
    { event: volumeEvent(37).id, key: "catalogueHidden" },
    { event: volumeEvent(41).id, key: "nameHidden" },
    // #4310 — every state of a tile of the «Партнёры» block on one event page,
    // beside the full partner, which stays the first.
    ...(
      [
        "eventsOnly",
        "noLogo",
        "logoHidden",
        "longName",
        "catalogueHidden",
      ] as const
    ).map((key) => ({
      event: golden.events.doctorCongress.id,
      key,
      joins: true as const,
    })),
  ];

  return {
    partners: keys.map((key, i) => {
      const { roles: _, ...fields } = specs[key];
      return {
        ...fields,
        id: own[key].id,
        slug: own[key].slug,
        status: "published",
        firstPublishedAt: at(-60 + i),
        version: 1,
        createdAt: created,
        updatedAt: at(-60 + i),
      };
    }),
    roleAssignments: keys.flatMap((key) =>
      specs[key].roles.map((role) => ({
        organisationId: own[key].id,
        roleId: role.id,
      })),
    ),
    projects: PROJECTS.map(([title, description, stage = "running"], i) => ({
      id: projectId(i),
      slug: `golden-partner-page-project-${i + 1}`,
      legacyKind: i % 4 === 3 ? "media" : "school",
      defaultAudience: i % 4 === 3 ? "experts" : "doctors",
      stage,
      ...(stage === "soon" ? { stageNote: "Собираем программу" } : {}),
      title,
      description,
      // The home block keeps the volume projects.
      showOnHome: false,
      status: "published",
      firstPublishedAt: at(-59 + i),
      version: 1,
      createdAt: created,
      updatedAt: at(-59 + i),
    })),
    projectExperts: PROJECTS.flatMap((_, i) =>
      (["curator", "member"] as const).map((role, k) => ({
        ...link,
        id: goldenUuid(GOLDEN_GROUP.projectExperts, ORDINAL + i * 2 + k),
        projectId: projectId(i),
        expertId: goldenVolumeExpertId(
          FIRST_EXPERT + (role === "curator" ? i : PROJECTS.length + i),
        ),
        role,
        updatedAt: created,
      })),
    ),
    projectPartners: projectLinks.map(({ project, key, primary }, k) => ({
      ...partnerLink(key, primary),
      id: goldenUuid(GOLDEN_GROUP.projectPartners, ORDINAL + k),
      projectId: project,
    })),
    eventPartners: eventLinks
      .map(({ event, key, joins }, k) => ({
        ...partnerLink(key, !joins),
        id: goldenUuid(GOLDEN_GROUP.eventPartners, ORDINAL + k),
        eventId: event as string,
      }))
      .concat(
        // Two volume partners beside them, for more than one logo in a row.
        [0, 1].map((slot, i) => ({
          ...link,
          id: goldenUuid(
            GOLDEN_GROUP.eventPartners,
            ORDINAL + eventLinks.length + i,
          ),
          eventId: golden.events.doctorCongress.id,
          organisationId: goldenPartnerId(slot),
          roleId: roles.investor.id,
          isPrimary: false,
          updatedAt: created,
        })),
      ),
  };
}
