import type { ReactNode } from "react";

/**
 * 023 EARS-22 (a course) and 024 EARS-28 (a step) — the host's picker of a 032
 * partner organisation: its own server-backed selector with its own label.
 */
export type PartnerField = (props: {
  id: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** The last write refused this field. */
  invalid?: boolean;
  /** The id of the field error that describes the control, when one shows. */
  describedBy?: string;
}) => ReactNode;
