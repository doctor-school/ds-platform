"use client";

import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { SCENE_BLUE } from "../assets";
import { PAGE_COPY } from "../copy";
import {
  initialState,
  keyChange,
  type ModelState,
  openPlace,
  stepView,
  switchTo,
  type View,
  WHOLE,
  withView,
  writeView,
} from "../model/view";
import { NO_ORBIT, type Orbit } from "../scene/framing";
import type { World } from "../scene/world";
import { type Layout, measure, sameLayout } from "./measure";
import { ModelCard } from "./model-card";
import { ModelLabels } from "./model-labels";
import styles from "./model-stage.module.css";
import { NameTags } from "./name-tags";
import { useGestures } from "./use-gestures";
import { useScene } from "./use-scene";
import { ViewSwitcher } from "./view-switcher";

export interface ModelStageProps {
  readonly assetsPath: string;
  readonly poster: ReactNode;
  readonly story: ReactNode;
}

/**
 * The stage of the page (053 design §2, §3). It starts as the server sent it,
 * the poster with the story below; the model takes the place of both once it
 * can be shown, and gives it back when the scene is lost. The heading, the lead
 * and the label are the same elements in both.
 */
export function ModelStage({ assetsPath, poster, story }: ModelStageProps) {
  const stage = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const storyBox = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lead = useRef<HTMLParagraphElement>(null);
  const label = useRef<HTMLParagraphElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  const [state, setState] = useState(() => initialState(""));
  const [tags] = useState(() => new NameTags());
  const orbit = useRef<Orbit>(NO_ORBIT);
  /** The boxes the model was last fitted into. */
  const layout = useRef<Layout | null>(null);

  const { world, phase } = useScene({
    assetsPath,
    stage,
    host,
    story: storyBox,
    // An opened link shows its view at once; the text has no use for it.
    onBuilt: () => setState(initialState(window.location.search)),
    onFrame: (labels, drawn) => {
      if (layout.current) tags.place(labels, layout.current);
      settle(stage.current, !drawn.flying);
    },
    onLost: () => {
      if (holdsFocus(stage.current))
        heading.current?.focus({ preventScroll: true });
    },
  });
  const { view } = state;
  const shown = phase === "model";
  const wholeView = !shown || view.kind === "whole";

  /** Fits the model into the stage as it is laid out now. */
  const fit = useCallback(
    (scene: World, to: View, how: { instant: boolean; onlyIfMoved?: true }) => {
      if (
        !stage.current ||
        !heading.current ||
        !lead.current ||
        !label.current ||
        !controls.current
      )
        return;
      const measured = measure({
        stage: stage.current,
        heading: heading.current,
        lead: lead.current,
        label: label.current,
        controls: controls.current,
        card: card.current,
      });
      // A camera on its way is stopped by a new size only.
      if (how.onlyIfMoved && sameLayout(layout.current, measured)) return;
      layout.current = measured;
      settle(stage.current, false);
      scene.show(to, measured.boxes, {
        orbit: orbit.current,
        instant: how.instant,
      });
    },
    [],
  );

  // The header above may take two lines, and the stage gives it the room.
  useLayoutEffect(() => {
    const update = () => {
      const element = stage.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      element.style.setProperty("--model-header", `${top}px`);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  /** The view the camera has been sent to, by the scene it was sent in. */
  const sent = useRef<{ world: World; view: View } | null>(null);
  useLayoutEffect(() => {
    if (!world) {
      sent.current = null;
      layout.current = null;
      settle(stage.current, false);
      return;
    }
    if (sent.current?.view !== view) {
      const instant = sent.current?.world !== world;
      sent.current = { world, view };
      orbit.current = NO_ORBIT;
      if (card.current) card.current.scrollTop = 0;
      fit(world, view, { instant });
    } else fit(world, view, { instant: true, onlyIfMoved: true });
  }, [world, view, phase, fit]);

  useEffect(() => {
    if (!world) return;
    const observer = new ResizeObserver(() => {
      world.setPixelRatio(window.devicePixelRatio);
      fit(world, view, { instant: true, onlyIfMoved: true });
    });
    for (const { current } of [stage, heading, lead, controls, card])
      if (current) observer.observe(current);
    return () => observer.disconnect();
  }, [world, view, phase, fit]);

  useEffect(() => {
    let here = true;
    // Another font gives the names another size; a still scene draws no frame.
    void document.fonts?.ready.then(() => {
      if (here) world?.refresh();
    });
    return () => {
      here = false;
    };
  }, [world]);

  const { handlers, isPress } = useGestures({
    stage,
    card,
    active: shown,
    orbit,
    onOrbit: (turn) => {
      if (!world || !layout.current) return;
      orbit.current = turn;
      settle(stage.current, false);
      world.show(view, layout.current.boxes, { orbit: turn, instant: true });
    },
    onHover: (x, y) => world?.setPointer(x, y),
  });

  /** What had to be focused before the last change, and the view it was in. */
  const left = useRef<{ view: View; focus: boolean } | null>(null);
  const change = (to: ModelState) => {
    if (to.view === view) return;
    left.current = { view, focus: holdsFocus(stage.current) };
    const { pathname, search, hash } = window.location;
    window.history.replaceState(
      null,
      "",
      pathname + writeView(search, to.view) + hash,
    );
    setState(to);
  };

  // The focus is never lost with the control it was on (053 design §3).
  useLayoutEffect(() => {
    const was = left.current;
    left.current = null;
    if (!was) return;
    const focus = (element: HTMLElement | null | undefined) =>
      element?.focus({ preventScroll: true });
    if (view.kind === "place") return focus(title.current);
    if (view.kind === "whole" && was.view.kind === "place")
      return focus(tags.get(was.view.place));
    if (!was.focus || holdsFocus(stage.current)) return;
    if (view.kind === "case")
      focus(view.step === 1 ? next.current : title.current);
    else if (view.kind === "person")
      focus(card.current?.querySelector<HTMLElement>("[aria-pressed=true]"));
    else
      focus(
        controls.current?.querySelector<HTMLElement>("[aria-pressed=true]"),
      );
  }, [view, tags]);

  const pressOnScene = (event: React.MouseEvent) => {
    const box = stage.current?.getBoundingClientRect();
    // The name of a place answers for itself.
    if (!world || !box || (event.target as Element).closest("button")) return;
    const place = world.placeAt(
      event.clientX - box.left,
      event.clientY - box.top,
    );
    if (place && isPress(event)) change(openPlace(state, place));
  };

  return (
    <>
      <section
        ref={stage}
        aria-labelledby={HEADING_ID}
        tabIndex={shown ? -1 : undefined}
        data-testid="product-model-stage"
        data-state={shown ? "model" : "text"}
        data-view={shown ? view.kind : undefined}
        className={`${styles.stage} text-hero-foreground outline-none`}
        style={{ "--model-ground": SCENE_BLUE } as CSSProperties}
        {...handlers}
        onKeyDown={(event) => {
          const to = shown ? keyChange(state, event) : null;
          if (!to) return;
          event.preventDefault();
          change(to);
        }}
      >
        <div hidden={shown}>{poster}</div>
        <div
          className={`${styles.model} ${styles.surface}`}
          data-waiting={shown ? undefined : ""}
          onClick={pressOnScene}
        >
          <div
            ref={host}
            className={styles.canvas}
            {...(world && { role: "img", "aria-label": PAGE_COPY.modelAlt })}
          />
          {world && view.kind !== "whole" && <div className={styles.fade} />}
          {world && (
            <ModelLabels
              view={view}
              tags={tags}
              onOpen={(place, event) => {
                if (isPress(event)) change(openPlace(state, place));
              }}
            />
          )}
        </div>
        <div className={`${styles.intro} ${shown ? styles.through : ""}`}>
          <h1
            ref={heading}
            id={HEADING_ID}
            tabIndex={-1}
            className={`${styles.heading} ${wholeView ? "" : styles.unseen} outline-none`}
          >
            {PAGE_COPY.heading}
          </h1>
          <p
            ref={lead}
            className={`${styles.lead} ${wholeView ? "" : styles.unseen}`}
          >
            {PAGE_COPY.lead}
          </p>
        </div>
        <p
          ref={label}
          className={`${styles.label} ${shown ? styles.through : ""}`}
        >
          {PAGE_COPY.label}
        </p>
        {world && (
          <div
            className={`${styles.model} ${styles.overlay}`}
            data-waiting={shown ? undefined : ""}
          >
            <div aria-live="polite">
              <ModelCard
                view={view}
                card={card}
                title={title}
                next={next}
                onStep={(by) => {
                  const to = stepView(view, by);
                  if (to) change(withView(state, to));
                }}
                onPerson={(person) =>
                  change(withView(state, { kind: "person", person }))
                }
                onClose={() => change(withView(state, WHOLE))}
              />
            </div>
            <ViewSwitcher
              ref={controls}
              view={view}
              onChoose={(choice) => change(switchTo(state, choice))}
            />
          </div>
        )}
      </section>
      {!shown && <div ref={storyBox}>{story}</div>}
    </>
  );
}

const HEADING_ID = "product-model-heading";

/** For whoever waits for the view to stand: the camera has arrived. */
function settle(stage: HTMLElement | null, settled: boolean): void {
  if (stage) stage.dataset["settled"] = String(settled);
}

/** The focus in the stage, and on something that still takes it. */
function holdsFocus(stage: HTMLElement | null): boolean {
  const focused = document.activeElement;
  return (
    focused !== null &&
    (stage?.contains(focused) ?? false) &&
    !focused.matches(":disabled")
  );
}
