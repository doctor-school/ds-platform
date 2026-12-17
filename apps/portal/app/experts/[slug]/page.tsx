import { Suspense, cache } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import type { paths } from "@ds/api-client";
import { ExpertHero, ExpertSectionSkeleton } from "@ds/design-system/blocks";
import { Container } from "@ds/design-system/container";
import { ExpertBroadcastsSection } from "@ds/events-storefront/expert-broadcasts";
import {
  PublicExpertSchema,
  type PublicExpert,
  type RawQueryRecord,
} from "@ds/schemas";

import { broadcastsProps } from "./expert-broadcasts-props";
import { expertJsonLd, expertMetadata } from "./expert-metadata";
import { ExpertProjectsSection } from "./expert-projects-section";
import { retryBroadcasts, retryProjects } from "./retry-section-actions";

/**
 * 031 EARS-1…EARS-8, EARS-10 (#4827) — the Academy expert page
 * `/experts/{slug}`, built from `design-source/academy-expert.dc.html`: the
 * person in the header, then «Эфиры» and the projects, each over its own read.
 *
 * The expert is read per request and before anything is sent: a person who is
 * not public answers the site's ordinary 404, any other failure throws into
 * this segment's `error.tsx`. No `loading.tsx` may stand here or above: it
 * would commit a `200` before `notFound()` can run.
 */
export const dynamic = "force-dynamic";

const EXPERT_PATH = "/v1/public/experts/{idOrSlug}" satisfies keyof paths;

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** One read per request, shared by `generateMetadata` and the page. */
const readExpert = cache(async (slug: string): Promise<PublicExpert | null> => {
  const res = await fetch(
    `${API_BASE}${EXPERT_PATH.replace("{idOrSlug}", encodeURIComponent(slug))}`,
    { headers: { accept: "application/json" }, cache: "no-store" },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`expert read failed: ${res.status}`);
  return PublicExpertSchema.parse(await res.json());
});

/** The address the visitor opened the site at; the proxy in front names the scheme. */
async function requestOrigin(): Promise<URL> {
  const request = await headers();
  const scheme = request.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return new URL(
    `${scheme === "https" ? "https" : "http"}://${request.get("host") ?? "localhost"}`,
  );
}

interface ExpertPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawQueryRecord>;
}

export async function generateMetadata({
  params,
}: Pick<ExpertPageProps, "params">): Promise<Metadata> {
  const { slug } = await params;
  const expert = await readExpert(slug);
  if (!expert) notFound();
  return expertMetadata(expert, await requestOrigin());
}

export default async function ExpertPage({
  params,
  searchParams,
}: ExpertPageProps) {
  const { slug } = await params;
  const expert = await readExpert(slug);
  if (!expert) notFound();
  const raw = { ...(await searchParams) };
  // The content landmark is the Academy root layout's one `<main>`.
  return (
    <div lang="ru" className="bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: expertJsonLd(expert, await requestOrigin()),
        }}
      />
      <ExpertHero expert={expert} />
      <Container>
        <div className="flex min-w-0 flex-col gap-10 pt-8 pb-section-sm layout:gap-16 layout:pt-12 layout:pb-section">
          <Suspense
            fallback={<ExpertSectionSkeleton label="Загружаем эфиры" />}
          >
            <ExpertBroadcastsSection
              {...broadcastsProps({ slug: expert.slug, raw })}
              retry={retryBroadcasts.bind(null, expert.slug, raw)}
            />
          </Suspense>
          <Suspense
            fallback={<ExpertSectionSkeleton label="Загружаем проекты" />}
          >
            <ExpertProjectsSection
              slug={expert.slug}
              retry={retryProjects.bind(null, expert.slug)}
            />
          </Suspense>
        </div>
      </Container>
    </div>
  );
}
