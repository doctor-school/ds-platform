import { Suspense } from "react";
import NextLink from "next/link";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";
import { Link } from "@ds/design-system/link";
import { EventsFeed, NearestEventsTitle } from "@ds/events-storefront/feed";
import type { PublicProjectCatalog } from "@ds/schemas";

import { ACADEMY_EVENTS_STOREFRONT } from "../lib/events-storefront.host-config";
import {
  expertCountLine,
  partnerCountLine,
  runningProjectCount,
} from "./academy-count-lines";
import {
  readPublicExpertCount,
  readPublicExperts,
  readPublicOrganisationCount,
  readPublicProjects,
} from "./academy-home-counts";
import {
  ExpertsSection,
  ExpertsSectionSkeleton,
} from "./academy-experts-section";
import { MaterialsFeedSection } from "./materials-feed-section";
import {
  HOME_PROJECTS_LIMIT,
  ProjectsSection,
} from "./academy-projects-section";
import { retryAcademyEventsBlock } from "./webinars/retry-block-action";

/**
 * Feature 029 — the Academy home (`academy.doctor.school/`), built from the
 * owner-approved canvas `design-source/academy-home.dc.html` at its switch
 * defaults (goal «А»). A server composition of the host-only hero, «Кто мы»
 * and persona entries plus the mounted owner blocks (029 design §1, §5).
 */

/** 029 EARS-7 — the home's nearest-events cap. */
export const ACADEMY_HOME_EVENTS_LIMIT = 3;

/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";
/** The 034 «Как это работает» page (034 slice 1). */
const INVESTORS_HREF = "/investors";
/** The 3D model page (053). */
const MODEL_HREF = "/model";

const KICKER =
  "text-pill font-extrabold uppercase tracking-eyebrow text-primary-action";

/**
 * The canvas plaque: full-bleed tinted on a phone; from `layout` up the
 * bordered card with the 6px elevation cast (`solidPanel` + `plaque`).
 */
const SOLID_PANEL =
  "-mx-4 bg-tint px-4 py-6 layout:mx-0 layout:border-2 layout:border-border layout:bg-card layout:p-8 layout:shadow-lg";
/** The canvas tinted plaque (`tintPanel` + `plaque`). */
const TINT_PANEL = "-mx-4 bg-tint px-4 py-6 layout:mx-0 layout:p-8";

/** The hero card heading (canvas `h1` style, both cards). */
const HERO_HEADING =
  "text-title-xl font-extrabold leading-display tracking-display layout:text-3xl";
/** The persona block heading. */
const PERSONA_HEADING =
  "text-xl font-extrabold leading-title tracking-display layout:text-2xl";
/** The count line under a hero action. */
const COUNT_LINE = "mt-4 text-pill font-extrabold uppercase tracking-micro";

/**
 * 029 EARS-2 / EARS-3 / EARS-5 / EARS-8 — the split hero: «Экспертам» on the
 * white card (light tokens in both themes) and «Партнёрам» on the hero band,
 * each with its action and its count line computed from the platform.
 */
export async function AcademyHero({
  projects,
  experts,
  partners,
}: {
  projects: Promise<PublicProjectCatalog | null>;
  experts: Promise<number | null>;
  partners: Promise<number | null>;
}) {
  // Each read is settled on its own (resolves to `null` on failure, never rejects).
  const [catalog, expertCount, partnerCount] = await Promise.all([
    projects,
    experts,
    partners,
  ]);
  const expertLine = expertCountLine({
    running: runningProjectCount(catalog),
    experts: expertCount,
  });

  return (
    <section
      data-academy-section="hero"
      aria-label="Экспертам и партнёрам"
      className="bg-hero pt-10 pb-12 layout:pt-16 layout:pb-16"
    >
      <Container>
        <p className="mb-7 text-xs font-extrabold uppercase tracking-eyebrow text-hero-muted">
          Академия Doctor.School · закулисье платформы
        </p>
        <div className="grid gap-4 sm:grid-cols-2 layout:gap-7">
          <div data-hero-card="experts" className="shadow-hero-card">
            <div className="light h-full border-2 border-card bg-card p-6 text-foreground layout:p-10">
              <p className={`mb-3 ${KICKER}`}>Экспертам</p>
              <h1 className={`${HERO_HEADING} text-foreground`}>
                Поделитесь опытом — в эфире, советом, идеей или своим проектом
              </h1>
              <p className="mt-4 text-body-compact leading-relaxed text-muted-foreground">
                Участвуйте в подкасте, создайте курс или школу, выступите на
                конгрессе — с командой производства, как автор или соавтор
                проекта.
              </p>
              <Button asChild size="lg" className="mt-6">
                <NextLink href={APPLY_HREF}>Подать заявку</NextLink>
              </Button>
              {expertLine === null ? null : (
                <p
                  data-testid="academy-expert-count-line"
                  className={`${COUNT_LINE} text-faint`}
                >
                  {expertLine}
                </p>
              )}
            </div>
          </div>
          <div
            data-hero-card="partners"
            className="flex flex-col border-2 border-header-hairline p-6 layout:p-10"
          >
            <p className="mb-3 text-pill font-extrabold uppercase tracking-eyebrow text-hero-muted">
              Партнёрам
            </p>
            <h2 className={`${HERO_HEADING} text-hero-foreground`}>
              Постройте репутацию в экспертной среде
            </h2>
            <p className="mt-4 text-body-compact leading-relaxed text-hero-muted">
              Участвуйте в проектах вместе с экспертами: соавторство
              направлений, события и прямой доступ к профессиональной среде.
            </p>
            <Button
              asChild
              size="lg"
              variant="on-primary"
              className="mt-6 self-start"
            >
              <NextLink href={INVESTORS_HREF}>Как это работает</NextLink>
            </Button>
            <p
              data-testid="academy-partner-count-line"
              className={`${COUNT_LINE} text-hero-muted`}
            >
              {partnerCountLine(partnerCount)}
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}

/** 029 EARS-6 — «Кто мы» with the «Миссия | Эволюционная цель» row (goal «А»). */
function WhoSection() {
  return (
    <section
      data-academy-section="who"
      aria-labelledby="academy-who-heading"
      className="mt-section-sm layout:mt-section"
    >
      <Container>
        <p className={`mb-2.5 ${KICKER}`}>Академия</p>
        <h2
          id="academy-who-heading"
          className="mb-4 text-title-xl font-extrabold leading-display tracking-display text-foreground layout:text-3xl"
        >
          Кто мы
        </h2>
        <p className="max-w-3xl text-pretty text-body-compact leading-reading-list text-muted-foreground layout:text-lead">
          Doctor.School создаёт децентрализованное образование для врачей —
          образование, в развитии которого может участвовать каждый: и эксперт,
          и компания.
        </p>
        <p className="mt-4">
          <Link asChild variant="inline" weight="strong">
            <NextLink href={MODEL_HREF} prefetch={false}>
              Посмотреть Doctor.School на объёмном макете →
            </NextLink>
          </Link>
        </p>
        <div className="mt-6 flex flex-col gap-4 layout:mt-10 layout:grid layout:grid-cols-2 layout:items-stretch layout:gap-7">
          <div data-who-panel="mission" className={SOLID_PANEL}>
            <p className={`mb-3 ${KICKER}`}>Миссия</p>
            <p className="text-pretty text-base font-semibold leading-prose text-foreground layout:text-lg">
              Создать равную свободную среду для самореализации врачей, где
              талант важнее связей, а качественное образование доступно каждому.
              Сделать медобразование децентрализованным и открытым и
              минимизировать врачебные ошибки.
            </p>
          </div>
          <div
            data-who-panel="goal"
            className={`flex flex-col justify-center ${TINT_PANEL}`}
          >
            <p className={`mb-3 ${KICKER}`}>Эволюционная цель</p>
            <p className="text-balance text-xl font-extrabold leading-title tracking-display text-primary-action layout:text-2xl">
              Создаём децентрализованное медицинское образование
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}

/**
 * 029 EARS-7 — «Ближайшие эфиры»: the shared 019 `EventsFeed` block with the
 * Academy host config, the cap and the Academy events page's block retry; its
 * cards, marks, empty/error/skeleton states and «Все события» are the block's.
 * With nothing upcoming the block shows the latest ended эфиры and the heading
 * reads «Последние эфиры» (#4411).
 */
function EventsSection() {
  return (
    <section
      data-academy-section="events"
      aria-labelledby="academy-events-heading"
      className="mt-section-sm layout:mt-section"
    >
      <Container>
        <EventsFeed
          config={ACADEMY_EVENTS_STOREFRONT}
          limit={ACADEMY_HOME_EVENTS_LIMIT}
          retry={retryAcademyEventsBlock}
          heading={
            <div className="mb-4 border-t-2 border-border pt-4">
              <p className={`mb-2 ${KICKER}`}>Эфиры</p>
              <h3
                id="academy-events-heading"
                className="text-lg font-extrabold tracking-tight text-foreground layout:text-title-xl"
              >
                <NearestEventsTitle
                  upcoming="Ближайшие эфиры"
                  past="Последние эфиры"
                />
              </h3>
            </div>
          }
        />
      </Container>
    </section>
  );
}

/**
 * 029 EARS-8 / EARS-9 — the persona entries: «Экспертам» → `/apply` and
 * «Инвесторам» → `/investors`, side by side on a desktop, stacked on a phone.
 */
function PersonaSection() {
  return (
    <section
      data-academy-section="personas"
      aria-label="Экспертам и инвесторам"
      className="mt-section-sm layout:mt-section"
    >
      <Container>
        <div className="flex flex-col gap-4 layout:grid layout:grid-cols-2 layout:items-stretch layout:gap-7">
          <div
            data-persona="experts"
            className={`flex flex-col ${SOLID_PANEL}`}
          >
            <p className={`mb-3 ${KICKER}`}>Экспертам</p>
            <h3 className={`${PERSONA_HEADING} text-foreground`}>
              Ваше имя — в проектах Академии
            </h3>
            <p className="mt-3 flex-1 text-body-compact leading-relaxed text-muted-foreground">
              Участвуйте в подкасте, создайте курс или школу, выступите на
              конгрессе. К проекту эксперт присоединяется как автор или соавтор
              — с командой производства.
            </p>
            <Button asChild size="lg" className="mt-6 self-start">
              <NextLink href={APPLY_HREF}>
                Подать заявку на участие в проекте
              </NextLink>
            </Button>
          </div>
          <div
            data-persona="investors"
            className="-mx-4 flex flex-col bg-primary-surface px-4 py-6 layout:mx-0 layout:border-2 layout:border-border layout:p-8 layout:shadow-panel"
          >
            <p className="mb-3 text-pill font-extrabold uppercase tracking-eyebrow text-primary-surface-soft">
              Инвесторам
            </p>
            <h3
              className={`${PERSONA_HEADING} text-primary-surface-foreground`}
            >
              Внимание врачей для вашего бренда — этично и прозрачно
            </h3>
            <p className="mt-3 flex-1 text-body-compact leading-relaxed text-primary-surface-soft">
              Организация участвует в проектах рядом с экспертами: партнёрский
              материал всегда помечен, модель открыта.
            </p>
            <Button
              asChild
              size="lg"
              variant="on-primary"
              className="mt-6 self-start"
            >
              <NextLink href={INVESTORS_HREF}>Как это работает</NextLink>
            </Button>
          </div>
        </div>
      </Container>
    </section>
  );
}

/**
 * 029 EARS-1 — the home in its order: hero, «Кто мы», «Кто стоит за
 * Doctor.School» (EARS-12), «Что мы делаем» (030 EARS-12), «Ближайшие эфиры»,
 * «Новости, блог и видео», persona entries.
 *
 * The home makes two 030 reads: the catalog with `limit=1`, whose stage option
 * `running` is the hero's number of projects (the «Показывать на главной» mark
 * never lowers it), and the first three of the home selection `?onHome=true` (030 EARS-12 / EARS-22) that the «Что мы
 * делаем» block, between the experts block and `EventsSection`, renders. The
 * experts block streams in its own Suspense boundary, its skeleton showing
 * while the EARS-16 read is pending (EARS-15).
 */
export function AcademyHomeView() {
  const projects = readPublicProjects({ limit: 1 });
  const homeProjects = readPublicProjects({
    onHome: true,
    limit: HOME_PROJECTS_LIMIT,
  });
  return (
    <div lang="ru" className="min-h-screen bg-background text-foreground">
      <div
        data-testid="academy-home-sections"
        className="pb-section-sm layout:pb-section"
      >
        <AcademyHero
          projects={projects}
          experts={readPublicExpertCount()}
          partners={readPublicOrganisationCount()}
        />
        <WhoSection />
        <Suspense fallback={<ExpertsSectionSkeleton />}>
          <ExpertsSection experts={readPublicExperts()} />
        </Suspense>
        <ProjectsSection projects={homeProjects} />
        <EventsSection />
        <MaterialsFeedSection />
        <PersonaSection />
      </div>
    </div>
  );
}
