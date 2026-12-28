"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOne } from "@refinedev/core";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import type { EventAdminDetail } from "@ds/schemas";
import { FORM_SAVED_RESET_OPTIONS } from "@/lib/event-form-fields";
import {
  newerDetail,
  showsFields,
  versionToSend,
  type OwnWrites,
} from "@/lib/event-save";

export interface EventCard {
  /** The newest state of the event this tab knows. */
  detail: EventAdminDetail | undefined;
  isLoading: boolean;
  /** Read the event again; `false` when the read failed. */
  reload: () => Promise<boolean>;
  /** The version a form rendered at `rendered` sends ({@link versionToSend}). */
  versionToSend: (rendered: number) => number;
  /** Record an applied write of this tab: the version sent and the answer. */
  wrote: (sent: number, answer: EventAdminDetail) => void;
}

interface OwnState {
  eventId: string;
  writes: OwnWrites;
  last?: EventAdminDetail;
}

/**
 * The event card's one read of the event plus this tab's own writes of it
 * (007 EARS-25). The answer to a write is the event itself, so the card shows it
 * at once instead of waiting for the re-read.
 */
export function useEventCard(id: string): EventCard {
  const { result, query } = useOne<EventAdminDetail>({
    resource: "events",
    id,
  });
  const [state, setState] = useState<OwnState>({
    eventId: id,
    writes: new Map(),
  });
  const own: OwnState =
    state.eventId === id ? state : { eventId: id, writes: new Map() };
  const { refetch } = query;

  const reload = useCallback(async () => !(await refetch()).isError, [refetch]);
  const wrote = useCallback(
    (sent: number, answer: EventAdminDetail) =>
      setState((before) => ({
        eventId: id,
        writes: new Map(before.eventId === id ? before.writes : []).set(
          sent,
          answer.version,
        ),
        last: answer,
      })),
    [id],
  );

  return {
    detail: newerDetail(result, own.last),
    isLoading: query.isLoading,
    reload,
    versionToSend: (rendered) => versionToSend(rendered, own.writes),
    wrote,
  };
}

/**
 * The version one form of the card was rendered from (007 EARS-25).
 *
 * react-hook-form syncs the untouched fields with every re-read, so the form
 * counts as rendered from the newer event only once it shows exactly that event;
 * one field still under edit keeps the older version, and the save is refused.
 *
 * `loaded` is bumped by the form after its own save landed and after the operator
 * asked for the current data: the form then takes the event as it is, edits
 * included.
 */
export function useRenderedVersion<Fields extends FieldValues>(
  form: UseFormReturn<Fields>,
  detail: EventAdminDetail | undefined,
  project: (detail: EventAdminDetail) => Fields,
  { loaded, held = false }: { loaded: number; held?: boolean },
): () => number {
  const rendered = useRef(detail?.version ?? 0);

  useEffect(() => {
    if (!loaded || !detail) return;
    form.reset(project(detail), FORM_SAVED_RESET_OPTIONS);
    rendered.current = detail.version;
    // Only a new load discards the fields, never a re-render.
  }, [loaded]);

  useEffect(() => {
    if (!detail || held) return;
    if (showsFields(form.getValues(), project(detail)))
      rendered.current = detail.version;
  }, [detail, held, form, project]);

  return () => rendered.current;
}
