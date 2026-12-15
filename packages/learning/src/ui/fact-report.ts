import type { RecordLearningFactRequest, RecordLearningFactResponse } from "@ds/schemas";

import { LearningClientError, createLearningClient } from "../client/index";

// 024 EARS-10 — every progress fact of the doctor's screens goes out here: it
// names the `reader` its step was read for, and the server refuses it when the
// session has passed to another person. The server's answer is the one check of
// who listens or watches; the browser asks nobody on its own.

/** The session's person is not the one the screen was read for any more. */
export type ReaderGone = "changed" | "signed-out";

export const readerGone = (e: unknown): ReaderGone | null => {
  if (!(e instanceof LearningClientError)) return null;
  if (e.code === "LEARNING_READER_CHANGED") return "changed";
  return e.status === 401 ? "signed-out" : null;
};

type Listener = (why: ReaderGone, reader: string | undefined, stepId: string) => void;
const listeners = new Set<Listener>();

/** The lesson's podcast outlives a step screen, so it hears of every refusal. */
export function onReaderGone(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `reader` is the step read's; undefined only where no step was read (a staff preview reports nothing). */
export async function reportFact(
  reader: string | undefined,
  fact: RecordLearningFactRequest,
): Promise<RecordLearningFactResponse> {
  try {
    return await createLearningClient().recordFact(reader === undefined ? fact : { ...fact, reader });
  } catch (e) {
    const why = readerGone(e);
    if (why) listeners.forEach((listener) => listener(why, reader, fact.stepId));
    throw e;
  }
}
