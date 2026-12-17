"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { EmptyState } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";

/**
 * 031 EARS-1 (#4827) — a failed expert read (anything but its `404`, which
 * is the Academy not-found page): the error state with «Повторить», as on the
 * project page. «Повторить» re-runs the server read (`router.refresh`)
 * and re-renders this segment.
 */
export default function ExpertReadError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div
      lang="ru"
      className="bg-background py-section-sm text-foreground layout:py-section"
    >
      <Container>
        <EmptyState
          variant="error"
          title="Не удалось загрузить страницу эксперта"
          description="Проверьте соединение и попробуйте ещё раз."
          action={
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                startTransition(() => {
                  router.refresh();
                  reset();
                })
              }
            >
              Повторить
            </Button>
          }
        />
      </Container>
    </div>
  );
}
