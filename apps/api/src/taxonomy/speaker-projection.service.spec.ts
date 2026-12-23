import { describe, expect, it } from "vitest";
import type { ObjectStorage } from "../storage/index.js";
import type {
  ExpertSpeakerProjectionRow,
  SpeakerProjectionRepository,
} from "./speaker-projection.repository.js";
import { SpeakerProjectionService } from "./speaker-projection.service.js";

// 012 EARS-8 (#1290), re-based on the EARS-24 cutover (#1607) — the unit half of
// the speaker projection, now single-source.
//
// The e2e suite proves the projection over the real stack, but the tie-break
// term of the LD-2 order is UNREACHABLE from SQL fixtures: the partial unique
// index `event_experts_event_position_active_uniq` makes two ACTIVE links on one
// position unrepresentable. That is the right database posture and it is exactly
// why the stable-id tie-break exists: imported or manually corrupted data can
// still reach the resolver, and a public list that reshuffles between two
// identical requests is a defect. Here the resolver is handed the pair Postgres
// refuses to store.

const EVENT = "11111111-1111-4111-8111-111111111111";

function link(
  linkId: string,
  position: number,
  name: string,
): ExpertSpeakerProjectionRow {
  return {
    linkId,
    eventId: EVENT,
    position,
    role: "Спикер",
    expertId: `expert-${linkId}`,
    expertSlug: `slug-${linkId}`,
    expertName: name,
    expertCredentials: "д.м.н.",
    expertProfessionalRole: "Кардиолог",
    photoKey: null,
  };
}

function service(
  rows: { links?: ExpertSpeakerProjectionRow[] } = {},
): SpeakerProjectionService {
  const repo = {
    publicEventIdFor: () => Promise.resolve(EVENT),
    eligibleExpertLinks: () => Promise.resolve(rows.links ?? []),
  } as unknown as SpeakerProjectionRepository;
  const storage = {
    urlFor: (key: string) => Promise.resolve(`https://cdn.test/${key}`),
  } as unknown as ObjectStorage;
  return new SpeakerProjectionService(repo, storage);
}

describe("012 EARS-8 — the LD-2 total order (unit; #1290/#1607)", () => {
  it("EARS-8: two links on one position are ordered by stable link id ASC", async () => {
    const svc = service({
      links: [
        link("ffffffff-0000-4000-8000-000000000001", 0, "Эксперт Ж"),
        link("00000000-0000-4000-8000-000000000001", 0, "Эксперт А"),
      ],
    });

    const items = await svc.resolve(EVENT);

    expect(items.map((s) => s.name)).toEqual(["Эксперт А", "Эксперт Ж"]);
  });

  it("EARS-8: the order is position ASC first, and stable across repeated identical reads", async () => {
    const svc = service({
      links: [
        link("bbbbbbbb-0000-4000-8000-000000000001", 3, "Эксперт Б"),
        link("aaaaaaaa-0000-4000-8000-000000000001", 3, "Эксперт А"),
        link("cccccccc-0000-4000-8000-000000000001", 0, "Эксперт В"),
      ],
    });

    const first = await svc.resolve(EVENT);
    const second = await svc.resolve(EVENT);

    expect(first.map((s) => s.name)).toEqual([
      "Эксперт В",
      "Эксперт А",
      "Эксперт Б",
    ]);
    expect(second).toEqual(first);
  });

  it("EARS-8: a published expert missing its display name yields no item", async () => {
    const corrupted = link(
      "dddddddd-0000-4000-8000-000000000001",
      0,
      // A published expert whose name column is null is corrupted data: the
      // read fails closed rather than publishing a nameless card.
      null as unknown as string,
    );
    const svc = service({ links: [corrupted] });

    expect(await svc.resolve(EVENT)).toEqual([]);
  });

  it("EARS-8: a photo reference is signed at read time; its absence is a present null", async () => {
    const withPhoto = {
      ...link("aaaaaaaa-0000-4000-8000-000000000009", 0, "Эксперт Ф"),
      photoKey: "media/experts/photo.webp",
    };
    const svc = service({
      links: [
        withPhoto,
        link("bbbbbbbb-0000-4000-8000-000000000009", 1, "Эксперт Б"),
      ],
    });

    const [signed, bare] = await svc.resolve(EVENT);

    expect(signed).toMatchObject({
      source: "expert",
      photoUrl: "https://cdn.test/media/experts/photo.webp",
    });
    expect(bare).toMatchObject({ source: "expert", photoUrl: null });
  });

  it("EARS-8: the credentials line carries the credentials, else the professional role, else an empty string", async () => {
    const row = (
      position: number,
      expertCredentials: string | null,
      expertProfessionalRole: string | null,
    ) => ({
      ...link(
        `aaaaaaaa-0000-4000-8000-00000000000${position}`,
        position,
        "Эксперт",
      ),
      expertCredentials,
      expertProfessionalRole,
    });
    const svc = service({
      links: [
        row(0, "д.м.н.", "Кардиолог"),
        row(1, null, "Кардиолог"),
        row(2, null, null),
      ],
    });

    expect((await svc.resolve(EVENT)).map((s) => s.credentials)).toEqual([
      "д.м.н.",
      "Кардиолог",
      "",
    ]);
  });

  it("EARS-8: a caption that already says the professional role leaves the credentials line empty; any other caption does not", async () => {
    const line = async (
      role: string | null,
      expertCredentials: string | null = null,
    ) => {
      const svc = service({
        links: [
          {
            ...link("aaaaaaaa-0000-4000-8000-000000000001", 0, "Эксперт"),
            role,
            expertCredentials,
            expertProfessionalRole: "Врач-кардиолог",
          },
        ],
      });
      return (await svc.resolve(EVENT))[0]?.credentials;
    };

    expect(await line("Врач-кардиолог")).toBe("");
    expect(await line("  врач-КАРДИОЛОГ ")).toBe("");
    expect(await line("Ведущий")).toBe("Врач-кардиолог");
    expect(await line(null)).toBe("Врач-кардиолог");
    // Only the fallback is skipped: the expert's own credentials always stand.
    expect(await line("к.м.н.", "к.м.н.")).toBe("к.м.н.");
  });

  it("EARS-8: every requested event id is present in a batched resolve, empty ones included", async () => {
    const svc = service();

    const byEvent = await svc.resolveMany([
      EVENT,
      "22222222-2222-4222-8222-222222222222",
    ]);

    expect([...byEvent.keys()]).toEqual([
      EVENT,
      "22222222-2222-4222-8222-222222222222",
    ]);
    expect([...byEvent.values()]).toEqual([[], []]);
  });
});
