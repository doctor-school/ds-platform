import { z } from "zod";

/**
 * 044 EARS-34 — the contract of the registrar's per-day attendance mark
 * (`PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day`).
 *
 * One verb for both directions: `present: true` marks the participant present
 * on that day of the event, `present: false` clears the mark. Writing the value the
 * day already holds is an idempotent no-op (200, no ledger row).
 *
 * The allowed days are the days of the event: the deployment's
 * `CONGRESS_SIGNUP_EVENT_DAYS` for the configured congress, the event's own
 * Moscow calendar days for any other. This schema checks only that `day` IS a
 * calendar date; a date the event does not have is refused by the service (422
 * `CONGRESS_DAY_UNKNOWN`), except that a mark standing on a former day of the
 * event can be cleared.
 */

/** An ISO calendar date (`YYYY-MM-DD`) — a day of the event, never an instant. */
export const CongressDaySchema = z.iso.date();

/** Path parameters of the attendance route (the event key is the roster's). */
export const CongressAttendanceParamsSchema = z.object({
  registrationId: z.uuid(),
  day: CongressDaySchema,
});
export type CongressAttendanceParams = z.infer<
  typeof CongressAttendanceParamsSchema
>;

/** Body: the mark's new value. */
export const CongressAttendanceRequestSchema = z.strictObject({
  present: z.boolean(),
});
export type CongressAttendanceRequest = z.infer<
  typeof CongressAttendanceRequestSchema
>;

/** Response: the day's value after the write. */
export const CongressAttendanceResponseSchema = z.object({
  registrationId: z.uuid(),
  day: CongressDaySchema,
  present: z.boolean(),
});
export type CongressAttendanceResponse = z.infer<
  typeof CongressAttendanceResponseSchema
>;

/**
 * 044 EARS-34 — set on a day the event no longer has (it was moved after the
 * mark was made); absent on a day of the event. Such a day is listed only while
 * its mark stands, and the mark can only be cleared.
 */
export const CongressFormerDaySchema = z.literal(true).optional();

/** One day's attendance of one roster row. */
export const CongressDayAttendanceSchema = z.object({
  day: CongressDaySchema,
  present: z.boolean(),
  former: CongressFormerDaySchema,
});
export type CongressDayAttendance = z.infer<typeof CongressDayAttendanceSchema>;

/** The machine code of the «not a day of this event» refusal. */
export const CONGRESS_DAY_UNKNOWN = "CONGRESS_DAY_UNKNOWN" as const;
