import { EventPartnersSection } from "@ds/design-system";

export const Partners = () => (
  <div style={{ width: 640 }}>
    <EventPartnersSection
      heading="Партнёры"
      mark="Партнёрский материал"
      partners={[
        { name: "Клиника «Северный мост»", logoUrl: null, href: "#partner" },
        { name: "Компания «Верба Мед»", logoUrl: null, href: null },
      ]}
    />
  </div>
);
