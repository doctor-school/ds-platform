import type { PublicList } from "@ds/listing";
import { ListFailed, type PagedSection } from "@ds/listing";

export type Lists = typeof PublicList | typeof PagedSection;

export function Plain() {
  return <ListFailed />;
}
