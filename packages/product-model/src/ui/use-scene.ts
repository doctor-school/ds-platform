"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

import type { LabelFrame } from "../scene/framing";
import type { World } from "../scene/world";

/**
 * `text`: the poster and the story. `ready`: the scene is there, and the model
 * waits until it may take their place. `model`: it has.
 */
export type Phase = "text" | "ready" | "model";

export interface SceneOptions {
  readonly assetsPath: string;
  readonly stage: RefObject<HTMLElement | null>;
  /** Where the canvas goes. */
  readonly host: RefObject<HTMLElement | null>;
  readonly story: RefObject<HTMLElement | null>;
  /** The scene is built; the next commit lays the overlay out. */
  readonly onBuilt: () => void;
  readonly onFrame: (labels: LabelFrame, world: World) => void;
  /** Before the text comes back in the place of the model. */
  readonly onLost: () => void;
}

/**
 * The life of the scene (053 design §2): it is loaded where it can run, draws
 * only while somebody can see it, and is let go of when its context is lost.
 */
export function useScene(options: SceneOptions): {
  readonly world: World | null;
  readonly phase: Phase;
} {
  const { assetsPath, stage, host, story } = options;
  const [world, setWorld] = useState<World | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const phase: Phase = !world ? "text" : swapped ? "model" : "ready";

  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!canDraw()) return;
    const leaving = new AbortController();
    // A context cannot be had twice from one canvas, so every scene has its own.
    const canvas = document.createElement("canvas");
    let built: World | null = null;
    const letGo = () => {
      built?.dispose();
      built = null;
      canvas.remove();
      setWorld(null);
      setDrawn(false);
      setSwapped(false);
    };
    const build = async () => {
      const scene = await import("../scene/world");
      const assets = await scene.loadSceneAssets(assetsPath, leaving.signal);
      built = new scene.World({
        canvas,
        assets,
        pixelRatio: window.devicePixelRatio,
        reducedMotion: matchMedia(LESS_MOTION).matches,
        smallScreen: Math.min(screen.width, screen.height) < 700,
        onFirstFrame: () => setDrawn(true),
        onFrame: (labels) => {
          if (built) latest.current.onFrame(labels, built);
        },
        onContextLost: () => {
          latest.current.onLost();
          letGo();
        },
      });
      host.current?.append(canvas);
      latest.current.onBuilt();
      setWorld(built);
    };
    build().catch((cause: unknown) => {
      if (leaving.signal.aborted) return;
      // Nothing is told to the visitor: the page stays as it was served (EARS-2).
      console.warn("The 3D model is not shown:", cause);
      // Without one file the others are of no use.
      leaving.abort();
      letGo();
    });
    return () => {
      leaving.abort();
      letGo();
    };
  }, [assetsPath, host]);

  useEffect(() => {
    if (!world) return;
    const query = matchMedia(LESS_MOTION);
    const change = () => world.setReducedMotion(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, [world]);

  // Frames only for a stage in view on a visible page (EARS-11), and none for a
  // model that waits behind the poster once its first frame is there.
  const wanted = swapped || !drawn;
  useEffect(() => {
    if (!world || !stage.current || !wanted) return;
    let inView = false;
    const update = () => {
      if (inView && document.visibilityState === "visible") world.start();
      else world.stop();
    };
    const observer = new IntersectionObserver((entries) => {
      inView = entries.at(-1)?.isIntersecting ?? false;
      update();
    });
    observer.observe(stage.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      world.stop();
    };
  }, [world, wanted, stage]);

  // The swap (EARS-2): only what nobody reads, holds or selects goes away.
  useEffect(() => {
    if (!world || !drawn || swapped) return;
    const check = () => {
      if (story.current && isFree(story.current)) setSwapped(true);
    };
    check();
    const events = ["scroll", "resize"] as const;
    const documentEvents = ["focusin", "focusout", "selectionchange"] as const;
    for (const name of events) window.addEventListener(name, check);
    for (const name of documentEvents) document.addEventListener(name, check);
    return () => {
      for (const name of events) window.removeEventListener(name, check);
      for (const name of documentEvents)
        document.removeEventListener(name, check);
    };
  }, [world, drawn, swapped, story]);

  return { world, phase };
}

const LESS_MOTION = "(prefers-reduced-motion: reduce)";

/** Asked before anything is loaded, so that a browser without 3D loads nothing. */
function canDraw(): boolean {
  if (typeof DecompressionStream === "undefined") return false;
  const context = document.createElement("canvas").getContext("webgl2");
  if (!context) return false;
  context.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}

function isFree(story: HTMLElement): boolean {
  // Layouts at a fractional zoom end a part of a pixel early.
  if (story.getBoundingClientRect().top < window.innerHeight - 1) return false;
  if (story.contains(document.activeElement)) return false;
  const selection = document.getSelection();
  return !(
    selection &&
    !selection.isCollapsed &&
    selection.getRangeAt(0).intersectsNode(story)
  );
}
