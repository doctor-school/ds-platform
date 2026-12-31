"use client";

import { Link } from "@ds/design-system/link";

import {
  type AppliedList,
  countPicked,
  isNarrowed,
  panelFacets,
} from "../model/facets";
import type { ListChoice, SideListSettings } from "../model/settings";
import { FacetField, SearchField } from "./fields";
import { FilterSheet, openFiltersLabel } from "./filter-sheet";
import { ListState, useListScope } from "./list-scope";
import { ListLink } from "./navigation";

const RESET = "Сбросить";

export interface ListPanelProps {
  settings: SideListSettings;
  /** The options of the read, by facet. */
  options: Readonly<Record<string, readonly ListChoice[]>>;
  /** What the URL applies, in the values the list knows (050 EARS-10). */
  applied: AppliedList;
  /** The page's address of an applied set; its horizon starts anew. */
  hrefOf: (next: AppliedList) => string;
  /** How many records match; `null` while the read has not answered. */
  total: number | null;
}

/** The N of «Применено: N» and «Фильтры (N)»: the search stands in the panel, so it counts. */
const countApplied = (applied: AppliedList) =>
  countPicked(applied) + (applied.q === "" ? 0 : 1);

/**
 * The bar of a `side` list (050 EARS-1, EARS-23, the look of
 * `design-source/events-feed.dc.html`): the search and the facets in a column,
 * the picked values under their field. The page places it; it has no width,
 * border or padding of its own.
 */
export function ListPanel(props: ListPanelProps) {
  const { settings, applied, hrefOf } = props;
  return (
    <ListState applied={applied} hrefOf={hrefOf} extent={settings.extent}>
      <Fields {...props} header={<PanelHeader title={settings.copy.title} />} />
    </ListState>
  );
}

/** The same panel behind «Фильтры (N)» on a narrow screen (050 EARS-17). */
export function ListPanelSheet({
  testIdPrefix,
  ...props
}: ListPanelProps & { testIdPrefix: string }) {
  const { settings, applied, hrefOf } = props;
  return (
    <ListState applied={applied} hrefOf={hrefOf} extent={settings.extent}>
      <PanelSheet {...props} testIdPrefix={testIdPrefix} />
    </ListState>
  );
}

function PanelSheet({
  testIdPrefix,
  ...props
}: ListPanelProps & { testIdPrefix: string }) {
  const { applied, resetHref, reset } = useListScope();
  const { title, sheetDescription, show } = props.settings.copy;
  return (
    <FilterSheet
      openLabel={openFiltersLabel(countApplied(applied))}
      title={title}
      description={sheetDescription}
      testIdPrefix={testIdPrefix}
      reset={
        <ListLink href={resetHref} onFollow={reset}>
          {RESET}
        </ListLink>
      }
      showLabel={props.total === null ? null : show(props.total)}
    >
      <Fields {...props} />
    </FilterSheet>
  );
}

function PanelHeader({ title }: { title: string }) {
  const { applied, resetHref, reset } = useListScope();
  const count = countApplied(applied);
  return (
    <div className="flex items-baseline justify-between gap-3">
      <div className="flex items-baseline gap-2.5">
        <h2 className="text-lg font-extrabold">{title}</h2>
        {count > 0 ? (
          <span className="text-sm font-bold text-muted-foreground">
            {`Применено: ${count}`}
          </span>
        ) : null}
      </div>
      {count > 0 ? (
        <Link asChild size="sm">
          <ListLink href={resetHref} onFollow={reset}>
            {RESET}
          </ListLink>
        </Link>
      ) : null}
    </div>
  );
}

function Fields({
  settings,
  options,
  total,
  header,
}: ListPanelProps & { header?: React.ReactNode }) {
  const { applied, barRef } = useListScope();
  const { search, facets, copy } = settings;
  return (
    <section
      ref={barRef}
      aria-label={copy.title}
      // Where the focus goes when a reset leaves the screen; never a Tab stop.
      tabIndex={-1}
      className="flex flex-col gap-8 text-foreground focus:outline-none"
    >
      {header}
      {/* Always mounted, so that a screen reader hears the change (EARS-18). */}
      <p role="status" className="sr-only">
        {total !== null && isNarrowed(applied) ? copy.found(total) : null}
      </p>
      <div className="flex flex-col gap-8">
        {search ? <SearchField {...search} /> : null}
        {panelFacets(facets, options).map((facet) => (
          <FacetField
            key={facet.key}
            facet={facet}
            showPicked
            remove="Убрать"
          />
        ))}
      </div>
    </section>
  );
}
