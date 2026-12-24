"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { EmptyState } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";

/**
 * The error page of one record: an expert, a partner (031 EARS-1, 032 EARS-15): its
 * read failed with anything but a `404`. «Повторить» re-runs the server read
 * (`router.refresh`) and re-renders the segment.
 */
export function RecordReadError({
  title,
  reset,
}: {
  title: string;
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
          title={title}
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
