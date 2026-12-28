"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Alert, Button, Link as DsLink } from "@ds/design-system";
import type { OrganisationSimilarList } from "@ds/schemas";

/**
 * The duplicate hint of the organisation create form (032 EARS-10;
 * `org-duplicate-hint` of 032-design §UI composition). «Открыть» opens a new tab,
 * so what has been typed here is not lost; «Всё равно создать» is the form's own
 * submit, with the same checks.
 */
export function OrganisationDuplicateHint({
  matches,
  submitting,
  disabled,
}: {
  matches: OrganisationSimilarList["data"];
  submitting?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("organisations.duplicate");
  if (matches.length === 0) return null;
  return (
    <Alert
      variant="warn"
      role="status"
      data-testid="organisation-duplicate-hint"
    >
      <ul className="flex flex-col gap-2">
        {matches.map((match) => (
          <li
            key={match.id}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
            data-testid="organisation-duplicate-match"
          >
            <span className="min-w-0 wrap-anywhere">
              {t("exists", { title: match.title })}
            </span>
            <DsLink asChild variant="inline">
              <Link
                href={`/organisations/${match.id}`}
                target="_blank"
                rel="noopener"
                aria-label={t("openLabel", { title: match.title })}
              >
                {t("open")}
              </Link>
            </DsLink>
          </li>
        ))}
      </ul>
      <Button
        type="submit"
        variant="outline"
        size="sm"
        className="mt-3"
        loading={submitting}
        disabled={disabled}
        data-testid="organisation-duplicate-create"
      >
        {t("createAnyway")}
      </Button>
    </Alert>
  );
}
