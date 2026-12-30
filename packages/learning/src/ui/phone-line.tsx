import { type PhoneHalf, type PhoneRow, SNAKE, snakeGeometry } from "./path-view";

// 024 EARS-14, EARS-25 — one row's part of the path line on a phone, per
// `design-source/doctor-course.dc.html` (`phoneLine`). The turns at the row's
// edges are fixed curves; between them the line is stretched by percentages, so
// it fits a row of any height before any script runs.

/** How far from the axis the line goes round an event, and where in the row it is there. */
const OUT = 84;
const OUT_AT = 60;
/** The gap between the section's top and its first row (`SnakeTrack`, `pt-4`). */
const LEAD = 16;

const TONE = {
  done: "stroke-primary-action",
  open: "stroke-primary-action",
  locked: "stroke-muted-2",
} as const;

/**
 * One half: from the row's edge to its middle. `dir` 1 draws the upper half down
 * from the top, −1 the lower one up from the bottom, where 0 is the row's edge.
 */
function Half({ half, side, round, dir, lead }: { half: PhoneHalf; side: 1 | -1; round: boolean; dir: 1 | -1; lead: number }) {
  const { axis, offset } = snakeGeometry(true);
  const x = axis + side * offset;
  const out = axis + side * OUT;
  const { turn } = half;
  const y = (v: number) => dir * v - lead;
  // The second half of the canvas's S-curve between two sides: it leaves the axis at the edge.
  const from = turn
    ? `M ${axis} ${y(0)} C ${(axis + x) / 2} ${y(turn / 4)}, ${x} ${y(turn / 2)}, ${x} ${y(turn)}`
    : `M ${x} ${y(0)} L ${x} ${y(24)}`;
  const mid = (24 + OUT_AT) / 2;
  const curve = round ? `${from} C ${x} ${y(mid)}, ${out} ${y(mid)}, ${out} ${y(OUT_AT)}` : turn ? from : null;
  // Dashes run on through the joints: a curve counts as whole periods of 16
  // (its true length is a little less) and every piece starts mid-dash.
  const length = round ? (turn ? 112 : 96) : turn === 48 ? 64 : 48;
  const dash = half.line === "done" ? {} : { strokeDasharray: "8 8", strokeDashoffset: 4 };
  const stroke = { fill: "none", strokeWidth: 4, strokeLinecap: "square", className: TONE[half.line], ...dash } as const;
  const lineX = round ? out : x;
  return (
    <>
      {curve ? <path d={curve} pathLength={length} {...stroke} /> : null}
      <line x1={lineX} x2={lineX} y1={y(round ? OUT_AT : turn)} y2={dir > 0 ? "50%" : "-50%"} {...stroke} />
    </>
  );
}

export function PhoneLine({ row, first = false }: { row: PhoneRow; first?: boolean }) {
  const { axis, offset, width } = snakeGeometry(true);
  const { side, round, up, down } = row;
  return (
    <svg
      aria-hidden="true"
      width={width}
      className="pointer-events-none absolute top-0 h-full overflow-visible lg:hidden"
      style={{ left: `calc(50% - ${width / 2}px)` }}
    >
      {up ? <Half half={up} side={side} round={round} dir={1} lead={first ? LEAD : 0} /> : null}
      {down ? (
        // Its zero is the row's bottom edge.
        <svg y="100%" overflow="visible">
          <Half half={down} side={side} round={round} dir={-1} lead={0} />
        </svg>
      ) : null}
      {round ? (
        <line
          x1={axis + side * OUT}
          x2={axis + side * (offset + SNAKE.side / 2)}
          y1="50%"
          y2="50%"
          strokeWidth={2}
          strokeLinecap="square"
          className="stroke-border"
        />
      ) : null}
    </svg>
  );
}
