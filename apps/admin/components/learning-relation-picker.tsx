"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { Combobox } from "@ds/design-system/blocks";
import {
  fetchRelationshipEndpointOptions,
  type RelationshipEndpointOption,
} from "@/providers/data-provider";
import { useServerCombobox } from "@/lib/use-server-combobox";

const titleOrName = (row: RelationshipEndpointOption): string =>
  row.title ?? row.name ?? row.id;

/**
 * 023 EARS-26, EARS-22 (#4018) — the one server-backed picker the learning
 * structure editor chooses its taxonomy rows with: a school's direction,
 * leading expert and project, a course's 032 partner organisation, a module's
 * club 020 event (#4282). It is the
 * shared `useServerCombobox` state layer over the same bounded admin list
 * reads the relationship selectors use, rendered by the DS `Combobox`.
 */
export function LearningRelationPicker({
  id,
  resource,
  value,
  onChange,
  placeholder,
  initialLabel = null,
  invalid = false,
  describedBy,
  labelledBy,
  optionLabel = titleOrName,
}: {
  id: string;
  resource: "directions" | "experts" | "projects" | "organisations" | "events";
  value: string | null;
  onChange: (value: string) => void;
  placeholder: string;
  /** The saved choice's name, shown before a page that carries it loads. */
  initialLabel?: string | null;
  invalid?: boolean;
  /** The id of the field error that describes the control, when one shows. */
  describedBy?: string;
  /** The id of the visible label; without it the placeholder names the control. */
  labelledBy?: string;
  /** Builds an option's label from its row; the row's title (or name) by default. */
  optionLabel?: (row: RelationshipEndpointOption) => string;
}) {
  const t = useTranslations();
  const fetchPage = useCallback(
    (args: { q: string; page: number; pageSize: number }) =>
      fetchRelationshipEndpointOptions({ resource, ...args }),
    [resource],
  );
  const picker = useServerCombobox({
    fetchPage,
    toOption: (row) => ({ id: row.id, label: optionLabel(row) }),
    selectedId: value,
    initialSelected:
      value && initialLabel ? { id: value, label: initialLabel } : null,
  });
  return (
    <Combobox
      id={id}
      options={picker.options}
      value={value}
      onValueChange={(next) => {
        picker.select(next);
        onChange(next);
      }}
      placeholder={placeholder}
      searchLabel={placeholder}
      onSearchChange={picker.search}
      hasMore={picker.hasMore}
      onLoadMore={picker.loadMore}
      loadingMore={picker.loadingMore}
      loadMoreError={picker.loadMoreError}
      loadMoreLabel={t("learning.schools.picker.loadMore")}
      loadingMoreLabel={t("learning.schools.picker.loadingMore")}
      loadMoreErrorLabel={t("learning.schools.picker.loadMoreError")}
      emptyLabel={
        picker.isError
          ? t("learning.schools.picker.failed")
          : t("learning.schools.picker.empty")
      }
      showSearch
      invalid={invalid}
      {...(labelledBy ? { "aria-labelledby": labelledBy } : {})}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
    />
  );
}
