"use client";

import { RecordReadError } from "./record-read-error";

/** 031 EARS-1 — a failed read of the expert; each host's `error.tsx` mounts it. */
export function ExpertPageError({ reset }: { reset: () => void }) {
  return (
    <RecordReadError
      title="Не удалось загрузить страницу эксперта"
      reset={reset}
    />
  );
}
