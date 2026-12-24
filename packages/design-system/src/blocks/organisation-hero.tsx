import type { PublicOrganisation } from "@ds/schemas";

import { cn } from "../lib/utils";
import { Container } from "../primitives/container";
import { HeroTrail } from "./hero-trail";
import { FallbackImage, ImageFallback } from "./image-fallback";

/**
 * `<OrganisationHero>` — 032 EARS-16 (#5006): the organisation in the header of
 * the partner page, built from `design-source/academy-partner.dc.html`. The logo
 * or the two-letter mark; the name, always as text; the roles and the
 * description only when there are any — an absent one leaves no line or label.
 * `catalogHref` draws the breadcrumb «Партнёры» above it (EARS-19).
 */

/** A name longer than this takes the smaller heading of the canvas. */
const LONG_NAME = 60;

/** The two-letter mark: the first letters of two words, or of the only one. */
export function organisationMonogram(title: string): string {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((word) => [...word][0])
          .join("")
      : [...(words[0] ?? "··")].slice(0, 2).join("");
  return letters.toLocaleUpperCase("ru");
}

/**
 * The logo on its white plate, or the mark without one or when it does not
 * load, with no word about why. The name stands beside it, so a screen reader
 * hears neither.
 */
export function OrganisationMark({
  title,
  logoUrl,
  className,
  logoClassName,
  lettersClassName,
}: Pick<PublicOrganisation, "title" | "logoUrl"> & {
  className?: string | undefined;
  /** Only for the drawn logo. */
  logoClassName?: string | undefined;
  /** Only for the drawn letters. */
  lettersClassName?: string | undefined;
}) {
  const plate = "flex flex-none items-center justify-center overflow-hidden";
  const letters = (
    <span
      data-organisation-mark="letters"
      aria-hidden="true"
      className={cn(
        plate,
        "bg-blue-800 text-3xl font-extrabold tracking-tight text-hero-foreground",
        className,
        lettersClassName,
      )}
    >
      {organisationMonogram(title)}
    </span>
  );
  return logoUrl ? (
    <ImageFallback src={logoUrl} fallback={letters}>
      <span
        data-organisation-mark="logo"
        className={cn(plate, "bg-white px-5 py-4", className, logoClassName)}
      >
        <FallbackImage alt="" className="size-full object-contain" />
      </span>
    </ImageFallback>
  ) : (
    letters
  );
}

export interface OrganisationHeroProps {
  organisation: Pick<
    PublicOrganisation,
    "title" | "logoUrl" | "roles" | "description"
  >;
  /** The partners catalogue; absent — no breadcrumb. */
  catalogHref?: string | undefined;
}

export function OrganisationHero({
  organisation,
  catalogHref,
}: OrganisationHeroProps) {
  const { title, logoUrl, roles } = organisation;
  const paragraphs = (organisation.description ?? "")
    .split(/\n+/)
    .map((text) => text.trim())
    .filter((text) => text !== "");
  return (
    <div
      data-organisation-hero=""
      className="bg-hero pt-6 pb-10 layout:pt-8 layout:pb-16"
    >
      <Container>
        {catalogHref === undefined ? null : (
          <HeroTrail catalog="Партнёры" href={catalogHref} current={title} />
        )}
        <div className="flex min-w-0 flex-wrap items-start gap-6 layout:gap-10">
          <OrganisationMark
            title={title}
            logoUrl={logoUrl}
            className="h-28 w-50 border-2 border-hero-foreground/55 sm:h-36.5 sm:w-65"
          />
          <div className="min-w-0 flex-1 basis-70">
            <p className="m-0 mb-3 text-xs leading-normal font-extrabold tracking-eyebrow text-hero-muted uppercase">
              Партнёр Академии
            </p>
            <h1
              lang="ru"
              className={cn(
                "m-0 font-extrabold tracking-display text-balance wrap-break-word hyphens-auto text-hero-foreground [hyphenate-limit-chars:16_6_6]",
                title.length > LONG_NAME
                  ? "text-xl layout:text-2xl"
                  : "text-2xl md:text-3xl layout:text-4xl",
                // After the sizes: each of them brings its own line height.
                "leading-tight",
              )}
            >
              {title}
            </h1>
            {roles.length > 0 ? (
              <p
                data-organisation-roles=""
                className="m-0 mt-3 text-body-compact font-extrabold text-blue-200"
              >
                {roles.join(" · ")}
              </p>
            ) : null}
            {paragraphs.map((text, index) => (
              <p
                key={index}
                data-organisation-about=""
                className="m-0 mt-4 max-w-160 text-sm leading-relaxed font-medium wrap-break-word text-hero-muted layout:text-body-compact"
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
