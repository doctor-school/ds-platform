"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  LEARNING_REVIEW_TEXT_MAX,
  type LearningOwnReview,
  type LearningOwnReviews,
  type LearningReviewState,
} from "@ds/schemas";
import {
  Alert,
  Badge,
  Button,
  Label,
  NativeSelect,
  StarRating,
  StarScore,
  Textarea,
} from "@ds/design-system";
import { FormError } from "@ds/design-system/form";

import { LearningClientError, createLearningClient } from "../client/index";
import { useHydrated } from "./hydrated";
import { SCHOOL_UI_COPY } from "./learning-ui-copy";

const C = SCHOOL_UI_COPY.reviews.own;

// 023 EARS-18 — the graduate's own review on the school screen
// (`design-source/doctor-school.dc.html` «отзыв выпускника»): the form open at
// once, and in its place, once sent, the review with its moderation state.

type DoneCourse = LearningOwnReviews["courses"][number];

const CHIP = {
  pending: "label",
  published: "success",
  rejected: "danger",
} as const satisfies Record<LearningReviewState, string>;

export interface GraduateReviewProps {
  /** The courses of the school the doctor has done, in school order; never empty. */
  courses: LearningOwnReviews["courses"];
  /** The host's sign-in, for a send after the session ended. */
  signInHref: string;
  /** The stored review after a send, with the one it replaced. */
  onSent: (review: LearningOwnReview, before: LearningOwnReview | null) => void;
}

/** The open form: a new review, or the change of the one of a course. */
type Open = { kind: "new" } | { kind: "edit"; courseId: string } | null;

export function GraduateReview({ courses, signInHref, onSent }: GraduateReviewProps) {
  const reviewed = courses
    .flatMap((c) => (c.review ? [{ ...c, review: c.review }] : []))
    .sort((a, b) => b.review.submittedAt.localeCompare(a.review.submittedAt));
  const left = courses.filter((c) => !c.review);
  const [open, setOpen] = useState<Open>(
    reviewed.length === 0 ? { kind: "new" } : null,
  );
  // The focus follows the part the doctor's own action opened, never the first render.
  const [focus, setFocus] = useState<{ on: "form" | "card" | "edit" | "another"; courseId?: string } | null>(null);

  const sent = (review: LearningOwnReview, before: LearningOwnReview | null) => {
    setOpen(null);
    setFocus({ on: "card", courseId: review.courseId });
    onSent(review, before);
  };

  return (
    <div
      data-testid="graduate-review"
      className="mb-6 flex flex-col gap-6 border-2 border-border bg-card p-5 text-card-foreground layout:p-6"
    >
      {open?.kind === "new" && left.length > 0 ? (
        <ReviewForm
          courses={left}
          signInHref={signInHref}
          choose={courses.length > 1}
          focusHeading={focus?.on === "form"}
          onSent={sent}
          // Without an own review there is nothing to go back to.
          onCancel={
            reviewed[0]
              ? () => {
                  setOpen(null);
                  setFocus({ on: "another", courseId: reviewed[0]!.courseId });
                }
              : undefined
          }
        />
      ) : null}
      {reviewed.map((course, i) => (
        <div
          key={course.courseId}
          className={
            i > 0 || open?.kind === "new" ? "border-t-2 border-hairline pt-6" : ""
          }
        >
          {open?.kind === "edit" && open.courseId === course.courseId ? (
            <ReviewForm
              courses={[course]}
              signInHref={signInHref}
              choose={false}
              focusHeading
              onSent={sent}
              onCancel={() => {
                setOpen(null);
                setFocus({ on: "edit", courseId: course.courseId });
              }}
            />
          ) : (
            <OwnReview
              course={course}
              review={course.review}
              focus={
                focus?.courseId !== course.courseId || focus.on === "form"
                  ? null
                  : focus.on
              }
              // One form at a time: opening a second would drop the first one's text.
              onEdit={
                open
                  ? null
                  : () => setOpen({ kind: "edit", courseId: course.courseId })
              }
              onAnother={
                i === 0 && left.length > 0 && !open
                  ? () => {
                      setOpen({ kind: "new" });
                      setFocus({ on: "form" });
                    }
                  : null
              }
            />
          )}
        </div>
      ))}
    </div>
  );
}

function OwnReview({
  course,
  review,
  focus,
  onEdit,
  onAnother,
}: {
  course: DoneCourse;
  review: LearningOwnReview;
  focus: "card" | "edit" | "another" | null;
  onEdit: (() => void) | null;
  onAnother: (() => void) | null;
}) {
  const hydrated = useHydrated();
  const heading = useRef<HTMLHeadingElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const another = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus === "card") heading.current?.focus();
    if (focus === "edit") edit.current?.focus();
    if (focus === "another") another.current?.focus();
  }, [focus]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="m-0 text-lg leading-snug font-extrabold focus:outline-none"
        >
          {C.heading}
        </h3>
        <Badge variant={CHIP[review.state]}>{C.state[review.state]}</Badge>
      </div>
      <div className="text-sm text-muted-foreground">«{course.title}»</div>
      <StarScore value={review.stars} label={C.given(review.stars)} />
      <p className="m-0 max-w-2xl text-base leading-prose whitespace-pre-line wrap-anywhere">
        {review.text}
      </p>
      <p className="m-0 max-w-2xl text-sm leading-prose text-muted-foreground">
        {C.stateNote[review.state]}
      </p>
      {onEdit ? (
        <div className="flex flex-wrap gap-3">
          <Button
            ref={edit}
            variant="outline"
            size="sm"
            disabled={!hydrated}
            onClick={onEdit}
          >
            {C.edit}
          </Button>
          {onAnother ? (
            <Button ref={another} size="sm" disabled={!hydrated} onClick={onAnother}>
              {C.another}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ReviewForm({
  courses,
  choose,
  focusHeading,
  signInHref,
  onSent,
  onCancel,
}: {
  /** The courses the review may be about; with `choose` the doctor picks one. */
  courses: readonly DoneCourse[];
  choose: boolean;
  focusHeading: boolean;
  signInHref: string;
  onSent: GraduateReviewProps["onSent"];
  onCancel?: (() => void) | undefined;
}) {
  const hydrated = useHydrated();
  const id = useId();
  const [courseId, setCourseId] = useState(courses[0]!.courseId);
  const course = courses.find((c) => c.courseId === courseId) ?? courses[0]!;
  const before = course.review;
  const [stars, setStars] = useState<number | null>(before?.stars ?? null);
  const [text, setText] = useState(before?.text ?? "");
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<"send" | "signed-out" | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const starGroup = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, []);
  // «Отправить отзыв» is disabled while it sends: a failure hands the focus to the kept text.
  useEffect(() => {
    if (failed) field.current?.focus();
  }, [failed]);

  const over = text.trim().length - LEARNING_REVIEW_TEXT_MAX;
  const noStars = tried && stars === null;
  const noText = tried && text.trim() === "";

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setTried(true);
    setFailed(null);
    if (stars === null) {
      starGroup.current?.querySelector("button")?.focus();
      return;
    }
    if (text.trim() === "" || over > 0) {
      field.current?.focus();
      return;
    }
    setSending(true);
    createLearningClient()
      .sendReview(course.courseId, { stars, text: text.trim() })
      .then(
        (review) => onSent(review, before),
        (e: unknown) => {
          setSending(false);
          setFailed(
            e instanceof LearningClientError && e.status === 401 ? "signed-out" : "send",
          );
        },
      );
  };

  return (
    <form noValidate onSubmit={send} className="flex max-w-2xl flex-col gap-5">
      <div>
        <h3
          ref={heading}
          tabIndex={-1}
          className="m-0 text-lg leading-snug font-extrabold focus:outline-none"
        >
          {C.heading}
        </h3>
        {choose ? null : (
          <p className="m-0 mt-1 text-sm leading-prose text-muted-foreground">
            «{course.title}»
          </p>
        )}
      </div>
      {failed === "send" ? <Alert variant="danger">{C.sendFailed}</Alert> : null}
      {failed === "signed-out" ? (
        <Alert variant="danger">
          <div className="flex flex-col items-start gap-3">
            <span>{C.signedOut}</span>
            {/* A new tab: this one holds the unsent text. */}
            <Button asChild variant="outline" size="sm">
              <a href={signInHref} target="_blank" rel="noopener noreferrer">
                {C.signIn}
              </a>
            </Button>
          </div>
        </Alert>
      ) : null}
      {choose ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-course`}>
            <span className="text-base leading-snug font-extrabold">{C.course}</span>
          </Label>
          <NativeSelect
            id={`${id}-course`}
            wrapValue
            value={course.courseId}
            disabled={sending}
            onChange={(e) => setCourseId(e.target.value)}
          >
            {courses.map((c) => (
              <option key={c.courseId} value={c.courseId}>
                {c.title}
              </option>
            ))}
          </NativeSelect>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="text-base leading-snug font-extrabold">{C.stars}</div>
        <StarRating
          ref={starGroup}
          value={stars}
          onPick={setStars}
          label={C.starsLabel}
          starLabel={C.star}
          disabled={!hydrated || sending}
          invalid={noStars}
          describedBy={noStars ? `${id}-stars` : undefined}
        />
        {noStars ? (
          <FormError id={`${id}-stars`}>{C.starsMissing}</FormError>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-text`}>
          <span className="text-base leading-snug font-extrabold">{C.text}</span>
        </Label>
        <Textarea
          ref={field}
          id={`${id}-text`}
          rows={4}
          value={text}
          readOnly={sending}
          onChange={(e) => setText(e.target.value)}
          placeholder={C.placeholder}
          aria-invalid={noText || undefined}
          aria-describedby={noText ? `${id}-missing ${id}-note` : `${id}-note`}
          maxLength={LEARNING_REVIEW_TEXT_MAX}
          // The counter, the refusal and the send take one text: the trimmed one.
          countedText={(value) => value.trim()}
          showCounter
          // The canvas draws no counter: the limit speaks only once it is passed.
          formatCounter={(rest, _used, max) => (rest < 0 ? C.tooLong(max, -rest) : "")}
        />
        {noText ? (
          <FormError id={`${id}-missing`}>{C.textMissing}</FormError>
        ) : null}
      </div>
      <p id={`${id}-note`} className="m-0 text-sm leading-prose text-muted-foreground">
        {before?.state === "published" ? C.notePublished : C.note}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!hydrated || sending}>
          {C.send}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" disabled={sending} onClick={onCancel}>
            {C.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
