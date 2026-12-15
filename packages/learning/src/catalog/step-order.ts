// 024 EARS-16 — the one rule of which steps «first» and «next» lead to. The
// companion podcast plays beside the lesson's steps, so both pass over it,
// unless it is all the lesson has.

interface OrderedStep {
  id: string;
  companion?: boolean | undefined;
}

/** The lesson's steps the doctor is led through, in order. */
export function walkedSteps<S extends OrderedStep>(steps: readonly S[]): readonly S[] {
  const own = steps.filter((s) => !s.companion);
  return own.length > 0 ? own : steps;
}

/** The step after `stepId` over the given lessons in order; null after the last one. */
export function nextWalkedStep<S extends OrderedStep>(lessons: readonly (readonly S[])[], stepId: string): S | null {
  const order = lessons.flat();
  const at = order.findIndex((s) => s.id === stepId);
  if (at < 0) return null;
  const walked = new Set(lessons.flatMap((steps) => walkedSteps(steps)));
  return order.slice(at + 1).find((s) => walked.has(s)) ?? null;
}
