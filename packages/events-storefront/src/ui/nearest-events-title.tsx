"use client";

import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import type { FeedTense } from "../model/feed";

type Scope = {
  readonly tense: FeedTense;
  readonly publish: (tense: FeedTense) => void;
};

const NearestEventsContext = createContext<Scope | null>(null);

/**
 * The nearest-events block and its host heading (017 EARS-9, 029 EARS-7,
 * #4411): the tense the block shows — upcoming events, or with none the latest
 * ended ones — named by the heading. The server render states it; a failed
 * block's «Повторить» that recovers into the other tense publishes it, so the
 * heading follows the block it heads.
 */
export function NearestEventsScope({
  tense,
  children,
}: {
  tense: FeedTense;
  children: ReactNode;
}) {
  const [recovered, setRecovered] = useState<{
    readonly over: FeedTense;
    readonly tense: FeedTense;
  } | null>(null);
  const shown =
    recovered !== null && recovered.over === tense ? recovered.tense : tense;
  return (
    <NearestEventsContext.Provider
      value={{
        tense: shown,
        publish: (next) => setRecovered({ over: tense, tense: next }),
      }}
    >
      {children}
    </NearestEventsContext.Provider>
  );
}

/** The host heading's text: `upcoming` over upcoming events, `past` over the latest ended ones. */
export function NearestEventsTitle({
  upcoming,
  past,
}: {
  upcoming: string;
  past: string;
}) {
  const tense = useContext(NearestEventsContext)?.tense ?? "upcoming";
  return <>{tense === "past" ? past : upcoming}</>;
}

/** A recovered block's tense, handed to the heading it sits under. */
export function NearestEventsTense({ tense }: { tense: FeedTense }) {
  const scope = useContext(NearestEventsContext);
  const publish = scope?.publish;
  const shown = scope?.tense;
  useEffect(() => {
    if (publish !== undefined && shown !== tense) publish(tense);
  }, [publish, shown, tense]);
  return null;
}
