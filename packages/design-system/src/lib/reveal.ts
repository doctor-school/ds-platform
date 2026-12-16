/**
 * Bring one element into view and move the focus to it (#4718).
 *
 * The element is centred rather than scrolled to the nearest edge, so it never
 * ends up under the page header or a pinned action row. An element that takes no
 * focus of its own (a sentence) is made programmatically focusable first.
 */
export function reveal(element: HTMLElement): void {
  element.scrollIntoView({ block: "center" });
  element.focus({ preventScroll: true });
  if (document.activeElement === element) return;
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

/** Marks a refusal of a save; `SaveRefusal` and `SaveRefusalLine` carry it. */
export const SAVE_REFUSAL_MARK = { "data-save-refusal": "" } as const;

/**
 * A closing modal gives the focus back to its trigger one task after it has
 * gone. A dialog that closes on a refused save has by then already shown the
 * refusal on the page, and the hand-back would take the focus, and the scroll
 * position with it, away from the reason (#4753). Such a refusal keeps the focus;
 * every other close hands it back as before.
 */
export function keepFocusOnSaveRefusal(event: Event): void {
  if (document.activeElement?.closest("[data-save-refusal]"))
    event.preventDefault();
}
