import type { ComponentProps, ReactNode } from "react";
import NextLink from "next/link";
import {
  ActionPlate,
  OrganisationCard,
  OrganisationCardSkeleton,
} from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Link } from "@ds/design-system/link";
import type { ListSettings } from "@ds/listing/model";
import type { PublicOrganisationListItem } from "@ds/schemas";

import { CatalogueFrame } from "../catalogue-frame";
import { partnerPath } from "./[slug]/partner-metadata";

/**
 * 032 EARS-21…EARS-23, EARS-32 (#5007) — what the Academy says about its
 * partners catalogue, built from `design-source/academy-partners.dc.html`: the
 * settings of the list module (050), the page header, the closing block and the
 * empty state. The search, the facet, the chips, the count, the paging and the
 * states are the module's.
 */

export const PARTNERS_PATH = "/partners";

/** The 034 «Инвесторам» page. */
const INVESTORS_HREF = "/investors";

/**
 * The same for everybody: it does not say that partners take part in events
 * (032 design P11, a deviation from the canvas).
 */
export const PARTNERS_LEAD =
  "Компании, клиники и образовательные организации, с которыми работает Doctor.School.";

/**
 * The router's link of a card: «назад» then returns to the same place in the
 * list. Without prefetch — a screen of cards would ask for every page on it.
 */
function PartnerLink(props: ComponentProps<"a">) {
  const { href = "", ...rest } = props;
  return <NextLink {...rest} href={href} prefetch={false} />;
}

/** The number of events by the slug of an organisation (EARS-32). */
export type EventCounts = ReadonlyMap<string, number>;

/** `eventCounts` only for a signed-in visitor; without it no card names events. */
export const partnersList = (
  eventCounts?: EventCounts,
): ListSettings<PublicOrganisationListItem> => ({
  path: PARTNERS_PATH,
  search: { label: "Название", placeholder: "Поиск по названию" },
  facets: [
    {
      key: "role",
      kind: "pick",
      label: "Роль",
      placeholder: "Все роли",
      addPlaceholder: "Добавить роль",
      searchPlaceholder: "Название роли",
      searchLabel: "Найти роль",
      totalLabel: "Всего ролей",
      emptyLabel: "Такой роли нет",
    },
  ],
  step: 24,
  layout: {
    className: "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3",
    skeletons: 6,
    renderSkeleton: () => <OrganisationCardSkeleton />,
  },
  itemKey: ({ slug }) => slug,
  renderItem: ({ slug, ...organisation }) => {
    const eventCount = eventCounts?.get(slug);
    return (
      <OrganisationCard
        {...organisation}
        // Absent, not `undefined`: the page's payload then has no trace of it.
        {...(eventCount === undefined ? {} : { eventCount })}
        href={partnerPath(slug)}
        linkComponent={PartnerLink}
      />
    );
  },
  copy: {
    noun: { one: "партнёр", few: "партнёра", many: "партнёров" },
    noMatch: ({ q, picked }) =>
      picked
        ? {
            title: q ? "Никого не нашли" : "Партнёров с такой ролью нет",
            description:
              "Уберите часть фильтров — возможно, у организации другая роль.",
          }
        : {
            title: `Партнёра «${q}» в каталоге нет`,
            description:
              "Проверьте написание или введите только часть названия.",
          },
    failed: {
      title: "Не удалось загрузить партнёров",
      description: "Проверьте соединение и попробуйте ещё раз.",
    },
    loading: "Загружаем партнёров",
  },
});

/** The header and the body of the catalogue: no number in the header (P2). */
export function PartnersFrame({ children }: { children: ReactNode }) {
  return (
    <CatalogueFrame
      eyebrow="Партнёры"
      title="С кем мы работаем"
      lead={PARTNERS_LEAD}
    >
      {children}
    </CatalogueFrame>
  );
}

function InvestorPlate({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <ActionPlate
      density="compact"
      title={title}
      text="Расскажем, как устроено участие в проектах Академии и с чего начать."
      className={className}
    >
      {children}
      <Button asChild>
        <NextLink href={INVESTORS_HREF}>Стать инвестором</NextLink>
      </Button>
    </ActionPlate>
  );
}

const INVITE = "Здесь может быть ваша организация";

/** EARS-23 — the closing block of the catalogue, whatever the list holds. */
export function PartnersInvite() {
  return <InvestorPlate title={INVITE} className="mt-10 layout:mt-16" />;
}

/** EARS-23 — nobody is published: in place of the list and the closing block. */
export function PartnersEmpty() {
  return <InvestorPlate title="Здесь появятся партнёры Академии" />;
}

/** EARS-19 — the closing block of a partner page. */
export function PartnerClosing() {
  return (
    <InvestorPlate title={INVITE}>
      <Link asChild variant="inline" size="sm">
        <NextLink href={PARTNERS_PATH}>Все партнёры</NextLink>
      </Link>
    </InvestorPlate>
  );
}
