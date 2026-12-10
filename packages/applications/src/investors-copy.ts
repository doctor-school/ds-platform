import { INVESTOR_REQUEST_CONSENT } from "@ds/schemas";

/**
 * 034 — the RU copy of the «Инвесторам» page (034-requirements EARS-1…8;
 * wording from the owner's Stage A canvas `design-source/academy-invest.dc.html`
 * at «Объём» = «срез 1», «Заявка» = А, «Вход» = гость, with the owner's
 * Stage-A pick). The consent row reads the contract's own text, so the page
 * and the intake hold one value. The failure banner is 033's wording (034
 * design decision 5), read from `applicationsCopy`.
 */
export const investorsCopy = {
  header: {
    breadcrumbHome: "Академия",
    breadcrumbHere: "Инвесторам",
    breadcrumbLabel: "Навигационная цепочка",
    eyebrow: "Путь инвестора · шаг «понял модель»",
    open: "приём заявок открыт",
    title: "Инвесторам",
    lead: "Как устроено участие: вы входите в проект — эксперты производят обучение — врачи учатся.",
    pathLabel: "Путь инвестора",
    path: [
      "узнал",
      "понял модель",
      "проверил доверие",
      "договор вне платформы",
      "работает в кабинете",
    ],
    /** The index of «понял модель» in `path`. */
    pathCurrent: 1,
    here: " · вы здесь",
  },
  how: {
    title: "Как это работает",
    steps: [
      {
        title: "Вы инвестируете в проект",
        text: "Школу, курс или конгресс — проекты Академии собраны в разделе «Проекты».",
      },
      {
        title: "Эксперты производят обучение",
        text: "Результаты проекта попадают на doctor.school и расходятся по врачам вашей аудитории.",
      },
      {
        title: "Вы видите результат",
        text: "Внимание врачей, аналитика и отчёт по проекту.",
      },
    ],
    terms: "Условия участия — в коммерческом предложении.",
  },
  gains: {
    title: "Что получает инвестор",
    items: [
      {
        title: "Аналитика внимания врачей",
        text: "Статистика по врачам и их вниманию к результатам проекта.",
      },
      {
        title: "Состав аудитории",
        text: "Без контактных данных — врачи аудитории по специальностям и регионам.",
      },
      {
        title: "Опросы и исследования",
        text: "Опросы и маркетинговые исследования, проводимые на платформе.",
      },
      {
        title: "Один партнёр у проекта",
        text: "Партнёрство — годовой контракт: у проекта один партнёр.",
      },
    ],
  },
  deal: {
    title: "Как оформляются отношения",
    text: "Участие оформляется договором вне платформы. Платформа ведёт прозрачный учёт по проекту, а партнёрство — годовой контракт: у проекта один партнёр.",
    ledgerLabel: "Учёт по проекту",
    ledger: ["договор", "→ учёт по проекту", "→ отчёт"],
  },
  next: {
    title: "Следующий шаг",
    heading: "Обсудить проект — оставить заявку",
    lead: "Команда Академии ответит и соберёт коммерческое предложение.",
    /** EARS-11: the one onward link slice 1 has — the Academy project catalog. */
    projectsLead: "Во что инвестировать — ",
    projectsLink: "Проекты",
    projectsHref: "/projects",
  },
  form: {
    optional: "необязательно",
    organisation: "Организация",
    organisationPlaceholder: "ООО «Партнёр А»",
    fullName: "ФИО",
    fullNamePlaceholder: "Иванова Анна Сергеевна",
    role: "Роль в организации",
    rolePlaceholder: "Руководитель направления",
    email: "Рабочая почта",
    emailPlaceholder: "a.ivanova@partner-a.ru",
    phone: "Телефон",
    phonePlaceholder: "+7 900 000-00-00",
    task: "Задача",
    taskPlaceholder:
      "Например: продвигаем линейку для регенеративной медицины, ищем проект под аудиторию травматологов",
    consent: {
      label: INVESTOR_REQUEST_CONSENT.label,
      hint: INVESTOR_REQUEST_CONSENT.line,
      policy: INVESTOR_REQUEST_CONSENT.policyLinkLabel,
    },
    submit: "Отправить заявку",
    sending: "Отправляем…",
  },
  errors: {
    required: "Заполните поле",
    emailMalformed: "Похоже, в адресе опечатка",
    tooLong: (max: number) => `Не длиннее ${max} знаков`,
    invalid: "Проверьте значение",
    consentRequired: "Отметьте согласие — без него заявку не отправить.",
    consentStale:
      "Текст согласия обновился — обновите страницу и отметьте согласие снова.",
    botProtection:
      "Не удалось подтвердить, что заявку отправляет человек. Попробуйте ещё раз.",
    refused:
      "Заявку не удалось отправить. Обновите страницу и попробуйте снова.",
  },
  sent: {
    title: "Запрос отправлен",
    text: "Команда Академии свяжется с вами и подготовит коммерческое предложение. Письмо «Заявка получена» придёт на указанную почту.",
    another: "Отправить ещё одну заявку",
  },
} as const;
