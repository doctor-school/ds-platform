"use client";

import { useEffect, useRef, useState } from "react";
import type { LearningStepRead, RecordLearningFactRequest, RecordLearningFactResponse } from "@ds/schemas";

import { LearningClientError, createLearningClient } from "../client/index";

// 024 EARS-10 — every progress fact of the doctor's screens goes out here: it
// names the `reader` its step was read for, and the server refuses it when the
// session has passed to another person. The server's answer is the one check of
// who listens or watches; the browser asks nobody on its own. After such an
// answer the whole screen stops, and only the doctor's own reload goes on.

/** The session's person is not the one the screen was read for any more. */
export type ReaderGone = "changed" | "signed-out";

export const readerGone = (e: unknown): ReaderGone | null => {
  if (!(e instanceof LearningClientError)) return null;
  if (e.code === "LEARNING_READER_CHANGED") return "changed";
  return e.status === 401 ? "signed-out" : null;
};

type Listener = (why: ReaderGone, reader: string | undefined) => void;
const listeners = new Set<Listener>();

/** Every part of the screen, the podcast above it included, hears of every refusal. */
export function onReaderGone(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const announceReaderGone = (why: ReaderGone, reader: string | undefined): void =>
  listeners.forEach((listener) => listener(why, reader));

/**
 * A step read again by the screen itself (a status, a picture's address) may
 * come back for another person: it is announced and must not be used.
 */
export function readForAnother(read: LearningStepRead, reader: string | undefined): boolean {
  if (reader === undefined || read.reader === reader) return false;
  announceReaderGone("changed", reader);
  return true;
}

/**
 * Why nothing of `reader`'s is shown or sent any more, null while all is well.
 * `onGone` runs at once, before the refused call's own handler.
 */
export function useReaderGone(reader: string | undefined, onGone?: () => void): ReaderGone | null {
  const [gone, setGone] = useState<{ reader: string; why: ReaderGone } | null>(null);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  useEffect(() => {
    if (reader === undefined) return undefined;
    return onReaderGone((why, theirs) => {
      if (theirs !== reader) return;
      goneRef.current?.();
      setGone({ reader, why });
    });
  }, [reader]);
  return gone?.reader === reader ? (gone?.why ?? null) : null;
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
    if (why) announceReaderGone(why, reader);
    throw e;
  }
}
