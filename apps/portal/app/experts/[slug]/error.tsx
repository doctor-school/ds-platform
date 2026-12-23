"use client";

import { RecordReadError } from "../../record-read-error";

/** 031 EARS-1 (#4827) — a failed read of the expert. */
export default function ExpertReadError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RecordReadError
      title="Не удалось загрузить страницу эксперта"
      reset={reset}
    />
  );
}
