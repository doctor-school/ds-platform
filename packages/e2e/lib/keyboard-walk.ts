import { expect, type Page } from "@playwright/test";

/**
 * 024 EARS-25 (V-14) — a page on the phone, from the keyboard alone: at 390 px it
 * does not scroll sideways, and pressing Tab from the top reaches every visible
 * enabled control of the page content, each one on screen and drawn differently
 * WHILE it has the focus.
 *
 * The page content is the shell's `<main>`, or the dialog that is open over it.
 * A group of radio buttons is one stop of the Tab key by design (the arrows move
 * inside it), so it counts as one control. A video provider's frame is the
 * provider's document and is passed over.
 */

const PHONE_WIDTH = 390;

const CONTROLS =
  "a[href], button, input, select, textarea, summary, [contenteditable='true'], [role='button'], [role='link'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab'], [role='combobox'], [role='slider']";

interface Stop {
  /** Index of the control in the list taken at the start; −1 for anything else. */
  control: number;
  onScreen: boolean;
  uncovered: boolean;
  marked: boolean;
  /** Focus is on the page itself: the walk has gone past the last control. */
  end: boolean;
}

/** Runs in the page: lists the controls and keeps how each is drawn without the focus. */
function prepare(selector: string): string[] {
  const dialogs = [
    ...document.querySelectorAll<HTMLElement>(
      "[role='dialog'], [role='alertdialog'], dialog[open]",
    ),
  ].filter((d) => d.checkVisibility());
  const root = dialogs.at(-1) ?? document.querySelector("main");
  if (!root) throw new Error("the page has no <main>");

  const isShown = (el: Element) => {
    const { width, height } = el.getBoundingClientRect();
    return (
      width > 0 &&
      height > 0 &&
      el.checkVisibility({ visibilityProperty: true }) &&
      !el.closest("[inert], [aria-hidden='true']")
    );
  };
  /** The radio buttons the arrows move between: their `radiogroup`, or the native group of one `name`. */
  const groupOf = (el: Element): unknown =>
    el.closest("[role='radiogroup']") ??
    (el instanceof HTMLInputElement && el.name
      ? `${[...document.forms].indexOf(el.form!)}:${el.name}`
      : el);
  const seenGroups = new Set<unknown>();
  const controls = [...root.querySelectorAll<HTMLElement>(selector)].filter(
    (el) => {
      if (el.matches(":disabled, [aria-disabled='true'], input[type='hidden']"))
        return false;
      if (!isShown(el)) return false;
      if (el.matches("input[type='radio'], [role='radio']")) {
        const group = groupOf(el);
        if (seenGroups.has(group)) return false;
        seenGroups.add(group);
      }
      return true;
    },
  );

  const invisible = (color: string) =>
    color === "transparent" ||
    /^rgba\(.*,\s*0\)$/.test(color) ||
    /\/\s*0(\.0+)?%?\s*\)$/.test(color);
  /** The layers of a shadow that paint something: a colour and a size. */
  const shadow = (value: string) =>
    value
      .split(/,(?![^(]*\))/)
      .map((layer) => layer.trim())
      .filter((layer) => {
        const color = /[a-z-]+\([^)]*\)/.exec(layer)?.[0] ?? "";
        const sizes = layer.replace(color, "").match(/-?[\d.]+px/g) ?? [];
        return (
          !invisible(color) && sizes.some((size) => parseFloat(size) !== 0)
        );
      })
      .join(", ");
  const line = (style: string, width: string, color: string) =>
    style === "none" || parseFloat(width) === 0 || invisible(color)
      ? ""
      : `${style} ${width} ${color}`;

  /**
   * What a reader can see of the control: itself, its label and what stands
   * beside a hidden input, each with its `::before` / `::after` (a card's title
   * link draws its ring around the whole card on `::after`). What paints nothing
   * (a transparent colour, a shadow or a border of no size) is no mark.
   */
  const drawn = (el: HTMLElement) => {
    const label = el.closest("label");
    return [
      el,
      label,
      ...(label?.querySelectorAll("*") ?? []),
      el.nextElementSibling,
    ]
      .filter((node): node is Element => node !== null)
      .flatMap((node) => [
        getComputedStyle(node),
        getComputedStyle(node, "::before"),
        getComputedStyle(node, "::after"),
      ])
      .map((s) =>
        [
          line(s.outlineStyle, s.outlineWidth, s.outlineColor),
          shadow(s.boxShadow),
          line(s.borderTopStyle, s.borderTopWidth, s.borderTopColor),
          line(s.borderRightStyle, s.borderRightWidth, s.borderRightColor),
          line(s.borderBottomStyle, s.borderBottomWidth, s.borderBottomColor),
          line(s.borderLeftStyle, s.borderLeftWidth, s.borderLeftColor),
          invisible(s.backgroundColor) ? "" : s.backgroundColor,
          s.textDecorationLine,
        ].join("|"),
      )
      .join("\n");
  };

  /** Whether a point of the control is on screen and not under another layer. */
  const uncovered = (at: HTMLElement) => {
    // What stands beside the control counts as the control only where it draws a
    // visually hidden input; beside anything else it is a layer of its own.
    const { width, height } = at.getBoundingClientRect();
    const hiddenInput =
      at.matches("input") &&
      (width <= 1 || height <= 1 || getComputedStyle(at).opacity === "0");
    const seen = [
      at,
      at.closest("label"),
      hiddenInput ? at.nextElementSibling : null,
    ];
    const shown = at.closest("label") ?? at;
    return [...shown.getClientRects()].some((r) => {
      const left = Math.max(r.left, 0);
      const right = Math.min(r.right, innerWidth);
      const top = Math.max(r.top, 0);
      const bottom = Math.min(r.bottom, innerHeight);
      if (right <= left || bottom <= top) return false;
      return [0.5, 0.1, 0.9].some((x) =>
        [0.5, 0.1, 0.9].some((y) => {
          const hit = document.elementFromPoint(
            left + (right - left) * x,
            top + (bottom - top) * y,
          );
          return hit !== null && seen.some((node) => node?.contains(hit));
        }),
      );
    });
  };

  // Settled looks only: a transition caught mid-way is not what the reader is left with.
  const still = document.createElement("style");
  still.textContent =
    "*, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }";
  document.head.append(still);
  const before = document.activeElement;
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  const atRest = controls.map(drawn);

  // The next Tab starts from the top of the page (of the dialog, whose focus is held inside).
  const start = root === document.querySelector("main") ? document.body : root;
  const had = start.getAttribute("tabindex");
  start.setAttribute("tabindex", "-1");
  start.focus({ preventScroll: true });
  if (had === null) start.removeAttribute("tabindex");
  else start.setAttribute("tabindex", had);

  (window as unknown as { __keyboardWalk: unknown }).__keyboardWalk = {
    stop(): Stop {
      const at = document.activeElement as HTMLElement | null;
      if (!at || at === document.body || at === document.documentElement)
        return {
          control: -1,
          onScreen: true,
          uncovered: true,
          marked: true,
          end: true,
        };
      const isRadio = at.matches("input[type='radio'], [role='radio']");
      const control = controls.findIndex(
        (el) =>
          el === at ||
          (isRadio &&
            el.matches("input[type='radio'], [role='radio']") &&
            groupOf(el) === groupOf(at)),
      );
      if (control < 0)
        return {
          control,
          onScreen: true,
          uncovered: true,
          marked: true,
          end: false,
        };
      const visible = at.closest("label") ?? at;
      const { top, bottom, left, right } = visible.getBoundingClientRect();
      const now = drawn(at);
      let marked: boolean;
      if (controls[control] === at) marked = now !== atRest[control];
      else {
        // Another radio of the group: compare with itself, without the focus.
        at.blur();
        marked = now !== drawn(at);
        at.focus();
      }
      return {
        control,
        uncovered: uncovered(at),
        onScreen:
          bottom > 0 && right > 0 && top < innerHeight && left < innerWidth,
        marked,
        end: false,
      };
    },
    finish() {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      // The walk leaves the page as it was, the focus included.
      if (before instanceof HTMLElement && before !== document.body)
        before.focus({ preventScroll: true });
      still.remove();
    },
  };
  return controls.map((el) => {
    const name =
      el.getAttribute("aria-label") ??
      (el.textContent?.trim() || el.id || el.getAttribute("name") || "");
    return `<${el.tagName.toLowerCase()}> «${name.replace(/\s+/g, " ").slice(0, 80)}»`;
  });
}

interface Walk {
  stop(): Stop;
  finish(): void;
}

/** Fails, naming each control the Tab key does not reach or does not show. */
export async function expectPhoneKeyboardReach(
  page: Page,
  name: string,
): Promise<void> {
  const width = await page.evaluate(() => ({
    window: window.innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(width.window, `${name}: the walk is made at phone width`).toBe(
    PHONE_WIDTH,
  );
  expect(
    width.content,
    `${name}: the page scrolls sideways at ${PHONE_WIDTH} px`,
  ).toBeLessThanOrEqual(width.window);

  const controls = await page.evaluate(prepare, CONTROLS);
  expect(
    controls.length,
    `${name}: the page content has a control`,
  ).toBeGreaterThan(0);
  const reached = new Map<number, Stop>();
  // The shell's own controls stand around the content: a bound, not a count.
  const bound = controls.length + 150;
  const scroll = await page.evaluate(() => [scrollX, scrollY] as const);
  try {
    for (let i = 0; i < bound && reached.size < controls.length; i++) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() =>
        (window as unknown as { __keyboardWalk: Walk }).__keyboardWalk.stop(),
      );
      if (stop.end) break;
      if (stop.control >= 0 && !reached.has(stop.control))
        reached.set(stop.control, stop);
    }
  } finally {
    await page.evaluate(([x, y]) => {
      (window as unknown as { __keyboardWalk: Walk }).__keyboardWalk.finish();
      scrollTo(x, y);
    }, scroll);
  }
  const faults = controls.flatMap((control, i) => {
    const stop = reached.get(i);
    if (!stop) return [`${control}: Tab does not reach it`];
    if (!stop.onScreen) return [`${control}: focused off the screen`];
    if (!stop.uncovered) return [`${control}: focused under another layer`];
    if (!stop.marked) return [`${control}: focused without a visible mark`];
    return [];
  });
  expect(
    faults,
    `${name}: the controls of the page, by the Tab key alone`,
  ).toEqual([]);
}
