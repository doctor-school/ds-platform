import { ListSkeleton } from "@ds/listing";

import { PartnersFrame, partnersList } from "../partners-list";

/** 032 EARS-23 — the first load: the page header over the card shapes. */
export default function PartnersLoading() {
  const { layout, copy } = partnersList();
  return (
    <PartnersFrame>
      <ListSkeleton layout={layout} copy={copy} />
    </PartnersFrame>
  );
}
