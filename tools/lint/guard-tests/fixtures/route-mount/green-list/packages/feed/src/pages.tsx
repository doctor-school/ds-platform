import * as Listing from "@ds/listing";

import { Feed } from "./feed.js";

const catalogue = () => <Feed cards={[]} />;

/** A list page beside a plain one: each is judged by what it uses itself. */
export function CataloguePage() {
  return catalogue();
}

export function PlainPage({ feed }: { feed: { catalogue: string } }) {
  return <p>{feed.catalogue}</p>;
}

export function NamespacePage() {
  return <Listing.PublicList />;
}
