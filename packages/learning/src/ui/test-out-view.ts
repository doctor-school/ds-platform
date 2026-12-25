import type {
  LearningNodeState,
  LearningPathStep,
  LearningPathTestedOut,
  LearningTestOutRead,
} from "@ds/schemas";

import { LearningClientError, type LearningClient } from "../client/index";

// 024 EARS-20 — what the test-out screen is drawn from: the lesson as the
// course path shows it, and its test-out test as the doctor may take it now.
// The server page and «Повторить» read it the same way.

export interface TestOutView {
  signedIn: boolean;
  lesson: {
    id: string;
    number: number;
    title: string;
    state: LearningNodeState;
    /** Present on a lesson passed by its own test-out test. */
    testedOut: LearningPathTestedOut | null;
  };
  /** Null on a course of one module: the path has no modules to name. */
  module: { id: string; position: number; title: string } | null;
  /** The numbers of the earlier lessons with a step not done: what a pass credits. */
  skipped: number[];
  /** Every step of the course: a corrective step is named from it (EARS-19). */
  steps: LearningPathStep[];
  /** The guest's text over the registration gate (EARS-22); "" for a doctor. */
  description: string;
  /** Null for a guest and for a lesson without a test-out test. */
  read: LearningTestOutRead | null;
}

const statusOf = (e: unknown): number | null => (e instanceof LearningClientError ? e.status : null);

/** The view, or `not-found` when the course or the lesson on its path does not exist; any other failure throws. */
export async function readTestOut(
  client: LearningClient,
  courseSlug: string,
  lessonId: string,
): Promise<TestOutView | "not-found"> {
  let path;
  try {
    path = await client.coursePath(courseSlug);
  } catch (e) {
    if (statusOf(e) === 404) return "not-found";
    throw e;
  }
  const lessons = path.modules.flatMap((m) => m.lessons);
  const at = lessons.findIndex((l) => l.id === lessonId);
  const lesson = lessons[at];
  const module = path.modules.find((m) => m.lessons.some((l) => l.id === lessonId));
  if (!lesson || !module) return "not-found";

  // A guest never asks for the test (EARS-22). The sign-out that falls between
  // the two reads makes the reader a guest too.
  let signedIn = path.signedIn;
  let read: LearningTestOutRead | null = null;
  if (signedIn) {
    try {
      read = await client.testOut(lessonId);
    } catch (e) {
      const status = statusOf(e);
      if (status === 401) signedIn = false;
      else if (status !== 404) throw e;
    }
  }
  return {
    signedIn,
    lesson: {
      id: lesson.id,
      number: lesson.number,
      title: lesson.title,
      state: read?.lesson.state ?? lesson.state,
      testedOut: lesson.testedOut ?? null,
    },
    module: path.modules.length > 1 ? { id: module.id, position: module.position, title: module.title } : null,
    skipped: lessons
      .slice(0, at)
      .filter((l) => l.steps.some((s) => s.state.status !== "done"))
      .map((l) => l.number),
    steps: lessons.flatMap((l) => l.steps),
    description: signedIn ? "" : (await client.lesson(lessonId)).lesson.description,
    read,
  };
}
