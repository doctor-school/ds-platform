import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import type { CongressParticipantCard } from "@ds/schemas";
import messages from "../messages/ru.json";
import { CardFacts } from "./participant-card-panel";

const entry = (present: boolean, at: string) => ({
  present,
  at,
  actor: "Администратор",
  source: "admin-ui",
});

const CARD: CongressParticipantCard = {
  registrationId: "11111111-1111-4111-8111-111111111111",
  surname: "Иванова",
  firstName: "Анна",
  patronymic: null,
  fullName: "Иванова Анна",
  specialtyName: null,
  workplace: null,
  city: null,
  region: null,
  phone: null,
  email: null,
  registeredAt: "2027-05-01T09:00:00.000Z",
  intakeOrigin: "desk",
  consents: [],
  confirmationMail: { status: null, at: null },
  possibleDuplicate: false,
  attendance: [
    { day: "2027-06-09", present: null, history: [] },
    {
      day: "2027-06-01",
      present: false,
      former: true,
      history: [
        entry(true, "2027-06-01T09:00:00.000Z"),
        entry(false, "2027-06-08T09:00:00.000Z"),
      ],
    },
  ],
};

describe("044 EARS-36 the card's history of a former day", () => {
  it("044 EARS-36: a cleared former day keeps its history, headed as a former day, and has no box", () => {
    const html = renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale: "ru",
        messages,
        timeZone: "Europe/Moscow",
        children: createElement(CardFacts, {
          card: CARD,
          eventId: "e",
          onMarked: () => {},
          onForbidden: () => {},
        }),
      }),
    );
    expect(html).not.toContain("attendance-former");
    expect(html.match(/<input/g)).toHaveLength(1);
    expect(html).toContain("История отметок (2)");
    const former = html.slice(
      html.indexOf("participant-card-history-2027-06-01"),
    );
    expect(former).toMatch(/<h4[^>]*>01\.06\.2027 — прежний день мероприятия</);
    expect(
      former.match(/data-testid="participant-card-history-entry"/g),
    ).toHaveLength(2);
    expect(former).toContain("снял");
  });
});
