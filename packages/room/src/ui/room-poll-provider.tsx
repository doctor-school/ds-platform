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
import {
  RoomPollResultsMessageSchema,
  RoomPollStateMessageSchema,
} from "@ds/schemas";

import { provesRoomClosed, type BrowserRoomApi } from "../client/room-api";
import type { RoomPollLateVote, RoomPollView } from "../model/room-poll";
import {
  EMPTY_ROOM_POLL,
  roomPollDeadlineIn,
  roomPollLateVote,
  roomPollOwnRepeats,
  roomPollReadCause,
  roomPollReadDelay,
  roomPollReducer,
  roomPollView,
  type RoomPollAction,
} from "../model/room-poll-model";

export interface RoomPollContextValue {
  /** `null`: the event has no poll to show, or the broadcast is over. */
  poll: RoomPollView | null;
  /** The line beside the end card (EARS-7); `null` for everybody else. */
  lateVote: RoomPollLateVote | null;
  serverOffsetMs: number;
  select: (selected: readonly string[]) => void;
  /** Sends the choice, or repeats a vote that is not confirmed. */
  submit: () => void;
  /** Takes a publication of the room channel that is not the chat's. */
  receive: (data: unknown) => void;
  /** Publications of the room channel reach this room from now on. */
  channelSubscribed: () => void;
  /** No publications reach this room until the next subscription. */
  channelLost: () => void;
  /** The poll version of a heartbeat answer; `null` when it carried none. */
  versionHeard: (version: number | null) => void;
}

const NOOP = (): void => {};

const RoomPollContext = createContext<RoomPollContextValue>({
  poll: null,
  lateVote: null,
  serverOffsetMs: 0,
  select: NOOP,
  submit: NOOP,
  receive: NOOP,
  channelSubscribed: NOOP,
  channelLost: NOOP,
  versionHeard: NOOP,
});

export const useRoomPoll = (): RoomPollContextValue =>
  useContext(RoomPollContext);

/**
 * 052 EARS-5 / 6 / 7 / 9 / 10 — holds the poll of the room above its tabs and its
 * folded column, so that neither takes a choice or a vote on its way with it. The
 * live messages and the state of the live channel come from the chat, which owns the
 * connection; without a chat the provider works by reads alone. A failed read ends
 * here: the player, the chat and the heartbeat never learn of it.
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
  const [lastReadFailed, setLastReadFailed] = useState(false);
  const read = useCallback(async () => {
    try {
      const answer = await api.readPoll();
      apply({ type: "read", read: answer, receivedAt: Date.now() });
      setLastReadFailed(false);
    } catch (error) {
      if (provesRoomClosed(error)) onRoomClosed();
      else {
        console.debug("[room-poll] read failed", error);
        setLastReadFailed(true);
      }
    }
    setReadsDone((n) => n + 1);
  }, [api, apply, onRoomClosed]);

  // True from the start of the entry read to the end of the broadcast.
  const reading = useRef(false);
  const afterReconnection = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      if (afterReconnection.current) clearTimeout(afterReconnection.current);
      afterReconnection.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [ended, read]);

  // The channel keeps no poll message for a late subscriber: what changed between
  // the entry read and the first subscription, or while the channel was down, is
  // learnt only from one more read. A channel that comes back does so in many rooms
  // at once, hence the spread.
  const [channelUp, setChannelUp] = useState(false);
  const subscribedOnce = useRef(false);
  const channelSubscribed = useCallback(() => {
    setChannelUp(true);
    const first = !subscribedOnce.current;
    subscribedOnce.current = true;
    if (!reading.current) return;
    if (first) return void read();
    afterReconnection.current ??= setTimeout(
      () => {
        afterReconnection.current = null;
        void read();
      },
      roomPollReadDelay("reconnected", 0, Math.random()),
    );
  }, [read]);
  const channelLost = useCallback(() => setChannelUp(false), []);

  const versionHeard = useCallback(
    (version: number | null) => {
      if (version !== null) apply({ type: "beat", version });
    },
    [apply],
  );

  const blind = !ended && (!channelUp || lastReadFailed);
  useEffect(() => {
    if (!blind) return;
    let timer: ReturnType<typeof setTimeout>;
    const plan = (tries: number) => {
      timer = setTimeout(
        () => {
          void read();
          plan(tries + 1);
        },
        roomPollReadDelay("no channel", tries, Math.random()),
      );
    };
    plan(0);
    return () => clearTimeout(timer);
  }, [blind, read]);

  // What only a read can settle. Every answer that has not settled it, a failed
  // one included, sets the next read.
  const cause = ended ? null : roomPollReadCause(model);
  const need = cause && `${cause}:${model.heard}`;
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
      (cause === "deadline"
        ? roomPollDeadlineIn(latest.current, Date.now())
        : 0) + roomPollReadDelay(cause, tried.current.times, Math.random()),
    );
    return () => clearTimeout(timer);
  }, [cause, need, read, readsDone]);

  const receive = useCallback(
    (data: unknown) => {
      const state = RoomPollStateMessageSchema.safeParse(data);
      if (state.success)
        apply({ type: "message", message: state.data, receivedAt: Date.now() });
      const news = RoomPollResultsMessageSchema.safeParse(data);
      if (news.success)
        apply({
          type: "results",
          pollId: news.data.pollId,
          results: news.data.results,
        });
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

  /** A repeat keeps the key and the choice of the attempt before it. */
  const cast = useCallback(
    (pollId: string, byRoom: boolean) => {
      const vote = apply({
        type: "send",
        pollId,
        newKey: crypto.randomUUID(),
        byRoom,
      }).memory[pollId];
      if (!vote?.attempt) return;
      void api
        .castPollVote({
          pollId,
          optionIds: vote.selected,
          key: vote.attempt.key,
        })
        .then((outcome) => apply({ type: "outcome", pollId, outcome }));
    },
    [api, apply],
  );

  const submit = useCallback(() => {
    const { lateId } = latest.current;
    if (lateId !== null) {
      if (roomPollLateVote(latest.current)?.phase === "unconfirmed")
        cast(lateId, false);
      return;
    }
    const view = roomPollView(latest.current);
    if (view === null) return;
    const { id, state } = view;
    if (state.phase !== "open" && state.phase !== "unconfirmed") return;
    if (state.selected.length > 0) cast(id, false);
  }, [cast]);

  useEffect(() => {
    if (ended) apply({ type: "end" });
  }, [ended, apply]);

  // EARS-7 — a vote not confirmed at the closing or at the end.
  useEffect(() => {
    for (const pollId of roomPollOwnRepeats(model)) cast(pollId, true);
  }, [model, cast]);

  const poll = useMemo(
    () => (ended ? null : roomPollView(model)),
    [ended, model],
  );
  const lateVote = useMemo(() => roomPollLateVote(model), [model]);
  const { serverOffsetMs } = model;
  const value = useMemo(
    () => ({
      poll,
      lateVote,
      serverOffsetMs,
      select,
      submit,
      receive,
      channelSubscribed,
      channelLost,
      versionHeard,
    }),
    [
      poll,
      lateVote,
      serverOffsetMs,
      select,
      submit,
      receive,
      channelSubscribed,
      channelLost,
      versionHeard,
    ],
  );
  return (
    <RoomPollContext.Provider value={value}>
      {children}
    </RoomPollContext.Provider>
  );
}
