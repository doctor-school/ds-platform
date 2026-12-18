import { z } from "zod";
import {
  EventAudienceSchema,
  UpcomingBroadcastCardSchema,
} from "../events/events.schema.js";
import { PastBroadcastCardSchema } from "../events/public-listing.schema.js";
import { PUBLIC_LIST_LIMIT_MAX } from "../listing/public-list.js";
import { PublicExpertSummarySchema } from "./taxonomy.schema.js";

// 031 (#4827) — the public reads behind the Academy expert page. The shapes are
// `.strict()`: the disclosure boundary, as on the 012 §5.2 summaries. An empty
// text is "", never absent, and a surface draws no line for it.

/** EARS-1 — `GET /v1/public/experts/{slug}`: `PublicExpert` of 012-design §5.2. */
export const PublicExpertSchema = PublicExpertSummarySchema.extend({
  bio: z.string(),
  initials: z.string(),
}).strict();
export type PublicExpert = z.infer<typeof PublicExpertSchema>;

/**
 * EARS-3 — a running or upcoming broadcast of the expert: the Academy listing
 * card plus the audience, which names the site its page is on (EARS-5).
 */
export const ExpertUpcomingBroadcastSchema = UpcomingBroadcastCardSchema.extend(
  { audience: EventAudienceSchema },
).strict();
export type ExpertUpcomingBroadcast = z.infer<
  typeof ExpertUpcomingBroadcastSchema
>;

/** EARS-3 — a past broadcast of the expert, with its recording answer. */
export const ExpertPastBroadcastSchema = PastBroadcastCardSchema.extend({
  audience: EventAudienceSchema,
}).strict();
export type ExpertPastBroadcast = z.infer<typeof ExpertPastBroadcastSchema>;

/** EARS-3 — `GET /v1/public/experts/{slug}/broadcasts`. */
export const ExpertBroadcastsSchema = z
  .object({
    live: z.array(ExpertUpcomingBroadcastSchema),
    upcoming: z.array(ExpertUpcomingBroadcastSchema),
    /** `total` counts every past broadcast, `data` holds the first `limit`. */
    past: z
      .object({
        data: z.array(ExpertPastBroadcastSchema),
        total: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type ExpertBroadcasts = z.infer<typeof ExpertBroadcastsSchema>;

/** EARS-6 — the past broadcasts a page shows first. */
export const EXPERT_PAST_BROADCASTS_FIRST = 5;

/** The query of that read: `limit` is the visible extent of `past` (050 EARS-19). */
export const ExpertBroadcastsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PUBLIC_LIST_LIMIT_MAX)
      .default(EXPERT_PAST_BROADCASTS_FIRST),
  })
  .strict();
export type ExpertBroadcastsQuery = z.infer<typeof ExpertBroadcastsQuerySchema>;
