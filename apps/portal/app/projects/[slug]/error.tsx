"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { EmptyState } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";

/**
 * 030 EARS-14 (#3507) — a failed project read (anything but its `404`, which
 * is the Academy not-found page): the error state with «Повторить», as the
 * catalog's (EARS-10). «Повторить» re-runs the server read (`router.refresh`)
 * and re-renders this segment.
 */
export default function ProjectReadError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div lang="ru" className="bg-background py-section-sm text-foreground layout:py-section">
      <Container>
        <EmptyState
          variant="error"
          title="Не удалось загрузить проект"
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
