import type {
  LearningAttempt,
  LearningAttemptResult,
  LearningCoursePath,
  LearningFeedbackReceipt,
  LearningLessonRating,
  LearningLessonRead,
  LearningMentoringRequest,
  LearningOwnReview,
  LearningOwnReviews,
  LearningSchoolInterest,
  LearningSchoolRead,
  LearningSchoolReviews,
  LearningStepRead,
  LearningTestOutRead,
  LearningTestOutResult,
  PointsAccount,
  RateLearningLessonRequest,
  RecordLearningFactRequest,
  RecordLearningFactResponse,
  SendLearningFeedbackRequest,
  SendLearningReviewRequest,
  SubmitLearningAttemptRequest,
} from "@ds/schemas";

// 024 design §1 `./client` — the browser / app transport for `/v1/learning/*`
// and `/v1/me/learning/*` (EARS-10, 13, 15, 18, 25). In a browser the base is
// the page's own origin: the storefront's `/v1/*` rewrite carries the session
// cookie to the api. A server caller passes the api origin and the forwarded
// session headers.

/** A refused or failed learning call: the HTTP status and the problem's `errorCode` (024-design §7). */
export class LearningClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    readonly body: unknown,
  ) {
    super(`learning request failed: ${status}${code ? ` ${code}` : ""}`);
    this.name = "LearningClientError";
  }
}

export interface LearningClientOptions {
  /** The api origin; empty = the calling page's origin (browser). */
  baseUrl?: string;
  /** Extra request headers (the forwarded session on a server caller). */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

export interface LearningClient {
  /** 023 EARS-3 — the school screen's read; 404 for an unknown or unpublished school. */
  school(schoolSlug: string): Promise<LearningSchoolRead>;
  /** 023 EARS-20 — a page of the school's published reviews, the latest first. */
  schoolReviews(
    schoolSlug: string,
    cursor?: string,
  ): Promise<LearningSchoolReviews>;
  /** 023 EARS-18 — the school's courses the doctor has done, with the doctor's own reviews. */
  ownReviews(schoolId: string): Promise<LearningOwnReviews>;
  /** 023 EARS-18 — send or replace the review of a done course (`REVIEW_NOT_GRADUATE` without it). */
  sendReview(
    courseId: string,
    body: SendLearningReviewRequest,
  ): Promise<LearningOwnReview>;
  /** 023 EARS-16 — ask for a mentor of the school; a repeat answers the open request (`MENTORING_NOT_ELIGIBLE` when the school's setting is not met). */
  requestMentoring(schoolId: string): Promise<LearningMentoringRequest>;
  /** 023 EARS-7 — register the doctor's interest in a «скоро» school (idempotent). */
  registerSchoolInterest(schoolId: string): Promise<LearningSchoolInterest>;
  /** 023 EARS-7 — withdraw it; 404 when there is no active interest. */
  withdrawSchoolInterest(schoolId: string): Promise<LearningSchoolInterest>;
  coursePath(courseSlug: string): Promise<LearningCoursePath>;
  lesson(lessonId: string): Promise<LearningLessonRead>;
  step(stepId: string): Promise<LearningStepRead>;
  recordFact(
    fact: RecordLearningFactRequest,
  ): Promise<RecordLearningFactResponse>;
  startAttempt(testId: string): Promise<LearningAttempt>;
  submitAttempt(
    attemptId: string,
    body: SubmitLearningAttemptRequest,
  ): Promise<LearningAttemptResult>;
  /** EARS-20 — a lesson's test-out test before an attempt. */
  testOut(lessonId: string): Promise<LearningTestOutRead>;
  /** EARS-20 — `LEARNING_STEP_LOCKED` unless the lesson is `test-out-reachable`. */
  startTestOut(lessonId: string): Promise<LearningAttempt>;
  submitTestOut(
    lessonId: string,
    attemptId: string,
    body: SubmitLearningAttemptRequest,
  ): Promise<LearningTestOutResult>;
  /** EARS-23 — rate a lesson one to five; a later rating replaces it. */
  rateLesson(
    lessonId: string,
    body: RateLearningLessonRequest,
  ): Promise<LearningLessonRating>;
  /**
   * EARS-23 — feedback on a partner's step (`LEARNING_FEEDBACK_NOT_TAKEN` on any
   * other, `LEARNING_FEEDBACK_LIMIT_REACHED` past the daily limit). A retry of
   * the same send passes the same `idempotencyKey` (a UUID) and stores nothing new.
   */
  sendFeedback(
    stepId: string,
    body: SendLearningFeedbackRequest,
    idempotencyKey: string,
  ): Promise<LearningFeedbackReceipt>;
  /** 025 EARS-2 — the caller's own points account, for the plate (EARS-14). */
  myPoints(): Promise<PointsAccount>;
}

export function createLearningClient(
  options: LearningClientOptions = {},
): LearningClient {
  const base = (options.baseUrl ?? "").replace(/\/$/, "");
  const doFetch = options.fetch ?? fetch;

  async function call<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...options.headers,
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      credentials: "include",
      cache: "no-store",
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const code =
        parsed && typeof parsed === "object" && "errorCode" in parsed
          ? String((parsed as { errorCode: unknown }).errorCode)
          : null;
      throw new LearningClientError(res.status, code, parsed);
    }
    return parsed as T;
  }

  const seg = encodeURIComponent;
  return {
    school: (slug) => call("GET", `/v1/learning/schools/${seg(slug)}`),
    schoolReviews: (slug, cursor) =>
      call(
        "GET",
        `/v1/learning/schools/${seg(slug)}/reviews${cursor ? `?cursor=${seg(cursor)}` : ""}`,
      ),
    ownReviews: (id) => call("GET", `/v1/me/learning/schools/${seg(id)}/reviews`),
    sendReview: (id, body) =>
      call("PUT", `/v1/me/learning/courses/${seg(id)}/review`, body),
    requestMentoring: (id) =>
      call("POST", `/v1/me/learning/schools/${seg(id)}/mentoring-requests`),
    registerSchoolInterest: (id) =>
      call("PUT", `/v1/me/learning/schools/${seg(id)}/interest`),
    withdrawSchoolInterest: (id) =>
      call("DELETE", `/v1/me/learning/schools/${seg(id)}/interest`),
    coursePath: (slug) => call("GET", `/v1/learning/courses/${seg(slug)}/path`),
    lesson: (id) => call("GET", `/v1/learning/lessons/${seg(id)}`),
    step: (id) => call("GET", `/v1/me/learning/steps/${seg(id)}`),
    recordFact: (fact) => call("POST", "/v1/me/learning/facts", fact),
    startAttempt: (testId) =>
      call("POST", `/v1/me/learning/tests/${seg(testId)}/attempts`, {}),
    submitAttempt: (attemptId, body) =>
      call("POST", `/v1/me/learning/attempts/${seg(attemptId)}/submit`, body),
    testOut: (lessonId) =>
      call("GET", `/v1/me/learning/test-outs/${seg(lessonId)}`),
    startTestOut: (lessonId) =>
      call("POST", `/v1/me/learning/test-outs/${seg(lessonId)}/attempts`, {}),
    submitTestOut: (lessonId, attemptId, body) =>
      call(
        "POST",
        `/v1/me/learning/test-outs/${seg(lessonId)}/attempts/${seg(attemptId)}/submit`,
        body,
      ),
    rateLesson: (lessonId, body) =>
      call("PUT", `/v1/me/learning/lessons/${seg(lessonId)}/rating`, body),
    sendFeedback: (stepId, body, idempotencyKey) =>
      call("POST", `/v1/me/learning/steps/${seg(stepId)}/feedback`, body, {
        "idempotency-key": idempotencyKey,
      }),
    myPoints: () => call("GET", "/v1/me/points"),
  };
}

/** The plate's three balances: the Pul the person may spend, Bre and Con. */
export function pointsPlateBalances(account: PointsAccount): {
  pul: number;
  bre: number;
  con: number;
} {
  return { pul: account.pul.available, bre: account.bre, con: account.con };
}

/** A fresh client event id for a progress fact (EARS-10: never the `learning:` prefix). */
export function newLearningEventId(stepId: string): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `web:${stepId}:${rnd}`;
}
