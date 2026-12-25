import type { Metadata } from "next";

import { requestOrigin } from "@ds/events-storefront/server";
import { PAGE_COPY } from "@ds/product-model/copy";
import { ModelRoute } from "@ds/product-model/route";

/**
 * The finished Doctor.School as a 3D model, `academy.doctor.school/model` (053).
 * The page itself is `@ds/product-model`. The `view` parameter of the address is
 * read in the browser only, so the HTML and the canonical address are the same
 * for every view (EARS-7).
 */
export async function generateMetadata(): Promise<Metadata> {
  const url = new URL("/model", await requestOrigin()).href;
  const about = { title: PAGE_COPY.title, description: PAGE_COPY.lead };
  return {
    ...about,
    alternates: { canonical: url },
    openGraph: { type: "website", url, ...about },
  };
}

export default function ModelPage() {
  return <ModelRoute assetsPath="/model" />;
}
