import { Fragment } from "react";
import { cn } from "@ds/design-system";

/** The longest part that fits a phone's label on one line (canvas `kick`). */
const PHONE_PART = 18;

/**
 * 024 EARS-14, EARS-59 — a kicker of the course path, «type · medium · length».
 * On a phone it breaks only after a «·», and inside a part only when the part is
 * wider than the label; on a desktop a part stays whole when `whole` says so.
 * `lastApart` gives the last part a line of its own on a phone: an event's time
 * grows by the viewer's zone after hydration (004 EARS-12), and there the row
 * keeps its height.
 */
export function KickerParts({
  parts,
  whole = false,
  lastApart = false,
}: {
  parts: readonly string[];
  whole?: boolean;
  lastApart?: boolean;
}) {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? <KickerDot endsLine={lastApart && i === parts.length - 1} /> : null}
      <span
        className={cn(
          part.length <= PHONE_PART && "max-lg:whitespace-nowrap",
          whole && "lg:whitespace-nowrap",
        )}
      >
        {part}
      </span>
    </Fragment>
  ));
}

/** The « · » between two parts; a phone's line breaks after it, never before. */
export const KickerDot = ({ endsLine = false }: { endsLine?: boolean }) => (
  <>
    <span className="max-lg:whitespace-nowrap">{" · "}</span>
    {/* Between two unbreakable boxes a browser takes no break by itself. */}
    {endsLine ? <br className="lg:hidden" /> : <wbr className="lg:hidden" />}
  </>
);
