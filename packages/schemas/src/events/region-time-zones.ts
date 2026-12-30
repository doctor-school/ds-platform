interface Region {
  title: string;
  centre: string;
  /**
   * Its other cities of about 100 000 people and more, and smaller ones where
   * people often meet; all of them live by the main zone.
   */
  cities?: readonly string[];
  zones: readonly [string, ...string[]];
}

/**
 * The time zones of the regions of Russia (007 EARS-26, 007-design «Amendment —
 * 2026-12-29»): a region of the GAR reference book, by its FIAS code, to the IANA
 * zones it lives by, the main one first, with the names it is searched by.
 *
 * A committed table and not a column, because GAR carries no zone. Zones follow
 * regions by federal law (ФЗ № 107 «Об исчислении времени»); only Yakutia lives by
 * three. The codes are the region list of https://github.com/hflabs/region (the
 * FIAS codes DaData uses), Байконур included.
 *
 * A region that is not here — a new one, or one that list does not hold yet —
 * is not an error: its settlement is offered with the whole zone list, as a
 * typed city is.
 *
 * A change here never moves a stored event: the event keeps its own zone.
 */
const REGION_TIME_ZONES: Readonly<Record<string, Region>> = {
  "d8327a56-80de-4df2-815c-4f6ab1224c50": {
    title: "Республика Адыгея",
    centre: "Майкоп",
    zones: ["Europe/Moscow"],
  },
  "6f2cbfd8-692a-4ee4-9b16-067210bde3fc": {
    title: "Республика Башкортостан",
    centre: "Уфа",
    cities: ["Стерлитамак", "Салават", "Нефтекамск", "Октябрьский"],
    zones: ["Asia/Yekaterinburg"],
  },
  "a84ebed3-153d-4ba9-8532-8bdf879e1f5a": {
    title: "Республика Бурятия",
    centre: "Улан-Удэ",
    zones: ["Asia/Irkutsk"],
  },
  "5c48611f-5de6-4771-9695-7e36a4e7529d": {
    title: "Республика Алтай",
    centre: "Горно-Алтайск",
    zones: ["Asia/Barnaul"],
  },
  "0bb7fa19-736d-49cf-ad0e-9774c4dae09b": {
    title: "Республика Дагестан",
    centre: "Махачкала",
    cities: ["Хасавюрт", "Дербент", "Каспийск"],
    zones: ["Europe/Moscow"],
  },
  "b2d8cd20-cabc-4deb-afad-f3c4b4d55821": {
    title: "Республика Ингушетия",
    centre: "Магас",
    cities: ["Назрань"],
    zones: ["Europe/Moscow"],
  },
  "1781f74e-be4a-4697-9c6b-493057c94818": {
    title: "Кабардино-Балкарская Республика",
    centre: "Нальчик",
    zones: ["Europe/Moscow"],
  },
  "491cde9d-9d76-4591-ab46-ea93c079e686": {
    title: "Республика Калмыкия",
    centre: "Элиста",
    zones: ["Europe/Moscow"],
  },
  "61b95807-388a-4cb1-9bee-889f7cf811c8": {
    title: "Карачаево-Черкесская Республика",
    centre: "Черкесск",
    cities: ["Домбай", "Архыз"],
    zones: ["Europe/Moscow"],
  },
  "248d8071-06e1-425e-a1cf-d1ff4c4a14a8": {
    title: "Республика Карелия",
    centre: "Петрозаводск",
    cities: ["Сортавала"],
    zones: ["Europe/Moscow"],
  },
  "c20180d9-ad9c-46d1-9eff-d60bc424592a": {
    title: "Республика Коми",
    centre: "Сыктывкар",
    zones: ["Europe/Moscow"],
  },
  "de2cbfdf-9662-44a4-a4a4-8ad237ae4a3e": {
    title: "Республика Марий Эл",
    centre: "Йошкар-Ола",
    zones: ["Europe/Moscow"],
  },
  "37a0c60a-9240-48b5-a87f-0d8c86cdb6e1": {
    title: "Республика Мордовия",
    centre: "Саранск",
    zones: ["Europe/Moscow"],
  },
  "c225d3db-1db6-4063-ace0-b3fe9ea3805f": {
    title: "Республика Саха (Якутия)",
    centre: "Якутск",
    zones: ["Asia/Yakutsk", "Asia/Vladivostok", "Asia/Srednekolymsk"],
  },
  "de459e9c-2933-4923-83d1-9c64cfd7a817": {
    title: "Республика Северная Осетия — Алания",
    centre: "Владикавказ",
    zones: ["Europe/Moscow"],
  },
  "0c089b04-099e-4e0e-955a-6bf1ce525f1a": {
    title: "Республика Татарстан",
    centre: "Казань",
    cities: [
      "Набережные Челны",
      "Нижнекамск",
      "Альметьевск",
      "Зеленодольск",
      "Иннополис",
    ],
    zones: ["Europe/Moscow"],
  },
  "026bc56f-3731-48e9-8245-655331f596c0": {
    title: "Республика Тыва",
    centre: "Кызыл",
    zones: ["Asia/Krasnoyarsk"],
  },
  "52618b9c-bcbb-47e7-8957-95c63f0b17cc": {
    title: "Удмуртская Республика",
    centre: "Ижевск",
    zones: ["Europe/Samara"],
  },
  "8d3f1d35-f0f4-41b5-b5b7-e7cadf3e7bd7": {
    title: "Республика Хакасия",
    centre: "Абакан",
    zones: ["Asia/Krasnoyarsk"],
  },
  "de67dc49-b9ba-48a3-a4cc-c2ebfeca6c5e": {
    title: "Чеченская Республика",
    centre: "Грозный",
    zones: ["Europe/Moscow"],
  },
  "878fc621-3708-46c7-a97f-5a13a4176b3e": {
    title: "Чувашская Республика — Чувашия",
    centre: "Чебоксары",
    cities: ["Новочебоксарск"],
    zones: ["Europe/Moscow"],
  },
  "8276c6a1-1a86-4f0d-8920-aba34d4cc34a": {
    title: "Алтайский край",
    centre: "Барнаул",
    cities: ["Бийск", "Рубцовск", "Белокуриха"],
    zones: ["Asia/Barnaul"],
  },
  "d00e1013-16bd-4c09-b3d5-3cb09fc54bd8": {
    title: "Краснодарский край",
    centre: "Краснодар",
    cities: [
      "Сочи",
      "Адлер",
      "Красная Поляна",
      "Новороссийск",
      "Армавир",
      "Анапа",
      "Геленджик",
      "Туапсе",
    ],
    zones: ["Europe/Moscow"],
  },
  "db9c4f8b-b706-40e2-b2b4-d31b98dcd3d1": {
    title: "Красноярский край",
    centre: "Красноярск",
    cities: ["Норильск", "Ачинск", "Железногорск"],
    zones: ["Asia/Krasnoyarsk"],
  },
  "43909681-d6e1-432d-b61f-ddac393cb5da": {
    title: "Приморский край",
    centre: "Владивосток",
    cities: ["Уссурийск", "Находка", "Артём"],
    zones: ["Asia/Vladivostok"],
  },
  "327a060b-878c-4fb4-8dc4-d5595871a3d8": {
    title: "Ставропольский край",
    centre: "Ставрополь",
    cities: [
      "Пятигорск",
      "Кисловодск",
      "Ессентуки",
      "Железноводск",
      "Минеральные Воды",
      "Невинномысск",
      "Михайловск",
    ],
    zones: ["Europe/Moscow"],
  },
  "7d468b39-1afa-41ec-8c4f-97a8603cb3d4": {
    title: "Хабаровский край",
    centre: "Хабаровск",
    cities: ["Комсомольск-на-Амуре"],
    zones: ["Asia/Vladivostok"],
  },
  "844a80d6-5e31-4017-b422-4d9c01e9942c": {
    title: "Амурская область",
    centre: "Благовещенск",
    zones: ["Asia/Yakutsk"],
  },
  "294277aa-e25d-428c-95ad-46719c4ddb44": {
    title: "Архангельская область",
    centre: "Архангельск",
    cities: ["Северодвинск"],
    zones: ["Europe/Moscow"],
  },
  "83009239-25cb-4561-af8e-7ee111b1cb73": {
    title: "Астраханская область",
    centre: "Астрахань",
    zones: ["Europe/Astrakhan"],
  },
  "639efe9d-3fc8-4438-8e70-ec4f2321f2a7": {
    title: "Белгородская область",
    centre: "Белгород",
    cities: ["Старый Оскол"],
    zones: ["Europe/Moscow"],
  },
  "f5807226-8be0-4ea8-91fc-39d053aec1e2": {
    title: "Брянская область",
    centre: "Брянск",
    zones: ["Europe/Moscow"],
  },
  "b8837188-39ee-4ff9-bc91-fcc9ed451bb3": {
    title: "Владимирская область",
    centre: "Владимир",
    cities: ["Ковров", "Муром", "Суздаль"],
    zones: ["Europe/Moscow"],
  },
  "da051ec8-da2e-4a66-b542-473b8d221ab4": {
    title: "Волгоградская область",
    centre: "Волгоград",
    cities: ["Волжский", "Камышин"],
    zones: ["Europe/Volgograd"],
  },
  "ed36085a-b2f5-454f-b9a9-1c9a678ee618": {
    title: "Вологодская область",
    centre: "Вологда",
    cities: ["Череповец"],
    zones: ["Europe/Moscow"],
  },
  "b756fe6b-bbd3-44d5-9302-5bfcc740f46e": {
    title: "Воронежская область",
    centre: "Воронеж",
    zones: ["Europe/Moscow"],
  },
  "0824434f-4098-4467-af72-d4f702fed335": {
    title: "Ивановская область",
    centre: "Иваново",
    cities: ["Плёс"],
    zones: ["Europe/Moscow"],
  },
  "6466c988-7ce3-45e5-8b97-90ae16cb1249": {
    title: "Иркутская область",
    centre: "Иркутск",
    cities: ["Ангарск", "Братск", "Листвянка"],
    zones: ["Asia/Irkutsk"],
  },
  "90c7181e-724f-41b3-b6c6-bd3ec7ae3f30": {
    title: "Калининградская область",
    centre: "Калининград",
    cities: ["Светлогорск", "Зеленоградск"],
    zones: ["Europe/Kaliningrad"],
  },
  "18133adf-90c2-438e-88c4-62c41656de70": {
    title: "Калужская область",
    centre: "Калуга",
    cities: ["Обнинск"],
    zones: ["Europe/Moscow"],
  },
  "d02f30fc-83bf-4c0f-ac2b-5729a866a207": {
    title: "Камчатский край",
    centre: "Петропавловск-Камчатский",
    zones: ["Asia/Kamchatka"],
  },
  "393aeccb-89ef-4a7e-ae42-08d5cebc2e30": {
    title: "Кемеровская область — Кузбасс",
    centre: "Кемерово",
    cities: ["Новокузнецк", "Прокопьевск", "Шерегеш"],
    zones: ["Asia/Novokuznetsk"],
  },
  "0b940b96-103f-4248-850c-26b6c7296728": {
    title: "Кировская область",
    centre: "Киров",
    zones: ["Europe/Kirov"],
  },
  "15784a67-8cea-425b-834a-6afe0e3ed61c": {
    title: "Костромская область",
    centre: "Кострома",
    zones: ["Europe/Moscow"],
  },
  "4a3d970f-520e-46b9-b16c-50d4ca7535a8": {
    title: "Курганская область",
    centre: "Курган",
    zones: ["Asia/Yekaterinburg"],
  },
  "ee594d5e-30a9-40dc-b9f2-0add1be44ba1": {
    title: "Курская область",
    centre: "Курск",
    cities: ["Железногорск"],
    zones: ["Europe/Moscow"],
  },
  "6d1ebb35-70c6-4129-bd55-da3969658f5d": {
    title: "Ленинградская область",
    centre: "Гатчина",
    cities: ["Мурино", "Всеволожск", "Выборг"],
    zones: ["Europe/Moscow"],
  },
  "1490490e-49c5-421c-9572-5673ba5d80c8": {
    title: "Липецкая область",
    centre: "Липецк",
    cities: ["Елец"],
    zones: ["Europe/Moscow"],
  },
  "9c05e812-8679-4710-b8cb-5e8bd43cdf48": {
    title: "Магаданская область",
    centre: "Магадан",
    zones: ["Asia/Magadan"],
  },
  "29251dcf-00a1-4e34-98d4-5c47484a36d4": {
    title: "Московская область",
    centre: "Красногорск",
    cities: [
      "Балашиха",
      "Подольск",
      "Мытищи",
      "Химки",
      "Королёв",
      "Люберцы",
      "Одинцово",
      "Домодедово",
      "Электросталь",
      "Коломна",
      "Серпухов",
      "Щёлково",
      "Орехово-Зуево",
      "Долгопрудный",
      "Раменское",
      "Реутов",
      "Жуковский",
      "Пушкино",
      "Сергиев Посад",
      "Ногинск",
      "Видное",
      "Лобня",
      "Дубна",
    ],
    zones: ["Europe/Moscow"],
  },
  "1c727518-c96a-4f34-9ae6-fd510da3be03": {
    title: "Мурманская область",
    centre: "Мурманск",
    cities: ["Апатиты", "Кировск"],
    zones: ["Europe/Moscow"],
  },
  "88cd27e2-6a8a-4421-9718-719a28a0a088": {
    title: "Нижегородская область",
    centre: "Нижний Новгород",
    cities: ["Дзержинск", "Арзамас", "Саров"],
    zones: ["Europe/Moscow"],
  },
  "e5a84b81-8ea1-49e3-b3c4-0528651be129": {
    title: "Новгородская область",
    centre: "Великий Новгород",
    zones: ["Europe/Moscow"],
  },
  "1ac46b49-3209-4814-b7bf-a509ea1aecd9": {
    title: "Новосибирская область",
    centre: "Новосибирск",
    cities: ["Бердск"],
    zones: ["Asia/Novosibirsk"],
  },
  "05426864-466d-41a3-82c4-11e61cdc98ce": {
    title: "Омская область",
    centre: "Омск",
    zones: ["Asia/Omsk"],
  },
  "8bcec9d6-05bc-4e53-b45c-ba0c6f3a5c44": {
    title: "Оренбургская область",
    centre: "Оренбург",
    cities: ["Орск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "5e465691-de23-4c4e-9f46-f35a125b5970": {
    title: "Орловская область",
    centre: "Орёл",
    zones: ["Europe/Moscow"],
  },
  "c99e7924-0428-4107-a302-4fd7c0cca3ff": {
    title: "Пензенская область",
    centre: "Пенза",
    zones: ["Europe/Moscow"],
  },
  "4f8b1a21-e4bb-422f-9087-d3cbf4bebc14": {
    title: "Пермский край",
    centre: "Пермь",
    cities: ["Березники"],
    zones: ["Asia/Yekaterinburg"],
  },
  "f6e148a1-c9d0-4141-a608-93e3bd95e6c4": {
    title: "Псковская область",
    centre: "Псков",
    cities: ["Великие Луки"],
    zones: ["Europe/Moscow"],
  },
  "f10763dc-63e3-48db-83e1-9c566fe3092b": {
    title: "Ростовская область",
    centre: "Ростов-на-Дону",
    cities: [
      "Таганрог",
      "Шахты",
      "Новочеркасск",
      "Волгодонск",
      "Батайск",
      "Новошахтинск",
    ],
    zones: ["Europe/Moscow"],
  },
  "963073ee-4dfc-48bd-9a70-d2dfc6bd1f31": {
    title: "Рязанская область",
    centre: "Рязань",
    zones: ["Europe/Moscow"],
  },
  "df3d7359-afa9-4aaa-8ff9-197e73906b1c": {
    title: "Самарская область",
    centre: "Самара",
    cities: ["Тольятти", "Сызрань", "Новокуйбышевск"],
    zones: ["Europe/Samara"],
  },
  "df594e0e-a935-4664-9d26-0bae13f904fe": {
    title: "Саратовская область",
    centre: "Саратов",
    cities: ["Энгельс", "Балаково"],
    zones: ["Europe/Saratov"],
  },
  "aea6280f-4648-460f-b8be-c2bc18923191": {
    title: "Сахалинская область",
    centre: "Южно-Сахалинск",
    zones: ["Asia/Sakhalin"],
  },
  "92b30014-4d52-4e2e-892d-928142b924bf": {
    title: "Свердловская область",
    centre: "Екатеринбург",
    cities: ["Нижний Тагил", "Каменск-Уральский", "Первоуральск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "e8502180-6d08-431b-83ea-c7038f0df905": {
    title: "Смоленская область",
    centre: "Смоленск",
    zones: ["Europe/Moscow"],
  },
  "a9a71961-9363-44ba-91b5-ddf0463aebc2": {
    title: "Тамбовская область",
    centre: "Тамбов",
    zones: ["Europe/Moscow"],
  },
  "61723327-1c20-42fe-8dfa-402638d9b396": {
    title: "Тверская область",
    centre: "Тверь",
    zones: ["Europe/Moscow"],
  },
  "889b1f3a-98aa-40fc-9d3d-0f41192758ab": {
    title: "Томская область",
    centre: "Томск",
    cities: ["Северск"],
    zones: ["Asia/Tomsk"],
  },
  "d028ec4f-f6da-4843-ada6-b68b3e0efa3d": {
    title: "Тульская область",
    centre: "Тула",
    cities: ["Новомосковск"],
    zones: ["Europe/Moscow"],
  },
  "54049357-326d-4b8f-b224-3c6dc25d6dd3": {
    title: "Тюменская область",
    centre: "Тюмень",
    cities: ["Тобольск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "fee76045-fe22-43a4-ad58-ad99e903bd58": {
    title: "Ульяновская область",
    centre: "Ульяновск",
    cities: ["Димитровград"],
    zones: ["Europe/Ulyanovsk"],
  },
  "27eb7c10-a234-44da-a59c-8b1f864966de": {
    title: "Челябинская область",
    centre: "Челябинск",
    cities: ["Магнитогорск", "Миасс", "Златоуст", "Копейск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "b6ba5716-eb48-401b-8443-b197c9578734": {
    title: "Забайкальский край",
    centre: "Чита",
    zones: ["Asia/Chita"],
  },
  "a84b2ef4-db03-474b-b552-6229e801ae9b": {
    title: "Ярославская область",
    centre: "Ярославль",
    cities: ["Рыбинск", "Переславль-Залесский"],
    zones: ["Europe/Moscow"],
  },
  "0c5b2444-70a0-4932-980c-b4dc0d3f02b5": {
    title: "Москва",
    centre: "Москва",
    cities: ["Зеленоград"],
    zones: ["Europe/Moscow"],
  },
  "c2deb16a-0330-4f05-821f-1d09c93331e6": {
    title: "Санкт-Петербург",
    centre: "Санкт-Петербург",
    zones: ["Europe/Moscow"],
  },
  "1b507b09-48c9-434f-bf6f-65066211c73e": {
    title: "Еврейская автономная область",
    centre: "Биробиджан",
    zones: ["Asia/Vladivostok"],
  },
  "89db3198-6803-4106-9463-cbf781eff0b8": {
    title: "Ненецкий автономный округ",
    centre: "Нарьян-Мар",
    zones: ["Europe/Moscow"],
  },
  "d66e5325-3a25-4d29-ba86-4ca351d9704b": {
    title: "Ханты-Мансийский автономный округ — Югра",
    centre: "Ханты-Мансийск",
    cities: ["Сургут", "Нижневартовск", "Нефтеюганск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "f136159b-404a-4f1f-8d8d-d169e1374d5c": {
    title: "Чукотский автономный округ",
    centre: "Анадырь",
    zones: ["Asia/Anadyr"],
  },
  "826fa834-3ee8-404f-bdbc-13a5221cfb6e": {
    title: "Ямало-Ненецкий автономный округ",
    centre: "Салехард",
    cities: ["Новый Уренгой", "Ноябрьск"],
    zones: ["Asia/Yekaterinburg"],
  },
  "bd8e6511-e4b9-4841-90de-6bbc231a789e": {
    title: "Республика Крым",
    centre: "Симферополь",
    cities: ["Керчь", "Евпатория", "Ялта", "Феодосия", "Алушта", "Судак"],
    zones: ["Europe/Simferopol"],
  },
  "6fdecb78-893a-4e3f-a5ba-aa062459463b": {
    title: "Севастополь",
    centre: "Севастополь",
    zones: ["Europe/Simferopol"],
  },
  "63ed1a35-4be6-4564-a1ec-0c51f7383314": {
    title: "Байконур",
    centre: "Байконур",
    zones: ["Asia/Qyzylorda"],
  },
};

/**
 * The IANA zones of a region by its FIAS code, the main one first; empty when
 * the table does not hold the region.
 */
export function regionTimeZones(regionFiasId: string): readonly string[] {
  return REGION_TIME_ZONES[regionFiasId.toLowerCase()]?.zones ?? [];
}

/** The FIAS codes the table holds; marked pure, or every browser bundle keeps the table. */
export const REGION_TIME_ZONE_FIAS_IDS: readonly string[] =
  /* @__PURE__ */ Object.keys(REGION_TIME_ZONES);

const citiesOf = ({
  centre,
  cities = [],
}: Pick<Region, "centre" | "cities">) => [centre, ...cities];

/** The cities of the table, each with the main zone of its region. */
export function citiesOfRussia(): { city: string; timeZone: string }[] {
  return Object.values(REGION_TIME_ZONES).flatMap(({ zones, ...region }) =>
    citiesOf(region).map((city) => ({ city, timeZone: zones[0] })),
  );
}

/**
 * The names a zone of Russia is searched by: the regions that live by it, and
 * the centre and the other cities of each region whose main zone it is.
 */
export function regionNamesOfTimeZone(timeZone: string): string[] {
  return Object.values(REGION_TIME_ZONES).flatMap(
    ({ title, zones, ...region }) =>
      zones[0] === timeZone
        ? [title, ...citiesOf(region)]
        : zones.includes(timeZone)
          ? [title]
          : [],
  );
}
