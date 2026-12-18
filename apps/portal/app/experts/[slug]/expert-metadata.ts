import type { Metadata } from "next";
import { distinctCredentials } from "@ds/design-system/blocks";
import type { PublicExpert } from "@ds/schemas";

/**
 * 031 EARS-10 — what the expert page says about the person to networks and
 * search engines: filled-in fields only, and never the photo, whose address is
 * signed and expires (031 design D5).
 */

export const expertPath = (slug: string): string =>
  `/experts/${encodeURIComponent(slug)}`;

/** Role, else credentials, then affiliation; `undefined` with none of them. */
function descriptionOf(expert: PublicExpert): string | undefined {
  const line = [
    expert.professionalRole.trim() || expert.credentials.trim(),
    expert.affiliation.trim(),
  ]
    .filter((text) => text !== "")
    .join(", ");
  return line === "" ? undefined : line;
}

export function expertMetadata(expert: PublicExpert, origin: URL): Metadata {
  const description = descriptionOf(expert);
  const url = new URL(expertPath(expert.slug), origin).href;
  const about = {
    title: expert.name,
    ...(description ? { description } : {}),
  };
  return {
    ...about,
    alternates: { canonical: url },
    openGraph: { type: "profile", url, ...about },
  };
}

/** The structured data of the person, safe inside a `<script>`: `<` is escaped. */
export function expertJsonLd(expert: PublicExpert, origin: URL): string {
  const jobTitle =
    expert.professionalRole.trim() ||
    distinctCredentials(null, expert.credentials);
  const affiliation = expert.affiliation.trim();
  const description = expert.bio.trim();
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Person",
    name: expert.name,
    url: new URL(expertPath(expert.slug), origin).href,
    ...(jobTitle ? { jobTitle } : {}),
    ...(affiliation
      ? { affiliation: { "@type": "Organization", name: affiliation } }
      : {}),
    ...(description ? { description } : {}),
  }).replace(/</g, "\\u003c");
}
