import { describe, expect, it } from "vitest";
import {
  OrganisationEventCountsSchema,
  PUBLIC_ORGANISATION_LIST,
  PublicOrganisationListItemSchema,
  PublicOrganisationListSchema,
} from "./index.js";

const CARD = {
  slug: "severny-most",
  title: "Клиника «Северный мост»",
  logoUrl: null,
  roles: ["Инвестор"],
  description: null,
  projectCount: 14,
};

describe("032 the partners catalogue — read contracts (#5007)", () => {
  it("032 EARS-22: the catalogue read takes q, role and limit, 24 by default, and nothing else", () => {
    expect(PUBLIC_ORGANISATION_LIST.parseQuery({}).data).toEqual({
      role: [],
      limit: 24,
    });
    expect(
      PUBLIC_ORGANISATION_LIST.parseQuery({
        q: " мост ",
        role: ["investor", "clinical-base"],
        limit: "48",
      }).data,
    ).toEqual({ q: "мост", role: ["investor", "clinical-base"], limit: 48 });
    for (const refused of [
      { cursor: "x" },
      { role: "Not a slug" },
      { limit: "1001" },
    ])
      expect(PUBLIC_ORGANISATION_LIST.parseQuery(refused).success).toBe(false);
  });

  it("032 EARS-21: a card is the public organisation with the number of its projects", () => {
    expect(
      PublicOrganisationListSchema.parse({
        data: [CARD],
        total: 1,
        listTotal: 62,
        facets: { role: [{ value: "investor", label: "Инвестор", count: 1 }] },
      }).data,
    ).toEqual([CARD]);
  });

  it("032 EARS-29: a card carries no event number, id, site or display rule", () => {
    for (const extra of [
      { eventCount: 3 },
      { id: "03200000-0000-4000-8000-000000000001" },
      { websiteUrl: "https://partner.example" },
      { publicLogoVisible: false },
    ])
      expect(
        PublicOrganisationListItemSchema.safeParse({ ...CARD, ...extra })
          .success,
      ).toBe(false);
  });

  it("032 EARS-32: an organisation without events has no entry in the event numbers", () => {
    const counts = [{ slug: CARD.slug, eventCount: 15 }];
    expect(OrganisationEventCountsSchema.parse({ counts })).toEqual({ counts });
    expect(
      OrganisationEventCountsSchema.safeParse({
        counts: [{ slug: CARD.slug, eventCount: 0 }],
      }).success,
    ).toBe(false);
  });
});
