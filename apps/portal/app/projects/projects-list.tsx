import type { ReactNode } from "react";
import NextLink from "next/link";
import {
  ActionPlate,
  EmptyState,
  FeedCard,
  FeedCardSkeleton,
  projectFeedCard,
} from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";
import type { ListSettings } from "@ds/listing/model";
import type { PublicProjectCatalogItem, PublicProjectScale } from "@ds/schemas";

import { projectScaleLine } from "../academy-count-lines";
import { CardLink } from "../card-link";

/**
 * 030 EARS-10, 050 EARS-20 (#4824) — what the Academy says about its projects
 * catalogue, built from `design-source/academy-projects.dc.html`: the settings
 * of the list module (050), the poster header with the scale line, the empty
 * state and the closing invitation. The search, the facets, the chips, the
 * count, the paging and the other states are the module's.
 */

export const PROJECTS_PATH = "/projects";

/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";
/** The 034 «Инвесторам» page (034 EARS-1). */
const INVESTORS_HREF = "/investors";

export const PROJECTS_LEAD =
  "У каждого проекта — своя команда экспертов, программа эфиров и партнёр индустрии.";

export const PROJECTS_LIST: ListSettings<PublicProjectCatalogItem> = {
  path: PROJECTS_PATH,
  search: { label: "Проект", placeholder: "Поиск по названию и описанию" },
  facets: [
    {
      key: "stage",
      kind: "chips",
      label: "Стадия",
      values: [
        { value: "running", label: "Проект идёт" },
        { value: "soon", label: "Скоро" },
        { value: "completed", label: "Завершён" },
      ],
    },
    {
      key: "output",
      kind: "pick",
      label: "Результат",
      placeholder: "Все результаты",
      addPlaceholder: "Добавить результат",
      searchPlaceholder: "Название результата",
      searchLabel: "Найти результат",
      totalLabel: "Всего результатов",
      emptyLabel: "Такого результата нет",
    },
  ],
  step: 12,
  layout: {
    className:
      "grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 layout:gap-6",
    skeletons: 6,
    renderSkeleton: () => <FeedCardSkeleton kind="project" />,
  },
  itemKey: ({ slug }) => slug,
  renderItem: (item) => (
    <FeedCard card={projectFeedCard(item)} linkComponent={CardLink} />
  ),
  copy: {
    noun: { one: "проект", few: "проекта", many: "проектов" },
    noMatch: ({ q, picked }) =>
      picked
        ? {
            title: q ? "Ничего не нашли" : "Таких проектов нет",
            description:
              "Уберите часть фильтров — возможно, проект на другой стадии или с другим результатом.",
          }
        : {
            title: `Проекта «${q}» в каталоге нет`,
            description:
              "Проверьте написание или введите одно слово из названия или описания.",
          },
    failed: {
      title: "Не удалось загрузить проекты",
      description: "Проверьте соединение и попробуйте ещё раз.",
    },
    loading: "Загружаем проекты",
  },
};

/** The header and the body of the catalogue; without `scale` no scale line. */
export function ProjectsFrame({
  scale = null,
  children,
}: {
  scale?: PublicProjectScale | null;
  children: ReactNode;
}) {
  const line = scale ? projectScaleLine(scale) : null;
  return (
    <div lang="ru" className="bg-background text-foreground">
      <div className="bg-hero py-10 layout:py-16">
        <Container>
          <div className="flex flex-wrap items-end justify-between gap-8">
            <div className="min-w-0">
              <h1 className="text-2xl leading-none font-extrabold tracking-display text-hero-foreground layout:text-4xl">
                Проекты платформы
              </h1>
              <p className="mt-3 text-lg font-extrabold tracking-title text-hero-foreground layout:text-title-xl">
                Школы, программы и медиа
              </p>
              <p className="mt-4 max-w-panel-assurance text-body-compact leading-assurance font-semibold text-hero-muted">
                {PROJECTS_LEAD}
              </p>
            </div>
            {line ? (
              <p
                data-projects-scale=""
                className="pb-1.5 text-xs leading-reading font-extrabold tracking-micro text-hero-muted uppercase"
              >
                {line.main}
                {line.broadcasts ? (
                  <>
                    <br />
                    <span className="text-hero-foreground">
                      {line.broadcasts}
                    </span>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        </Container>
      </div>
      <div className="pb-section-sm layout:pb-section">
        <Container className="mt-8 layout:mt-12">{children}</Container>
      </div>
    </div>
  );
}

/** 030 EARS-10 — no public project: in place of the list and its search. */
export function ProjectsEmpty() {
  return (
    <div className="border-2 border-dashed border-border bg-card">
      <EmptyState
        variant="no-records"
        title="Проекты готовятся"
        description="Первые проекты Академии появятся здесь вместе с командами экспертов и партнёрами индустрии."
      />
    </div>
  );
}

/** 030 EARS-10 — the closing invitation, whatever the list holds. */
export function ProjectsInvite() {
  return (
    <ActionPlate
      data-projects-plate=""
      title="Не нашли нужное направление?"
      text="Проекты запускаются вместе с экспертами и партнёрами индустрии. Расскажите, какого направления не хватает."
      className="mt-10 layout:mt-16"
    >
      <Button asChild variant="secondary">
        <NextLink href={APPLY_HREF}>Предложить проект</NextLink>
      </Button>
      <Button asChild>
        <NextLink href={INVESTORS_HREF}>Стать партнёром</NextLink>
      </Button>
    </ActionPlate>
  );
}
