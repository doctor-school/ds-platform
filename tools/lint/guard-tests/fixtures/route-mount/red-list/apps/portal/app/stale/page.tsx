import { Feed } from "@ds/feed";
import { PagedSection, PublicList } from "@ds/listing";

export default function Page() {
  return (
    <>
      <Feed cards={[]} />
      <PagedSection />
      <PublicList />
    </>
  );
}
