// ADR-0016 design §2.3 (#4608) — the starting list of professional
// associations. Reviewed data: assembled by hand from the old platform's
// association titles and changed only in a reviewed change. How it is loaded and
// matched: README.md beside this file.

export interface AssociationEntry {
  /** The slug the admin would derive from the title, cut at a word where that is too long. */
  readonly slug: string;
  readonly title: string;
  /** Other spellings of the old platform that mean this association, its abbreviation included. */
  readonly aliases: readonly string[];
}

export const ASSOCIATIONS: readonly AssociationEntry[] = [
  {
    slug: "assotsiatsiya-travmatologov-ortopedov-rossii",
    title: "Ассоциация травматологов-ортопедов России",
    aliases: [
      "АТОР",
      "Ассоциация травматологов и ортопедов России",
      "ассоциация травматологов-ортпедов России",
    ],
  },
  {
    slug: "assotsiatsiya-revmatologov-rossii",
    title: "Ассоциация ревматологов России",
    aliases: ["АРР", "Ассоциация ревматологов России (АРР)"],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-po-osteoporozu",
    title: "Российская ассоциация по остеопорозу",
    aliases: [
      "РАОП",
      "Российская ассоциация по остеопорозу (РАОП)",
      "Ассоциация по остеопорозу РАОП",
    ],
  },
  {
    slug: "rossiyskoe-obshchestvo-hirurgov",
    title: "Российское общество хирургов",
    aliases: ["РОХ"],
  },
  {
    slug: "obshchestvo-nevrologov-sankt-peterburga",
    title: "Общество неврологов Санкт-Петербурга",
    aliases: ["Общество неврологов СП-б", "Общество неврологов СПБ"],
  },
  {
    slug: "obshchestvo-regenerativnoy-travmatologii-i-ortopedii",
    title: "Общество регенеративной травматологии и ортопедии",
    aliases: ["Общество регенеративной травматологии и ортопедии (ОРТО)"],
  },
  {
    slug: "soyuz-reabilitologov-rossii",
    title: "Союз реабилитологов России",
    aliases: [],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-hirurgov-stopy-i-golenostopnogo-sustava",
    title: "Российская ассоциация хирургов стопы и голеностопного сустава",
    aliases: ["RUSFAS", "Русфас"],
  },
  {
    slug: "assotsiatsiya-revmoortopedov",
    title: "Ассоциация ревмоортопедов",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-interventsionnogo-lecheniya-boli",
    title: "Ассоциация интервенционного лечения боли",
    aliases: [
      "АИЛБ",
      "Ассоциация интервенционного лечения боли (АИЛБ)",
      "Ассоциацию интервенционного лечения боли",
    ],
  },
  {
    slug: "peterburgskiy-soyuz-vrachey",
    title: "Петербургский союз врачей",
    aliases: [],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-endokrinologov",
    title: "Российская ассоциация эндокринологов",
    aliases: ["РАЭ"],
  },
  {
    slug: "assotsiatsiya-sportivnyh-travmatologov-artroskopicheskih-hirurgov",
    title:
      "Ассоциация спортивных травматологов, артроскопических и ортопедических хирургов, реабилитологов",
    aliases: ["АСТАОР"],
  },
  {
    slug: "assotsiatsiya-po-osteonekrozu",
    title: "Ассоциация по остеонекрозу",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-travmatologov-ortopedov-respubliki-bashkortostan",
    title: "Ассоциация травматологов-ортопедов Республики Башкортостан",
    aliases: [],
  },
  {
    slug: "rossiyskoe-nauchnoe-meditsinskoe-obshchestvo-terapevtov",
    title: "Российское научное медицинское общество терапевтов",
    aliases: ["РНМОТ"],
  },
  {
    slug: "rossiyskoe-kardiologicheskoe-obshchestvo",
    title: "Российское кардиологическое общество",
    aliases: ["РКО"],
  },
  {
    slug: "professionalnaya-assotsiatsiya-refleksoterapevtov",
    title: "Профессиональная ассоциация рефлексотерапевтов",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-fizioterapii-i-meditsinskoy-reabilitatsii-rossii",
    title: "Ассоциация физиотерапии и медицинской реабилитации России",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-neyrohirurgov-rossii",
    title: "Ассоциация нейрохирургов России",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-spetsialistov-meditsiny-boli",
    title: "Ассоциация специалистов медицины боли",
    aliases: [],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-po-izucheniyu-boli",
    title: "Российская ассоциация по изучению боли",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-koloproktologov-rossii",
    title: "Ассоциация колопроктологов России",
    aliases: [],
  },
  {
    slug: "assotsiatsiya-endokrinologov-sankt-peterburga-i-leningradskoy-oblasti",
    title: "Ассоциация эндокринологов Санкт-Петербурга и Ленинградской области",
    aliases: [],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-spetsialistov-ultrazvukovoy-diagnostiki-v-meditsine",
    title:
      "Российская ассоциация специалистов ультразвуковой диагностики в медицине",
    aliases: [
      "РАСУДМ",
      "РАСУДМ (Российская ассоциация специалистов ультразвуковой диагностики в медицине)",
    ],
  },
  {
    slug: "rossiyskoe-obshchestvo-rentgenologov-i-radiologov",
    title: "Российское общество рентгенологов и радиологов",
    aliases: ["РОРР"],
  },
  {
    slug: "rossiyskoe-obshchestvo-dermatovenerologov-i-kosmetologov",
    title: "Российское общество дерматовенерологов и косметологов",
    aliases: [
      "Общероссийская общественная организация «Российское общество дерматовенерологов и косметологов»",
    ],
  },
  {
    slug: "evraziyskaya-assotsiatsiya-terapevtov",
    title: "Евразийская ассоциация терапевтов",
    aliases: [],
  },
  {
    slug: "novosibirskaya-oblastnaya-assotsiatsiya-vrachey",
    title: "Новосибирская областная ассоциация врачей",
    aliases: ["НОАВ", "Новосибирская ассоциация врачей"],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-hirurgov-vertebrologov",
    title: "Российская ассоциация хирургов-вертебрологов",
    aliases: ["RASS", "ассоциация хирургов-вертебрологов"],
  },
  {
    slug: "natsionalnaya-meditsinskaya-palata",
    title: "Национальная медицинская палата",
    aliases: [],
  },
  {
    slug: "rossiyskaya-osteopaticheskaya-assotsiatsiya",
    title: "Российская остеопатическая ассоциация",
    aliases: [],
  },
  {
    slug: "rossiyskoe-artroskopicheskoe-obshchestvo",
    title: "Российское артроскопическое общество",
    aliases: [],
  },
  {
    slug: "rossiyskoe-obshchestvo-somnologov",
    title: "Российское общество сомнологов",
    aliases: [],
  },
  {
    slug: "rossiyskoe-obshchestvo-holterovskogo-monitorirovaniya",
    title:
      "Российское общество холтеровского мониторирования и неинвазивной электрофизиологии",
    aliases: [],
  },
  {
    slug: "rossiyskaya-assotsiatsiya-spetsialistov-funktsionalnoy-diagnostiki",
    title: "Российская ассоциация специалистов функциональной диагностики",
    aliases: [],
  },
  {
    slug: "federatsiya-laboratornoy-meditsiny",
    title: "Федерация лабораторной медицины",
    aliases: [
      "Ассоциация «Федерация лабораторной медицины»",
      "ссоциация «Федерация лабораторной медицины»",
    ],
  },
  {
    slug: "assotsiatsiya-spetsialistov-po-klinicheskoy-neyrofiziologii",
    title: "Ассоциация специалистов по клинической нейрофизиологии",
    aliases: [
      "АСКЛИН",
      "Ассоциация специалистов по клинической нейрофизиологии АСКЛИН",
    ],
  },
  {
    slug: "assotsiatsiya-radiologov-spetsialistov-v-ortopedii-i-sportivnoy-meditsine",
    title:
      "Ассоциация радиологов, специалистов в ортопедии и спортивной медицине",
    aliases: [
      "АРОСМ",
      "Ассоциация радиологов, специалистов в ортопедии и спортивной медицине (АРОСМ)",
    ],
  },
  {
    slug: "russkaya-assotsiatsiya-ponseti",
    title: "Русская ассоциация Понсети",
    aliases: [],
  },
  {
    slug: "sankt-peterburgskoe-radiologicheskoe-obshchestvo",
    title: "Санкт-Петербургское радиологическое общество",
    aliases: ["Санкт-Петербургское радиологическое обшество"],
  },
  {
    slug: "european-society-of-sports-traumatology-knee-surgery-and-arthroscopy",
    title:
      "European Society of Sports Traumatology, Knee Surgery and Arthroscopy",
    aliases: ["ESSKA"],
  },
  {
    slug: "ao-trauma",
    title: "AO Trauma",
    aliases: [],
  },
];

/**
 * Titles of the old platform that name no association: clinics, offices and
 * other entries of its free input. The cleansing step drops them.
 */
export const NOT_ASSOCIATIONS: readonly string[] = [
  "Ao",
  "ГБУЗ ГБ№8",
  "ГБУЗ ПК ГКБ им СН Гринберга",
  "Гкб6",
  "ГНЦ ФГБУ «НМИЦ эндокринологии»",
  "ГП2",
  "ГУЗ Липецкая ГБ СМП 1",
  "ДКЦ 1 Ф 1 (ГП 33)",
  "Кардиохирургический центр г.Караганды",
  "ООО КДЦ Добрый доктор",
  "мбуз Гулькевичская ЦРБ",
  "ОООАвиценна",
  "Санаторий Россия- научно-клинический филиал ФГБУ ГМИЦ реабилитации и курортологии",
  "С.Пб ГБУЗ ГОРОДСКАЯ ПОЛИКЛИНИКА 19",
  'ФГБУЗ ЛРЦ Минэкономразвития РОССИИ "Поликлиника на Ломоноском"',
  "Частная врачебная практика",
  "Нижегородская баскетбольная ассоциация",
];
