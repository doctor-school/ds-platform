import { z } from "zod";
import {
  createPublicListContract,
  PUBLIC_LIST_LIMIT_MAX,
  type PublicListQuery,
} from "../listing/public-list.js";
import { ExpertBroadcastsQuerySchema } from "./public-expert.js";
import { PublicProjectCatalogItemSchema } from "./public-project.js";
import { PublicExpertListItemSchema, SlugSchema } from "./taxonomy.schema.js";

// 032 slice 2 — the reads behind the Academy partner page (#5006) and the
// partners catalogue (#5007) (032-design
// «Public reads», «Signed-in reads»). `.strict()` is the disclosure boundary:
// no id, display rule or site of the organisation crosses it (EARS-16).

/** EARS-15, EARS-16 — `GET /v1/public/organisations/{slug}`. */
export const PublicOrganisationSchema = z
  .object({
    slug: SlugSchema,
    title: z.string(),
    /** `null` without a logo and while the logo rule is off, alike. */
    logoUrl: z.string().nullable(),
    /** The titles of the active roles, by title. */
    roles: z.array(z.string()),
    description: z.string().nullable(),
  })
  .strict();
export type PublicOrganisation = z.infer<typeof PublicOrganisationSchema>;

/** EARS-21 — a card of the catalogue: the organisation and the `total` of its projects read. */
export const PublicOrganisationListItemSchema = PublicOrganisationSchema.extend(
  { projectCount: z.number().int().nonnegative() },
).strict();
export type PublicOrganisationListItem = z.infer<
  typeof PublicOrganisationListItemSchema
>;

/**
 * EARS-21, EARS-22 — `GET /v1/public/organisations` on the list contract of
 * 050: search by name, the facet «Роль» (role slugs), 24 organisations first.
 */
export const PUBLIC_ORGANISATION_LIST = createPublicListContract({
  item: PublicOrganisationListItemSchema,
  facets: { role: SlugSchema },
  first: 24,
});
export type PublicOrganisationListQuery = PublicListQuery<{
  role: typeof SlugSchema;
}>;
export const PublicOrganisationListSchema =
  PUBLIC_ORGANISATION_LIST.answerSchema;
export type PublicOrganisationList = z.infer<
  typeof PublicOrganisationListSchema
>;

/**
 * EARS-32 — `GET /v1/organisations/event-counts` (signed-in): the number of
 * events each organisation of the catalogue shows on its page; one without
 * events has no entry.
 */
export const OrganisationEventCountsSchema = z
  .object({
    counts: z.array(
      z
        .object({ slug: SlugSchema, eventCount: z.number().int().positive() })
        .strict(),
    ),
  })
  .strict();
export type OrganisationEventCounts = z.infer<
  typeof OrganisationEventCountsSchema
>;

/** EARS-17 — the projects a partner page shows first. */
export const ORGANISATION_PROJECTS_FIRST = 6;
/** EARS-31 — the experts a partner page shows first. */
export const ORGANISATION_EXPERTS_FIRST = 8;

/** `limit` is the visible extent of the section (050 EARS-19, EARS-21). */
const extentQuery = (first: number) =>
  z
    .object({
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PUBLIC_LIST_LIMIT_MAX)
        .default(first),
    })
    .strict();

export const OrganisationProjectsQuerySchema = extentQuery(
  ORGANISATION_PROJECTS_FIRST,
);
export const OrganisationExpertsQuerySchema = extentQuery(
  ORGANISATION_EXPERTS_FIRST,
);
/** EARS-30 — `limit` is the visible extent of `past`, 5 first, as on 031. */
export const OrganisationEventsQuerySchema = ExpertBroadcastsQuerySchema;

/** EARS-17 — `GET /v1/public/organisations/{slug}/projects`; `total` counts them all. */
export const PublicOrganisationProjectsSchema = z
  .object({
    data: z.array(PublicProjectCatalogItemSchema),
    total: z.number().int().nonnegative(),
  })
  .strict();
export type PublicOrganisationProjects = z.infer<
  typeof PublicOrganisationProjectsSchema
>;

/**
 * EARS-31 — `GET /v1/public/organisations/{slug}/experts` (the projects'
 * experts) and `GET /v1/organisations/{slug}/experts` (signed-in: those of the
 * projects and the events together).
 */
export const OrganisationExpertsSchema = z
  .object({
    data: z.array(PublicExpertListItemSchema),
    total: z.number().int().nonnegative(),
  })
  .strict();
export type OrganisationExperts = z.infer<typeof OrganisationExpertsSchema>;

/** EARS-30 — `GET /v1/organisations/{slug}/events` (signed-in): the 031 shape. */
export {
  ExpertBroadcastsSchema as OrganisationEventsSchema,
  type ExpertBroadcasts as OrganisationEvents,
} from "./public-expert.js";
