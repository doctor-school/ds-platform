import {
  LEARNING_SCHOOL_DIRECTION_RETIRED,
  LEARNING_SCHOOL_EXPERT_TAKEN,
} from "@ds/schemas";

/** A refused learning admin write as the transport throws it. */
export interface LearningSchoolRefusal {
  errorCode?: string;
  fieldErrors?: { path: string; message: string }[];
}

type RefusalEntry = { path: string; message: string };

/**
 * The catalog key of a refused field's own sentence (023 EARS-26), or null for
 * an entry without one: the leading expert already leads a school in this
 * direction, or the direction is retired (#4749).
 */
export function newSchoolRefusalKey(entry: RefusalEntry): string | null {
  if (
    entry.path === "leadExpertId" &&
    entry.message === LEARNING_SCHOOL_EXPERT_TAKEN
  )
    return "learning.schools.expertTaken";
  if (
    entry.path === "directionId" &&
    entry.message === LEARNING_SCHOOL_DIRECTION_RETIRED
  )
    return "learning.schools.directionRetired";
  return null;
}

/**
 * 023 EARS-26 (#4018) — the catalog keys of the field errors a refused
 * «Новая школа» shows at its fields, by request path; the banner keeps the
 * summary of every refusal.
 */
export function newSchoolFieldErrorKeys(
  error: unknown,
): Record<string, string> {
  const refusal = (error ?? {}) as LearningSchoolRefusal;
  const keys: Record<string, string> = {};
  for (const entry of refusal.fieldErrors ?? []) {
    const key = newSchoolRefusalKey(entry);
    if (key) keys[entry.path] = key;
  }
  return keys;
}
