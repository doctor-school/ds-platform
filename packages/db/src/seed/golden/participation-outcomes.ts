import type { NewEvent } from "../../schema/events.js";
import type { learningFacts } from "../../schema/learning.js";
import type { NewParticipationOutcome } from "../../schema/participation-outcomes.js";
import type { registrationAttendance } from "../../schema/registration-attendance.js";
import type { NewRegistration } from "../../schema/registrations.js";

/**
 * ADR-0016 design §2.19 (#4491) — the outcome of every active registration on a
 * golden event of the platform that is over: what the end of the event would have
 * written from the rest of the dataset. The seed holds no room beats, so presence
 * is that of the `event-attended` facts: a doctor without one has 0 minutes, or
 * none on an event held only in person, and attended only by a desk mark. The
 * archive events have no registrations in the seed.
 */
export function buildGoldenParticipationOutcomes(input: {
  events: readonly NewEvent[];
  registrations: readonly NewRegistration[];
  registrationAttendance: readonly (typeof registrationAttendance.$inferInsert)[];
  learningFacts: readonly (typeof learningFacts.$inferInsert)[];
}): NewParticipationOutcome[] {
  const events = new Map(input.events.map((e) => [e.id, e]));
  const marked = new Set(
    input.registrationAttendance
      .filter((a) => a.present)
      .map((a) => a.registrationId),
  );
  const shares = new Map(
    input.learningFacts
      .filter((f) => f.kind === "event-attended")
      .map((f) => [
        `${f.personId}:${f.itemRef}`,
        (f.data as { share?: number }).share ?? 0,
      ]),
  );
  return input.registrations.flatMap((r): NewParticipationOutcome[] => {
    const event = events.get(r.eventId);
    if (
      !event ||
      event.origin === "legacy" ||
      (event.state !== "ended" && event.state !== "hidden") ||
      r.recordStatus === "retired"
    )
      return [];
    const registrationId = r.id!;
    const computedAt = new Date(
      event.startsAt.getTime() + event.durationMin * 60_000,
    );
    const share = shares.get(`${r.userId}:${r.eventId}`);
    return [
      {
        registrationId,
        attended: share !== undefined || marked.has(registrationId),
        minutes:
          share !== undefined
            ? Math.floor((share * event.durationMin) / 100)
            : event.participationFormat === "offline"
              ? null
              : 0,
        // The platform seed of `setting.presence.share` (migration 0060).
        completed: share !== undefined && share >= 30,
        basis: "computed",
        ruleVersion: 1,
        computedAt,
      },
    ];
  });
}
