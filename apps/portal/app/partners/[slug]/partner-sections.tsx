import type { ReactNode } from "react";

import type { paths } from "@ds/api-client";
import {
  ExpertCard,
  ExpertSection,
  FeedCard,
  partnerPath,
  projectFeedCard,
} from "@ds/design-system/blocks";
import {
  BlockFailed,
  BlockRetry,
  EmptiedBlock,
  RecoveredBlock,
} from "@ds/events-storefront/block";
import { eventPagesOf, expertPath } from "@ds/events-storefront/host-config";
import type { OrganisationEventsProps } from "@ds/events-storefront/organisation-events";
import { EVENT_PAGE_READ_TIMEOUT_MS } from "@ds/events-storefront/server";
import { type ListCard, PagedSection } from "@ds/listing";
import { readShownCount } from "@ds/listing/server";
import {
  type ForwardedSession,
  ORGANISATION_EXPERTS_FIRST,
  ORGANISATION_PROJECTS_FIRST,
  OrganisationExpertsSchema,
  type PublicExpertListItem,
  PublicOrganisationProjectsSchema,
  type PublicProjectCatalogItem,
  type RawQueryRecord,
  forwardedHeaders,
} from "@ds/schemas";
import { readSiblingOrigin } from "@ds/storefront-shell/sibling-origin";

import { ACADEMY_EXPERT_PAGE } from "../../../lib/events-storefront.host-config";
import { ExpertLink } from "../../experts/experts-list";

/**
 * 032 EARS-17, EARS-18, EARS-31 (#5006) — the projects and the experts of the
 * partner page, each over its own read, paged by the list module with its own
 * length in the URL. A section without a record is not drawn; a failed read says
 * so and offers «Повторить».
 */

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

interface PagedAnswer<Item> {
  data: Item[];
  total: number;
}

interface PagedPart<Item> {
  path: keyof paths;
  answer: { parse(value: unknown): PagedAnswer<Item> };
  /** The key of the length in the URL (050 EARS-21), and of the heading id. */
  name: "projects" | "experts";
  first: number;
  step: number;
  heading: string;
  failed: string;
  emptied: string;
  grid: string;
  cardOf: (item: Item) => ListCard;
}

export const PROJECTS: PagedPart<PublicProjectCatalogItem> = {
  path: "/v1/public/organisations/{slug}/projects",
  answer: PublicOrganisationProjectsSchema,
  name: "projects",
  first: ORGANISATION_PROJECTS_FIRST,
  step: 12,
  heading: "Проекты",
  failed: "Не удалось загрузить проекты",
  emptied: "Проектов нет",
  grid: "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3",
  cardOf: (item) => ({
    key: item.slug,
    card: <FeedCard card={projectFeedCard(item, { partner: false })} />,
  }),
};

const EXPERTS = {
  answer: OrganisationExpertsSchema,
  name: "experts",
  first: ORGANISATION_EXPERTS_FIRST,
  step: 12,
  failed: "Не удалось загрузить экспертов",
  emptied: "Экспертов нет",
  grid: "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4",
  cardOf: (expert: PublicExpertListItem) => ({
    key: expert.slug,
    card: (
      <ExpertCard
        href={expertPath(ACADEMY_EXPERT_PAGE, expert.slug)}
        linkComponent={ExpertLink}
        name={expert.name}
        role={expert.professionalRole}
        credentials={expert.credentials}
        affiliation={expert.affiliation}
        photoUrl={expert.photoUrl}
        initials={expert.initials}
      />
    ),
  }),
} as const;

/** A guest's experts: of the projects only, and headed so (032 design P8). */
export const PROJECT_EXPERTS: PagedPart<PublicExpertListItem> = {
  ...EXPERTS,
  path: "/v1/public/organisations/{slug}/experts",
  heading: "Эксперты проектов",
};

/** A signed-in visitor's: of the projects and the events, in one read. */
export const ALL_EXPERTS: PagedPart<PublicExpertListItem> = {
  ...EXPERTS,
  path: "/v1/organisations/{slug}/experts",
  heading: "Эксперты проектов и мероприятий",
};

type PagedRead<Item> = ({ ok: true } & PagedAnswer<Item>) | { ok: false };

/**
 * One read of a section. With a `session` it is a signed-in one, and `guest`
 * means that the session was refused (EARS-29). No answer within the read limit
 * is a failure: the page waits for the signed-in read.
 */
export async function readPart<Item>(
  part: PagedPart<Item>,
  { slug, raw }: { slug: string; raw: RawQueryRecord },
  session?: ForwardedSession,
): Promise<PagedRead<Item> | "guest"> {
  const limit = readShownCount(raw, part.first, part.name);
  try {
    const res = await fetch(
      `${API_BASE}${part.path.replace("{slug}", encodeURIComponent(slug))}?limit=${limit}`,
      {
        headers: session
          ? forwardedHeaders(session)
          : { accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(EVENT_PAGE_READ_TIMEOUT_MS),
      },
    );
    if (session && (res.status === 401 || res.status === 403)) return "guest";
    if (!res.ok) return { ok: false };
    return { ok: true, ...part.answer.parse(await res.json()) };
  } catch {
    return { ok: false };
  }
}

interface PartProps<Item> {
  part: PagedPart<Item>;
  slug: string;
  raw: RawQueryRecord;
  read: PagedRead<Item>;
  /** The server action answering {@link retriedPart}. */
  retry: () => Promise<ReactNode>;
}

const headingId = (part: { name: string }) => `partner-${part.name}`;

export function PartnerPart<Item>({
  part,
  slug,
  raw,
  read,
  retry,
}: PartProps<Item>) {
  if (!read.ok) {
    return (
      <BlockRetry retry={retry}>
        <ExpertSection heading={part.heading} headingId={headingId(part)}>
          <BlockFailed title={part.failed} />
        </ExpertSection>
      </BlockRetry>
    );
  }
  const { data, total } = read;
  if (data.length === 0) return null;
  return (
    <ExpertSection heading={part.heading} headingId={headingId(part)}>
      <PagedSection
        path={partnerPath(slug)}
        raw={raw}
        name={part.name}
        count={readShownCount(raw, part.first, part.name)}
        step={part.step}
        total={total}
        items={data.map(part.cardOf)}
        className={part.grid}
        note={
          data.length < total
            ? `Показаны ${data.length} из ${total}`
            : undefined
        }
      />
    </ExpertSection>
  );
}

/** A public section that the page does not wait for. */
export async function PublicPart<Item>(props: Omit<PartProps<Item>, "read">) {
  const read = await readPart(props.part, props);
  return (
    <PartnerPart {...props} read={read === "guest" ? { ok: false } : read} />
  );
}

/** The section read again by «Повторить», with focus kept on it or in its place. */
export function retriedPart<Item>(props: PartProps<Item>): ReactNode {
  const { part, read } = props;
  if (!read.ok) return <PartnerPart {...props} />;
  if (read.data.length === 0) return <EmptiedBlock message={part.emptied} />;
  return (
    <RecoveredBlock labelledBy={headingId(part)}>
      <PartnerPart {...props} />
    </RecoveredBlock>
  );
}

/** What the Academy passes to the section «Мероприятия». */
export function eventsProps(input: {
  slug: string;
  raw: RawQueryRecord;
}): Omit<OrganisationEventsProps, "retry"> {
  return {
    ...input,
    path: partnerPath(input.slug),
    eventPages: eventPagesOf(
      ACADEMY_EXPERT_PAGE,
      readSiblingOrigin(process.env, "academy"),
    ),
  };
}
