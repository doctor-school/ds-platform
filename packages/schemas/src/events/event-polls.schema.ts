import { z } from "zod";

// 052 — polls of the broadcast room: the staff contracts (052-design «The
// admin», «Endpoints and access»).

export const EVENT_POLL_QUESTION_MAX = 300;
export const EVENT_POLL_OPTION_MAX = 150;
export const EVENT_POLL_OPTIONS_MIN = 2;
export const EVENT_POLL_OPTIONS_MAX = 10;
export const EVENT_POLL_DURATION_MIN_MINUTES = 1;
export const EVENT_POLL_DURATION_MAX_MINUTES = 180;
export const EVENT_POLL_DURATION_DEFAULT_MINUTES = 3;

export const EVENT_POLL_KINDS = ["single", "multiple"] as const;
export const EVENT_POLL_STATES = ["draft", "open", "closed"] as const;
export const EVENT_POLL_CLOSED_BY = ["staff", "deadline", "event_end"] as const;

export const EventPollKindSchema = z.enum(EVENT_POLL_KINDS);
export type EventPollKind = z.infer<typeof EventPollKindSchema>;
export const EventPollStateSchema = z.enum(EVENT_POLL_STATES);
export type EventPollState = z.infer<typeof EventPollStateSchema>;
export const EventPollClosedBySchema = z.enum(EVENT_POLL_CLOSED_BY);
export type EventPollClosedBy = z.infer<typeof EventPollClosedBySchema>;

/** What a viewer cannot tell apart is one option: case and spacing are ignored. */
const optionIdentity = (label: string): string =>
  label.replace(/\s+/g, " ").toLocaleLowerCase("ru");

const QuestionSchema = z.string().trim().min(1).max(EVENT_POLL_QUESTION_MAX);

const OptionsSchema = z
  .array(z.string().trim().min(1).max(EVENT_POLL_OPTION_MAX))
  .min(EVENT_POLL_OPTIONS_MIN)
  .max(EVENT_POLL_OPTIONS_MAX)
  .superRefine((labels, ctx) => {
    const seen = new Set<string>();
    labels.forEach((label, i) => {
      const identity = optionIdentity(label);
      if (identity !== "" && seen.has(identity)) {
        ctx.addIssue({
          code: "custom",
          path: [i],
          message: "options must be different",
          params: { code: "duplicate-option" },
        });
      }
      seen.add(identity);
    });
  });

/** `POST /v1/admin/events/:id/polls` (052 EARS-1). Options in the order given. */
export const CreateEventPollRequestSchema = z.strictObject({
  question: QuestionSchema,
  options: OptionsSchema,
  kind: EventPollKindSchema.default("single"),
});
export type CreateEventPollRequest = z.infer<
  typeof CreateEventPollRequestSchema
>;

/** `PATCH …/polls/:pollId` (052 EARS-1): a field left out keeps its value. */
export const UpdateEventPollRequestSchema = z.strictObject({
  question: QuestionSchema.optional(),
  options: OptionsSchema.optional(),
  kind: EventPollKindSchema.optional(),
});
export type UpdateEventPollRequest = z.infer<
  typeof UpdateEventPollRequestSchema
>;

/** `POST …/polls/:pollId/open` (052 EARS-2): `null` = «Без ограничения». */
export const OpenEventPollRequestSchema = z.strictObject({
  durationMinutes: z
    .number()
    .int()
    .min(EVENT_POLL_DURATION_MIN_MINUTES)
    .max(EVENT_POLL_DURATION_MAX_MINUTES)
    .nullable()
    .default(EVENT_POLL_DURATION_DEFAULT_MINUTES),
});
export type OpenEventPollRequest = z.infer<typeof OpenEventPollRequestSchema>;

/** `votes` and `percent` are null until the first opening. */
export const EventPollOptionAdminSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  votes: z.number().int().nonnegative().nullable(),
  /** Share of the voters who chose it, in whole percent (052 EARS-8). */
  percent: z.number().int().min(0).max(100).nullable(),
});
export type EventPollOptionAdmin = z.infer<typeof EventPollOptionAdminSchema>;

export const EventPollAdminSchema = z.object({
  id: z.uuid(),
  question: z.string(),
  kind: EventPollKindSchema,
  state: EventPollStateSchema,
  options: z.array(EventPollOptionAdminSchema),
  /** Number of people who voted; null until the first opening. */
  voters: z.number().int().nonnegative().nullable(),
  /** The last opening. */
  openedAt: z.iso.datetime().nullable(),
  /** The deadline of the last opening; null = no limit. */
  closesAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  closedBy: EventPollClosedBySchema.nullable(),
});
export type EventPollAdmin = z.infer<typeof EventPollAdminSchema>;

/** `GET /v1/admin/events/:id/polls` (052 EARS-12), in the order of creation. */
export const EventPollAdminListSchema = z.object({
  /** The switch (052 EARS-14): false = the admin does not offer polls. */
  enabled: z.boolean(),
  serverNow: z.iso.datetime(),
  polls: z.array(EventPollAdminSchema),
});
export type EventPollAdminList = z.infer<typeof EventPollAdminListSchema>;

/** `DELETE …/polls/:pollId` — the id of the deleted draft. */
export const EventPollDeletedSchema = z.object({ id: z.uuid() });
export type EventPollDeleted = z.infer<typeof EventPollDeletedSchema>;

/** The `code` of a refused poll command. */
export const EVENT_POLL_REFUSAL_CODES = [
  "poll-not-draft",
  "poll-not-open",
  "event-not-live",
  "event-not-editable",
  "another-poll-open",
  "polls-disabled",
] as const;
export const EventPollRefusalSchema = z.object({
  code: z.enum(EVENT_POLL_REFUSAL_CODES),
  message: z.string(),
  /** With `another-poll-open`: the poll to close first (052 EARS-3). */
  openPoll: z.object({ id: z.uuid(), question: z.string() }).optional(),
});
export type EventPollRefusal = z.infer<typeof EventPollRefusalSchema>;
export type EventPollRefusalCode = EventPollRefusal["code"];

// 052 — what a viewer in the room gets (052-design «Counting», «Keeping every
// room current»).

/** A poll as the room shows it. A draft is never sent, so it has no such state. */
export const EventPollViewSchema = z.object({
  id: z.uuid(),
  question: z.string(),
  kind: EventPollKindSchema,
  state: EventPollStateSchema.exclude(["draft"]),
  /** In the order staff gave. */
  options: z.array(z.object({ id: z.uuid(), label: z.string() })),
  /** The last opening. */
  openedAt: z.iso.datetime(),
  /** The deadline of the last opening; null = no limit. */
  closesAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  /** `event_end` tells the room that its broadcast is over (052 EARS-7). */
  closedBy: EventPollClosedBySchema.nullable(),
});
export type EventPollView = z.infer<typeof EventPollViewSchema>;

/** The results a viewer gets, staff in the room included (052 EARS-8). */
export const EventPollResultsSchema = z.object({
  /** The database's time of the count: older results never replace newer ones. */
  asOf: z.iso.datetime(),
  /** Every option in whole percent of the voters; empty when nobody voted. */
  percents: z.array(
    z.object({
      optionId: z.uuid(),
      percent: z.number().int().min(0).max(100),
    }),
  ),
  /** Null while the event hides its number of participants (006 EARS-19). */
  voters: z.number().int().nonnegative().nullable(),
});
export type EventPollResults = z.infer<typeof EventPollResultsSchema>;

/** The caller's own vote; it is final (052 EARS-6). */
export const EventPollOwnVoteSchema = z.object({
  /** In the order of the options. */
  optionIds: z.array(z.uuid()).min(1),
});
export type EventPollOwnVote = z.infer<typeof EventPollOwnVoteSchema>;

/** `GET /v1/events/:idOrSlug/poll` (052 EARS-5, EARS-8), from one snapshot. */
export const CurrentEventPollSchema = z.object({
  /** Grows with every opening and closing of the event's polls, not with votes. */
  version: z.number().int().nonnegative(),
  serverNow: z.iso.datetime(),
  /** The open poll, otherwise the one closed last. */
  poll: EventPollViewSchema.nullable(),
  ownVote: EventPollOwnVoteSchema.nullable(),
  /** Null while the poll is open and the caller has not voted. */
  results: EventPollResultsSchema.nullable(),
});
export type CurrentEventPoll = z.infer<typeof CurrentEventPollSchema>;

/**
 * `POST /v1/events/:idOrSlug/polls/:pollId/vote` (052 EARS-6). Which options may
 * be chosen depends on the poll, so the service checks it, an empty choice
 * included, and answers `invalid-choice`.
 */
export const CastEventPollVoteRequestSchema = z.strictObject({
  optionIds: z.array(z.uuid()).max(EVENT_POLL_OPTIONS_MAX),
});
export type CastEventPollVoteRequest = z.infer<
  typeof CastEventPollVoteRequestSchema
>;

/** The stored vote and the results; a repeat of the request reads both anew. */
export const EventPollVoteAckSchema = z.object({
  ownVote: EventPollOwnVoteSchema,
  results: EventPollResultsSchema,
});
export type EventPollVoteAck = z.infer<typeof EventPollVoteAckSchema>;

/** The body of a refused vote: `409`, or `400` for `invalid-choice`. */
export const EventPollVoteRefusalSchema = z.object({
  code: z.enum(["already-voted", "poll-closed", "invalid-choice"]),
  message: z.string(),
  /** With `already-voted`: the stored vote and the results. */
  ownVote: EventPollOwnVoteSchema.optional(),
  results: EventPollResultsSchema.optional(),
});
export type EventPollVoteRefusal = z.infer<typeof EventPollVoteRefusalSchema>;
export type EventPollVoteRefusalCode = EventPollVoteRefusal["code"];

/**
 * `poll-state` on the room channel, sent without history at every opening and
 * closing. The channel is common to the room, so it says nothing about votes of
 * one's own.
 */
export const RoomPollStateMessageSchema = z.object({
  type: z.literal("poll-state"),
  /** Computed in the transaction of this opening or closing. */
  version: z.number().int().nonnegative(),
  serverNow: z.iso.datetime(),
  poll: EventPollViewSchema,
  /** The poll had been opened before its last opening, so votes may exist. */
  openedBefore: z.boolean(),
  /** Null at an opening. */
  results: EventPollResultsSchema.nullable(),
});
export type RoomPollStateMessage = z.infer<typeof RoomPollStateMessageSchema>;

/**
 * `poll-results` on the room channel, sent without history; when, depends on
 * whether the event shows its number of participants (052 EARS-9).
 */
export const RoomPollResultsMessageSchema = z.object({
  type: z.literal("poll-results"),
  pollId: z.uuid(),
  results: EventPollResultsSchema,
});
export type RoomPollResultsMessage = z.infer<
  typeof RoomPollResultsMessageSchema
>;
