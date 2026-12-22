import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../messages/ru.json";
import { AttendanceCell } from "./attendance-cell";

const DAYS = ["2027-06-09"];

function render(
  attendance: Array<{ day: string; present: boolean; former?: true }>,
): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: "ru",
      messages,
      timeZone: "Europe/Moscow",
      children: createElement(AttendanceCell, {
        eventId: "e",
        registrationId: "r",
        days: DAYS,
        attendance,
        onMarked: () => {},
        onForbidden: () => {},
      }),
    }),
  );
}

/** The `<input>` of one day's box. */
function box(html: string, day: string): string | undefined {
  return html
    .match(/<input[^>]*>/g)
    ?.find((input) => input.includes(`data-testid="attendance-${day}"`));
}

describe("044 EARS-34 the «Присутствие» cell and former days", () => {
  it("044 EARS-34: a mark on a former day has its own labelled group with a checked box and the full date", () => {
    const html = render([
      { day: "2027-06-09", present: false },
      { day: "2027-06-01", present: true, former: true },
    ]);
    const former = html.indexOf('data-testid="attendance-former"');
    expect(former).toBeGreaterThan(html.indexOf("attendance-2027-06-09"));
    expect(html.indexOf("attendance-2027-06-01")).toBeGreaterThan(former);
    expect(html).toContain("Прежние дни мероприятия");
    expect(html).toContain("01.06.2027");
    expect(box(html, "2027-06-01")).toMatch(/ checked=""/);
    expect(box(html, "2027-06-01")).not.toMatch(/ disabled=""/);
    expect(box(html, "2027-06-01")).toContain(
      "прежний день мероприятия, отметку можно только снять",
    );
  });

  it("044 EARS-34: a former day whose mark is cleared has no box", () => {
    const html = render([
      { day: "2027-06-09", present: false },
      { day: "2027-06-01", present: false, former: true },
    ]);
    expect(box(html, "2027-06-01")).toBeUndefined();
    expect(html).not.toContain("attendance-former");
  });

  it("044 EARS-34: a registrant with no former mark sees only the event's days", () => {
    const html = render([{ day: "2027-06-09", present: true }]);
    expect(html).not.toContain("attendance-former");
    expect(html.match(/<input/g)).toHaveLength(1);
  });
});
