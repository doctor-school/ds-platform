"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button } from "@ds/design-system";
import type { DataTableColumn } from "@ds/design-system/blocks";
import type { ProjectOrderItem, TaxonomyStatus } from "@ds/schemas";
import {
  ADMIN_DATA_LIST_INITIAL_QUERY,
  AdminDataList,
} from "@/components/admin-data-list";
import { StatusChip } from "@/components/status-chip";
import {
  isProjectOrderChanged,
  moveProjectOrderItem,
  projectOrderSaveRefusal,
} from "@/lib/project-order";
import { fetchProjectOrder, saveProjectOrder } from "@/providers/data-provider";

type Notice = "saved" | "stale" | "failed" | null;

/**
 * «Порядок показа» (030 EARS-5; `project-order` of 030-design §Admin and the
 * states list on #3504): every non-retired project in the order the Academy
 * catalog shows them, with «Выше» / «Ниже» per row and one «Сохранить порядок».
 *
 * Moves are LOCAL until the save; the save sends the whole list under the
 * order's `ETag`. When the order moved meanwhile — another operator saved, or a
 * project was created, retired or restored — the server refuses it whole
 * (`412`), and the screen says the list has changed and offers «Обновить». It
 * never retries on its own: the operator's moves were made on a list that no
 * longer exists, so they are re-made on the fresh one.
 *
 * Built on the admin `AdminDataList` (no search, no facets — the order is one
 * whole list), so it is the same table, record cards and states as every other
 * admin list.
 */
export function ProjectOrderList() {
  const t = useTranslations();
  const [saved, setSaved] = useState<ProjectOrderItem[]>([]);
  const [items, setItems] = useState<ProjectOrderItem[]>([]);
  const [etag, setEtag] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const read = await fetchProjectOrder();
      setSaved(read.order.data);
      setItems(read.order.data);
      setEtag(read.etag);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = isProjectOrderChanged(saved, items);

  function move(index: number, direction: "up" | "down") {
    setItems((current) => [...moveProjectOrderItem(current, index, direction)]);
    if (notice === "saved" || notice === "failed") setNotice(null);
  }

  async function save() {
    if (!etag) return;
    setSaving(true);
    setNotice(null);
    try {
      // The answer IS the order the server now holds, with its new `ETag`.
      const read = await saveProjectOrder(
        items.map((item) => item.id),
        etag,
      );
      setSaved(read.order.data);
      setItems(read.order.data);
      setEtag(read.etag);
      setNotice("saved");
    } catch (error) {
      setNotice(projectOrderSaveRefusal(error));
    } finally {
      setSaving(false);
    }
  }

  async function refresh() {
    setNotice(null);
    await load();
  }

  const statusLabels: Record<TaxonomyStatus, string> = {
    draft: t("projects.statuses.draft"),
    published: t("projects.statuses.published"),
    retired: t("projects.statuses.retired"),
  };

  const columns: DataTableColumn<ProjectOrderItem>[] = [
    {
      key: "stage",
      header: t("projects.columns.stage"),
      width: "22%",
      overflow: "wrap",
      render: (row) => (
        <span data-testid={`project-order-stage-${row.id}`}>
          {t(`projects.stages.${row.stage}`)}
        </span>
      ),
    },
    {
      key: "status",
      header: t("projects.columns.status"),
      width: "22%",
      overflow: "wrap",
      render: (row) => (
        <span data-testid={`project-order-status-${row.id}`}>
          <StatusChip status={row.status} label={statusLabels[row.status]} />
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <AdminDataList<ProjectOrderItem, never>
        title={t("projects.order.title")}
        description={t("projects.order.description")}
        searchable={false}
        filterable={false}
        caption={t("projects.order.caption")}
        record={{
          header: t("projects.columns.title"),
          width: "36%",
          title: (row) => (
            <span data-testid={`project-order-row-${row.id}`}>{row.title}</span>
          ),
          context: (row) =>
            t("projects.order.position", {
              position: items.findIndex((item) => item.id === row.id) + 1,
            }),
          label: (row) => row.title,
        }}
        columns={columns}
        rows={items}
        getRowKey={(row) => row.id}
        total={items.length}
        isLoading={loading}
        error={loadFailed ? t("projects.order.loadFailed") : null}
        // One whole list on one page: a move never crosses a page boundary.
        query={{
          ...ADMIN_DATA_LIST_INITIAL_QUERY,
          pageSize: Math.max(items.length, 1),
        }}
        onQueryChange={() => undefined}
        actions={(row) => {
          const index = items.findIndex((item) => item.id === row.id);
          return (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid={`project-order-up-${row.id}`}
                aria-label={t("projects.order.moveUpOf", { title: row.title })}
                disabled={saving || index <= 0}
                onClick={() => move(index, "up")}
              >
                {t("projects.order.moveUp")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid={`project-order-down-${row.id}`}
                aria-label={t("projects.order.moveDownOf", {
                  title: row.title,
                })}
                disabled={saving || index < 0 || index >= items.length - 1}
                onClick={() => move(index, "down")}
              >
                {t("projects.order.moveDown")}
              </Button>
            </div>
          );
        }}
        actionsHeader={t("projects.order.actionsHeader")}
        emptyTitle={t("projects.order.empty")}
        emptyDescription={t("projects.order.emptyDescription")}
        testId="project-order"
      />

      {notice === "saved" ? (
        <Alert variant="success" data-testid="project-order-saved">
          {t("projects.order.saved")}
        </Alert>
      ) : notice === "stale" ? (
        <Alert variant="danger" data-testid="project-order-stale">
          <div className="flex flex-col gap-2">
            <span>{t("projects.order.stale")}</span>
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="project-order-refresh"
                onClick={() => void refresh()}
              >
                {t("projects.order.refresh")}
              </Button>
            </div>
          </div>
        </Alert>
      ) : notice === "failed" ? (
        <Alert variant="danger" data-testid="project-order-failed">
          {t("projects.order.saveFailed")}
        </Alert>
      ) : null}

      {loadFailed ? (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="project-order-retry"
            onClick={() => void load()}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : !loading && items.length === 1 ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="project-order-single"
        >
          {t("projects.order.single")}
        </p>
      ) : !loading && items.length > 1 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            data-testid="project-order-save"
            loading={saving}
            disabled={!changed || notice === "stale" || etag === null}
            onClick={() => void save()}
          >
            {t("projects.order.save")}
          </Button>
          {changed && notice !== "stale" ? (
            <span
              className="text-sm text-muted-foreground"
              data-testid="project-order-unsaved"
            >
              {t("projects.order.unsaved")}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
