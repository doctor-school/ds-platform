import { describe, expect, it } from "vitest";
import { ASSOCIATIONS, NOT_ASSOCIATIONS } from "@ds/db/seed/associations";
import { slugifyTaxonomyTitle } from "@ds/schemas";

import {
  associationsByKey,
  type AssociationOrganisation,
} from "./association-book.js";
import { decideAssociation, domainKey } from "./reference-level.js";

const key = (value: string) => domainKey("association", value).key;

/** Every association of the list as the loader leaves it. */
const LOADED: readonly AssociationOrganisation[] = ASSOCIATIONS.map((a) => ({
  id: `id:${a.slug}`,
  slug: a.slug,
  title: a.title,
}));

const decide = (
  source: string,
  organisations: readonly AssociationOrganisation[] = LOADED,
) => {
  return decideAssociation(
    source,
    key(source),
    associationsByKey(organisations),
  );
};

const ATOR = "id:assotsiatsiya-travmatologov-ortopedov-rossii";

describe("#4608 the association list and its match (ADR-0016 design §2.3, §2.20)", () => {
  it("no title or alias has the key of another association, and none is junk", () => {
    const owner = new Map<string, string>();
    for (const { slug, title, aliases } of ASSOCIATIONS)
      for (const name of [title, ...aliases]) {
        expect(key(name), name).not.toBe("");
        expect(owner.get(key(name)) ?? slug, name).toBe(slug);
        owner.set(key(name), slug);
      }
  });

  it("every slug is the one the admin derives from the title, or that one cut at a word", () => {
    for (const { slug, title } of ASSOCIATIONS)
      expect(`${slugifyTaxonomyTitle(title)}-`, title).toMatch(
        new RegExp(`^${slug}-`),
      );
  });

  it("every title and alias of the list links to its own organisation", () => {
    for (const { slug, title, aliases } of ASSOCIATIONS)
      for (const name of [title, ...aliases])
        expect(decide(name), name).toMatchObject({
          targetId: `id:${slug}`,
          reviewStatus: "auto-applied",
          outcome: name === title ? "exact" : "normalised-key",
        });
  });

  it("case, quotes, punctuation and the legal form do not matter", () => {
    for (const v of [
      "РОО «Ассоциация травматологов-ортопедов России»",
      "ассоциация  травматологов–ортопедов россии.",
      "атор",
    ])
      expect(decide(v), v).toMatchObject({
        targetId: ATOR,
        outcome: "normalised-key",
      });
  });

  it("a string that may mean several associations, or none of the list, stays queued with no target", () => {
    for (const v of [
      "Ассоциация травматологов-ортопедов",
      "Ассоциация травматологов-ортопедов РК",
      "Ассоциация по остеопорозу",
      "Ассоциация колопроктологов",
      "Ассоциация хирургов-вертебрологов",
      "Ao",
      "Травматологов",
      "АТОП",
      "РОП",
      "Rusfas, ASTAOR",
      "Российское общество хирурго",
    ])
      expect(decide(v), v).toEqual({
        targetId: null,
        targetValue: null,
        method: null,
        confidence: null,
        reviewStatus: "queued",
        outcome: "unmatched",
      });
  });

  it("before the loader ran every association stays queued: there is no book", () => {
    expect(decide("АТОР", [])).toMatchObject({
      targetId: null,
      reviewStatus: "queued",
      outcome: "no-reference-book",
    });
  });

  it("the aliases follow an organisation the editor renamed; an association the editor added matches by its title", () => {
    const edited = [
      {
        id: "renamed",
        slug: "assotsiatsiya-travmatologov-ortopedov-rossii",
        title: "АТОР России",
      },
      { id: "added", slug: "kvazi", title: "Общество тестологов" },
    ];
    for (const v of [
      "АТОР",
      "АТОР России",
      "Ассоциация травматологов-ортопедов России",
    ])
      expect(decide(v, edited), v).toMatchObject({ targetId: "renamed" });
    expect(decide("РОО «Общество тестологов»", edited)).toMatchObject({
      targetId: "added",
    });
    expect(decide("РАЭ", edited)).toMatchObject({ outcome: "unmatched" });
  });

  it("two organisations of one name are ambiguous", () => {
    const twin = { id: "twin", slug: "ator-2", title: "АТОР" };
    expect(decide("АТОР", [...LOADED, twin])).toMatchObject({
      targetId: null,
      reviewStatus: "queued",
      outcome: "ambiguous",
    });
    expect(
      decide("Ассоциация травматологов-ортопедов России", [...LOADED, twin]),
    ).toMatchObject({ targetId: ATOR });
  });

  it("the aliases of a title two organisations share are ambiguous too", () => {
    const title = "РОО «Ассоциация травматологов-ортопедов России»";
    const twin = { id: "twin", slug: "ator-2", title };
    const other = { id: "other", slug: "ator-3", title };
    for (const book of [
      [...LOADED, twin],
      [twin, other],
    ])
      for (const v of ["Ассоциация травматологов-ортопедов России", "АТОР"])
        expect(decide(v, book), v).toMatchObject({
          targetId: null,
          reviewStatus: "queued",
          outcome: "ambiguous",
        });
  });

  it("a clinic, a number or one letter is service junk; a real association is not", () => {
    for (const v of [
      ...NOT_ASSOCIATIONS,
      "гбуз  гб№8.",
      "ООО «КДЦ Добрый доктор»",
      "12",
      "1 2",
      "А",
    ]) {
      const { key: k, traces } = domainKey("association", v);
      expect(k, v).toBe("");
      expect(traces.at(-1), v).toMatchObject({
        rule: "service-junk",
        reason: "service-junk",
      });
    }
    for (const v of ["AO Trauma", "РАО", "Ортобио"])
      expect(key(v), v).not.toBe("");
  });
});
