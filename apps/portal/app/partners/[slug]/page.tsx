import { Suspense, cache } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import type { paths } from "@ds/api-client";
import { resolveServerAuth } from "@ds/auth-flow/server";
import {
  ActionPlate,
  ExpertSectionSkeleton,
  OrganisationHero,
} from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";
import {
  OrganisationEventsSection,
  readOrganisationEvents,
} from "@ds/events-storefront/organisation-events";
import {
  type PublicOrganisation,
  PublicOrganisationSchema,
  type RawQueryRecord,
  forwardedSessionFrom,
} from "@ds/schemas";

import { requestOrigin } from "../../experts/request-origin";
import { partnerJsonLd, partnerMetadata } from "./partner-metadata";
import {
  ALL_EXPERTS,
  PROJECTS,
  PROJECT_EXPERTS,
  PartnerPart,
  PublicPart,
  eventsProps,
  readPart,
} from "./partner-sections";
import {
  retryAllExperts,
  retryEvents,
  retryProjectExperts,
  retryProjects,
} from "./retry-section-actions";

/**
 * 032 EARS-15…EARS-20, EARS-29…EARS-31 (#5006) — the Academy partner page
 * `/partners/{slug}`, built from `design-source/academy-partner.dc.html`: the
 * organisation in the header, its projects, for a signed-in visitor its events,
 * the experts, and «Стать инвестором».
 *
 * The organisation is read per request and before anything is sent: one that may
 * not be shown answers the site's ordinary 404, any other failure throws into
 * this segment's `error.tsx`. No `loading.tsx` may stand here or above: it would
 * commit a `200` before `notFound()` can run.
 */
export const dynamic = "force-dynamic";

const ORGANISATION_PATH =
  "/v1/public/organisations/{slug}" satisfies keyof paths;

/** The 034 «Инвесторам» page. */
const INVESTORS_HREF = "/investors";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** One read per request, shared by `generateMetadata` and the page. */
const readOrganisation = cache(
  async (slug: string): Promise<PublicOrganisation | null> => {
    const res = await fetch(
      `${API_BASE}${ORGANISATION_PATH.replace("{slug}", encodeURIComponent(slug))}`,
      { headers: { accept: "application/json" }, cache: "no-store" },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`organisation read failed: ${res.status}`);
    return PublicOrganisationSchema.parse(await res.json());
  },
);

/**
 * EARS-29 — what a signed-in visitor sees beyond a guest, or `null` for a guest.
 * The page waits for it: these two reads are the last word on the session, and
 * once a part of «Мероприятия» is sent, its skeleton included, it cannot be
 * taken back when they refuse it.
 */
async function readForSignedIn(slug: string, raw: RawQueryRecord) {
  const requestHeaders = await headers();
  const auth = await resolveServerAuth(requestHeaders);
  if (auth.status === "guest") return null;
  const [events, experts] = await Promise.all([
    readOrganisationEvents({ slug, raw }),
    readPart(ALL_EXPERTS, { slug, raw }, forwardedSessionFrom(requestHeaders)),
  ]);
  return events === "guest" || experts === "guest" ? null : { events, experts };
}

interface PartnerPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawQueryRecord>;
}

export async function generateMetadata({
  params,
}: Pick<PartnerPageProps, "params">): Promise<Metadata> {
  const { slug } = await params;
  const organisation = await readOrganisation(slug);
  if (!organisation) notFound();
  return partnerMetadata(organisation, await requestOrigin());
}

export default async function PartnerPage({
  params,
  searchParams,
}: PartnerPageProps) {
  const { slug: asked } = await params;
  const organisation = await readOrganisation(asked);
  if (!organisation) notFound();
  const { slug } = organisation;
  const query = { ...(await searchParams) };
  const signedIn = await readForSignedIn(slug, query);
  // A shared link may carry the length of a section that a guest does not have.
  const { events: _events, ...withoutEvents } = query;
  const raw = signedIn ? query : withoutEvents;
  // The content landmark is the Academy root layout's one `<main>`.
  return (
    <div lang="ru" className="bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: partnerJsonLd(organisation) }}
      />
      <OrganisationHero organisation={organisation} />
      <Container>
        <div className="flex min-w-0 flex-col gap-10 pt-8 pb-section-sm layout:gap-16 layout:pt-12 layout:pb-section">
          <Suspense
            fallback={<ExpertSectionSkeleton label="Загружаем проекты" />}
          >
            <PublicPart
              part={PROJECTS}
              slug={slug}
              raw={raw}
              retry={retryProjects.bind(null, slug, raw)}
            />
          </Suspense>
          {signedIn ? (
            <>
              <OrganisationEventsSection
                {...eventsProps({ slug, raw })}
                read={signedIn.events}
                retry={retryEvents.bind(null, slug, raw)}
              />
              <PartnerPart
                part={ALL_EXPERTS}
                slug={slug}
                raw={raw}
                read={signedIn.experts}
                retry={retryAllExperts.bind(null, slug, raw)}
              />
            </>
          ) : (
            <Suspense
              fallback={<ExpertSectionSkeleton label="Загружаем экспертов" />}
            >
              <PublicPart
                part={PROJECT_EXPERTS}
                slug={slug}
                raw={raw}
                retry={retryProjectExperts.bind(null, slug, raw)}
              />
            </Suspense>
          )}
          <ActionPlate
            density="compact"
            title="Здесь может быть ваша организация"
            text="Расскажем, как устроено участие в проектах Академии и с чего начать."
          >
            <Button asChild>
              <NextLink href={INVESTORS_HREF}>Стать инвестором</NextLink>
            </Button>
          </ActionPlate>
        </div>
      </Container>
    </div>
  );
}
