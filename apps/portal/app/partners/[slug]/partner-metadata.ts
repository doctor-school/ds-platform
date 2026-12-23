import type { Metadata } from "next";
import type { PublicOrganisation } from "@ds/schemas";

/**
 * 032 EARS-20 — what the partner page says about the organisation to networks
 * and search engines: filled public fields only, the same for a guest and a
 * signed-in visitor; never the logo, whose address is signed and expires.
 */

export const partnerPath = (slug: string): string =>
  `/partners/${encodeURIComponent(slug)}`;

const oneLine = (text: string | null) =>
  (text ?? "").replace(/\s+/g, " ").trim();

export function partnerMetadata(
  organisation: PublicOrganisation,
  origin: URL,
): Metadata {
  const description =
    oneLine(organisation.description) || organisation.roles.join(", ");
  const url = new URL(partnerPath(organisation.slug), origin).href;
  const about = {
    title: organisation.title,
    ...(description ? { description } : {}),
  };
  return {
    ...about,
    alternates: { canonical: url },
    openGraph: { type: "website", url, ...about },
  };
}

/**
 * The structured data, safe inside a `<script>`: `<` is escaped. No `url`: there
 * it means the organisation's own site, which the page does not name.
 */
export function partnerJsonLd(organisation: PublicOrganisation): string {
  const description = oneLine(organisation.description);
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: organisation.title,
    ...(description ? { description } : {}),
  }).replace(/</g, "\\u003c");
}
