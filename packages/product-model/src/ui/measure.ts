import type { Box, StageBoxes } from "../scene/framing";

/** The parts of the stage the model and its names keep clear of. */
export interface StageParts {
  readonly stage: HTMLElement;
  readonly heading: HTMLElement;
  readonly lead: HTMLElement;
  readonly label: HTMLElement;
  readonly controls: HTMLElement;
  readonly card: HTMLElement | null;
}

export interface Layout {
  readonly boxes: StageBoxes;
  /** Everything of the overlay that is in view, for the names. */
  readonly obstacles: readonly Box[];
}

export function measure(parts: StageParts): Layout {
  const { stage } = parts;
  const corner = stage.getBoundingClientRect();
  const boxOf = (element: HTMLElement): Box => {
    const box = element.getBoundingClientRect();
    return {
      left: box.left - corner.left,
      top: box.top - corner.top,
      right: box.right - corner.left,
      bottom: box.bottom - corner.top,
    };
  };
  /** A line hidden from view is a box of one pixel. */
  const seen = (element: HTMLElement): Box | null =>
    element.offsetHeight > 1 ? boxOf(element) : null;

  const heading = seen(parts.heading);
  const lead = seen(parts.lead);
  const label = boxOf(parts.label);
  const controls = boxOf(parts.controls);
  const card = parts.card && boxOf(parts.card);
  return {
    boxes: {
      width: stage.clientWidth,
      height: stage.clientHeight,
      top: label.bottom,
      controls,
      heading: heading?.bottom ?? label.bottom,
      lead: lead?.bottom ?? null,
      card,
    },
    obstacles: [
      heading,
      lead,
      label,
      withShadow(controls),
      card && withShadow(card),
    ].filter((box) => box !== null),
  };
}

/** The hard shadow of a card belongs to the card for whatever stands beside. */
const withShadow = (box: Box): Box => ({
  ...box,
  right: box.right + CARD_SHADOW,
  bottom: box.bottom + CARD_SHADOW,
});
const CARD_SHADOW = 6;

/** The same to a pixel: a smaller change is not worth stopping the camera. */
export function sameLayout(a: Layout | null, b: Layout): boolean {
  if (!a || a.obstacles.length !== b.obstacles.length) return false;
  const [before, after] = [lengths(a), lengths(b)];
  return before.every((length, at) => Math.abs(length - after[at]!) < 1);
}

const lengths = ({ boxes, obstacles }: Layout): number[] => [
  boxes.width,
  boxes.height,
  ...obstacles.flatMap(({ left, top, right, bottom }) => [
    left,
    top,
    right,
    bottom,
  ]),
];
