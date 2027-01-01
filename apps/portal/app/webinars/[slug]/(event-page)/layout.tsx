import type { ReactNode } from "react";
import { EventPageGate } from "@ds/event-page/page";

import { ACADEMY_EVENT_PAGE } from "../../../../lib/events-storefront.host-config";

/** 004 EARS-6 (#4550) — the 404 of an unknown or not public event, answered above `loading.tsx`. */
export default function WebinarEventLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  return (
    <EventPageGate config={ACADEMY_EVENT_PAGE} params={params}>
      {children}
    </EventPageGate>
  );
}
