import type { DrizzleHandle } from "@ds/db";
import type { DoctorEventCard, EventLifecycleState } from "@ds/schemas";
import type { LearningRandom } from "../catalog/question-formats.js";
import type { LearningFieldIssue } from "../rules/validate.js";

// 024 — the server half's seams (024-design §1 `./server`). The host
// (`apps/api`) supplies the database, the audit-attributed transaction (010),
// the 025 `PointsEngine` bridge and the in-process event bus; this package
// owns the logic and never imports a host.

export type LearningDb = DrizzleHandle["db"];
export type LearningTx = Parameters<
  Parameters<LearningDb["transaction"]>[0]
>[0];

/** The 025 fact a completion records (025 EARS-7 / EARS-8; 024 EARS-12). */
export interface LearningCompletionFact {
  type: "lesson.completed" | "module.completed";
  eventId: string;
  personId: string;
  ref: string;
  occurredAt: Date;
  attributes: { mode: "online" | "offline" | "open" };
}

/** `PointsEngine.record(tx, fact)` — recorded inside the causing transaction. */
export interface LearningPointsPort {
  record(
    tx: LearningTx,
    fact: LearningCompletionFact,
  ): Promise<{ publishAfterCommit: () => Promise<void> }>;
}

/** EARS-12 — the in-process transitions published after commit. */
export type LearningEvent =
  | { type: "StepCompleted"; personId: string; stepId: string; at: Date }
  | {
      type: "TestPassed";
      personId: string;
      testId: string;
      score: number;
      at: Date;
    }
  | { type: "CourseCompleted"; personId: string; courseId: string; at: Date };

export class LearningEventBus {
  private readonly listeners = new Set<
    (event: LearningEvent) => void | Promise<void>
  >();

  subscribe(
    listener: (event: LearningEvent) => void | Promise<void>,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async publish(event: LearningEvent): Promise<void> {
    for (const listener of this.listeners) await listener(event);
  }
}

/** The 012 media store: a short-lived signed GET for a stored object key (EARS-22: gated reads only). */
export interface LearningMediaPort {
  signedUrl(objectKey: string): Promise<string>;
}

/** 023 EARS-7 — what one school-opened letter is sent from (the host resolves the address). */
export interface LearningSchoolOpenedNotice {
  personId: string;
  school: { slug: string; title: string };
  /** The course whose publication opened the school. */
  course: { title: string };
}

/**
 * The host's product-notice sender (apps/api: the `Mailer`'s product-notice
 * class). Called after the claiming transaction commits and never awaited: it
 * dispatches the letters off the response path and never throws, so a slow or
 * failed send never holds or fails the publication. A rejected letter is the
 * host's to log — the claim is never undone, so a doctor gets the notice at
 * most once.
 */
export interface LearningNoticePort {
  schoolOpened(notices: LearningSchoolOpenedNotice[]): void;
}

/**
 * 024 EARS-50 — the host's `drmAuthToken` signer for a Kinescope video id
 * (apps/api: HS256 with `KINESCOPE_DRM_JWT_KEY`; the key never leaves the
 * host). `null` when the host has no signing key configured.
 */
export interface LearningVideoTokenPort {
  drmAuthToken(kinescopeVideoId: string): string | null;
}

/**
 * EARS-58 — the doctor events feed's own card builder, read by event ids
 * (apps/api: `DoctorEventsService.cardsByIds`). An event doctors do not see
 * has no entry; a passed one has the past card.
 */
export interface LearningEventCardsPort {
  cardsByIds(
    eventIds: readonly string[],
    now: Date,
  ): Promise<ReadonlyMap<string, DoctorEventCard>>;
}

/**
 * EARS-58 — the host's one meaning of «the event has passed» (apps/api:
 * `eventHasPassed`), and EARS-65's `live` one past the same hour.
 */
export interface LearningEventClockPort {
  hasPassed(event: LearningClockedEvent, now: Date): boolean;
  isStillOnAir(event: LearningClockedEvent, now: Date): boolean;
}
export interface LearningClockedEvent {
  state: EventLifecycleState;
  startsAt: Date;
  durationMin: number;
}

export interface LearningServerDeps {
  db: LearningDb;
  media: LearningMediaPort;
  video: LearningVideoTokenPort;
  /** One audit-attributed transaction (apps/api: `withRequestAuditContext`). */
  transaction<T>(fn: (tx: LearningTx) => Promise<T>): Promise<T>;
  points: LearningPointsPort;
  events: LearningEventBus;
  /** EARS-58 — the cards of a lesson's events. */
  eventCards: LearningEventCardsPort;
  /** EARS-58, EARS-65 — an event against the clock. */
  eventClock: LearningEventClockPort;
  /** 023 EARS-7 — the school-opened product notice. */
  notices: LearningNoticePort;
  /**
   * EARS-10 — the step read's opaque value of a person: the same on every API
   * instance and not reversible, so the host derives it with a server secret.
   */
  readerOf(personId: string): string;
  now?: () => Date;
  /** EARS-33 — the attempt start's served ids and shuffles; default a crypto source. */
  random?: LearningRandom;
}

export type LearningServerErrorCode =
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "PUBLISH_REQUIREMENTS_NOT_MET"
  | "INVALID_TRANSITION"
  | "SLUG_CONFLICT"
  | "PRECONDITION_FAILED"
  | "LEARNING_STEP_LOCKED"
  | "LEARNING_READER_CHANGED"
  | "LEARNING_ATTEMPT_UNAVAILABLE"
  | "LEARNING_ANSWER_INVALID"
  | "EVENT_ID_RESERVED"
  | "LEARNING_SERIES_PART_INVALID"
  | "LEARNING_SERIES_OPTION_REMOVAL_REFUSED"
  | "LEARNING_FEEDBACK_NOT_TAKEN"
  | "LEARNING_FEEDBACK_LIMIT_REACHED"
  | "REVIEW_NOT_GRADUATE"
  | "MENTORING_NOT_ELIGIBLE";

/** Event ids the server writes itself (an attempt's fact); a client may never use the prefix. */
export const SERVER_EVENT_PREFIX = "learning:";

/** A refusal the host maps to its RFC 7807 problem (024-design §7). */
export class LearningServerError extends Error {
  constructor(
    readonly code: LearningServerErrorCode,
    message: string,
    readonly issues: LearningFieldIssue[] = [],
    /** `LEARNING_ATTEMPT_UNAVAILABLE` — when the next attempt opens; null = no pause holds it. */
    readonly nextAt: Date | null = null,
  ) {
    super(message);
  }
}

export function fieldError(path: string, message: string): LearningServerError {
  return new LearningServerError("VALIDATION_FAILED", message, [
    { path, message },
  ]);
}
