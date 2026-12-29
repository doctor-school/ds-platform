import type { Page } from "@playwright/test";

/**
 * What the 053 steps read from the stage of `/model` in the browser: the frames
 * the scene draws, the flights of its camera and the boxes of what is visible.
 */

export const STAGE = '[data-testid="product-model-stage"]';
export const CARD = '[data-testid="product-model-card"]';

const SELECTORS = { stageSelector: STAGE, cardSelector: CARD };

/**
 * One change of the view. Its length is counted as the scene counts it, from the
 * first frame drawn after the camera is sent to the frame it rests in: with the
 * wait for that first frame a flight cut short would look like a whole one.
 */
export interface Flight {
  readonly ms: number;
  readonly frames: number;
}

interface Probe {
  frames: number;
  flights: Flight[];
  /** The stage in the very frame a view arrived in, since they were last taken. */
  arrivals: StageReport[];
  read: () => StageReport;
}

declare global {
  interface Window {
    modelProbe: Probe;
  }
}

/**
 * Counts the drawn frames and times the flights; installed before the page.
 * All draw calls of one animation frame are one frame; what is drawn off the
 * screen, the shadow map and the picture of the schools, is none. The first `false` of
 * `data-settled` starts a flight: a flight that a refit cuts short ends early,
 * and that is the defect this has to show.
 */
export async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(({ stageSelector, cardSelector }) => {
    const read = (): StageReport => {
      const stage = document.querySelector<HTMLElement>(stageSelector)!;
      const frame = stage.getBoundingClientRect();
      const boxes = [
        ["heading", "h1"],
        ["lead", "h1 + p"],
        ["label", ":scope > p"],
        ["switch", '[role="group"][aria-label="Как смотреть"]'],
        ["card", cardSelector],
        ["place", "[data-place]"],
        ["circle", "[data-circle]"],
        ["school", "[data-school]"],
      ].flatMap(([kind, selector]) =>
        [...stage.querySelectorAll<HTMLElement>(selector!)].flatMap(
          (element) => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            // What is hidden from view and stays in the document is a 1 px box.
            if (
              rect.width <= 2 ||
              rect.height <= 2 ||
              style.visibility === "hidden" ||
              style.opacity === "0"
            )
              return [];
            const { place, circle, school } = element.dataset;
            const id = place ?? circle ?? school;
            return [{ name: id === undefined ? kind! : `${kind}:${id}`, rect }];
          },
        ),
      );
      const meeting: string[] = [];
      const outside: string[] = [];
      boxes.forEach(({ name, rect }, index) => {
        if (
          rect.left < frame.left - 0.5 ||
          rect.top < frame.top - 0.5 ||
          rect.right > frame.right + 0.5 ||
          rect.bottom > frame.bottom + 0.5
        )
          outside.push(name);
        for (const other of boxes.slice(index + 1))
          if (
            rect.left < other.rect.right &&
            other.rect.left < rect.right &&
            rect.top < other.rect.bottom &&
            other.rect.top < rect.bottom
          )
            meeting.push(`${name} × ${other.name}`);
      });
      return { visible: boxes.map(({ name }) => name), meeting, outside };
    };
    const probe: Probe = { frames: 0, flights: [], arrivals: [], read };
    window.modelProbe = probe;
    let drawing = false;
    /** The time stamp of the last drawn frame. */
    let stamp = 0;
    /** The change on its way: the frames before it, and its first own frame. */
    let sent: { frame: number; at?: number } | null = null;
    const gl = WebGL2RenderingContext.prototype;
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ] as const) {
      const draw = gl[name] as (...args: unknown[]) => void;
      Object.assign(gl, {
        [name](this: WebGL2RenderingContext, ...args: unknown[]) {
          if (
            !drawing &&
            this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) === null
          ) {
            drawing = true;
            probe.frames += 1;
            stamp = Number(document.timeline.currentTime);
            if (sent) sent.at ??= stamp;
            queueMicrotask(() => (drawing = false));
          }
          draw.apply(this, args);
        },
      });
    }
    new MutationObserver((records) => {
      for (const { target } of records) {
        if (!(target instanceof HTMLElement) || !target.matches(stageSelector))
          continue;
        if (target.dataset["settled"] === "false")
          sent ??= { frame: probe.frames };
        else if (sent) {
          probe.arrivals.push(read());
          probe.flights.push({
            ms: stamp - (sent.at ?? stamp),
            frames: probe.frames - sent.frame,
          });
          sent = null;
        }
      }
    }).observe(document, {
      attributes: true,
      attributeFilter: ["data-settled"],
      subtree: true,
    });
  }, SELECTORS);
}

export const framesDrawn = (page: Page) =>
  page.evaluate(() => window.modelProbe.frames);

export const flights = (page: Page) =>
  page.evaluate(() => window.modelProbe.flights);

/** How many frames the scene draws while the browser shows `count` of its own. */
export function framesOver(page: Page, count: number): Promise<number> {
  return page.evaluate(async (ticks) => {
    const before = window.modelProbe.frames;
    for (let tick = 0; tick < ticks; tick += 1)
      await new Promise(requestAnimationFrame);
    return window.modelProbe.frames - before;
  }, count);
}

export interface StageReport {
  /** What a visitor can see, by its name in the messages. */
  readonly visible: readonly string[];
  /** Pairs of boxes that meet. */
  readonly meeting: readonly string[];
  /** Boxes that leave the stage. */
  readonly outside: readonly string[];
}

/** The boxes of the names, the heading, the lead, the label, the card and the switch (053 EARS-12). */
export function readStage(page: Page): Promise<StageReport> {
  return page.evaluate(() => window.modelProbe.read());
}

/**
 * What the stage showed at the moment each view arrived. A visitor sees that
 * frame as well, and a step that looks later may miss what met in it (#5154).
 */
export function takeArrivals(page: Page): Promise<readonly StageReport[]> {
  return page.evaluate(() => window.modelProbe.arrivals.splice(0));
}

/**
 * Where the names of the places stand. The model is turned or zoomed exactly
 * when the names move against one another; the scroll of the page moves them all.
 */
export function placeOffsets(page: Page): Promise<string> {
  return page.locator(STAGE).evaluate((stage) => {
    const frame = stage.getBoundingClientRect();
    return [...stage.querySelectorAll("[data-place]")]
      .map((name) => {
        const rect = name.getBoundingClientRect();
        return `${Math.round(rect.left - frame.left)},${Math.round(rect.top - frame.top)}`;
      })
      .join(" ");
  });
}

type Point = readonly [x: number, y: number];

/**
 * Real touches through the browser's input, the way a finger sends them. The
 * finger rests before it is lifted. Lifted in motion it leaves the page a
 * momentum, on Linux and on a phone though not on Windows, and the page then
 * scrolls on through the next step and past its `scrollTo(0, 0)`.
 */
export async function touch(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 2,
  });
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd",
    points: readonly Point[],
  ) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  // The browser takes a finger as stopped after 40 ms; the frames in between let
  // the page catch up with what it has scrolled.
  const rest = () =>
    page.evaluate(async () => {
      const since = performance.now();
      while (performance.now() - since < 100)
        await new Promise(requestAnimationFrame);
    });
  const STEPS = 12;
  const move = async (at: (part: number) => readonly Point[]) => {
    await send("touchStart", at(0));
    for (let step = 1; step <= STEPS; step += 1)
      await send("touchMove", at(step / STEPS));
    await rest();
    await send("touchEnd", []);
  };
  return {
    swipe: ([x, y]: Point, [dx, dy]: Point) =>
      move((part) => [[x + dx * part, y + dy * part]]),
    pinch: ([x, y]: Point, from: number, to: number) =>
      move((part) => {
        const reach = from + (to - from) * part;
        return [
          [x - reach, y],
          [x + reach, y],
        ];
      }),
  };
}
