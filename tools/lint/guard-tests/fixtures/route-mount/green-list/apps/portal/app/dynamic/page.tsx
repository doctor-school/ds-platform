import dynamic from "next/dynamic";

const Sections = dynamic(() =>
  import("@/components/sections").then((m) => m.Sections),
);

export default function Page() {
  return <Sections />;
}
