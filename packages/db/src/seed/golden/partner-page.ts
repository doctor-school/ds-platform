// #5006 — the rows behind the states of an Academy partner page (032-design,
// «Slices», the golden seed line) that no volume partner shows.
//
// Events come from the rows the seed already has, so no calendar census moves:
// the full partner takes both live rooms and the broadcasts of the expert page,
// the others take volume events that no volume partner is linked to (odd
// ordinals: `buildEventPartners` links the even ones). Those are named by their
// place in the season grid, the same event at every pin.

import type { NewEvent } from "../../schema/events.js";
import {
  type NewEventOrganisation,
  type NewOrganisation,
  type NewOrganisationRoleAssignment,
  type NewProject,
  type NewProjectExpert,
  type NewProjectOrganisation,
  SEED_ORGANISATION_ROLES,
} from "../../schema/taxonomy.js";
import { golden, GOLDEN_GROUP, goldenUuid } from "./ids.js";
import { shiftFromNow } from "./now.js";
import { partnerLogoKey } from "./programme.js";
import { goldenVolumeExpertId } from "./volume.js";

/** First ordinal of these rows in every group: above the hand-numbered ones. */
const ORDINAL = 100;

/** The volume partner: 20 projects and 18 past events, two «Показать ещё» each. */
const VOLUME_PAST_EVENTS = 18;
const FULL_PROJECTS = 14;

/** The experts of these projects: volume experts 8 to 32. */
const FIRST_EXPERT = 7;
const EXPERTS = 25;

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
  [
    "Школа респираторной медицины",
    "Астма, ХОБЛ и ингаляционная терапия: техника, приверженность, контроль.",
    "completed",
  ],
  [
    "Сон и неврология",
    "Проект о нарушениях сна в практике невролога и терапевта.",
    "completed",
  ],
  [
    "Боль: междисциплинарный взгляд",
    "Хроническая боль глазами невролога, ревматолога и психотерапевта.",
    "completed",
  ],
  [
    "Вакцинация взрослых",
    "Календарь, группы риска и разговор с пациентом, который сомневается.",
    "completed",
  ],
  [
    "Лаборатория клинициста",
    "Как читать анализы: ошибки преаналитики, пороги, динамика.",
    "completed",
  ],
  [
    "Ревматология для терапевта",
    "Суставной синдром на первичном приёме и сроки направления к ревматологу.",
    "completed",
  ],
  [
    "Дерматоскопия: практикум",
    "Разбор снимков с обсуждением тактики по каждому случаю.",
    "completed",
  ],
  [
    "Эндоскопия без секретов",
    "Подготовка, показания и заключения эндоскопических исследований.",
    "completed",
  ],
  [
    "Педиатр и подросток",
    "Наблюдение подростка при переходе во взрослую сеть.",
    "completed",
  ],
  [
    "Клинические исследования: как это устроено",
    "Проект для врачей-исследователей: протокол, согласие, данные.",
    "completed",
  ],
  [
    "Телемедицина в практике",
    "Что можно решить дистанционно, а когда нужен очный осмотр.",
    "completed",
  ],
  [
    "Паллиативная помощь: команда",
    "Работа врача, медсестры и психолога с тяжёлым пациентом и его семьёй.",
    "completed",
  ],
];

const LONG_NAME =
  "Межобластная ассоциация специалистов по восстановительному лечению, медицинской реабилитации и профилактике заболеваний опорно-двигательного аппарата и суставов";

const DESCRIPTION =
  "Проводит совместные образовательные проекты для врачей и экспертов: клинические разборы, циклы встреч и практикумы.";

export interface GoldenPartnerPage {
  partners: NewOrganisation[];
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
    Partial<NewOrganisation> & {
      title: string;
      roles: readonly { id: string }[];
    }
  > = {
    full: {
      title: "Клиника «Северный мост»",
      roles: [roles.investor, roles.clinicalBase],
      description: DESCRIPTION,
      logoRef: partnerLogoKey(ORDINAL),
      websiteUrl: "https://severny-most.example",
    },
    volume: {
      title: "Фонд «Медицинская перспектива»",
      roles: [roles.investor],
      description: DESCRIPTION,
      logoRef: partnerLogoKey(ORDINAL + 1),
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
      logoRef: partnerLogoKey(ORDINAL + 4),
      publicLogoVisible: false,
    },
    eventsOnly: {
      title: "Компания «Верба Мед»",
      roles: [roles.investor],
      description: DESCRIPTION,
      logoRef: partnerLogoKey(ORDINAL + 5),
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
  const expertOf = (i: number) =>
    goldenVolumeExpertId(FIRST_EXPERT + (i % EXPERTS));

  // Each project is the volume partner's; the full partner is the second one on
  // the first 14, and each of the next five names one more state.
  const SECOND: Partial<Record<number, Key>> = {
    14: "noLogo",
    15: "logoHidden",
    16: "longName",
    17: "nameHidden",
    18: "catalogueHidden",
  };
  const projectLinks = PROJECTS.flatMap((_, i) => {
    const second = i < FULL_PROJECTS ? "full" : SECOND[i];
    // The project card names the first partner only: here a hidden one (EARS-33).
    const hiddenFirst = second === "catalogueHidden";
    return [
      { i, key: "volume" as Key, primary: !hiddenFirst },
      ...(second ? [{ i, key: second, primary: hiddenFirst }] : []),
    ];
  });

  const volumeEvent = (index: number) => sources.volumeEvents[index]!;
  const eventLinks: { event: NewEvent["id"]; key: Key }[] = [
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
        expertId: expertOf(role === "curator" ? i : i + 13),
        role,
        updatedAt: created,
      })),
    ),
    projectPartners: projectLinks.map(({ i, key, primary }, k) => ({
      ...partnerLink(key, primary),
      id: goldenUuid(GOLDEN_GROUP.projectPartners, ORDINAL + k),
      projectId: projectId(i),
    })),
    eventPartners: eventLinks.map(({ event, key }, k) => ({
      ...partnerLink(key, true),
      id: goldenUuid(GOLDEN_GROUP.eventPartners, ORDINAL + k),
      eventId: event as string,
    })),
  };
}
