// #5007 — the volume of the Academy partners catalogue (032 EARS-21, EARS-22):
// with the volume partners and the states of `partner-page.ts` it holds 62
// organisations, so the list has two «Показать ещё» and every role has matches.
// All names are invented. None is linked to a project or an event: those rows
// belong to the two files above, and a card without numbers is the common one.

import type { NewOrganisationRoleAssignment } from "../../schema/taxonomy.js";
import { SEED_ORGANISATION_ROLES } from "../../schema/taxonomy.js";
import { GOLDEN_GROUP, goldenUuid } from "./ids.js";
import { shiftFromNow } from "./now.js";
import { partnerLogoKey, type GoldenPartnerRow } from "./programme.js";

/** First ordinal of these rows: above those of `partner-page.ts`. */
const ORDINAL = 200;

type Role = keyof typeof SEED_ORGANISATION_ROLES;

const PARTNERS: readonly (readonly [
  title: string,
  roles: readonly Role[],
  description?: string,
])[] = [
  [
    "Клиника «Белый клён»",
    ["clinicalBase"],
    "Многопрофильная клиника с дневным стационаром, где проходят практикумы для врачей.",
  ],
  [
    "Компания «Альтара Фарм»",
    ["investor"],
    "Поддерживает циклы встреч по кардиологии и терапии.",
  ],
  ["Институт клинических навыков «Вектор»", ["educationalLicensee"]],
  [
    "Ассоциация амбулаторных терапевтов «Приём»",
    ["professionalAssociation"],
    "Объединяет терапевтов поликлиник и готовит для них разборы сложных случаев.",
  ],
  [
    "Диагностический центр «Спектр Плюс»",
    ["clinicalBase", "educationalLicensee"],
    "Проводит обучение по ультразвуковой и функциональной диагностике.",
  ],
  ["Компания «Нордвита»", ["investor"]],
  [
    "Фонд «Здоровое поколение»",
    ["investor"],
    "Финансирует образовательные проекты для педиатров.",
  ],
  ["Родильный дом «Аистово»", ["clinicalBase"]],
  [
    "Академия практической медицины «Меридиан»",
    ["educationalLicensee"],
    "Программы дополнительного профессионального образования для врачей и медсестёр.",
  ],
  ["Общество молодых кардиологов «Синус»", ["professionalAssociation"]],
  [
    "Компания «Биолинта»",
    ["investor"],
    "Разрабатывает тест-системы для клинических лабораторий.",
  ],
  ["Клиника репродуктивного здоровья «Лотос»", ["clinicalBase"]],
  [
    "Лаборатория «Геном-Практика»",
    ["investor", "clinicalBase"],
    "Молекулярная диагностика и консультации врачей по выбору исследования.",
  ],
  ["Учебный центр «Сестринское дело сегодня»", ["educationalLicensee"]],
  [
    "Союз специалистов по паллиативной помощи «Рядом»",
    ["professionalAssociation"],
    "Помогает врачам и сёстрам осваивать паллиативную помощь на дому.",
  ],
  [
    "Компания «Ортолайн Мед»",
    ["investor"],
    "Имплантаты и инструменты для травматологии.",
  ],
  [
    "Детская клиника «Подсолнух»",
    ["clinicalBase"],
    "Педиатрия, вакцинация и наблюдение детей с хроническими заболеваниями.",
  ],
  ["Компания «Фитолекс»", ["investor"]],
  [
    "Институт сна «Тихий час»",
    ["clinicalBase", "educationalLicensee"],
    "Лечение нарушений сна и курсы по сомнологии для неврологов.",
  ],
  [
    "Общество доказательной гастроэнтерологии «Протокол»",
    ["professionalAssociation"],
  ],
  ["Компания «Инсулайт»", ["investor"], "Устройства для контроля гликемии."],
  ["Центр реабилитации «Шаг вперёд»", ["clinicalBase"]],
  [
    "Школа медицинской коммуникации «Диалог»",
    ["educationalLicensee"],
    "Тренинги о том, как говорить с пациентом о диагнозе и лечении.",
  ],
  ["Компания «Кардиотон»", ["investor"]],
  [
    "Глазная клиника «Ясный день»",
    ["clinicalBase"],
    "Офтальмологическая хирургия и практикумы на симуляторах.",
  ],
  ["Ассоциация врачей общей практики «Участок»", ["professionalAssociation"]],
  [
    "Компания «Респира Нова»",
    ["investor"],
    "Ингаляционная терапия и оборудование для спирометрии.",
  ],
  [
    "Учебный центр «Симулятор»",
    ["educationalLicensee"],
    "Отработка навыков неотложной помощи на роботах-пациентах.",
  ],
  ["Клиника «Семь врачей»", ["clinicalBase"]],
  ["Компания «Дермалис»", ["investor"]],
  [
    "Общество лабораторной медицины «Референс»",
    ["professionalAssociation"],
    "Готовит рекомендации по назначению и чтению анализов.",
  ],
  ["Стоматологический центр «Первый моляр»", ["clinicalBase"]],
  [
    "Компания «Неврофарм Интер»",
    ["investor"],
    "Поддерживает проекты о мигрени, эпилепсии и рассеянном склерозе.",
  ],
  [
    "Институт непрерывного образования врачей «Пульс знаний»",
    ["educationalLicensee"],
  ],
  [
    "Хоспис «Дом у озера»",
    ["clinicalBase"],
    "Принимает врачей на стажировку по паллиативной помощи.",
  ],
  ["Компания «Медтехника Юг-Восток»", ["investor"]],
  [
    "Гильдия медицинских переводчиков «Анамнез»",
    ["professionalAssociation"],
    "Переводит клинические рекомендации и статьи для образовательных проектов.",
  ],
  [
    "Компания «Вакцина Плюс Логистика»",
    ["investor"],
    "Хранит и перевозит препараты, которым нужен холод.",
  ],
  ["Клиника боли «Штиль»", ["clinicalBase"]],
  [
    "Центр дистанционного обучения «Кафедра онлайн»",
    ["educationalLicensee"],
    "Дистанционные программы повышения квалификации.",
  ],
  [
    "Компания «Онкоперспектива»",
    ["investor"],
    "Поддерживает школы по ранней диагностике онкологических заболеваний.",
  ],
  ["Союз реабилитологов «Движение»", ["professionalAssociation"]],
  [
    "Поликлиника «Городской сад»",
    ["clinicalBase"],
    "Площадка для клинических разборов терапевтов и эндокринологов.",
  ],
  ["Компания «Эндолюкс»", ["investor"]],
];

/** Every third one has a logo; the others are drawn with the two-letter mark. */
const hasLogo = (i: number) => i % 3 === 0;

export function buildGoldenPartnersCatalogue(
  now: Date,
  created: Date,
): {
  partners: GoldenPartnerRow[];
  roleAssignments: NewOrganisationRoleAssignment[];
} {
  const id = (i: number) => goldenUuid(GOLDEN_GROUP.partners, ORDINAL + i);
  return {
    partners: PARTNERS.map(([title, , description], i) => {
      // After those of `partner-page.ts`, and in pairs: the two of one moment
      // go by name.
      const published = shiftFromNow(now, { days: -50 + Math.floor(i / 2) });
      return {
        id: id(i),
        slug: `golden-partners-catalogue-${i + 1}`,
        title,
        ...(description ? { description } : {}),
        ...(hasLogo(i) ? { logoKey: partnerLogoKey(ORDINAL + i) } : {}),
        status: "published",
        firstPublishedAt: published,
        version: 1,
        createdAt: created,
        updatedAt: published,
      };
    }),
    roleAssignments: PARTNERS.flatMap(([, roles], i) =>
      roles.map((role) => ({
        organisationId: id(i),
        roleId: SEED_ORGANISATION_ROLES[role].id,
      })),
    ),
  };
}
