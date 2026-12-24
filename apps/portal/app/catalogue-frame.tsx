import type { ReactNode } from "react";
import { Container } from "@ds/design-system/container";

/**
 * The page header and the body of an Academy catalogue: the experts (031,
 * `design-source/academy-experts.dc.html`) and the partners (032,
 * `design-source/academy-partners.dc.html`).
 */
export function CatalogueFrame({
  eyebrow,
  title,
  lead,
  aside,
  children,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  /** What stands at the end of the header, across from the title. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div lang="ru" className="bg-background text-foreground">
      <div className="bg-hero pt-8 pb-10 layout:pt-12 layout:pb-16">
        <Container>
          <div className="flex flex-wrap items-end justify-between gap-8">
            <div className="min-w-0">
              <p className="mb-4 text-xs font-extrabold tracking-eyebrow text-hero-muted uppercase">
                {eyebrow}
              </p>
              <h1 className="text-2xl leading-none font-extrabold tracking-display text-hero-foreground md:text-3xl layout:text-4xl">
                {title}
              </h1>
              <p className="mt-4 max-w-140 text-body-compact leading-assurance font-semibold text-hero-muted">
                {lead}
              </p>
            </div>
            {aside}
          </div>
        </Container>
      </div>
      <div className="pb-section-sm layout:pb-section">
        <Container className="mt-8 layout:mt-12">{children}</Container>
      </div>
    </div>
  );
}
