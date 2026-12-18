import { describe, expect, it } from "vitest";

import { expectedSpeakerPages, splitSpeakerPages } from "./host-speaker-links";

const page = { speakerKey: "a-b", href: "/experts/a-b" };
const body = (title: string, speakerPages: unknown[], school?: unknown) => ({
  title,
  speakers: [{ expertSlug: "a-b" }],
  links: { speakerPages, ...(school ? { school } : {}) },
});

describe("host speaker links — the one per-host part of an event body", () => {
  it("020 EARS-1: bodies that differ in the speaker links alone have equal common parts", () => {
    const academy = splitSpeakerPages(body("t", [page]));
    const doctor = splitSpeakerPages(body("t", []));
    expect(academy.common).toEqual(doctor.common);
    expect(academy.speakerPages).toEqual([page]);
    expect(doctor.speakerPages).toEqual([]);
  });

  it("020 EARS-1: a difference in any other field or link is kept", () => {
    const one = splitSpeakerPages(body("t", [])).common;
    expect(splitSpeakerPages(body("other", [])).common).not.toEqual(one);
    expect(
      splitSpeakerPages(body("t", [], { label: "s", href: "/s" })).common,
    ).not.toEqual(one);
  });

  it("031 EARS-16, EARS-20: the Academy owes a page per speaker, doctor.school none", () => {
    expect(expectedSpeakerPages(body("t", []), "academy")).toEqual([page]);
    expect(expectedSpeakerPages(body("t", [page]), "doctor")).toEqual([]);
  });
});
