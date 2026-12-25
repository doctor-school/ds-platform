"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";

import { type Orbit, turned, wheelZoom, zoomed } from "../scene/framing";

/** A press that moved less opens a place and turns nothing (053 design §3). */
const STILL = 6;

interface Finger {
  readonly x: number;
  readonly y: number;
}

export interface GestureOptions {
  readonly stage: RefObject<HTMLElement | null>;
  /** What starts on the card belongs to the card and to the page. */
  readonly card: RefObject<HTMLElement | null>;
  /** Only while the model is shown. */
  readonly active: boolean;
  /** The turn and the zoom of the view as it is now. */
  readonly orbit: RefObject<Orbit>;
  readonly onOrbit: (orbit: Orbit) => void;
  /** The mouse over the stage, 0 to 1 both ways. */
  readonly onHover: (x: number, y: number) => void;
}

/**
 * Turning and zooming (053 EARS-8). A vertical swipe and a plain wheel never
 * come here: `touch-action` and the browser keep them for the page.
 */
export function useGestures(options: GestureOptions) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const { stage, active } = options;

  // React listens to the wheel passively, and Ctrl + wheel has to be cancelled.
  useEffect(() => {
    const element = stage.current;
    if (!element || !active) return;
    const wheel = (event: WheelEvent) => {
      const { card, orbit, onOrbit } = latest.current;
      if (!event.ctrlKey || holds(card, event.target)) return;
      event.preventDefault();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
      onOrbit(zoomed(orbit.current, wheelZoom(event.deltaY * lines)));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [stage, active]);

  return useMemo(() => {
    const fingers = new Map<number, Finger>();
    let from: Finger = { x: 0, y: 0 };
    let before: Orbit | null = null;
    let spread = 0;
    let moved = false;

    /** The gesture goes on from here with the fingers that are left. */
    const begin = () => {
      const [one, two] = [...fingers.values()];
      if (one) from = one;
      before = latest.current.orbit.current;
      spread = one && two ? distance(one, two) : 0;
    };
    const lift = (event: React.PointerEvent) => {
      if (fingers.delete(event.pointerId)) begin();
    };

    return {
      /** Whether a press on the stage is one: its gesture moved nothing. */
      isPress: (event: React.MouseEvent) => event.detail === 0 || !moved,

      handlers: {
        onPointerDown(event: React.PointerEvent<HTMLElement>) {
          const { active: on, card } = latest.current;
          if (!on || holds(card, event.target)) return;
          if (event.pointerType === "mouse" && event.button !== 0) return;
          if (fingers.size === 0) moved = false;
          fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          begin();
        },
        onPointerMove(event: React.PointerEvent<HTMLElement>) {
          const { active: on, onHover, onOrbit } = latest.current;
          if (!on) return;
          const mouse = event.pointerType === "mouse";
          if (mouse) {
            const box = event.currentTarget.getBoundingClientRect();
            onHover(
              (event.clientX - box.left) / box.width,
              (event.clientY - box.top) / box.height,
            );
          }
          // Until it is captured, a press may end outside the stage unseen.
          if (event.buttons === 0) return lift(event);
          if (!before || !fingers.has(event.pointerId)) return;
          fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const [one, two] = [...fingers.values()];
          if (!one) return;
          const dx = one.x - from.x;
          // A finger turns the model to the sides only: up and down is the page.
          const dy = mouse ? one.y - from.y : 0;
          if (!two && !moved && Math.hypot(dx, dy) < STILL) return;
          moved = true;
          // Not before the gesture moves: a captured press loses its target.
          event.currentTarget.setPointerCapture(event.pointerId);
          onOrbit(
            two && spread > 0
              ? zoomed(before, distance(one, two) / spread)
              : turned(before, dx, dy),
          );
        },
        onPointerUp: lift,
        onPointerCancel: lift,
      },
    };
  }, []);
}

const distance = (a: Finger, b: Finger) => Math.hypot(a.x - b.x, a.y - b.y);

const holds = (
  element: RefObject<HTMLElement | null>,
  target: EventTarget | null,
) => target instanceof Node && (element.current?.contains(target) ?? false);
