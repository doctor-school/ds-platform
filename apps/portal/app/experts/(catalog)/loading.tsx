import { ListSkeleton } from "@ds/listing";

import { EXPERTS_LIST, ExpertsFrame } from "../experts-list";

/** 031 EARS-14 — the first load: the page header over the card shapes. */
export default function ExpertsLoading() {
  return (
    <ExpertsFrame>
      <ListSkeleton layout={EXPERTS_LIST.layout} copy={EXPERTS_LIST.copy} />
    </ExpertsFrame>
  );
}
