/**
 * The time zones of the regions of Russia (007 EARS-26, 007-design «Amendment —
 * 2026-12-29»): a region of the GAR reference book, by its FIAS code, to the IANA
 * zones it lives by, the main one first.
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
const REGION_TIME_ZONES: Readonly<
  Record<string, readonly [string, ...string[]]>
> = {
  // Республика Адыгея
  "d8327a56-80de-4df2-815c-4f6ab1224c50": ["Europe/Moscow"],
  // Республика Башкортостан
  "6f2cbfd8-692a-4ee4-9b16-067210bde3fc": ["Asia/Yekaterinburg"],
  // Республика Бурятия
  "a84ebed3-153d-4ba9-8532-8bdf879e1f5a": ["Asia/Irkutsk"],
  // Республика Алтай
  "5c48611f-5de6-4771-9695-7e36a4e7529d": ["Asia/Barnaul"],
  // Республика Дагестан
  "0bb7fa19-736d-49cf-ad0e-9774c4dae09b": ["Europe/Moscow"],
  // Республика Ингушетия
  "b2d8cd20-cabc-4deb-afad-f3c4b4d55821": ["Europe/Moscow"],
  // Кабардино-Балкарская Республика
  "1781f74e-be4a-4697-9c6b-493057c94818": ["Europe/Moscow"],
  // Республика Калмыкия
  "491cde9d-9d76-4591-ab46-ea93c079e686": ["Europe/Moscow"],
  // Карачаево-Черкесская Республика
  "61b95807-388a-4cb1-9bee-889f7cf811c8": ["Europe/Moscow"],
  // Республика Карелия
  "248d8071-06e1-425e-a1cf-d1ff4c4a14a8": ["Europe/Moscow"],
  // Республика Коми
  "c20180d9-ad9c-46d1-9eff-d60bc424592a": ["Europe/Moscow"],
  // Республика Марий Эл
  "de2cbfdf-9662-44a4-a4a4-8ad237ae4a3e": ["Europe/Moscow"],
  // Республика Мордовия
  "37a0c60a-9240-48b5-a87f-0d8c86cdb6e1": ["Europe/Moscow"],
  // Республика Саха (Якутия)
  "c225d3db-1db6-4063-ace0-b3fe9ea3805f": [
    "Asia/Yakutsk",
    "Asia/Vladivostok",
    "Asia/Srednekolymsk",
  ],
  // Республика Северная Осетия - Алания
  "de459e9c-2933-4923-83d1-9c64cfd7a817": ["Europe/Moscow"],
  // Республика Татарстан
  "0c089b04-099e-4e0e-955a-6bf1ce525f1a": ["Europe/Moscow"],
  // Республика Тыва
  "026bc56f-3731-48e9-8245-655331f596c0": ["Asia/Krasnoyarsk"],
  // Удмуртская Республика
  "52618b9c-bcbb-47e7-8957-95c63f0b17cc": ["Europe/Samara"],
  // Республика Хакасия
  "8d3f1d35-f0f4-41b5-b5b7-e7cadf3e7bd7": ["Asia/Krasnoyarsk"],
  // Чеченская Республика
  "de67dc49-b9ba-48a3-a4cc-c2ebfeca6c5e": ["Europe/Moscow"],
  // Чувашская Республика - Чувашия
  "878fc621-3708-46c7-a97f-5a13a4176b3e": ["Europe/Moscow"],
  // Алтайский край
  "8276c6a1-1a86-4f0d-8920-aba34d4cc34a": ["Asia/Barnaul"],
  // Краснодарский край
  "d00e1013-16bd-4c09-b3d5-3cb09fc54bd8": ["Europe/Moscow"],
  // Красноярский край
  "db9c4f8b-b706-40e2-b2b4-d31b98dcd3d1": ["Asia/Krasnoyarsk"],
  // Приморский край
  "43909681-d6e1-432d-b61f-ddac393cb5da": ["Asia/Vladivostok"],
  // Ставропольский край
  "327a060b-878c-4fb4-8dc4-d5595871a3d8": ["Europe/Moscow"],
  // Хабаровский край
  "7d468b39-1afa-41ec-8c4f-97a8603cb3d4": ["Asia/Vladivostok"],
  // Амурская обл
  "844a80d6-5e31-4017-b422-4d9c01e9942c": ["Asia/Yakutsk"],
  // Архангельская обл
  "294277aa-e25d-428c-95ad-46719c4ddb44": ["Europe/Moscow"],
  // Астраханская обл
  "83009239-25cb-4561-af8e-7ee111b1cb73": ["Europe/Astrakhan"],
  // Белгородская обл
  "639efe9d-3fc8-4438-8e70-ec4f2321f2a7": ["Europe/Moscow"],
  // Брянская обл
  "f5807226-8be0-4ea8-91fc-39d053aec1e2": ["Europe/Moscow"],
  // Владимирская обл
  "b8837188-39ee-4ff9-bc91-fcc9ed451bb3": ["Europe/Moscow"],
  // Волгоградская обл
  "da051ec8-da2e-4a66-b542-473b8d221ab4": ["Europe/Volgograd"],
  // Вологодская обл
  "ed36085a-b2f5-454f-b9a9-1c9a678ee618": ["Europe/Moscow"],
  // Воронежская обл
  "b756fe6b-bbd3-44d5-9302-5bfcc740f46e": ["Europe/Moscow"],
  // Ивановская обл
  "0824434f-4098-4467-af72-d4f702fed335": ["Europe/Moscow"],
  // Иркутская обл
  "6466c988-7ce3-45e5-8b97-90ae16cb1249": ["Asia/Irkutsk"],
  // Калининградская обл
  "90c7181e-724f-41b3-b6c6-bd3ec7ae3f30": ["Europe/Kaliningrad"],
  // Калужская обл
  "18133adf-90c2-438e-88c4-62c41656de70": ["Europe/Moscow"],
  // Камчатский край
  "d02f30fc-83bf-4c0f-ac2b-5729a866a207": ["Asia/Kamchatka"],
  // Кемеровская область - Кузбасс
  "393aeccb-89ef-4a7e-ae42-08d5cebc2e30": ["Asia/Novokuznetsk"],
  // Кировская обл
  "0b940b96-103f-4248-850c-26b6c7296728": ["Europe/Kirov"],
  // Костромская обл
  "15784a67-8cea-425b-834a-6afe0e3ed61c": ["Europe/Moscow"],
  // Курганская обл
  "4a3d970f-520e-46b9-b16c-50d4ca7535a8": ["Asia/Yekaterinburg"],
  // Курская обл
  "ee594d5e-30a9-40dc-b9f2-0add1be44ba1": ["Europe/Moscow"],
  // Ленинградская обл
  "6d1ebb35-70c6-4129-bd55-da3969658f5d": ["Europe/Moscow"],
  // Липецкая обл
  "1490490e-49c5-421c-9572-5673ba5d80c8": ["Europe/Moscow"],
  // Магаданская обл
  "9c05e812-8679-4710-b8cb-5e8bd43cdf48": ["Asia/Magadan"],
  // Московская обл
  "29251dcf-00a1-4e34-98d4-5c47484a36d4": ["Europe/Moscow"],
  // Мурманская обл
  "1c727518-c96a-4f34-9ae6-fd510da3be03": ["Europe/Moscow"],
  // Нижегородская обл
  "88cd27e2-6a8a-4421-9718-719a28a0a088": ["Europe/Moscow"],
  // Новгородская обл
  "e5a84b81-8ea1-49e3-b3c4-0528651be129": ["Europe/Moscow"],
  // Новосибирская обл
  "1ac46b49-3209-4814-b7bf-a509ea1aecd9": ["Asia/Novosibirsk"],
  // Омская обл
  "05426864-466d-41a3-82c4-11e61cdc98ce": ["Asia/Omsk"],
  // Оренбургская обл
  "8bcec9d6-05bc-4e53-b45c-ba0c6f3a5c44": ["Asia/Yekaterinburg"],
  // Орловская обл
  "5e465691-de23-4c4e-9f46-f35a125b5970": ["Europe/Moscow"],
  // Пензенская обл
  "c99e7924-0428-4107-a302-4fd7c0cca3ff": ["Europe/Moscow"],
  // Пермский край
  "4f8b1a21-e4bb-422f-9087-d3cbf4bebc14": ["Asia/Yekaterinburg"],
  // Псковская обл
  "f6e148a1-c9d0-4141-a608-93e3bd95e6c4": ["Europe/Moscow"],
  // Ростовская обл
  "f10763dc-63e3-48db-83e1-9c566fe3092b": ["Europe/Moscow"],
  // Рязанская обл
  "963073ee-4dfc-48bd-9a70-d2dfc6bd1f31": ["Europe/Moscow"],
  // Самарская обл
  "df3d7359-afa9-4aaa-8ff9-197e73906b1c": ["Europe/Samara"],
  // Саратовская обл
  "df594e0e-a935-4664-9d26-0bae13f904fe": ["Europe/Saratov"],
  // Сахалинская обл
  "aea6280f-4648-460f-b8be-c2bc18923191": ["Asia/Sakhalin"],
  // Свердловская обл
  "92b30014-4d52-4e2e-892d-928142b924bf": ["Asia/Yekaterinburg"],
  // Смоленская обл
  "e8502180-6d08-431b-83ea-c7038f0df905": ["Europe/Moscow"],
  // Тамбовская обл
  "a9a71961-9363-44ba-91b5-ddf0463aebc2": ["Europe/Moscow"],
  // Тверская обл
  "61723327-1c20-42fe-8dfa-402638d9b396": ["Europe/Moscow"],
  // Томская обл
  "889b1f3a-98aa-40fc-9d3d-0f41192758ab": ["Asia/Tomsk"],
  // Тульская обл
  "d028ec4f-f6da-4843-ada6-b68b3e0efa3d": ["Europe/Moscow"],
  // Тюменская обл
  "54049357-326d-4b8f-b224-3c6dc25d6dd3": ["Asia/Yekaterinburg"],
  // Ульяновская обл
  "fee76045-fe22-43a4-ad58-ad99e903bd58": ["Europe/Ulyanovsk"],
  // Челябинская обл
  "27eb7c10-a234-44da-a59c-8b1f864966de": ["Asia/Yekaterinburg"],
  // Забайкальский край
  "b6ba5716-eb48-401b-8443-b197c9578734": ["Asia/Chita"],
  // Ярославская обл
  "a84b2ef4-db03-474b-b552-6229e801ae9b": ["Europe/Moscow"],
  // г Москва
  "0c5b2444-70a0-4932-980c-b4dc0d3f02b5": ["Europe/Moscow"],
  // г Санкт-Петербург
  "c2deb16a-0330-4f05-821f-1d09c93331e6": ["Europe/Moscow"],
  // Еврейская Аобл
  "1b507b09-48c9-434f-bf6f-65066211c73e": ["Asia/Vladivostok"],
  // Ненецкий АО
  "89db3198-6803-4106-9463-cbf781eff0b8": ["Europe/Moscow"],
  // Ханты-Мансийский Автономный округ - Югра
  "d66e5325-3a25-4d29-ba86-4ca351d9704b": ["Asia/Yekaterinburg"],
  // Чукотский АО
  "f136159b-404a-4f1f-8d8d-d169e1374d5c": ["Asia/Anadyr"],
  // Ямало-Ненецкий АО
  "826fa834-3ee8-404f-bdbc-13a5221cfb6e": ["Asia/Yekaterinburg"],
  // Республика Крым
  "bd8e6511-e4b9-4841-90de-6bbc231a789e": ["Europe/Simferopol"],
  // г Севастополь
  "6fdecb78-893a-4e3f-a5ba-aa062459463b": ["Europe/Simferopol"],
  // г Байконур
  "63ed1a35-4be6-4564-a1ec-0c51f7383314": ["Asia/Qyzylorda"],
};

/**
 * The IANA zones of a region by its FIAS code, the main one first; empty when
 * the table does not hold the region.
 */
export function regionTimeZones(regionFiasId: string): readonly string[] {
  return REGION_TIME_ZONES[regionFiasId.toLowerCase()] ?? [];
}

/** The FIAS codes the table holds. */
export const REGION_TIME_ZONE_FIAS_IDS: readonly string[] =
  Object.keys(REGION_TIME_ZONES);
