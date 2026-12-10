import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  computePublicNoteDigest,
  normalizePublicNote,
  parsePublicNote,
  publicNoteDigest,
  publicNotePassDigests,
  publicNoteSection,
  shotPath,
} from "../../ci/public-note.mjs";

/**
 * The shared public-note helper (#4679, design 2026-12-10 §5.1–§5.2): one
 * extraction + shape parse + digest used by the `product-note` lint's
 * structural check, `pnpm merge:gate` and the release composer.
 */
const NOTE = [
  "Сайт: Академия",
  "Теперь вы видите ближайший вебинар на главной. Он открывается одним нажатием.",
  "public-shot: public-home-webinar-after.png public-home-webinar-before.png",
].join("\n");

function body(section: string | null): string {
  return [
    "## Summary",
    "",
    "Something.",
    "",
    "## Product note (RU)",
    "",
    "none",
    "",
    ...(section === null ? [] : ["## Public note (RU)", "", section, ""]),
    "## Linked",
    "",
    "Relates #1",
    "",
  ].join("\n");
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("public-note parsePublicNote() (#4679)", () => {
  it("absent section → absent (treated as none: older PRs predate the template)", () => {
    expect(parsePublicNote(body(null)).kind).toBe("absent");
  });

  it("`none` → none; HTML guidance comment ignored", () => {
    expect(parsePublicNote(body("<!-- guidance -->\n\nnone")).kind).toBe(
      "none",
    );
  });

  it("the three-part shape → note with site, text and ordered shots", () => {
    const parsed = parsePublicNote(body(NOTE));
    expect(parsed).toMatchObject({
      kind: "note",
      site: "Академия",
      shots: [
        "public-home-webinar-after.png",
        "public-home-webinar-before.png",
      ],
    });
  });

  it("accepts every site value: Академия | doctor.school | оба", () => {
    for (const site of ["Академия", "doctor.school", "оба"]) {
      const parsed = parsePublicNote(
        body(NOTE.replace("Сайт: Академия", `Сайт: ${site}`)),
      );
      expect(parsed.kind).toBe("note");
    }
  });

  it("invalid: unknown site", () => {
    const parsed = parsePublicNote(
      body(NOTE.replace("Сайт: Академия", "Сайт: портал")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("Сайт:");
  });

  it("invalid: no public-shot line", () => {
    const parsed = parsePublicNote(
      body(NOTE.split("\n").slice(0, 2).join("\n")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("public-shot:");
  });

  it("invalid: more than three sentences", () => {
    const parsed = parsePublicNote(
      body(NOTE.replace(/^Теперь.*$/m, "Первое. Второе. Третье. Четвёртое.")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("1–3");
  });

  it("invalid: a shot name outside public-<slug>-after|before.png", () => {
    const parsed = parsePublicNote(
      body(NOTE.replace("public-home-webinar-before.png", "screenshot.png")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
  });

  it("invalid: no -after shot", () => {
    const parsed = parsePublicNote(
      body(
        NOTE.replace(
          "public-home-webinar-after.png public-home-webinar-before.png",
          "public-home-webinar-before.png",
        ),
      ),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
  });

  it("the Product note section never leaks into the Public note and vice versa", () => {
    expect(publicNoteSection(body(NOTE))).not.toContain("none");
    expect(publicNoteSection(body(NOTE))).not.toContain("Relates");
  });
});

describe("public-note digest (#4679)", () => {
  it("normalisation: CRLF → LF, trailing whitespace trimmed, outer blank lines dropped", () => {
    expect(normalizePublicNote("\r\n a  \r\nb\t\r\n\r\n")).toBe(" a\nb");
  });

  it("digest = sha256 over the normalised text + each named shot's sha256 in order", () => {
    const shots = [
      { name: "public-x-after.png", sha256: sha("after") },
      { name: "public-x-before.png", sha256: sha("before") },
    ];
    const expected = sha(
      `${NOTE}\n` +
        `public-x-after.png ${sha("after")}\n` +
        `public-x-before.png ${sha("before")}\n`,
    );
    expect(publicNoteDigest(NOTE, shots)).toBe(expected);
    expect(publicNoteDigest(NOTE.replace(/\n/g, "  \r\n"), shots)).toBe(
      expected,
    );
    expect(publicNoteDigest(NOTE, [...shots].reverse())).not.toBe(expected);
  });

  it("computePublicNoteDigest reads each named shot at head from .github/ui-evidence/<PR>/", () => {
    const read: string[] = [];
    const result = computePublicNoteDigest({
      body: body(NOTE),
      prNumber: 42,
      readShot: (path: string) => {
        read.push(path);
        return Buffer.from(path);
      },
    });
    expect(read).toEqual([
      shotPath(42, "public-home-webinar-after.png"),
      shotPath(42, "public-home-webinar-before.png"),
    ]);
    expect(read[0]).toBe(
      ".github/ui-evidence/42/public-home-webinar-after.png",
    );
    expect(result).toMatchObject({ kind: "note" });
    expect(result.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("computePublicNoteDigest: a missing shot → missing-shot, never a digest", () => {
    const result = computePublicNoteDigest({
      body: body(NOTE),
      prNumber: 42,
      readShot: () => null,
    });
    expect(result).toMatchObject({ kind: "missing-shot" });
    expect(result.digest).toBeUndefined();
  });

  it("computePublicNoteDigest: none/absent need no shot read and no digest", () => {
    const readShot = () => {
      throw new Error("must not read");
    };
    expect(
      computePublicNoteDigest({ body: body("none"), prNumber: 1, readShot }),
    ).toEqual({ kind: "none" });
    expect(
      computePublicNoteDigest({ body: body(null), prNumber: 1, readShot }),
    ).toEqual({ kind: "absent" });
  });

  it("publicNotePassDigests reads every `public-note: PASS sha256:<hex>` line", () => {
    const hex = sha("x");
    expect(
      publicNotePassDigests(
        `## Mode (a) Review\n\nVERDICT: APPROVE\n\npublic-note: PASS sha256:${hex}\n`,
      ),
    ).toEqual([hex]);
    expect(publicNotePassDigests("public-note: FAIL sha256:abc")).toEqual([]);
  });
});
