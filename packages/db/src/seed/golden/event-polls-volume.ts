// 052 (#5025) — the polls of a live event and an ended one, at volume.
//
// `golden.events.live` shows viewers its number of participants and
// `golden.events.pastWithRecording` hides it (052 EARS-8). A voter is a viewer
// registered for the event, so this half also registers 400 non-login doctors
// for both: the learners of `learning-results.ts` and {@link GOLDEN_ROOM_VIEWERS}
// more. One registration in ten is cancelled, and a cancelled one never votes.
// The login doctors (the worker pool) have no vote, so a drive can cast one.
//
// No randomness: every choice is a function of the voter's position, every
// instant a share of the event's own time on air.

import type {
  eventPollOptions,
  eventPolls,
  eventPollVoteOptions,
  eventPollVotes,
} from "../../schema/event-polls.js";
import type { NewEvent } from "../../schema/events.js";
import type { NewRegistration } from "../../schema/registrations.js";
import { golden, goldenUuid, GOLDEN_GROUP } from "./ids.js";
import {
  buildGoldenNonLoginDoctors,
  GOLDEN_LEARNERS,
  goldenLearnerId,
  type GoldenLearners,
} from "./learning-results.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";

/** Doctors who hold no learning result and only came to the two events. */
export const GOLDEN_ROOM_VIEWERS = 206;

const REGISTRANTS = GOLDEN_LEARNERS + GOLDEN_ROOM_VIEWERS;
const REGISTRATION_ORDINAL_BASE = 5_025_000;
const MS_MINUTE = 60_000;
const MS_HOUR = 60 * MS_MINUTE;
const MS_DAY = 24 * MS_HOUR;

interface PollPlan {
  question: string;
  kind: "single" | "multiple";
  /**
   * Each option with its weight in percent: of the voters who choose it, for
   * «Несколько ответов»; for «Один ответ» the weights add up to 100.
   */
  options: readonly (readonly [label: string, weight: number])[];
  /** Minutes on air; a poll without them is a draft. */
  run?: {
    opened: number;
    /** null = «Без ограничения». */
    closes: number | null;
    closed?: { at: number; by: "staff" | "deadline" | "event_end" };
    votes: number;
  };
}

/** The live event is on air for 15 minutes at the pin (`goldenLiveStart`). */
const LIVE_MINUTES = 15;
const LIVE_POLLS: readonly PollPlan[] = [
  {
    question:
      "Когда вы назначаете эхокардиографию при впервые выявленной артериальной гипертензии?",
    kind: "single",
    options: [
      ["Всем без исключения", 34],
      ["При изменениях на ЭКГ", 41],
      ["При одышке или отёках", 19],
      ["Почти никогда", 6],
    ],
    run: {
      opened: 1,
      closes: 4,
      closed: { at: 4, by: "deadline" },
      votes: 248,
    },
  },
  {
    question: "Какую тему разобрать в следующем эфире?",
    kind: "single",
    options: [
      ["Липидснижающая терапия", 40],
      ["Антикоагулянты у пожилых", 35],
      ["Хроническая сердечная недостаточность", 25],
    ],
    run: { opened: 5, closes: 8, closed: { at: 6, by: "staff" }, votes: 0 },
  },
  {
    question:
      "Что в вашей практике чаще всего мешает достичь целевого уровня холестерина ЛПНП при очень высоком сердечно-сосудистом риске? Отметьте все подходящие варианты.",
    kind: "multiple",
    options: [
      [
        "Пациенты прекращают приём статина после первого месяца, потому что чувствуют себя хорошо и не видят смысла в продолжении терапии",
        62,
      ],
      [
        "Дозу статина не повышают до максимально переносимой: врач и пациент останавливаются на стартовой и не возвращаются к вопросу",
        48,
      ],
      [
        "Боязнь побочных эффектов: пациент прочитал о мышечных болях и поражении печени и отказывается от препарата ещё до начала приёма",
        55,
      ],
      [
        "Контроль липидного профиля через 4–12 недель после назначения не проводится, и о недостаточном эффекте никто не узнаёт",
        37,
      ],
      [
        "Комбинированная терапия с эзетимибом назначается слишком поздно, хотя расчёт заранее показывает, что одного статина не хватит",
        29,
      ],
      [
        "Ингибиторы PCSK9 недоступны в регионе или требуют долгого оформления через врачебную комиссию",
        33,
      ],
      [
        "На амбулаторном приёме не остаётся времени объяснить, зачем нужна пожизненная терапия и какие значения считаются целевыми",
        44,
      ],
      [
        "Рекомендации стационара и поликлиники расходятся, и после выписки схема лечения меняется без видимой причины",
        18,
      ],
      [
        "Вторичные причины дислипидемии — гипотиреоз, нефротический синдром, приём других препаратов — остаются невыявленными",
        9,
      ],
      [
        "Затрудняюсь выделить одну причину: в моей практике целевых значений достигает большинство пациентов этой группы риска",
        4,
      ],
    ],
    run: {
      opened: 7,
      closes: null,
      closed: { at: 11, by: "staff" },
      votes: 336,
    },
  },
  {
    question:
      "Что вы оцениваете в первую очередь перед назначением антикоагулянта при фибрилляции предсердий?",
    kind: "single",
    options: [
      ["Риск инсульта по шкале CHA₂DS₂-VASc", 57],
      ["Риск кровотечения по шкале HAS-BLED", 21],
      ["Клиренс креатинина", 16],
      ["Лекарственные взаимодействия", 6],
    ],
    run: { opened: 12, closes: null, votes: 143 },
  },
  {
    question:
      "Какие препараты вы включаете в стартовую терапию хронической сердечной недостаточности со сниженной фракцией выброса?",
    kind: "multiple",
    options: [
      ["Ингибитор АПФ или АРНИ", 0],
      ["Бета-блокатор", 0],
      ["Антагонист минералокортикоидных рецепторов", 0],
      ["Ингибитор SGLT2", 0],
      ["Петлевой диуретик", 0],
    ],
  },
];

const ENDED_POLLS: readonly PollPlan[] = [
  {
    question: "Как вы измеряете артериальное давление на первичном приёме?",
    kind: "single",
    options: [
      ["Один раз на одной руке", 23],
      ["Дважды на одной руке", 31],
      ["На обеих руках, затем повторно на руке с большим значением", 46],
    ],
    run: {
      opened: 5,
      closes: 8,
      closed: { at: 8, by: "deadline" },
      votes: 211,
    },
  },
  {
    question:
      "Какие методы вы используете, чтобы подтвердить диагноз артериальной гипертензии?",
    kind: "multiple",
    options: [
      ["Повторные измерения на приёме", 71],
      ["Дневник самоконтроля дома", 64],
      ["Суточное мониторирование АД", 52],
      ["Измерение на другом аппарате", 12],
    ],
    run: {
      opened: 20,
      closes: 30,
      closed: { at: 27, by: "staff" },
      votes: 267,
    },
  },
  {
    question: "Изменит ли этот эфир вашу практику?",
    kind: "single",
    options: [
      ["Да, уже на ближайшем приёме", 58],
      ["Частично", 33],
      ["Нет, я уже работаю так", 9],
    ],
    run: {
      opened: 52,
      closes: null,
      closed: { at: 60, by: "event_end" },
      votes: 189,
    },
  },
  {
    question: "Через сколько недель вы оцениваете эффект стартовой терапии?",
    kind: "single",
    options: [
      ["Через 2 недели", 0],
      ["Через 4 недели", 0],
      ["Через 3 месяца", 0],
    ],
  },
];

/** The accounts of the viewers who are no learners; the learners have theirs. */
export function buildGoldenRoomViewers(now: Date): GoldenLearners {
  return buildGoldenNonLoginDoctors(now, GOLDEN_LEARNERS, GOLDEN_ROOM_VIEWERS);
}

export interface GoldenEventPollsVolume {
  registrations: NewRegistration[];
  eventPolls: (typeof eventPolls.$inferInsert)[];
  eventPollOptions: (typeof eventPollOptions.$inferInsert)[];
  eventPollVotes: (typeof eventPollVotes.$inferInsert)[];
  eventPollVoteOptions: (typeof eventPollVoteOptions.$inferInsert)[];
}

/** Positions of the options voter `v` chose. */
function choice(plan: PollPlan, v: number): number[] {
  if (plan.kind === "single") {
    let left = (v * 61) % 100;
    return [
      plan.options.findIndex(([, weight]) => {
        left -= weight;
        return left < 0;
      }),
    ];
  }
  const chosen = plan.options.flatMap(([, weight], o) =>
    (v * 61 + Math.floor(v / 100) * 7 + o * 37) % 100 < weight ? [o] : [],
  );
  return chosen.length > 0 ? chosen : [v % plan.options.length];
}

/** Builds the two events' registrations, polls and votes from their own rows. */
export function buildGoldenEventPollsVolume(
  now: Date,
  events: readonly NewEvent[],
): GoldenEventPollsVolume {
  const out: GoldenEventPollsVolume = {
    registrations: [],
    eventPolls: [],
    eventPollOptions: [],
    eventPollVotes: [],
    eventPollVoteOptions: [],
  };
  const live = events.find((e) => e.id === golden.events.live.id)!;
  const ended = events.find(
    (e) => e.id === golden.events.pastWithRecording.id,
  )!;
  const endedAt = ended.liveAt!.getTime() + ended.durationMin! * MS_MINUTE;
  const contours = [
    {
      event: live,
      until: now.getTime(),
      span: LIVE_MINUTES,
      polls: LIVE_POLLS,
    },
    {
      event: ended,
      until: endedAt,
      span: ended.durationMin!,
      polls: ENDED_POLLS,
    },
  ];
  let n = 0;
  contours.forEach(({ event, until, span, polls }, e) => {
    const eventId = event.id!;
    const start = event.liveAt!.getTime();
    // A pin just after 00:00 МСК shortens the time on air: the minutes shrink
    // with it, and no instant is ahead of the pin.
    const onAir = (minute: number) =>
      new Date(start + ((until - start) * minute) / span);

    const voters: string[] = [];
    for (let i = 0; i < REGISTRANTS; i++) {
      const userId = goldenLearnerId(i);
      const registeredAt = new Date(
        start - (1 + (i % 25)) * MS_DAY - (i % 24) * MS_HOUR,
      );
      const cancelled = i % 10 === 7;
      if (!cancelled) voters.push(userId);
      out.registrations.push({
        id: goldenUuid(
          GOLDEN_GROUP.registrations,
          REGISTRATION_ORDINAL_BASE + e * 1000 + i,
        ),
        userId,
        eventId,
        registeredAt,
        recordStatus: cancelled ? "retired" : "active",
        ...(cancelled
          ? { deletedAt: new Date(registeredAt.getTime() + 12 * MS_HOUR) }
          : {}),
      });
    }

    for (const plan of polls) {
      const pollId = goldenUuid(
        GOLDEN_GROUP.eventPolls,
        GOLDEN_VOLUME_ORDINAL_BASE + n,
      );
      const optionId = (position: number) =>
        goldenUuid(
          GOLDEN_GROUP.eventPollOptions,
          GOLDEN_VOLUME_ORDINAL_BASE + n * 100 + position,
        );
      // Staff prepared the polls the day before.
      const createdAt = new Date(start - MS_DAY + n * MS_MINUTE);
      const { run } = plan;
      const openedAt = run ? onAir(run.opened) : null;
      const closedAt = run?.closed ? onAir(run.closed.at) : null;
      out.eventPolls.push({
        id: pollId,
        eventId,
        question: plan.question,
        kind: plan.kind,
        state: closedAt ? "closed" : openedAt ? "open" : "draft",
        openedAt,
        closesAt: run && run.closes !== null ? onAir(run.closes) : null,
        closedAt,
        closedBy: run?.closed?.by ?? null,
        transitions: closedAt ? 2 : openedAt ? 1 : 0,
        recordStatus: "active",
        createdAt,
        updatedAt: closedAt ?? openedAt ?? createdAt,
      });
      plan.options.forEach(([label], position) =>
        out.eventPollOptions.push({
          id: optionId(position),
          pollId,
          position,
          label,
          recordStatus: "active",
          createdAt,
        }),
      );
      if (run && openedAt) {
        const first = openedAt.getTime();
        const last = closedAt?.getTime() ?? until;
        for (let v = 0; v < run.votes; v++) {
          const voteId = goldenUuid(
            GOLDEN_GROUP.eventPollVotes,
            GOLDEN_VOLUME_ORDINAL_BASE + n * 1000 + v,
          );
          // Most votes come right after the opening, the rest thin out.
          const share = ((v + 1) / (run.votes + 1)) ** 2;
          out.eventPollVotes.push({
            id: voteId,
            pollId,
            userId: voters[(n * 41 + v) % voters.length]!,
            receivedAt: new Date(Math.floor(first + (last - first) * share)),
          });
          for (const position of choice(plan, v))
            out.eventPollVoteOptions.push({
              voteId,
              optionId: optionId(position),
              pollId,
            });
        }
      }
      n += 1;
    }
  });
  return out;
}
