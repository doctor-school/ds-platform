"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { RoomPollStateMessageSchema } from "@ds/schemas";

import { provesRoomClosed, type BrowserRoomApi } from "../client/room-api";
import type { RoomPollView } from "../model/room-poll";
import {
  EMPTY_ROOM_POLL,
  roomPollReadCause,
  roomPollReadDelay,
  roomPollReducer,
  roomPollView,
  type RoomPollAction,
} from "../model/room-poll-model";

export interface RoomPollContextValue {
  /** `null`: the event has no poll to show, or the broadcast is over. */
  poll: RoomPollView | null;
  serverOffsetMs: number;
  select: (selected: readonly string[]) => void;
  /** Sends the choice, or repeats a vote that is not confirmed. */
  submit: () => void;
  /** Takes a publication of the room channel that is not the chat's. */
  receive: (data: unknown) => void;
  /** Publications of the room channel reach this room from now on. */
  channelSubscribed: () => void;
}

const NOOP = (): void => {};

const RoomPollContext = createContext<RoomPollContextValue>({
  poll: null,
  serverOffsetMs: 0,
  select: NOOP,
  submit: NOOP,
  receive: NOOP,
  channelSubscribed: NOOP,
});

export const useRoomPoll = (): RoomPollContextValue =>
  useContext(RoomPollContext);

/**
 * 052 EARS-5 / 6 / 10 — holds the poll of the room above its tabs and its folded
 * column, so that neither takes a choice or a vote on its way with it. The live
 * messages come from the chat, which owns the connection; without a chat the
 * provider works by reads alone.
 */
export function RoomPollProvider({
  api,
  ended,
  onRoomClosed,
  children,
}: {
  api: BrowserRoomApi;
  ended: boolean;
  /** A read was refused with the proof that the event is over (006 EARS-7). Stable. */
  onRoomClosed: () => void;
  children: ReactNode;
}) {
  const [model, setModel] = useState(EMPTY_ROOM_POLL);
  // The newest model for the callbacks: they stay the same functions, because a
  // new `receive` or `channelSubscribed` would make the chat connect again.
  const latest = useRef(model);
  const apply = useCallback((action: RoomPollAction) => {
    latest.current = roomPollReducer(latest.current, action);
    setModel(latest.current);
    return latest.current;
  }, []);

  const [readsDone, setReadsDone] = useState(0);
  const read = useCallback(async () => {
    try {
      const answer = await api.readPoll();
      apply({ type: "read", read: answer, receivedAt: Date.now() });
    } catch (error) {
      if (provesRoomClosed(error)) onRoomClosed();
      else console.debug("[room-poll] read failed", error);
    }
    setReadsDone((n) => n + 1);
  }, [api, apply, onRoomClosed]);

  // True from the start of the entry read to the end of the broadcast.
  const reading = useRef(false);
  useEffect(() => {
    if (ended) return;
    reading.current = true;
    void read();
    const onVisibilityChange = () => {
      if (!document.hidden) void read();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      reading.current = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [ended, read]);

  // The channel keeps no poll message for a late subscriber: what changed between
  // the entry read and the first subscription is learnt only from one more read.
  const subscribedOnce = useRef(false);
  const channelSubscribed = useCallback(() => {
    if (subscribedOnce.current) return;
    subscribedOnce.current = true;
    if (reading.current) void read();
  }, [read]);

  // What only a read can settle. Every answer that has not settled it, a failed
  // one included, sets the next read.
  const cause = ended ? null : roomPollReadCause(model);
  const need = cause && `${cause}:${model.version}`;
  const tried = useRef<{ need: string | null; times: number }>({
    need: null,
    times: 0,
  });
  useEffect(() => {
    if (cause === null) return;
    if (tried.current.need !== need) tried.current = { need, times: 0 };
    const timer = setTimeout(
      () => {
        tried.current.times += 1;
        void read();
      },
      roomPollReadDelay(cause, tried.current.times, Math.random()),
    );
    return () => clearTimeout(timer);
  }, [cause, need, read, readsDone]);

  const receive = useCallback(
    (data: unknown) => {
      const parsed = RoomPollStateMessageSchema.safeParse(data);
      if (!parsed.success) return;
      apply({ type: "message", message: parsed.data, receivedAt: Date.now() });
    },
    [apply],
  );

  const select = useCallback(
    (selected: readonly string[]) => {
      const pollId = latest.current.poll?.id;
      if (pollId) apply({ type: "select", pollId, selected });
    },
    [apply],
  );

  const submit = useCallback(() => {
    const view = roomPollView(latest.current);
    if (view === null) return;
    const { id: pollId, state } = view;
    if (state.phase !== "open" && state.phase !== "unconfirmed") return;
    if (state.selected.length === 0) return;
    const { memory } = apply({
      type: "send",
      pollId,
      newKey: crypto.randomUUID(),
    });
    const key = memory[pollId]?.attempt?.key;
    if (key === undefined) return;
    void api
      .castPollVote({ pollId, optionIds: state.selected, key })
      .then((outcome) => apply({ type: "outcome", pollId, outcome }));
  }, [api, apply]);

  const poll = useMemo(
    () => (ended ? null : roomPollView(model)),
    [ended, model],
  );
  const { serverOffsetMs } = model;
  const value = useMemo(
    () => ({
      poll,
      serverOffsetMs,
      select,
      submit,
      receive,
      channelSubscribed,
    }),
    [poll, serverOffsetMs, select, submit, receive, channelSubscribed],
  );
  return (
    <RoomPollContext.Provider value={value}>
      {children}
    </RoomPollContext.Provider>
  );
}
