"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  StarScore,
} from "@ds/design-system";
import { EmptyState, Pagination } from "@ds/design-system/blocks";
import type { LearningReviewAdmin, LearningReviewList } from "@ds/schemas";

import { ADMIN_COPY, REVIEW_COPY as C } from "./admin-copy";
import { isStale } from "./refusals";
import { asRefusal, type LearningAdminTransport } from "./transport";

// 023 EARS-19 — the moderation screen of the graduate reviews (`apps/admin`):
// the pending ones, the longest waiting first, each published or refused at the
// version on screen. The read carries no doctor, only the author line the
// review is published with. A doctor's text is untrusted: a text node.

export interface ReviewModerationScreenProps {
  transport: Pick<
    LearningAdminTransport,
    "reviews" | "publishReview" | "rejectReview"
  >;
}

type Notice = { variant: "success" | "warn" | "danger"; text: string };

export function ReviewModerationScreen({
  transport,
}: ReviewModerationScreenProps) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<LearningReviewList | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    let current = true;
    setStatus("loading");
    transport.reviews(page).then(
      (body) => {
        if (!current) return;
        // The last review of the page was decided: the one before it is the last now.
        if (body.data.length === 0 && page > 1) {
          setPage(page - 1);
          return;
        }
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
  }, [attempt, page, transport]);

  const reload = () => setAttempt((n) => n + 1);

  async function decide(review: LearningReviewAdmin, publish: boolean) {
    setWriting(true);
    setNotice(null);
    try {
      await (publish
        ? transport.publishReview(review.id, review.version)
        : transport.rejectReview(review.id, review.version));
      setNotice({ variant: "success", text: publish ? C.published : C.rejected });
      reload();
    } catch (error) {
      const decided = asRefusal(error).errorCode === "INVALID_TRANSITION";
      if (isStale(error) || decided) {
        setNotice({ variant: "warn", text: decided ? C.decided : C.stale });
        reload();
      } else {
        setNotice({ variant: "danger", text: C.failed });
      }
    } finally {
      setWriting(false);
    }
  }

  // No decision on a text that is being replaced on the screen.
  const busy = writing || status === "loading";

  return (
    <section
      aria-labelledby="review-moderation-heading"
      className="flex max-w-3xl flex-col gap-4"
      data-testid="review-moderation"
    >
      <header className="flex flex-col gap-2">
        <h1
          id="review-moderation-heading"
          className="text-xl font-extrabold text-foreground"
        >
          {C.heading}
        </h1>
        <p className="text-sm text-muted-foreground">{C.hint}</p>
      </header>
      {notice ? <Alert variant={notice.variant}>{notice.text}</Alert> : null}
      {status === "failed" ? (
        <EmptyState
          variant="error"
          title={C.loadFailed}
          action={
            <Button variant="outline" onClick={reload}>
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
            {list.data.map((review) => (
              <li key={review.id} data-testid="review-moderation-item">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                      <div className="min-w-0">
                        <p className="break-words font-bold text-foreground">
                          {review.courseTitle}
                        </p>
                        <p className="break-words text-sm text-muted-foreground">
                          {review.schoolTitle}
                        </p>
                      </div>
                      <time
                        dateTime={review.submittedAt}
                        className="shrink-0 text-sm text-muted-foreground"
                      >
                        {C.at(review.submittedAt)}
                      </time>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-col gap-3">
                      <StarScore
                        value={review.stars}
                        label={C.stars(review.stars)}
                      />
                      <p className="min-w-0 whitespace-pre-wrap break-words text-sm text-foreground">
                        {review.text}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {C.author(review.specialty, review.city)}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => void decide(review, true)}
                        >
                          {C.publish}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void decide(review, false)}
                        >
                          {C.reject}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
          <Pagination
            page={list.page}
            pageCount={Math.ceil(list.total / list.pageSize)}
            onPageChange={(next) => {
              setNotice(null);
              setPage(next);
            }}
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
