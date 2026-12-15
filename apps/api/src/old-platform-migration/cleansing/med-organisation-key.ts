import { SERVICE_JUNK, type RuleTrace } from "./value-rules.js";

/**
 * #4607 ADR-0016 design §2.20 — how an old workplace string meets the FRMO book
 * (`med_organisations`): its key, and whether the string says which organisation
 * is meant. A wrong link is worse than an empty one, so a doubt is a «no».
 */

/** Legal forms: they tell how an organisation is registered, not which one it is. */
const LEGAL_FORMS: ReadonlySet<string> = new Set([
  ...["гбуз", "гауз", "гкуз", "гобуз", "гуз", "гбу", "гау", "гку", "гу"],
  ...["гбоу", "гаоу", "гбпоу", "гапоу", "гуп"],
  ...["фгбу", "фгау", "фгку", "фгу", "фгбуз", "фгкуз", "фгуз", "фгуп"],
  ...["фгбоу", "фгаоу", "фгбвоу", "фгквоу", "фгбну", "фгану"],
  ...["фбу", "фку", "фбуз", "фкуз", "фбун"],
  ...["обуз", "огбуз", "огауз", "огкуз", "огуз", "огбу", "огку", "огау"],
  ...["кгбуз", "кгауз", "кгкуз", "кгуз", "кгбу", "кгку"],
  ...["когбуз", "когкуз", "спбгбуз", "буз", "бу", "ку", "ау"],
  ...["мбуз", "мауз", "мкуз", "ммбуз", "ммуз", "муз", "мбу", "мау", "мку"],
  ...["муп", "мп", "му"],
  ...["ооо", "оао", "зао", "пао", "нао", "ао", "одо", "тоо", "ип", "чп"],
  ...["нуз", "чуз", "чу", "чоу", "ноу", "ано", "анко", "нко", "нп", "пк"],
]);

/** Abbreviations of a kind of institution: every region has its own «ЦРБ». */
const GENERIC_ABBREVIATIONS: ReadonlySet<string> = new Set([
  ...["бсмп", "гбсмп", "ссмп", "смп", "ссп"],
  ...["гб", "гкб", "цгб", "цгкб", "дгб", "дгкб", "мб", "кб", "дб", "дкб"],
  ...["об", "окб", "одб", "одкб", "рб", "ркб", "рдб", "рдкб", "ккб", "кдкб"],
  ...["цкб", "црб", "црп", "крб", "уб", "иб", "гиб", "икб", "пб", "опб"],
  ...["гп", "дп", "дгп", "гдп", "рп", "кп", "кдп", "кдц", "кдо", "дц", "лдц"],
  ...["мц", "ммц", "пц", "опц", "рц", "цр", "роддом", "рд", "жк", "сп", "гсп"],
  ...["од", "окд", "онкодиспансер", "квд", "кожвендиспансер", "птд", "пнд"],
  ...["нд", "ркод", "окод", "вфд", "мсч", "медсанчасть", "фап", "ва", "цовп"],
  ...["нии", "нмиц", "нкц", "гвв", "фмба", "мвд", "ржд", "мз", "рф"],
]);

/**
 * Regions written as an abbreviation: they narrow the place, not the
 * organisation. «ДЗМ» (the Moscow health department) is left out on purpose:
 * with a number it names one organisation.
 */
const REGION_ABBREVIATIONS: ReadonlySet<string> = new Set([
  ...["мо", "ло", "но", "нсо", "ро", "со", "то", "уо", "во", "ко", "по", "яо"],
  ...["ао", "хмао", "янао", "нао", "чао", "еао", "югра", "югры"],
  ...["кк", "ск", "пк", "хк", "ак", "зк"],
  ...["рт", "рб", "рк", "рд", "рм", "рх", "ри", "рс", "рся", "рмэ", "рсо"],
  ...["ур", "чр", "кбр", "кчр", "днр", "лнр", "спб", "мск"],
]);

/** Words that only join others, and the parts of «район» / «область» written short. */
const JOINING_WORDS: ReadonlySet<string> = new Set([
  ...["и", "в", "на", "при", "для", "по", "с", "со", "им", "имени"],
  ...["обл", "респ", "гор", "дом", "врач", "город", "города", "край", "края"],
]);

/**
 * Stems (an ending may follow) of the words that name a kind, a level, an owner
 * or a spelled-out legal form, never one organisation.
 */
const GENERIC_STEMS: readonly string[] = [
  // the institution
  ...["поликлиник", "больниц", "клиник", "госпитал", "диспансер", "санатор"],
  ...["профилактори", "центр", "амбулатор", "стационар", "отделен", "филиал"],
  ...["кабинет", "практик", "аптек", "лаборатор", "травмпункт", "травмопункт"],
  ...["здравпункт", "пункт", "станци", "подстанци", "служб", "консультаци"],
  ...["медцентр", "медклиник", "медпункт", "медсанчаст", "институт"],
  ...["университет", "академи", "кафедр", "колледж", "факультет", "комплекс"],
  // its level and kind
  ...["городск", "областн", "районн", "краев", "республиканск", "окружн"],
  ...["межрайонн", "участков", "сельск", "центральн", "головн", "област"],
  ...["район", "республик", "государственн", "муниципальн", "федеральн"],
  ...["национальн", "частн", "детск", "взросл", "женск", "семейн"],
  ...["клиническ", "медицинск", "лечебн", "лечебно", "профилактическ"],
  ...["консультативн", "консультативно", "диагностическ", "многопрофильн"],
  ...["специализированн", "амбулаторн", "амбулаторно", "поликлиническ"],
  ...["научн", "научно", "исследовательск", "образовательн", "практическ"],
  ...["военн", "ветеран", "войн", "ведомственн", "врачебн", "скор"],
  ...["неотложн", "помощ", "восстановительн"],
  // its speciality
  ...["неврологическ", "психоневрологическ", "психиатрическ", "наркологическ"],
  ...["стоматологическ", "стоматологи", "онкологическ", "инфекционн"],
  ...["туберкулезн", "противотуберкулезн", "фтизиатрическ", "кожн", "кожно"],
  ...["венерологическ", "дерматологическ", "дерматовенерологическ"],
  ...["кардиологическ", "эндокринологическ", "офтальмологическ", "глазн"],
  ...["ортопедическ", "травматологическ", "хирургическ", "терапевтическ"],
  ...["педиатрическ", "перинатальн", "родильн", "гинекологическ"],
  ...["акушерск", "акушерско", "фельдшерск", "фельдшерско", "урологическ"],
  ...["косметологическ", "косметологи", "реабилитационн", "реабилитаци"],
  ...["физкультурн", "врачебно", "гериатрическ", "паллиативн"],
  // its owner
  ...["министерств", "минздрав", "здравоохранен", "департамент", "управлен"],
  ...["российск", "росси", "федераци"],
  // a legal form spelled out
  ...["бюджетн", "казенн", "автономн", "унитарн", "учрежден", "предприяти"],
  ...["обществ", "ограниченн", "ответственност", "акционерн", "закрыт"],
  ...["открыт", "публичн", "некоммерческ", "организаци", "индивидуальн"],
  ...["предпринимател", "высш", "образован", "профессиональн"],
];

/** The endings of nouns and adjectives a stem may carry. */
const ENDINGS =
  "а|я|ы|и|е|о|у|ю|ь|й|ая|яя|ое|ее|ые|ие|ый|ий|ой|ей|ого|его|ому|ему|ым|им|ом|ем|ых|их|ыми|ими|ую|юю|ия|ии|ию|ам|ами|ью|ов|ев";
const GENERIC_WORD = new RegExp(
  `^(?:${GENERIC_STEMS.join("|")})(?:${ENDINGS})?$`,
  "u",
);

/**
 * The key of an organisation name, already case- and ё-folded: quotes, «№» (and
 * «N» before a number), dashes and other punctuation become a space. The legal
 * form stays — without it «Москва» meets the one company of that name. «+» is a
 * word of its own: it tells «Здоровье+» from «Здоровье».
 */
export function medOrganisationForms(value: string): RuleTrace {
  return {
    rule: "med-organisation-forms",
    source: value,
    result: value
      .replace(/(?<![\p{L}\p{N}])n\s*(?=\d)/gu, " ")
      .replace(/\+/g, " + ")
      .replace(/[^\p{L}\p{N}+]+/gu, " ")
      .trim(),
  };
}

/** Keys that name no workplace: the common service junk in any quotes, and «ИП» with no name. */
const PLACEHOLDER_KEYS: ReadonlySet<string> = new Set(
  [...SERVICE_JUNK, "ип"].map((v) => medOrganisationForms(v).result),
);

/** A placeholder becomes empty with the reason `service-junk`. */
export function medOrganisationJunk(key: string): RuleTrace {
  return PLACEHOLDER_KEYS.has(key)
    ? { rule: "service-junk", source: key, result: "", reason: "service-junk" }
    : { rule: "service-junk", source: key, result: key };
}

/** A number, a single letter or «+»: not a word of its own. */
const isWord = (token: string) => /^\p{L}[\p{L}\p{N}]+$/u.test(token);

const isGeneric = (token: string) => {
  // «гкб1» is «гкб» and a number.
  const word = token.replace(/\d+$/, "");
  return (
    LEGAL_FORMS.has(word) ||
    GENERIC_ABBREVIATIONS.has(word) ||
    REGION_ABBREVIATIONS.has(word) ||
    JOINING_WORDS.has(word) ||
    GENERIC_WORD.test(word)
  );
};

/**
 * Does a key not say which organisation is meant, even if the book holds only
 * one of that name? So it is when all its words are generic («БСМП», «ОГАУЗ
 * Областная больница»), and when it is one word («Сервье»): a legal form would be a second one.
 */
export function isTooGeneric(key: string): boolean {
  const tokens = key.split(" ").filter(isWord);
  return tokens.length <= 1 || tokens.every(isGeneric);
}
