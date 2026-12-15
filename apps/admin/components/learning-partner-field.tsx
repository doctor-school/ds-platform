"use client";

import { useState } from "react";
import { useOne } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { Button, Label } from "@ds/design-system";
import type { PartnerField } from "@ds/learning/admin";
import { LearningRelationPicker } from "@/components/learning-relation-picker";

/**
 * 023 EARS-22 / 024 EARS-28 — the partner of a course or of a step: a 032
 * organisation from the shared server-backed picker, and the way back to none.
 * The stored partner's name is read by its id, so a partner outside the
 * picker's first page never reads as «Без партнёра».
 */
export function LearningPartnerField({
  label,
  id,
  value,
  onChange,
  invalid = false,
  describedBy,
}: Parameters<PartnerField>[0] & { label: string }) {
  const t = useTranslations();
  const [stored] = useState(value);
  const { result } = useOne<{ id: string; title: string }>({
    resource: "organisations",
    id: stored ?? "",
    queryOptions: { enabled: stored !== null },
  });
  const storedName = result?.title ?? null;
  return (
    <div className="flex flex-col gap-1.5">
      <Label id={`${id}-label`} htmlFor={id}>
        {label}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <LearningRelationPicker
            // The picker takes the stored name once, at its mount.
            key={storedName ?? ""}
            id={id}
            resource="organisations"
            value={value}
            initialLabel={value === stored ? storedName : null}
            onChange={onChange}
            placeholder={t("learning.schools.pick.partner")}
            labelledBy={`${id}-label`}
            invalid={invalid}
            {...(describedBy ? { describedBy } : {})}
          />
        </div>
        {value ? (
          <Button
            type="button"
            variant="outline"
            size="field"
            onClick={() => onChange(null)}
          >
            {t("learning.schools.clearPartner")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
