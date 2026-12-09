import { FeedCard, projectFeedCard } from "@ds/design-system/blocks";
import type { PublicProjectCatalogItem } from "@ds/schemas";

import { applicationsCopy as copy } from "../copy";

/**
 * What the server side hands the page for EARS-21: the host's projects page
 * and the first item of the 030 public catalog read (030 EARS-8), `null` when
 * the catalog has no public project or the read failed.
 */
export interface ApplyProjects {
  href: string;
  first: PublicProjectCatalogItem | null;
}

const LINK = "font-extrabold text-primary-action underline";

/**
 * 033 EARS-21 — «Пока не готовы?», the page's last block (canvas
 * `design-source/academy-apply.dc.html`, «выход из тупика», `scope` = «срез 1»):
 * «Посмотреть проекты →» to the catalog and, under it, the first catalog
 * project as the shared project card (030 EARS-11). Without a first project
 * only the link is shown. Slice 1 draws no expert column; the column keeps the
 * canvas's half-width cell from `md`.
 */
export function NotReady({ projects }: { projects: ApplyProjects }) {
  return (
    <section
      aria-labelledby="apply-not-ready-title"
      data-testid="apply-not-ready"
      className="mt-section-sm px-gutter md:mt-section"
    >
      <div className="mx-auto max-w-content">
        <h2
          id="apply-not-ready-title"
          className="text-xl font-extrabold leading-title tracking-tight text-foreground md:text-2xl"
        >
          {copy.notReady.title}
        </h2>
        <p className="mb-stack-sm mt-2.5 max-w-prose text-sm leading-assurance text-muted-foreground md:mb-stack">
          {copy.notReady.text}
        </p>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
          <div className="flex min-w-0 flex-col gap-3.5">
            <a
              href={projects.href}
              className={`text-sm decoration-2 underline-offset-5 ${LINK}`}
            >
              {copy.notReady.projects}
            </a>
            {projects.first ? (
              <FeedCard card={projectFeedCard(projects.first)} />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * 033 EARS-21 — «Пока ждёте — посмотрите» inside «Заявка отправлена» (EARS-9;
 * canvas `scr = sent`): one link to the projects catalog.
 */
export function WhileYouWait({ projectsHref }: { projectsHref: string }) {
  return (
    <div className="mt-5.5 flex flex-col gap-2.5 border-2 border-hairline p-4">
      <p className="text-eyebrow font-extrabold uppercase tracking-micro text-faint">
        {copy.sent.wait.title}
      </p>
      <a
        href={projectsHref}
        className={`self-start text-chip underline-offset-4 ${LINK}`}
      >
        {copy.sent.wait.projects}
      </a>
    </div>
  );
}
