import * as React from "react";
import type { PublicProject, PublicProjectOrganisation } from "@ds/schemas";

import { Container } from "../primitives/container";
import { FallbackImage, ImageFallback } from "./image-fallback";
import { partnerPath } from "./partner-path";

/**
 * `<ProjectOrganisations>` — 030 EARS-15 (#3507): the block «Организации в
 * проекте» of the Academy project page, built from
 * `design-source/academy-project.dc.html` (canvas `investor` логотип /
 * название текстом / нет — место свободно / скрыт правилом имени, `orgCount`).
 *
 * The investor sits under «Инвестор проекта» with its logo, or — `logoUrl`
 * `null` — its name as text with the compliance line, and the approved
 * sentence that the partner does not choose topics or speakers. A logo that does
 * not load leaves the name alone: the compliance line would be untrue. A free place
 * («Стать инвестором проекта», «Инвесторам →» to the 034 page) shows only when
 * the read says `investorPlaceOpen`. Every other organisation sits under its
 * role title with its note. An investor hidden by its name rule is absent from
 * the read and keeps the place closed, so it shows neither; with nothing to
 * show the block renders nothing.
 *
 * A name leads to the organisation's partner page (032 EARS-24), and so does the
 * investor's logo in its place; without a page (`slug` null) it is plain.
 *
 * No `"use client"`: server-safe, like its view helper.
 */

export const PROJECT_ORGANISATIONS_COPY = {
  kicker: "Организации",
  heading: "Организации в проекте",
  intro: "У каждой организации в проекте — своя роль.",
  investorRole: "Инвестор проекта",
  nameOnly:
    "Логотип не размещается — по комплаенсу партнёра организация названа текстом.",
  independence:
    "Партнёр не участвует в отборе тем и спикеров — программа остаётся за экспертами.",
  freePlace: "Стать инвестором проекта",
  freePlaceAction: "Инвесторам →",
} as const;

export interface ProjectOrganisationsView {
  investor: PublicProjectOrganisation | null;
  investorPlaceOpen: boolean;
  others: PublicProjectOrganisation[];
}

/** What the block shows, or `null` when it is hidden (all empty). */
export function projectOrganisationsView({
  organisations,
  investorPlaceOpen,
}: Pick<
  PublicProject,
  "organisations" | "investorPlaceOpen"
>): ProjectOrganisationsView | null {
  const investor = organisations.find((o) => o.isInvestor) ?? null;
  const others = organisations.filter((o) => !o.isInvestor);
  const open = investor === null && investorPlaceOpen;
  if (investor === null && !open && others.length === 0) return null;
  return { investor, investorPlaceOpen: open, others };
}

export interface ProjectOrganisationsProps extends Pick<
  PublicProject,
  "organisations" | "investorPlaceOpen"
> {
  /** The 034 «Инвесторам» page the free place leads to. */
  investorsHref: string;
}

const GRID =
  "grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-3 layout:gap-6";

const CARD =
  "flex min-w-0 flex-col border-2 border-border bg-card p-5 shadow-lg";

const EYEBROW = "text-eyebrow font-extrabold tracking-eyebrow uppercase";

const NAME =
  "text-lg font-extrabold tracking-tight wrap-break-word text-foreground";

const NOTE =
  "mt-auto border-t-2 border-hairline pt-3 text-caption leading-prose text-muted-foreground";

function OrganisationName({
  org: { slug, title },
}: {
  org: PublicProjectOrganisation;
}) {
  return (
    <div className={NAME}>
      {slug ? (
        <a
          href={partnerPath(slug)}
          className="inline-block max-w-full text-inherit no-underline hover:text-primary-action hover:underline hover:underline-offset-4 focus-visible:shadow-focus focus-visible:outline-none"
        >
          {title}
        </a>
      ) : (
        title
      )}
    </div>
  );
}

function InvestorLogo({
  org,
}: {
  org: PublicProjectOrganisation & { logoUrl: string };
}) {
  const logo = (
    <FallbackImage
      alt={org.title}
      className="block h-full w-auto max-w-full object-contain"
    />
  );
  return (
    <ImageFallback src={org.logoUrl} fallback={<OrganisationName org={org} />}>
      <div className="flex h-12 items-center">
        {org.slug ? (
          <a
            href={partnerPath(org.slug)}
            className="block h-full max-w-full min-w-0 focus-visible:shadow-focus focus-visible:outline-none"
          >
            {logo}
          </a>
        ) : (
          logo
        )}
      </div>
    </ImageFallback>
  );
}

function InvestorCard({ investor }: { investor: PublicProjectOrganisation }) {
  return (
    <div data-project-org="investor" className={`${CARD} gap-3`}>
      <div className={`${EYEBROW} text-primary-action`}>
        {PROJECT_ORGANISATIONS_COPY.investorRole}
      </div>
      {investor.logoUrl ? (
        <InvestorLogo org={{ ...investor, logoUrl: investor.logoUrl }} />
      ) : (
        <>
          <OrganisationName org={investor} />
          <div className="border-2 border-dashed border-hairline px-3 py-2.5 text-xs leading-prose text-muted-foreground">
            {PROJECT_ORGANISATIONS_COPY.nameOnly}
          </div>
        </>
      )}
      <div className={NOTE}>{PROJECT_ORGANISATIONS_COPY.independence}</div>
    </div>
  );
}

function FreePlace({ href }: { href: string }) {
  return (
    <div
      data-project-org="free"
      className="flex min-w-0 flex-col items-start justify-center gap-2 border-2 border-dashed border-muted-2 px-5 py-6"
    >
      <span className={`${EYEBROW} text-primary-action`}>
        {PROJECT_ORGANISATIONS_COPY.investorRole}
      </span>
      <span className={NAME}>{PROJECT_ORGANISATIONS_COPY.freePlace}</span>
      <a
        href={href}
        className="mt-1 text-caption font-extrabold text-primary-action underline decoration-2 underline-offset-4 hover:text-primary-hover focus-visible:shadow-focus focus-visible:outline-none"
      >
        {PROJECT_ORGANISATIONS_COPY.freePlaceAction}
      </a>
    </div>
  );
}

function OrganisationCard({ org }: { org: PublicProjectOrganisation }) {
  return (
    <div data-project-org="" className={`${CARD} gap-2`}>
      <div className={`${EYEBROW} text-muted-foreground`}>{org.roleTitle}</div>
      <OrganisationName org={org} />
      {org.note ? <div className={NOTE}>{org.note}</div> : null}
    </div>
  );
}

export function ProjectOrganisations({
  organisations,
  investorPlaceOpen,
  investorsHref,
}: ProjectOrganisationsProps) {
  const view = projectOrganisationsView({ organisations, investorPlaceOpen });
  if (view === null) return null;
  return (
    <section
      aria-labelledby="project-orgs-heading"
      data-project-organisations=""
      className="mt-12 layout:mt-16"
    >
      <Container className="min-w-0">
        <div className="mb-2 text-xs font-extrabold tracking-eyebrow text-primary-action uppercase">
          {PROJECT_ORGANISATIONS_COPY.kicker}
        </div>
        <h2
          id="project-orgs-heading"
          className="mb-2 text-2xl leading-display font-extrabold tracking-display text-foreground layout:text-3xl"
        >
          {PROJECT_ORGANISATIONS_COPY.heading}
        </h2>
        <p className="mb-5 max-w-panel-assurance text-sm leading-assurance text-muted-foreground layout:mb-8">
          {PROJECT_ORGANISATIONS_COPY.intro}
        </p>
        <div className={GRID}>
          {view.investor ? <InvestorCard investor={view.investor} /> : null}
          {view.investorPlaceOpen ? <FreePlace href={investorsHref} /> : null}
          {view.others.map((org, i) => (
            <OrganisationCard key={`${org.title}-${i}`} org={org} />
          ))}
        </div>
      </Container>
    </section>
  );
}
