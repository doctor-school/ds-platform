"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@ds/design-system";
import { FormError } from "@ds/design-system/form";
import {
  attendanceFailureKind,
  congressDayLongLabel,
  congressDayShortLabel,
  formatRosterDay,
  type AttendanceFailureKind,
} from "@/lib/congress-roster";
import { putCongressAttendance } from "@/providers/data-provider";

/**
 * 044 EARS-34 — the roster's «Присутствие» cell: one `Checkbox` per event
 * day, visible label «23.04», accessible name «23.04 — присутствие 23 апреля»
 * (the visible text leads the name — WCAG 2.5.3 label-in-name). A click
 * is the whole act — no save button: the box flips at once, the PUT follows,
 * and the box stays disabled while it is in flight. A refused mark reverts the
 * box and says so on the control (`aria-invalid`) and in one short line:
 * - `forbidden` (grant/session gone) — never retried; the page re-reads its
 *   list, whose own refusal then replaces the roster (`onForbidden`);
 * - `unavailable` (IdP revalidation / network down) — retryable copy;
 * - `failed` — anything else.
 * A successful mark re-asserts the confirmed value (a list re-read landing
 * mid-flight cannot leave the box stale) and calls `onMarked`: the page
 * re-reads its list after every mark, so the other render of the same row
 * (`DataTable` draws the table and the phone cards) adopts it too, and under a
 * presence filter the row leaves or joins the filtered set.
 *
 * A mark on a day the event no longer has (`former`) stands in its own labelled
 * group below, with the year, since the event may have moved to the same date of
 * another one. Its box only clears: once unchecked it stays disabled until the
 * re-read drops it; a former day whose mark is cleared has no box.
 */
export function AttendanceCell({
  eventId,
  registrationId,
  days,
  attendance,
  onMarked,
  onForbidden,
}: {
  eventId: string;
  registrationId: string;
  days: string[];
  attendance: Array<{ day: string; present: boolean; former?: true }>;
  onMarked: () => void;
  onForbidden: () => void;
}) {
  const t = useTranslations("congressRoster");
  const serverMarks = () =>
    Object.fromEntries(attendance.map((mark) => [mark.day, mark.present]));
  const [marks, setMarks] = useState<Record<string, boolean>>(serverMarks);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState<{
    day: string;
    kind: AttendanceFailureKind;
  } | null>(null);

  // A re-read of the list (paging, filter, refetch) is the new truth — adopted
  // during render when the server's marks change (React's "adjust state on a
  // prop change" pattern, no effect round-trip).
  const attendanceKey = JSON.stringify(attendance);
  const [seenKey, setSeenKey] = useState(attendanceKey);
  if (seenKey !== attendanceKey) {
    setSeenKey(attendanceKey);
    setMarks(serverMarks());
  }

  async function toggle(day: string, present: boolean) {
    setFailure(null);
    setMarks((current) => ({ ...current, [day]: present }));
    setPending((current) => ({ ...current, [day]: true }));
    const result = await putCongressAttendance(
      eventId,
      registrationId,
      day,
      present,
    );
    setPending((current) => ({ ...current, [day]: false }));
    if (result.ok) {
      setMarks((current) => ({ ...current, [day]: present }));
      onMarked();
      return;
    }
    setMarks((current) => ({ ...current, [day]: !present }));
    const kind = attendanceFailureKind(result.status);
    setFailure({ day, kind });
    if (kind === "forbidden") onForbidden();
  }

  const formerDays = attendance.flatMap((mark) =>
    mark.former && mark.present ? [mark.day] : [],
  );
  const box = (
    day: string,
    label: string,
    text: ReactNode,
    clearOnly = false,
  ) => {
    const checked = marks[day] ?? false;
    return (
      <Checkbox
        key={day}
        checked={checked}
        disabled={(pending[day] ?? false) || (clearOnly && !checked)}
        aria-label={label}
        aria-invalid={failure?.day === day ? true : undefined}
        data-testid={`attendance-${day}`}
        onChange={(event) => void toggle(day, event.target.checked)}
      >
        {text}
      </Checkbox>
    );
  };

  return (
    <div className="flex flex-col gap-1" data-testid="attendance-cell">
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {days.map((day) =>
          box(
            day,
            t("attendance.dayLabel", {
              short: congressDayShortLabel(day),
              day: congressDayLongLabel(day),
            }),
            congressDayShortLabel(day),
          ),
        )}
      </div>
      {formerDays.length > 0 ? (
        <div
          className="mt-1 flex flex-col gap-1"
          data-testid="attendance-former"
        >
          <span className="text-sm text-muted-foreground">
            {t("attendance.formerDays")}
          </span>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {formerDays.map((day) =>
              box(
                day,
                t("attendance.formerDayLabel", { date: formatRosterDay(day) }),
                formatRosterDay(day),
                true,
              ),
            )}
          </div>
        </div>
      ) : null}
      {failure ? (
        <FormError data-testid="attendance-error">
          {t(`errors.attendance.${failure.kind}`)}
        </FormError>
      ) : null}
    </div>
  );
}
