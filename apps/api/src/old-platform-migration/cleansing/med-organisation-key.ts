import { SERVICE_JUNK, type RuleTrace } from "./value-rules.js";

/**
 * #4607 ADR-0016 design §2.20 — how an old workplace string meets the FRMO book
 * (`med_organisations`): its key, and whether the string says which organisation
 * is meant. A wrong link is worse than an empty one, so a doubt is a «no».
 */

/** Legal forms of a region or a municipality: thousands of institutions carry one. */
const LOCAL_LEGAL_FORMS: ReadonlySet<string> = new Set([
  ...["гбуз", "гауз", "гкуз", "гобуз", "гуз", "гбу", "гау", "гку", "гу"],
  ...["гбоу", "гаоу", "гбпоу", "гапоу", "гуп"],
  ...["обуз", "огбуз", "огауз", "огкуз", "огуз", "огбу", "огку", "огау"],
  ...["кгбуз", "кгауз", "кгкуз", "кгуз", "кгбу", "кгку"],
  ...["когбуз", "когкуз", "спбгбуз", "тогбуз", "логбуз", "бузоо"],
  ...["буз", "ауз", "бу", "ку", "ау"],
  ...["мбуз", "мауз", "мкуз", "ммбуз", "ммуз", "муз", "мбу", "мау", "мку"],
  ...["муп", "мп", "му"],
]);

const FEDERAL_LEGAL_FORMS: ReadonlySet<string> = new Set([
  ...["фгбу", "фгау", "фгку", "фгу", "фгбуз", "фгкуз", "фгуз", "фгуп"],
  ...["фгбоу", "фгаоу", "фгбвоу", "фгквоу", "фгбну", "фгану"],
  ...["фбу", "фку", "фбуз", "фкуз", "фбун"],
]);

/** Federal and private legal forms: an abbreviation beside one is the organisation's own name. */
const OWN_NAME_LEGAL_FORMS: ReadonlySet<string> = new Set([
  ...FEDERAL_LEGAL_FORMS,
  ...["ооо", "оао", "зао", "пао", "нао", "ао", "одо", "тоо", "ип", "чп"],
  ...["нуз", "чуз", "чу", "чоу", "ноу", "ано", "анко", "нко", "нп"],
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
  ...["медико", "медикосанитарн", "санитарн", "санитарно", "част"],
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
  ...["ассоциаци", "фонд"],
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

/**
 * A word that ends in a kind of institution («ВГКБСМП») is an abbreviation at
 * any length: the letters before it are the initials of a place.
 */
const INSTITUTION_SUFFIX = /(?:окб|гкб|дкб|ркб|ккб|црб|бсмп|мсч|гвв)$/u;

/** A number, a single letter or «+»: not a word of its own. */
const isWord = (token: string) => /^\p{L}[\p{L}\p{N}]+$/u.test(token);

const isGeneric = (token: string) => {
  // «гкб1» is «гкб» and a number.
  const word = token.replace(/\d+$/, "");
  return (
    LOCAL_LEGAL_FORMS.has(word) ||
    OWN_NAME_LEGAL_FORMS.has(word) ||
    GENERIC_ABBREVIATIONS.has(word) ||
    REGION_ABBREVIATIONS.has(word) ||
    JOINING_WORDS.has(word) ||
    GENERIC_WORD.test(word)
  );
};

/** A word this short is read as an abbreviation («МООД»), not as a name. */
const ABBREVIATION_MAX_LETTERS = 6;

/** The Moscow health department: with a number it names one organisation. */
const MOSCOW_DEPARTMENT = "дзм";

/**
 * Abbreviations of the medical universities and of the academies they were
 * before: each fits the universities of several cities («СГМУ»: Smolensk,
 * Saratov, Northern, Siberian). The legal form does not tell them apart.
 */
const SHARED_ABBREVIATIONS: ReadonlySet<string> = new Set([
  ...["агму", "вгму", "кгму", "огму", "сгму", "тгму"],
  ...["вгма", "игма", "кгма", "огма", "сгма", "тгма"],
]);

/** After these, initials skipped, a short word is a name: «им. С.С. Юдина», «г. Уфа». */
const NAME_FOLLOWS: ReadonlySet<string> = new Set([
  ...["им", "имени", "г", "гор", "город", "города"],
]);

/** Is the word at `at` a name by itself, not the initials of one? */
function isName(tokens: readonly string[], at: number): boolean {
  const token = tokens[at]!;
  if (token === MOSCOW_DEPARTMENT) return true;
  if (token.length > ABBREVIATION_MAX_LETTERS)
    return !INSTITUTION_SUFFIX.test(token);
  let before = at - 1;
  while (
    /^\p{L}$/u.test(tokens[before] ?? "") &&
    !NAME_FOLLOWS.has(tokens[before]!)
  )
    before--;
  return NAME_FOLLOWS.has(tokens[before] ?? "");
}

/**
 * Does a key not say which organisation is meant, even if the book holds only
 * one of that name? What is left of it without legal forms, generic words,
 * numbers and regions is its own name. It says nothing when there is none
 * («БСМП», «ОГАУЗ Областная больница»), when the key is one word («Сервье»: a
 * legal form would be a second one), and when the own name is only
 * abbreviations («ГБУЗ МООД»: the letters fit several regions), unless the
 * legal form is federal or private and the abbreviation is none of
 * {@link SHARED_ABBREVIATIONS}.
 */
export function isTooGeneric(key: string): boolean {
  const tokens = key.split(" ");
  const words = tokens.filter(isWord);
  if (words.length <= 1) return true;
  const own = tokens.flatMap((token, at) =>
    isWord(token) && !isGeneric(token) ? [at] : [],
  );
  if (own.length === 0) return true;
  const ownNameForm =
    words.some((word) => OWN_NAME_LEGAL_FORMS.has(word)) &&
    !words.some((word) => LOCAL_LEGAL_FORMS.has(word));
  if (own.some((at) => isName(tokens, at))) return false;
  return (
    !ownNameForm || own.every((at) => SHARED_ABBREVIATIONS.has(tokens[at]!))
  );
}

/** Does the key carry the legal form of a state or municipal institution? */
export const isStateInstitution = (key: string): boolean =>
  key
    .split(" ")
    .some(
      (word) => LOCAL_LEGAL_FORMS.has(word) || FEDERAL_LEGAL_FORMS.has(word),
    );

/** Words half of the private clinics are called by, beside {@link isGeneric}. */
const GENERAL_NAME_WORD =
  /^(?:доктор|доктора|медик|медикал|медицина|медицины|мед|здоровье|здоровья|семья|семьи|плюс|наш|наша|наше|ваш|ваша|ваше|мой|моя|мое)$/u;

/** A name of so few letters tells no company from another. */
const SHORT_NAME_MAX_LETTERS = 3;

/**
 * #4860: is the name of a company, or one with no legal form, too general to
 * mean an organisation even where the person's region holds only one of it?
 * What is left without generic and general words is three letters or fewer:
 * «ООО Доктор», «ООО СМ», «Поликлиника». A state institution's name is never
 * so: a region has one «ГБУЗ ОКБ».
 */
export function isGeneralName(key: string): boolean {
  if (isStateInstitution(key)) return false;
  const own = key
    .split(" ")
    .filter((word) => !isGeneric(word) && !GENERAL_NAME_WORD.test(word))
    .join("")
    .replace(/\P{L}/gu, "");
  return own.length <= SHORT_NAME_MAX_LETTERS;
}
