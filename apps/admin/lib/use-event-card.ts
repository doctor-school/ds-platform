"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOne } from "@refinedev/core";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import type { EventAdminDetail } from "@ds/schemas";
import { stateLabelKey } from "@/lib/lifecycle";
import { FORM_SAVED_RESET_OPTIONS } from "@/lib/event-form-fields";
import {
  eventSaveRefusal,
  marksAnEdit,
  newerDetail,
  showsFields,
  versionToSend,
  type EventSaveRefusal,
  type OwnWrites,
} from "@/lib/event-save";

export interface EventCard {
  /** The newest state of the event this tab knows. */
  detail: EventAdminDetail | undefined;
  isLoading: boolean;
  /** Read the event again; `false` when the read failed. */
  reload: () => Promise<boolean>;
  /** Read the event again and answer it; `null` when the read failed. */
  readAgain: () => Promise<EventAdminDetail | null>;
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

  const readAgain = useCallback(async () => {
    const { isError, data } = await refetch();
    return isError ? null : (data?.data ?? null);
  }, [refetch]);
  const reload = useCallback(
    async () => (await readAgain()) !== null,
    [readAgain],
  );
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
    readAgain,
    versionToSend: (rendered) => versionToSend(rendered, own.writes),
    wrote,
  };
}

export interface EventSave {
  /** Show the form; otherwise the state allows no edit and the data is read. */
  open: boolean;
  /** The answer to the last save, when it was a refusal. */
  refusal: EventSaveRefusal | null;
  /** The error behind `refusal`, for a form that marks its own fields by it. */
  error: unknown;
  /** The state has closed under an open edit that was not sent since. */
  closed: EventSaveRefusal | null;
  /** Bumped when the form must take the event as it is ({@link useRenderedVersion}). */
  loaded: number;
  setEdited: (edited: boolean) => void;
  /**
   * Send a form rendered at `rendered`; `true` when the save was applied, `null`
   * when a write of this form was still in flight and nothing was sent.
   */
  save: (
    rendered: number,
    send: (version: number) => Promise<{ data: unknown }>,
  ) => Promise<boolean | null>;
  /**
   * Say why another command on the event, sent from this form, was refused;
   * `fallback` is the key of its own words.
   */
  refused: (error: unknown, fallback?: string) => void;
  /** Take the event this tab already holds into the form, edits included. */
  take: () => void;
  /** Load the current event into the form; `false` when the read failed. */
  reload: () => Promise<boolean>;
}

/**
 * The one save of every form of the event card (007 EARS-25): its version, its
 * refusal, and the hold on a form whose event left the editable states.
 *
 * The page re-reads the event by itself. A form with an unsaved edit, or with a
 * save refused by the state, stays on the screen with its input and the reason
 * when that read finds a state that allows no edit. Only a landed save or loading
 * the current data releases it.
 */
export function useEventSave(
  card: EventCard,
  detail: EventAdminDetail,
  {
    editable,
    ...keys
  }: { editable: boolean; closed: string; fallback: string },
): EventSave {
  const [refusal, setRefusal] = useState<EventSaveRefusal | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [edited, setEdited] = useState(false);
  const [held, setHeld] = useState(false);
  const [loaded, setLoaded] = useState(0);
  // A ref: two presses can arrive before the button renders as loading, and both
  // would send one version, so the second would refuse the first one's save.
  const sending = useRef(false);
  // After an applied save the next press is let through once this render, with
  // the version just written, is on the screen: an earlier one would send the
  // version before it.
  const [landed, setLanded] = useState(0);
  useEffect(() => {
    sending.current = false;
  }, [landed]);
  if (!editable && edited && !held) setHeld(true);
  const open = editable || edited || held;

  function release() {
    setRefusal(null);
    setEdited(false);
    setHeld(false);
    setLoaded((n) => n + 1);
  }

  function refused(caught: unknown, fallback = keys.fallback) {
    const answer = eventSaveRefusal(caught, { ...keys, fallback });
    setError(caught);
    setRefusal(answer);
    if (answer.stateKey) setHeld(true);
  }

  return {
    open,
    refusal,
    error,
    closed:
      open && !editable && !refusal
        ? {
            messageKey: keys.closed,
            stateKey: stateLabelKey(detail.state),
            outdated: true,
          }
        : null,
    loaded,
    setEdited,
    save: async (rendered, send) => {
      if (sending.current) return null;
      sending.current = true;
      setRefusal(null);
      const version = card.versionToSend(rendered);
      let answer: EventAdminDetail;
      try {
        answer = (await send(version)).data as EventAdminDetail;
      } catch (caught) {
        refused(caught);
        sending.current = false;
        return false;
      }
      card.wrote(version, answer);
      release();
      setLanded((n) => n + 1);
      void card.reload();
      return true;
    },
    refused,
    take: release,
    reload: async () => {
      if (!(await card.reload())) return false;
      release();
      return true;
    },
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
  {
    loaded,
    held = false,
    onEdited,
  }: {
    loaded: number;
    held?: boolean;
    /** Told whether the form holds an unsaved edit ({@link useEventSave}). */
    onEdited?: (edited: boolean) => void;
  },
): () => number {
  const rendered = useRef(detail?.version ?? 0);
  // `dirtyFields`, not `isDirty`: a synced re-read keeps the edited fields but
  // resets the summary flag.
  const edited = held || marksAnEdit(form.formState.dirtyFields);

  useEffect(() => onEdited?.(edited), [edited, onEdited]);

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
