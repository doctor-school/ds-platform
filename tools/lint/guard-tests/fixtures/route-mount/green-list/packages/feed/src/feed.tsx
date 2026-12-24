import { type ListCard, PagedSection } from "@ds/listing";

export function Feed({ cards }: { cards: ListCard[] }) {
  return <PagedSection items={cards} />;
}
