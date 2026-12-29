"use client";

import { useEffect, useRef, useState } from "react";
import {
  LEARNING_REVIEWS_PAGE,
  type LearningOwnReview,
  type LearningSchoolReviews,
} from "@ds/schemas";
import { Alert, Button, Link } from "@ds/design-system";

import { createLearningClient } from "../client/index";
import { EmptyBlock } from "./empty-block";
import { GraduateReview } from "./graduate-review";
import { useHydrated } from "./hydrated";
import { SCHOOL_UI_COPY } from "./learning-ui-copy";
import {
  readOwnReviews,
  readSchoolReviews,
  type SchoolReviewsRead,
} from "./school-reviews-read";

const C = SCHOOL_UI_COPY.reviews;

/** The section shows the latest two until «Все отзывы →». */
const LATEST = 2;

// 023 EARS-18, EARS-20 — «Отзывы выпускников» of
// `design-source/doctor-school.dc.html`: the average and the count, the
// graduate's form over the list, the latest reviews and the rest by ten. Its
// reads are its own: a failure leaves the rest of the school screen working,
// and a failure of the own reviews alone leaves the list.

export interface SchoolReviewsProps {
  school: { id: string; slug: string };
  /** The signed-in doctor has done a course of the school. */
  graduate: boolean;
  /** The host's sign-in, returning to this school. */
  signInHref: string;
  initial: SchoolReviewsRead;
}

export function SchoolReviews({
  school,
  graduate,
  signInHref,
  initial,
}: SchoolReviewsProps) {
  const hydrated = useHydrated();
  const [read, setRead] = useState(initial);
  const [retrying, setRetrying] = useState(false);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState<"idle" | "loading" | "failed">("idle");
  // The pressed button is gone or moved down: the focus goes to the first review it brought.
  const [firstNew, setFirstNew] = useState<{ index: number } | null>(null);
  const newItem = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (firstNew !== null) newItem.current?.focus();
  }, [firstNew]);

  // «Повторить» leaves the page with its alert: the focus goes to the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const again = (reading: Promise<(now: SchoolReviewsRead) => SchoolReviewsRead>) => {
    setRetrying(true);
    reading
      .then(
        (next) => {
          setRead(next);
          heading.current?.focus();
        },
        () => undefined,
      )
      .finally(() => setRetrying(false));
  };
  const retry = () =>
    again(
      readSchoolReviews(createLearningClient(), school, graduate).then(
        (both) => () => both,
      ),
    );
  const retryOwn = () =>
    again(
      readOwnReviews(createLearningClient(), school.id).then(
        (own) => (now) => now && { ...now, own },
      ),
    );

  const loadMore = (list: LearningSchoolReviews) => {
    setMore("loading");
    createLearningClient()
      .schoolReviews(school.slug, list.nextCursor!)
      .then(
        (page) => {
          const known = new Set(list.data.map((r) => r.id));
          setRead((now) =>
            now && {
              ...now,
              list: {
                ...page,
                data: [...list.data, ...page.data.filter((r) => !known.has(r.id))],
              },
            },
          );
          setFirstNew({ index: list.data.length });
          setMore("idle");
        },
        () => setMore("failed"),
      );
  };

  const sent = (review: LearningOwnReview, before: LearningOwnReview | null) => {
    setRead((now) =>
      now && {
        ...now,
        own: now.own && {
          courses: now.own.courses.map((c) =>
            c.courseId === review.courseId ? { ...c, review } : c,
          ),
        },
      },
    );
    if (before?.state !== "published") return;
    // The review has left the page. A failed re-read keeps the list as it was.
    createLearningClient()
      .schoolReviews(school.slug)
      .then(
        (list) => {
          setMore("idle");
          setRead((now) => now && { ...now, list });
        },
        () => undefined,
      );
  };

  const list = read?.list;
  const own = read?.own?.courses ?? [];
  const shown = list ? (open ? list.data : list.data.slice(0, LATEST)) : [];
  const left = list ? list.count - list.data.length : 0;

  return (
    <section aria-labelledby="school-reviews" className="px-gutter pt-section">
      <div className="mx-auto max-w-content">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              id="school-reviews"
              ref={heading}
              tabIndex={-1}
              className="m-0 text-2xl focus:outline-none leading-display font-extrabold tracking-tight sm:text-3xl"
            >
              {C.heading}
            </h2>
            {list?.average != null ? (
              <p className="m-0 mt-2.5 text-sm font-extrabold">
                <span aria-hidden="true" className="text-primary-action">
                  ★★★★★
                </span>{" "}
                {C.summary(list.average, list.count)}
              </p>
            ) : null}
          </div>
          {list && list.count > LATEST && !open ? (
            <Link asChild variant="inline" size="sm" weight="strong">
              <button
                type="button"
                disabled={!hydrated}
                onClick={() => {
                  setOpen(true);
                  setFirstNew({ index: LATEST });
                }}
              >
                {C.all}
              </button>
            </Link>
          ) : null}
        </div>
        {read && !read.own ? (
          <div className="mb-6">
            <ReadFailed
              text={C.ownFailed}
              disabled={!hydrated || retrying}
              onRetry={retryOwn}
            />
          </div>
        ) : null}
        {own.length > 0 ? (
          <GraduateReview courses={own} signInHref={signInHref} onSent={sent} />
        ) : null}
        {!read ? (
          <ReadFailed text={C.failed} disabled={!hydrated || retrying} onRetry={retry} />
        ) : read.list.count === 0 ? (
          <EmptyBlock>
            <p className="m-0 text-sm font-semibold text-muted-foreground">
              {own.length > 0 ? C.emptyGraduate : C.empty}
            </p>
          </EmptyBlock>
        ) : (
          <>
            <ul className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 layout:grid-cols-2 layout:gap-3.5">
              {shown.map((review, i) => (
                <li
                  key={review.id}
                  ref={i === firstNew?.index ? newItem : undefined}
                  tabIndex={-1}
                  data-testid="school-review"
                  className="bg-section p-5 focus:outline-none layout:p-6"
                >
                  <div className="text-base leading-normal font-bold tracking-tight whitespace-pre-line wrap-anywhere">
                    «{review.text}»
                  </div>
                  <div className="mt-3 text-xs font-bold text-muted-foreground">
                    {C.author(review.specialty, review.city)}
                  </div>
                </li>
              ))}
            </ul>
            {open && read.list.nextCursor ? (
              <div className="mt-5 flex flex-col items-start gap-3">
                {more === "failed" ? (
                  <Alert variant="danger">{C.moreFailed}</Alert>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={more === "loading"}
                  onClick={() => loadMore(read.list)}
                >
                  {C.more(Math.min(LEARNING_REVIEWS_PAGE, left), left)}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function ReadFailed({
  text,
  disabled,
  onRetry,
}: {
  text: string;
  disabled: boolean;
  onRetry: () => void;
}) {
  return (
    <Alert variant="danger" className="items-center">
      <div className="flex flex-wrap items-center gap-3.5">
        <span className="min-w-0 flex-1 basis-55 font-bold">{text}</span>
        <Button type="button" variant="secondary" disabled={disabled} onClick={onRetry}>
          {C.retry}
        </Button>
      </div>
    </Alert>
  );
}
