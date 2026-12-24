import { Suspense, cache, type ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { ExpertHero, ExpertSectionSkeleton } from "@ds/design-system/blocks";
import { Container } from "@ds/design-system/container";
import {
  PublicExpertSchema,
  type PublicExpert,
  type RawQueryRecord,
} from "@ds/schemas";

import {
  eventPagesOf,
  expertPath,
  siteRoute,
  type ExpertPageHostConfig,
} from "../host-config";
import { expertJsonLd, expertMetadata } from "../model/expert-metadata";
import { requestOrigin } from "../server/request-origin";
import {
  ExpertBroadcastsSection,
  retryExpertBroadcasts,
  type ExpertBroadcastsProps,
} from "./expert-broadcasts";
import { ExpertClosing } from "./expert-closing";
import {
  ExpertProjectsSection,
  retryExpertProjects,
  type ExpertProjectsSectionProps,
} from "./expert-projects-section";

/**
 * 031 EARS-1…EARS-10 (#4827, #4828, #3614) — the ONE expert page
 * `/experts/{slug}` of both sites, built from
 * `design-source/academy-expert.dc.html`: the person in the header, then «Эфиры»
 * and the projects, each over its own read, and on a site with a catalogue the
 * way to it, above the name and at the end. A host states its routes in
 * {@link ExpertPageHostConfig} and nothing else.
 *
 * The expert is read per request and before anything is sent: a person who is
 * not public answers the site's ordinary 404, any other failure throws into the
 * segment's `error.tsx`. No `loading.tsx` may stand at the route or above it: it
 * would commit a `200` before `notFound()` can run.
 */

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** One read per request, shared by the metadata and the page. */
const readExpert = cache(async (slug: string): Promise<PublicExpert | null> => {
  const res = await fetch(
    `${API_BASE}/v1/public/experts/${encodeURIComponent(slug)}`,
    { headers: { accept: "application/json" }, cache: "no-store" },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`expert read failed: ${res.status}`);
  return PublicExpertSchema.parse(await res.json());
});

type ExpertParams = Promise<{ slug: string }>;

async function readPublicExpert(params: ExpertParams): Promise<PublicExpert> {
  const expert = await readExpert((await params).slug);
  return expert ?? notFound();
}

/** The full address of the person on the site that answers this request. */
const expertUrl = async (
  config: ExpertPageHostConfig,
  { slug }: PublicExpert,
): Promise<string> =>
  new URL(expertPath(config, slug), await requestOrigin()).href;

/** The segment's `generateMetadata` (031 EARS-10). */
export async function expertPageMetadata(
  config: ExpertPageHostConfig,
  params: ExpertParams,
): Promise<Metadata> {
  const expert = await readPublicExpert(params);
  return expertMetadata(expert, await expertUrl(config, expert));
}

const SlugSchema = z.string().min(1).max(200);

/**
 * Which failed section a «Повторить» reads again (031 EARS-8). It crosses the
 * wire from the browser, so it is parsed before any read; the reads are the
 * public ones of the page.
 */
const ExpertSectionRetryInputSchema = z.discriminatedUnion("section", [
  z.object({
    section: z.literal("broadcasts"),
    slug: SlugSchema,
    raw: z.record(
      z.string(),
      z.union([z.string(), z.array(z.string())]).optional(),
    ),
  }),
  z.object({ section: z.literal("projects"), slug: SlugSchema }),
]);

export type ExpertSectionRetryInput = z.infer<
  typeof ExpertSectionRetryInputSchema
>;

/**
 * The host's server action behind «Повторить»: its `"use server"` module exports
 * `renderExpertSection({ config, siblingOrigin, retry: <the action itself> },
 * input)`, so neither the config nor the origin comes from the browser.
 */
export type ExpertSectionRetryAction = (
  input: ExpertSectionRetryInput,
) => Promise<ReactNode>;

/** What a host gives the page beside the address: its config, its action, the other site. */
interface ExpertPageHost {
  config: ExpertPageHostConfig;
  /** The origin of the other site, read by the host per request. */
  siblingOrigin: string;
  /** The host's server action over {@link renderExpertSection}. */
  retry: ExpertSectionRetryAction;
}

/** One failed section of the page, read and rendered again on its own. */
export async function renderExpertSection(
  host: ExpertPageHost,
  input: ExpertSectionRetryInput,
): Promise<ReactNode> {
  const known = ExpertSectionRetryInputSchema.parse(input);
  return known.section === "broadcasts"
    ? retryExpertBroadcasts(broadcastsOf(host, known.slug, known.raw))
    : retryExpertProjects(projectsOf(host, known.slug));
}

function broadcastsOf(
  { config, siblingOrigin, retry }: ExpertPageHost,
  slug: string,
  raw: RawQueryRecord,
): ExpertBroadcastsProps {
  return {
    slug,
    raw,
    path: expertPath(config, slug),
    eventPages: eventPagesOf(config, siblingOrigin),
    retry: retry.bind(null, { section: "broadcasts", slug, raw }),
  };
}

function projectsOf(
  { config, siblingOrigin, retry }: ExpertPageHost,
  slug: string,
): ExpertProjectsSectionProps {
  return {
    slug,
    projectPage: siteRoute(config.routes.projectPage, siblingOrigin),
    retry: retry.bind(null, { section: "projects", slug }),
  };
}

export interface ExpertPageProps extends ExpertPageHost {
  params: ExpertParams;
  searchParams: Promise<RawQueryRecord>;
}

export async function ExpertPage({
  params,
  searchParams,
  ...host
}: ExpertPageProps) {
  const expert = await readPublicExpert(params);
  const { slug } = expert;
  const { config } = host;
  const { catalogue } = config.routes;
  const raw = { ...(await searchParams) };
  // The content landmark is the one `<main>` of the site's own layout.
  return (
    <div lang="ru" className="bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: expertJsonLd(expert, await expertUrl(config, expert)),
        }}
      />
      <ExpertHero expert={expert} catalogHref={catalogue} />
      <Container>
        <div className="flex min-w-0 flex-col gap-10 pt-8 pb-section-sm layout:gap-16 layout:pt-12 layout:pb-section">
          <Suspense
            fallback={<ExpertSectionSkeleton label="Загружаем эфиры" />}
          >
            <ExpertBroadcastsSection {...broadcastsOf(host, slug, raw)} />
          </Suspense>
          <Suspense
            fallback={<ExpertSectionSkeleton label="Загружаем проекты" />}
          >
            <ExpertProjectsSection {...projectsOf(host, slug)} />
          </Suspense>
          {catalogue === undefined ? null : (
            <Suspense>
              <ExpertClosing catalogue={catalogue} />
            </Suspense>
          )}
        </div>
      </Container>
    </div>
  );
}
