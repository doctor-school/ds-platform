import { SHOWN_STATES, publicCapabilities } from "@ds/capabilities";
import { CapabilityMap } from "@/components/capability-map";

/**
 * 051 — «Что умеет платформа». A static server component: the records are read
 * here and only their public projection is handed to the browser (EARS-3).
 */
export default function CapabilitiesPage() {
  return <CapabilityMap map={publicCapabilities()} states={SHOWN_STATES} />;
}
