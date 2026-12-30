import { Fragment } from "react";
import { cn } from "@ds/design-system";

/** The longest part that fits a phone's label on one line (canvas `kick`). */
const PHONE_PART = 18;

/**
 * 024 EARS-14, EARS-59 — a kicker of the course path, «type · medium · length».
 * On a phone it breaks only after a «·», and inside a part only when the part is
 * wider than the label; on a desktop a part stays whole when `whole` says so.
 */
export function KickerParts({ parts, whole = false }: { parts: readonly string[]; whole?: boolean }) {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? " " : null}
      <span className="max-lg:whitespace-nowrap">
        <span className={cn(part.length > PHONE_PART && "max-lg:whitespace-normal", whole && "lg:whitespace-nowrap")}>
          {part}
        </span>
        {i < parts.length - 1 ? " ·" : null}
      </span>
    </Fragment>
  ));
}
