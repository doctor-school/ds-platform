import {
  CreateOrganisationRequestSchema,
  OrganisationWebsiteUrlSchema,
} from "@ds/schemas";
import { organisationsUrl } from "@/providers/data-provider";

/**
 * 032 EARS-10 — the look-alike question the create form's current values ask, or
 * null when there is none. A value the form itself would refuse is left out: the
 * route refuses it too, and the other value can still find a match.
 */
export function similarOrganisationsUrl(fields: {
  title: string;
  websiteUrl: string;
}): string | null {
  const title = CreateOrganisationRequestSchema.shape.title.safeParse(
    fields.title,
  );
  const websiteUrl = OrganisationWebsiteUrlSchema.safeParse(fields.websiteUrl);
  if (!title.success && !websiteUrl.success) return null;
  return organisationsUrl.similar({
    ...(title.success ? { title: title.data } : {}),
    ...(websiteUrl.success ? { websiteUrl: websiteUrl.data } : {}),
  });
}
