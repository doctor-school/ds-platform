// 024 EARS-2/16 (#4013) — the card, podcast and clinical-case steps.
//
// One published course of the long-path school with two lessons. The first is
// the lesson of the scenarios (024-scenarios.feature, «карточки, подкаст и
// случай»): five cards, a case, a video and the companion podcast. The second
// is the volume: 30 cards and 20 case stages (the EARS-2 limits) under long
// titles, with a 12-minute companion.
//
// The course layer adds `order: "free"` to the volume courses' own values, so a
// fresh doctor opens either lesson and any step at once.
//
// Payloads are the STORED shape the admin write leaves: server ids on cards,
// stages and options. The audio is generated (`goldenSilentMp3`), not committed.

import type {
  learningCourses,
  learningLessons,
  learningModules,
  learningSteps,
} from "../../schema/learning.js";
import { goldenCardImageKey, type GoldenFeedImageName } from "./feed-volume.js";
import { golden, goldenUuid, GOLDEN_GROUP } from "./ids.js";

const COURSE_ORDINAL = 5004;

export const GOLDEN_CONTENT_STEPS_COURSE = Object.freeze({
  id: goldenUuid(GOLDEN_GROUP.learningCourses, COURSE_ORDINAL),
  slug: "golden-course-content-steps",
});

export const GOLDEN_PODCAST_CONTENT_TYPE = "audio/mpeg";

/** The audio lengths, in seconds: one minute a drive can finish, and a real episode. */
export const GOLDEN_PODCAST_SECONDS = Object.freeze({
  scenario: 60,
  volume: 720,
});

export function goldenPodcastKey(durationSec: number): string {
  return `golden/learning/podcast-${durationSec}.mp3`;
}

/** The length a golden podcast key names, or `null` for any other key. */
export function goldenPodcastSecondsOfKey(key: string): number | null {
  for (const sec of Object.values(GOLDEN_PODCAST_SECONDS)) {
    if (key === goldenPodcastKey(sec)) return sec;
  }
  return null;
}

/**
 * A silent MP3 of at least `durationSec`: MPEG-2 Layer III, mono, 16 kHz,
 * 8 kbit/s — 36 bytes and 576 samples (36 ms) a frame. Zeroed side information
 * decodes as silence, so the header alone makes a frame and nothing is encoded.
 */
export function goldenSilentMp3(durationSec: number): Uint8Array {
  const frames = Math.ceil((durationSec * 16_000) / 576);
  const out = new Uint8Array(frames * 36);
  for (let f = 0; f < frames; f++) out.set([0xff, 0xf3, 0x18, 0xc0], f * 36);
  return out;
}

/** The stored cards of a `microlearning` step; none for any other type. */
export function goldenCardsOf(step: { type: string; payload?: unknown }): {
  cardId: string;
  title: string;
  image: { ref: string; alt: string } | null;
}[] {
  if (step.type !== "microlearning") return [];
  return (step.payload as { cards: ReturnType<typeof goldenCardsOf> }).cards;
}

interface Card {
  title: string;
  text: string;
  image?: { name: GoldenFeedImageName; alt: string };
}
interface Stage {
  text: string;
  question?: { prompt: string; options: readonly string[] };
}

const SCENARIO_CARDS: readonly Card[] = [
  {
    title: "Манжета по размеру плеча",
    text: "Манжета должна охватывать плечо не менее чем на 80 %. Узкая манжета завышает давление, широкая — занижает.",
    image: {
      name: "cover-1",
      alt: "Врач накладывает манжету тонометра на плечо пациента",
    },
  },
  {
    title: "Пять минут покоя",
    text: "Перед измерением пациент сидит пять минут: спина опирается на спинку стула, ноги не скрещены, рука лежит на уровне сердца.",
  },
  {
    title: "Три измерения подряд",
    text: "На приёме измеряют давление трижды с интервалом в одну–две минуты.\n\nСреднее считают по двум последним значениям.",
  },
  {
    title: "Обе руки на первом приёме",
    text: "На первом приёме давление измеряют на обеих руках. Дальше ориентируются на руку, где оно выше.",
    image: {
      name: "cover-2",
      alt: "Схема измерения давления на правой и левой руке",
    },
  },
  {
    title: "Дневник между визитами",
    text: "Домашние измерения утром и вечером в течение семи дней дают более надёжную картину, чем одно измерение в кабинете.",
  },
];

const SCENARIO_STAGES: readonly Stage[] = [
  {
    text: "Женщина, 58 лет, жалуется на головную боль к вечеру и «мушки» перед глазами. Дома тонометром не пользуется. На приёме — 162/98 мм рт. ст. при первом измерении.",
    question: {
      prompt: "С чего вы начнёте?",
      options: [
        "Повторю измерение через одну–две минуты на той же руке",
        "Сразу назначу комбинированную терапию",
        "Отпущу домой и попрошу прийти через месяц",
      ],
    },
  },
  {
    text: "Разбор. Одно измерение не даёт основания для диагноза: его повторяют ещё дважды, а на первом приёме — и на второй руке.\n\nСреднее второго и третьего измерений — 154/94 мм рт. ст., разницы между руками нет.",
  },
  {
    text: "Пациентка согласна вести дневник давления. Через неделю среднее домашних измерений — 146/91 мм рт. ст.",
    question: {
      prompt: "Как вы оцените результат дневника?",
      options: [
        "Гипертензия подтверждена: порог для домашних измерений — 135/85",
        "Это норма: порог для домашних измерений — 150/95",
      ],
    },
  },
  {
    text: "Разбор. Для домашних измерений порог ниже, чем для кабинета: 135/85 мм рт. ст. Диагноз подтверждён двумя способами, и план лечения обсуждают вместе с пациенткой.",
  },
];

/** Six short subjects and five angles on each: thirty different cards. */
const CARD_SUBJECTS = [
  "Одышка при нагрузке",
  "Отёки голеней",
  "Ночной кашель",
  "Учащённый пульс",
  "Слабость и утомляемость",
  "Прибавка массы тела",
] as const;
const CARD_ANGLES: readonly (readonly [title: string, text: string])[] = [
  [
    "что спросить на приёме",
    "Уточните, когда симптом появился, что его усиливает и как он менялся за последние две недели.",
  ],
  [
    "что увидеть при осмотре",
    "Оцените симптом в покое и после небольшой нагрузки: разница говорит о запасе больше, чем одно наблюдение.",
  ],
  [
    "какие причины исключить",
    "Симптом неспецифичен. До вывода о сердечной недостаточности исключите болезни лёгких, почек, щитовидной железы и анемию.",
  ],
  [
    "что записать в карту",
    "Запишите исходное состояние словами пациента и числом, которое можно сравнить на следующем визите.",
  ],
  [
    "когда направить к кардиологу без ожидания планового визита, если состояние меняется быстрее, чем пациент успевает это описать, а домашние записи за неделю расходятся с данными осмотра",
    "Быстрое нарастание симптома за несколько дней — повод не ждать планового визита.\n\nОбъясните пациенту, какое изменение считать быстрым, и дайте номер, по которому он сообщит о нём.",
  ],
];

const VOLUME_CARDS: readonly Card[] = CARD_ANGLES.flatMap(([angle, text], a) =>
  CARD_SUBJECTS.map((subject, s) => ({
    title: `${subject}: ${angle}`,
    text,
    ...(a === 1 && s % 2 === 0
      ? {
          image: {
            name: `cover-${s + 1}` as GoldenFeedImageName,
            alt: `Иллюстрация к карточке «${subject}»`,
          },
        }
      : {}),
  })),
);

/** Ten visits, each a question and its review: twenty stages. */
const VOLUME_VISITS: readonly (readonly [
  visit: string,
  prompt: string,
  options: readonly string[],
  review: string,
])[] = [
  [
    "Мужчина, 67 лет, инфаркт миокарда пять лет назад. За месяц стал останавливаться на втором этаже, к вечеру отекают голени. Спит на двух подушках.",
    "Какое исследование назначите первым?",
    [
      "ЭКГ и натрийуретический пептид",
      "КТ органов грудной клетки",
      "Нагрузочную пробу",
      "Суточное мониторирование давления",
      "Спирометрию",
      "Исследования не нужны: сразу назначу диуретик и оценю, как изменятся отёки и переносимость нагрузки через две недели",
    ],
    "ЭКГ и натрийуретический пептид доступны сразу и помогают решить, насколько срочно нужна эхокардиография.",
  ],
  [
    "На ЭКГ — рубцовые изменения, ритм синусовый, 88 в минуту. Натрийуретический пептид повышен.",
    "Что дальше?",
    ["Эхокардиография", "Повторный анализ через три месяца"],
    "Повышенный пептид при таких жалобах — показание к эхокардиографии в ближайшие дни.",
  ],
  [
    "Фракция выброса левого желудочка — 34 %. Давление 128/78 мм рт. ст., калий и креатинин в норме.",
    "Как вы назовёте этот вариант?",
    [
      "Сердечная недостаточность со сниженной фракцией выброса",
      "Сердечная недостаточность с сохранённой фракцией выброса",
    ],
    "Фракция 40 % и ниже — сниженная. От этого зависит выбор базовой терапии.",
  ],
  [
    "Пациент спрашивает, надолго ли лечение: «Отёки пройдут — и можно бросить?»",
    "Что вы ответите?",
    [
      "Лечение постоянное, оно влияет на прогноз, а не только на отёки",
      "Да, после исчезновения отёков препараты можно отменить",
      "Решим через год",
    ],
    "Понимание цели лечения — главное условие того, что пациент не прекратит его сам.",
  ],
  [
    "Через две недели одышка меньше. Давление 104/66 мм рт. ст., головокружения нет.",
    "Нужно ли снижать дозы?",
    [
      "Нет: низкое давление без симптомов не повод отступать",
      "Да: давление ниже 110 требует отмены",
    ],
    "Без симптомов такое давление допустимо. Дозы меняют по самочувствию и анализам.",
  ],
  [
    "Калий — 5,3 ммоль/л, креатинин вырос на 15 % от исходного.",
    "Ваши действия?",
    [
      "Продолжу терапию и повторю анализ через одну–две недели",
      "Отменю все препараты",
    ],
    "Умеренный рост креатинина в начале терапии ожидаем. Его контролируют, а не отменяют лечение.",
  ],
  [
    "Жена звонит: за три дня пациент прибавил два с половиной килограмма и снова спит сидя.",
    "Как вы поступите?",
    [
      "Приглашу сегодня: это признаки задержки жидкости",
      "Попрошу дождаться планового визита",
    ],
    "Быстрая прибавка массы за несколько дней — ранний признак декомпенсации.",
  ],
  [
    "На осмотре выясняется: неделю назад пациент начал принимать ибупрофен от боли в колене.",
    "Что сделаете с ибупрофеном?",
    ["Отменю и подберу другое обезболивание", "Оставлю: доза небольшая"],
    "Нестероидные противовоспалительные препараты задерживают натрий и воду и способны вызвать декомпенсацию.",
  ],
  [
    "Через месяц состояние стабильно. Пациент хочет вернуться к прогулкам.",
    "Что посоветуете?",
    ["Регулярную ходьбу с постепенным увеличением нагрузки", "Полный покой"],
    "Дозированная нагрузка при стабильном состоянии улучшает её переносимость и качество жизни.",
  ],
  [
    "Вы составляете план наблюдения на полгода.",
    "Что пациент контролирует дома каждый день?",
    [
      "Массу тела утром, давление и пульс",
      "Только давление",
      "Ничего: достаточно визитов раз в полгода",
    ],
    "Ежедневная масса тела замечает задержку жидкости раньше, чем одышка. Пациент знает, при каком изменении звонить.",
  ],
];

const VOLUME_STAGES: readonly Stage[] = VOLUME_VISITS.flatMap(
  ([text, prompt, options, review]) => [
    { text, question: { prompt, options } },
    { text: `Разбор. ${review}` },
  ],
);

const LESSONS = [
  {
    title: "Измерение давления: от манжеты до дневника",
    cards: {
      title: "Как измерить давление без ошибок",
      durationMin: 4,
      items: SCENARIO_CARDS,
    },
    case: {
      title: "Случай: 162/98 на первом приёме",
      durationMin: 6,
      items: SCENARIO_STAGES,
    },
    video: "Видеолекция: техника измерения",
    podcast: {
      title: "Что осталось за кадром",
      durationSec: GOLDEN_PODCAST_SECONDS.scenario,
    },
  },
  {
    title:
      "Сердечная недостаточность в амбулаторной практике: от первых жалоб до плана наблюдения на полгода",
    cards: {
      title:
        "Тридцать карточек о симптомах, которые пациент с сердечной недостаточностью описывает по-своему и поэтому упоминает только в конце приёма",
      durationMin: 25,
      items: VOLUME_CARDS,
    },
    case: {
      title:
        "Случай: мужчина 67 лет, который «просто стал медленнее ходить», — десять решений за полгода наблюдения",
      durationMin: 30,
      items: VOLUME_STAGES,
    },
    video: "Видеолекция: базовая терапия",
    podcast: {
      title:
        "Разговор с кардиологом о том, почему пациенты с сердечной недостаточностью прекращают лечение и что помогает им этого не делать",
      durationSec: GOLDEN_PODCAST_SECONDS.volume,
    },
  },
] as const;

export interface GoldenContentStepsCourse {
  course: typeof learningCourses.$inferInsert;
  module: typeof learningModules.$inferInsert;
  lessons: (typeof learningLessons.$inferInsert)[];
  steps: (typeof learningSteps.$inferInsert)[];
}

/** The content-steps course of `schoolId`, at `position` among its courses. */
export function buildGoldenContentStepsCourse(
  created: Date,
  schoolId: string,
  position: number,
): GoldenContentStepsCourse {
  const projectId = golden.projects.publishedSchool.id;
  const stamps = { version: 1, createdAt: created, updatedAt: created };
  const moduleOrdinal = COURSE_ORDINAL * 100 + 1;
  const moduleId = goldenUuid(GOLDEN_GROUP.learningModules, moduleOrdinal);
  const out: GoldenContentStepsCourse = {
    course: {
      id: GOLDEN_CONTENT_STEPS_COURSE.id,
      schoolId,
      projectId,
      slug: GOLDEN_CONTENT_STEPS_COURSE.slug,
      title: "Карточки, подкаст и клинический случай",
      state: "published",
      description:
        "Два урока: короткие карточки, клинический случай с вашими решениями, видеолекция и подкаст, который можно слушать рядом с уроком.",
      academicHours: 2,
      documentKind: "none",
      partnerOrganisationId: null,
      position,
      firstPublishedAt: created,
      ...stamps,
    },
    module: {
      id: moduleId,
      courseId: GOLDEN_CONTENT_STEPS_COURSE.id,
      position: 1,
      title: "Практика амбулаторного приёма",
      ...stamps,
    },
    lessons: [],
    steps: [],
  };
  LESSONS.forEach((lesson, l) => {
    const lessonOrdinal = moduleOrdinal * 10 + l + 1;
    const lessonId = goldenUuid(GOLDEN_GROUP.learningLessons, lessonOrdinal);
    out.lessons.push({
      id: lessonId,
      moduleId,
      projectId,
      position: l + 1,
      title: lesson.title,
      description: "",
      teaser: "",
      state: "published",
      ...stamps,
    });
    const stepOrdinal = (s: number) => lessonOrdinal * 10 + s;
    const base = (s: number) => ({
      id: goldenUuid(GOLDEN_GROUP.learningSteps, stepOrdinal(s)),
      lessonId,
      position: s,
      ...stamps,
    });
    out.steps.push(
      {
        ...base(1),
        type: "microlearning",
        title: lesson.cards.title,
        durationMin: lesson.cards.durationMin,
        payload: {
          cards: lesson.cards.items.map((card, i) => {
            const cardId = goldenUuid(
              GOLDEN_GROUP.learningCards,
              stepOrdinal(1) * 100 + i + 1,
            );
            return {
              cardId,
              title: card.title,
              text: card.text,
              image: card.image
                ? {
                    ref: goldenCardImageKey(cardId, card.image.name),
                    alt: card.image.alt,
                  }
                : null,
            };
          }),
        },
      },
      {
        ...base(2),
        type: "clinical-case",
        title: lesson.case.title,
        durationMin: lesson.case.durationMin,
        payload: {
          stages: lesson.case.items.map((stage, i) => {
            const stageOrdinal = stepOrdinal(2) * 100 + i + 1;
            return {
              stageId: goldenUuid(
                GOLDEN_GROUP.learningCaseStages,
                stageOrdinal,
              ),
              text: stage.text,
              question: stage.question
                ? {
                    prompt: stage.question.prompt,
                    options: stage.question.options.map((label, o) => ({
                      optionId: goldenUuid(
                        GOLDEN_GROUP.learningCaseOptions,
                        stageOrdinal * 10 + o + 1,
                      ),
                      label,
                    })),
                  }
                : null,
            };
          }),
        },
      },
      {
        ...base(3),
        type: "video",
        title: lesson.video,
        durationMin: 1,
        payload: { durationSec: 60 },
        provider: "youtube",
        embedRef: "dQw4w9WgXcQ",
      },
      {
        ...base(4),
        type: "podcast",
        title: lesson.podcast.title,
        durationMin: lesson.podcast.durationSec / 60,
        companion: true,
        payload: { durationSec: lesson.podcast.durationSec },
        mediaRef: goldenPodcastKey(lesson.podcast.durationSec),
        mediaContentType: GOLDEN_PODCAST_CONTENT_TYPE,
        mediaSizeBytes: goldenSilentMp3(lesson.podcast.durationSec).byteLength,
      },
    );
  });
  return out;
}
