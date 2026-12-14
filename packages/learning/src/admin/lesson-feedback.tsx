"use client";

import { useEffect, useState } from "react";
import { Button, Card, CardContent, CardHeader } from "@ds/design-system";
import { EmptyState, Pagination } from "@ds/design-system/blocks";
import type { LearningFeedbackList } from "@ds/schemas";

import { ADMIN_COPY, FEEDBACK_COPY as C } from "./admin-copy";
import type { LearningAdminTransport } from "./transport";

// 024 EARS-23 / EARS-28 — the doctors' feedback on the lesson's partner steps:
// the step, the text and the moment, newest first, a page at a time. The read
// carries no doctor, so the screen has none to show. A doctor's text is
// untrusted: it renders as a text node and keeps its line breaks.

export function LessonFeedback({
  lessonId,
  transport,
}: {
  lessonId: string;
  transport: Pick<LearningAdminTransport, "lessonFeedback">;
}) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<LearningFeedbackList | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );

  useEffect(() => {
    let current = true;
    setStatus("loading");
    transport.lessonFeedback(lessonId, page).then(
      (body) => {
        if (!current) return;
        setList(body);
        setStatus("ready");
      },
      () => {
        if (current) setStatus("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, lessonId, page, transport]);

  return (
    <section
      aria-labelledby="lesson-feedback-heading"
      className="flex flex-col gap-3"
      data-testid="lesson-feedback"
    >
      <h2
        id="lesson-feedback-heading"
        className="text-lg font-bold text-foreground"
      >
        {C.heading}
      </h2>
      <p className="text-sm text-muted-foreground">{C.hint}</p>
      {status === "failed" ? (
        <EmptyState
          variant="error"
          title={C.loadFailed}
          action={
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              {ADMIN_COPY.retry}
            </Button>
          }
        />
      ) : !list ? (
        <EmptyState variant="loading" title={ADMIN_COPY.loading} />
      ) : list.total === 0 ? (
        <EmptyState
          variant="no-records"
          title={C.empty}
          description={C.emptyHint}
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{C.total(list.total)}</p>
          <ol
            className="flex flex-col gap-3"
            aria-busy={status === "loading" || undefined}
          >
            {list.data.map((item) => (
              <li key={item.id} data-testid="lesson-feedback-item">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                      <p className="min-w-0 break-words font-bold text-foreground">
                        {item.stepTitle}
                      </p>
                      <time
                        dateTime={item.at}
                        className="shrink-0 text-sm text-muted-foreground"
                      >
                        {C.at(item.at)}
                      </time>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p
                      className="min-w-0 whitespace-pre-wrap break-words text-sm text-foreground"
                      data-testid="lesson-feedback-text"
                    >
                      {item.text}
                    </p>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
          <Pagination
            page={list.page}
            pageCount={Math.ceil(list.total / list.pageSize)}
            onPageChange={setPage}
            isLoading={status === "loading"}
            navLabel={C.pages}
            previousLabel={C.previous}
            nextLabel={C.next}
            pageLabel={C.page}
          />
        </>
      )}
    </section>
  );
}
