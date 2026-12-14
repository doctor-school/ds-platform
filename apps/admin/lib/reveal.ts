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
