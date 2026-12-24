import type { ComponentProps, ReactNode } from "react";
import NextLink from "next/link";
import {
  ActionPlate,
  ExpertCard,
  ExpertCardSkeleton,
} from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { expertPath } from "@ds/events-storefront/host-config";
import { type ListSettings, formatCount } from "@ds/listing/model";
import type { PublicExpertListItem } from "@ds/schemas";

import { CatalogueFrame } from "../catalogue-frame";
import { ACADEMY_EXPERT_PAGE } from "../../lib/events-storefront.host-config";

/**
 * 031 EARS-11…EARS-14 (#4828) — what the Academy says about its experts
 * catalogue, built from `design-source/academy-experts.dc.html`: the settings of
 * the list module (050), the page header and the invitation after the list. The
 * search, the facet, the chips, the count, the paging and the states are the
 * module's.
 */

export const EXPERTS_PATH = ACADEMY_EXPERT_PAGE.routes.catalogue;

/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";

export const EXPERTS_LEAD =
  "Люди, которых вы могли не знать по имени, но результат их работы видели все. Здесь они открыто делятся опытом.";

const EXPERTS_NOUN = { one: "эксперт", few: "эксперта", many: "экспертов" };

/** «62 эксперта» — the whole community, whatever is searched for (031 D6). */
export const expertsTotal = (total: number): string =>
  formatCount(total, EXPERTS_NOUN);

/**
 * The router's link of a card: «назад» then returns to the same place in the
 * list. Without prefetch — a screen of cards would ask for every page on it.
 */
export function ExpertLink(props: ComponentProps<"a">) {
  const { href = "", ...rest } = props;
  return <NextLink {...rest} href={href} prefetch={false} />;
}

export const EXPERTS_LIST: ListSettings<PublicExpertListItem> = {
  path: EXPERTS_PATH,
  search: { label: "Имя", placeholder: "Поиск по имени" },
  facets: [
    {
      key: "project",
      kind: "pick",
      label: "Проект",
      placeholder: "Все проекты",
      addPlaceholder: "Добавить проект",
      searchPlaceholder: "Название проекта",
      searchLabel: "Найти проект",
      totalLabel: "Всего проектов",
      emptyLabel: "Такого проекта нет",
    },
  ],
  step: 24,
  layout: {
    className: "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4",
    skeletons: 8,
    renderSkeleton: () => <ExpertCardSkeleton />,
  },
  itemKey: (expert) => expert.slug,
  renderItem: (expert) => (
    <ExpertCard
      href={expertPath(ACADEMY_EXPERT_PAGE, expert.slug)}
      linkComponent={ExpertLink}
      name={expert.name}
      role={expert.professionalRole}
      credentials={expert.credentials}
      affiliation={expert.affiliation}
      photoUrl={expert.photoUrl}
      initials={expert.initials}
      project={expert.firstProject?.title ?? null}
    />
  ),
  copy: {
    noun: EXPERTS_NOUN,
    noMatch: ({ q, picked }) =>
      picked
        ? {
            title: "Никого не нашли",
            description:
              "Среди экспертов выбранных проектов нет такого имени. Уберите часть фильтров.",
          }
        : {
            title: `Эксперта «${q}» в каталоге нет`,
            description: "Проверьте написание или введите только часть имени.",
          },
    failed: {
      title: "Не удалось загрузить экспертов",
      description: "Проверьте соединение и попробуйте ещё раз.",
    },
    loading: "Загружаем экспертов",
  },
};

/** The header and the body of the catalogue; `total` is absent until it is known. */
export function ExpertsFrame({
  total,
  children,
}: {
  total?: number | undefined;
  children: ReactNode;
}) {
  return (
    <CatalogueFrame
      eyebrow="Эксперты"
      title="Кто стоит за Doctor.School"
      lead={EXPERTS_LEAD}
      aside={
        total === undefined ? null : (
          <p
            data-experts-total=""
            className="pb-1.5 text-xs leading-reading font-extrabold tracking-micro text-hero-foreground uppercase"
          >
            {expertsTotal(total)}
          </p>
        )
      }
    >
      {children}
    </CatalogueFrame>
  );
}

function JoinButton() {
  return (
    <Button asChild>
      <NextLink href={APPLY_HREF}>Присоединиться</NextLink>
    </Button>
  );
}

/** EARS-14 — the invitation after the list, whatever the list holds. */
export function ExpertsInvite() {
  return (
    <ActionPlate
      data-experts-invite=""
      title="Здесь может быть ваше имя"
      text="Поделитесь опытом — в эфире, советом, идеей или своим проектом. Мы расскажем о вас здесь."
      className="mt-10 layout:mt-16"
    >
      <JoinButton />
    </ActionPlate>
  );
}

/** EARS-14 — nobody is published: in place of the list and the invitation. */
export function ExpertsEmpty() {
  return (
    <ActionPlate
      data-experts-empty=""
      title="Сообщество Академии только собирается"
      text="Поделитесь опытом одним из первых — расскажите о себе."
    >
      <JoinButton />
    </ActionPlate>
  );
}
