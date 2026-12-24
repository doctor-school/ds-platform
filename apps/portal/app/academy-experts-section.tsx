import * as React from "react";
import NextLink from "next/link";
import { ExpertCard, ExpertCardSkeleton } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";
import { expertPath } from "@ds/events-storefront/host-config";
import type { PublicExpertList, PublicExpertListItem } from "@ds/schemas";

import { ACADEMY_EXPERT_PAGE } from "../lib/events-storefront.host-config";
import { EXPERTS_PATH, expertsTotal } from "./experts/experts-list";

/**
 * 029 EARS-12…EARS-15 — «Кто стоит за Doctor.School» on the Academy home,
 * built from `design-source/academy-home.dc.html` (switches expertsCopy «кто
 * стоит за», expertsAt «после «Кто мы»», expertsLayout «сетка») with the shared
 * `ExpertCard` unit of `@ds/design-system` (029 design §3a). It mounts the
 * published experts of the EARS-16 read: a failed read leaves the block out,
 * no experts show the dashed panel, and the pending read the skeleton row.
 *
 * The grid is CSS-only responsive: every card the read returns (≤7) renders
 * once, and per-breakpoint visibility of the trailing cards implements the
 * EARS-13 shown-count rule — no client JS and no layout shift.
 */

/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";

const HEADING_ID = "academy-experts-heading";

const KICKER =
  "text-pill font-extrabold uppercase tracking-eyebrow text-primary-action";

/** Phone 2 columns, from `layout` 3 (medium), from `lg` 4 (desktop). */
const GRID =
  "grid grid-cols-2 gap-3 layout:grid-cols-3 layout:gap-5 lg:grid-cols-4";

type Columns = 2 | 3 | 4;

/**
 * 029 EARS-13 — how many of `available` experts a grid of `columns` shows.
 * Desktop / medium: the largest K such that K + 1 (the invite cell) fills
 * whole rows, at most two rows; with fewer experts than the smallest such K,
 * all of them. Phone: the largest even K not above 4, a single expert as one.
 */
export function shownExperts(available: number, columns: Columns): number {
  if (available <= 1) return Math.max(available, 0);
  if (columns === 2) {
    const capped = Math.min(available, 4);
    return capped - (capped % 2);
  }
  const cap = Math.min(available, 2 * columns - 1);
  return cap + 1 >= columns
    ? Math.floor((cap + 1) / columns) * columns - 1
    : cap;
}

/** The display classes of card `index` of `available`: phone, `layout:`, `lg:`. */
export function expertCellVisibility(index: number, available: number): string {
  return [
    index < shownExperts(available, 2) ? "block" : "hidden",
    index < shownExperts(available, 3) ? "layout:block" : "layout:hidden",
    index < shownExperts(available, 4) ? "lg:block" : "lg:hidden",
  ].join(" ");
}

/**
 * 031 EARS-15 — «Все N экспертов» stands on the widths that leave somebody out:
 * `available` experts were read for the block, `total` are published.
 */
export function catalogLinkVisibility(
  available: number,
  total: number,
): string {
  const leavesOut = (columns: Columns) =>
    total > shownExperts(available, columns);
  return [
    leavesOut(2) ? "inline" : "hidden",
    leavesOut(3) ? "layout:inline" : "layout:hidden",
    leavesOut(4) ? "lg:inline" : "lg:hidden",
  ].join(" ");
}

function CatalogLink({
  available,
  total,
}: {
  available: number;
  total: number;
}) {
  return (
    <NextLink
      href={EXPERTS_PATH}
      data-experts-all=""
      className={`text-sm font-extrabold whitespace-nowrap text-primary-action underline decoration-2 underline-offset-4 ${catalogLinkVisibility(available, total)}`}
    >
      {`Все ${expertsTotal(total)} →`}
    </NextLink>
  );
}

function ExpertsFrame({
  busy = false,
  catalogLink,
  children,
}: {
  busy?: boolean;
  /** Beside the heading: the way to everybody the block does not show. */
  catalogLink?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      data-academy-section="experts"
      aria-labelledby={HEADING_ID}
      aria-busy={busy ? "true" : undefined}
      className="mt-section-sm layout:mt-section"
    >
      <Container>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4 layout:mb-8">
          <div className="min-w-0 max-w-3xl">
            <p className={`mb-2.5 ${KICKER}`}>Эксперты</p>
            <h2
              id={HEADING_ID}
              className="text-title-xl font-extrabold leading-display tracking-display text-balance text-foreground layout:text-3xl"
            >
              Кто стоит за Doctor.School
            </h2>
            <p className="mt-3 text-pretty text-body-compact leading-reading-list text-muted-foreground layout:text-lead">
              Люди, которых вы могли не знать по имени, но результат их работы
              видели все. Здесь они открыто делятся опытом — и ваш опыт здесь
              тоже нужен.
            </p>
          </div>
          {catalogLink}
        </div>
        {children}
      </Container>
    </section>
  );
}

function JoinButton({ className }: { className?: string }) {
  return (
    <Button asChild size="lg" className={className}>
      <NextLink href={APPLY_HREF}>Присоединиться</NextLink>
    </Button>
  );
}

function ExpertsGrid({
  experts,
}: {
  experts: readonly PublicExpertListItem[];
}) {
  const available = experts.length;
  return (
    <div data-experts-grid="" className={GRID}>
      {experts.map((expert, index) => (
        <div
          key={expert.id}
          data-expert-cell=""
          className={`min-w-0 ${expertCellVisibility(index, available)}`}
        >
          <ExpertCard
            href={expertPath(ACADEMY_EXPERT_PAGE, expert.slug)}
            name={expert.name}
            role={expert.professionalRole}
            credentials={expert.credentials}
            affiliation={expert.affiliation}
            photoUrl={expert.photoUrl}
            initials={expert.initials}
            project={expert.firstProject?.title ?? null}
          />
        </div>
      ))}
      <div
        data-experts-invite=""
        className="col-span-full flex min-w-0 flex-col justify-between border-2 border-border bg-tint p-5 shadow-lg layout:col-span-1 layout:p-6"
      >
        <div>
          <p className={`mb-3 ${KICKER}`}>Экспертам</p>
          <h3 className="text-lg font-extrabold leading-title tracking-title text-balance text-tint-foreground layout:text-xl">
            Здесь может быть ваше имя
          </h3>
          <p className="mt-3 text-pretty text-caption leading-relaxed text-foreground">
            Поделитесь опытом — в эфире, советом, идеей или своим проектом. Мы
            расскажем о вас здесь.
          </p>
        </div>
        <JoinButton className="mt-5 self-start" />
      </div>
    </div>
  );
}

function ExpertsEmpty() {
  return (
    <div
      data-experts-empty=""
      className="flex flex-wrap items-center justify-between gap-4 border-2 border-dashed border-muted-2 p-6"
    >
      <div className="min-w-0">
        <p className="text-body-compact font-bold leading-prose text-foreground">
          Сообщество Академии только собирается.
        </p>
        <p className="mt-2 text-chip leading-assurance text-muted-foreground">
          Поделитесь опытом одним из первых — расскажите о себе.
        </p>
      </div>
      <JoinButton />
    </div>
  );
}

/**
 * 029 EARS-12 / EARS-15 — the block over the settled EARS-16 read (`null` —
 * the read failed: the block is left out, no error message).
 */
export async function ExpertsSection({
  experts,
}: {
  experts: Promise<PublicExpertList | null>;
}) {
  const page = await experts;
  if (page === null) return null;
  return (
    <ExpertsFrame
      catalogLink={
        <CatalogLink available={page.data.length} total={page.listTotal} />
      }
    >
      {page.data.length === 0 ? (
        <ExpertsEmpty />
      ) : (
        <ExpertsGrid experts={page.data} />
      )}
    </ExpertsFrame>
  );
}

/** 029 EARS-15 — the pending read: one row of skeleton cells per width. */
export function ExpertsSectionSkeleton() {
  return (
    <ExpertsFrame busy>
      <div aria-hidden="true" className={GRID}>
        <ExpertCardSkeleton />
        <ExpertCardSkeleton />
        <ExpertCardSkeleton className="hidden layout:flex" />
        <ExpertCardSkeleton className="hidden lg:flex" />
      </div>
    </ExpertsFrame>
  );
}
