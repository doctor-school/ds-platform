import * as React from "react";
import type { PublicExpert } from "@ds/schemas";

import { Container } from "../primitives/container";
import { distinctCredentials } from "./expert-card";

/**
 * `<ExpertHero>` — 031 EARS-2 (#4827): the person in the header of the expert
 * page, built from `design-source/academy-expert.dc.html`. The photo, or the
 * initials without one; the name; role, credentials, affiliation and biography
 * only when filled in — an absent one leaves no line, label or placeholder.
 * `catalogHref` draws the breadcrumb «Эксперты» above it (EARS-9).
 */

export const EXPERT_HERO_COPY = {
  kicker: "Эксперт Академии",
  catalog: "Эксперты",
  photoAlt: "Фото эксперта",
} as const;

export interface ExpertHeroProps {
  expert: Pick<
    PublicExpert,
    | "name"
    | "professionalRole"
    | "credentials"
    | "affiliation"
    | "bio"
    | "photoUrl"
    | "initials"
  >;
  /** The experts catalogue; absent — no breadcrumb. */
  catalogHref?: string | undefined;
}

export function ExpertHero({ expert, catalogHref }: ExpertHeroProps) {
  const role = expert.professionalRole.trim();
  const credentials = distinctCredentials(role, expert.credentials);
  const affiliation = expert.affiliation.trim();
  const paragraphs = expert.bio
    .split(/\n+/)
    .map((text) => text.trim())
    .filter((text) => text !== "");
  return (
    <div
      data-expert-hero=""
      className="bg-hero pt-6 pb-10 layout:pt-8 layout:pb-16"
    >
      <Container>
        {catalogHref === undefined ? null : (
          <nav
            aria-label="Навигация"
            className="mb-6 flex min-w-0 flex-wrap gap-2 text-caption font-bold layout:mb-8"
          >
            <a
              href={catalogHref}
              className="text-blue-200 underline underline-offset-4 transition-colors hover:text-hero-foreground focus-visible:shadow-focus focus-visible:outline-none active:opacity-60"
            >
              {EXPERT_HERO_COPY.catalog}
            </a>
            <span aria-hidden="true" className="text-hero-muted opacity-50">
              /
            </span>
            <span aria-current="page" className="wrap-anywhere text-hero-muted">
              {expert.name}
            </span>
          </nav>
        )}
        <div className="flex min-w-0 flex-wrap items-start gap-6 layout:gap-10">
          <div className="flex aspect-square w-35 flex-none items-center justify-center overflow-hidden border-2 border-hero-foreground/55 bg-blue-800 layout:w-50">
            {expert.photoUrl ? (
              <img
                src={expert.photoUrl}
                alt={EXPERT_HERO_COPY.photoAlt}
                className="size-full object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                data-expert-initials=""
                className="text-4xl font-extrabold tracking-tight text-blue-300"
              >
                {expert.initials}
              </span>
            )}
          </div>
          <div className="min-w-70 flex-1">
            <p className="m-0 mb-3 text-xs leading-normal font-extrabold tracking-eyebrow text-hero-muted uppercase">
              {EXPERT_HERO_COPY.kicker}
            </p>
            <h1 className="m-0 text-2xl leading-none font-extrabold tracking-display text-balance wrap-break-word text-hero-foreground md:text-3xl layout:text-4xl">
              {expert.name}
            </h1>
            {role ? (
              <p
                data-expert-role=""
                className="m-0 mt-3 text-body-compact font-extrabold text-blue-200"
              >
                {role}
              </p>
            ) : null}
            {credentials ? (
              <p
                data-expert-credentials=""
                className="m-0 mt-2.5 max-w-160 text-sm leading-relaxed font-semibold text-hero-muted"
              >
                {credentials}
              </p>
            ) : null}
            {affiliation ? (
              <p
                data-expert-affiliation=""
                className="m-0 mt-2.5 text-sm leading-normal font-bold text-hero-foreground"
              >
                {affiliation}
              </p>
            ) : null}
            {paragraphs.map((text, index) => (
              <p
                key={index}
                data-expert-bio=""
                className="m-0 mt-4 max-w-160 text-sm leading-relaxed font-medium text-hero-muted layout:text-body-compact"
              >
                {text}
              </p>
            ))}
          </div>
        </div>
      </Container>
    </div>
  );
}
