import { z } from "zod";
import { SlugSchema } from "../taxonomy/taxonomy.schema.js";

/**
 * One option a facet panel lists: the value written into the URL (`slug`) and
 * its title, with `count` — the events of the read's tense carrying it under
 * the OTHER facets' current selections (014-design §9). A zero-yield option
 * stays listed with `count: 0` (014 EARS-12). ONE item shape for both hosts'
 * option blocks (wave-2 gate §4.3 D9). `value` and `label` are the names of the
 * public list contract (050 EARS-19) for the shipped `slug` and `title`; the api
 * always answers both, and they are optional only for a page that meets an api
 * of the release before.
 */
export const PublicEventFacetOptionSchema = z
  .object({
    slug: SlugSchema,
    title: z.string().min(1),
    value: SlugSchema.optional(),
    label: z.string().min(1).optional(),
    count: z.number().int().nonnegative(),
  })
  .strict();
export type PublicEventFacetOption = z.infer<
  typeof PublicEventFacetOptionSchema
>;
