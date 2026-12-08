import NextLink from "next/link";
import { FeedCard, projectFeedCard } from "@ds/design-system/blocks";
import { Container } from "@ds/design-system/container";
import type { PublicProjectCatalog } from "@ds/schemas";

/**
 * 030 EARS-12 — «Что мы делаем» on the Academy home, built from
 * `design-source/academy-home.dc.html` (block between «Кто стоит за
 * Doctor.School» and «Ближайшие эфиры»): the first three items of the 030
 * EARS-8 catalog read in the shared project card (`FeedCard`, `kind:
 * "project"`) and «Все проекты →» to `/projects`. It reads the catalog
 * promise the home started once; a failed read (`null`) or an empty catalog
 * leaves the block out.
 */

/** 030 EARS-12 — the home shows the first three catalog items. */
export const HOME_PROJECTS_LIMIT = 3;

const HEADING_ID = "academy-projects-heading";

export async function ProjectsSection({
  projects,
}: {
  projects: Promise<PublicProjectCatalog | null>;
}) {
  const catalog = await projects;
  const items = catalog?.data.slice(0, HOME_PROJECTS_LIMIT) ?? [];
  if (items.length === 0) return null;
  return (
    <section
      id="projects"
      data-academy-section="projects"
      aria-labelledby={HEADING_ID}
      className="mt-section-sm layout:mt-section"
    >
      <Container>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4 layout:mb-8">
          <div>
            <p className="mb-2.5 text-pill font-extrabold uppercase tracking-eyebrow text-primary-action">
              Проекты
            </p>
            <h2
              id={HEADING_ID}
              className="text-title-xl font-extrabold leading-display tracking-display text-foreground layout:text-3xl"
            >
              Что мы делаем
            </h2>
          </div>
          <NextLink
            href="/projects"
            className="text-sm font-extrabold whitespace-nowrap text-primary-action underline decoration-2 underline-offset-4"
          >
            Все проекты →
          </NextLink>
        </div>
        <div className="flex flex-col gap-5 layout:grid layout:grid-cols-3 layout:gap-6">
          {items.map((item) => (
            <FeedCard key={item.slug} card={projectFeedCard(item)} />
          ))}
        </div>
      </Container>
    </section>
  );
}
