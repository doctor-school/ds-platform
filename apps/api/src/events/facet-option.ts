import type { PublicEventFacetOption } from "@ds/schemas";

/**
 * One facet option of an events read: the names the reads ship and those of the
 * public list contract side by side (050 EARS-19).
 */
export function facetOption({
  slug,
  title,
  count,
}: {
  slug: string;
  title: string;
  count: number;
}): PublicEventFacetOption {
  return { slug, title, value: slug, label: title, count: Number(count) };
}
