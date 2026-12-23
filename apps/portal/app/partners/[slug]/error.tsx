"use client";

import { RecordReadError } from "../../record-read-error";

/** 032 EARS-15 (#5006) — a failed read of the organisation. */
export default function PartnerReadError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RecordReadError
      title="Не удалось загрузить страницу партнёра"
      reset={reset}
    />
  );
}
