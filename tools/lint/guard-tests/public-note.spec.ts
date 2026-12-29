import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  computePublicNoteDigest,
  normalizePublicNote,
  parsePublicNote,
  publicNoteDigest,
  publicNotePassDigests,
  publicNoteSection,
  readFileAtRef,
  shotPath,
} from "../../ci/public-note.mjs";
import { classifyPublicNoteGate } from "../../gh/mode-a-verdict.mjs";

describe("public-note readFileAtRef() (#4679)", () => {
  type Run = Parameters<typeof readFileAtRef>[2];
  const fake = (res: {
    status: number | null;
    stdout?: Buffer;
    stderr?: string;
    error?: Error;
  }) => {
    const calls: string[][] = [];
    const run = ((_cmd: string, args: string[]) => {
      calls.push(args);
      return {
        stdout: res.stdout ?? Buffer.alloc(0),
        stderr: Buffer.from(res.stderr ?? ""),
        status: res.status,
        error: res.error,
      };
    }) as unknown as Run;
    return { run, calls };
  };

  it("asks for the raw media type (vnd.github.raw, not raw+json) and returns the bytes unchanged", () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,
    ]);
    const { run, calls } = fake({ status: 0, stdout: png });
    const out = readFileAtRef(
      ".github/ui-evidence/7/public-a-after.png",
      "abc",
      run,
    );
    expect(Buffer.compare(out as Buffer, png)).toBe(0);
    expect(calls[0]).toContain("Accept: application/vnd.github.raw");
    expect(calls[0].join(" ")).not.toContain("raw+json");
    expect(calls[0].at(-1)).toBe(
      "repos/{owner}/{repo}/contents/.github/ui-evidence/7/public-a-after.png?ref=abc",
    );
  });

  it("HTTP 404 → null (the file is absent at the ref)", () => {
    const { run } = fake({ status: 1, stderr: "gh: Not Found (HTTP 404)" });
    expect(readFileAtRef("x.png", "abc", run)).toBeNull();
  });

  it("any other failure → throws naming it (never reported as a missing file)", () => {
    const { run } = fake({
      status: 1,
      stderr: "gh: Server Error (HTTP 502)",
    });
    expect(() => readFileAtRef("x.png", "abc", run)).toThrow(/HTTP 502/);
    const spawnFail = fake({
      status: null,
      error: new Error("spawn gh ENOENT"),
    });
    expect(() => readFileAtRef("x.png", "abc", spawnFail.run)).toThrow(
      /ENOENT/,
    );
  });
});

/**
 * The shared public-note helper (#4679, design 2026-12-10 §5.1–§5.2): one
 * extraction + shape parse + digest used by the `product-note` lint's
 * structural check, `pnpm merge:gate` and the release composer.
 */
const NOTE = [
  "Сайт: Академия",
  "Заголовок: Ближайший вебинар — на главной",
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

  it("`none — <reason>` → none with the reason on one line (#4802)", () => {
    expect(
      parsePublicNote(body("none — внутренняя\nперестройка, экран тот же")),
    ).toEqual({
      kind: "none",
      reason: "внутренняя перестройка, экран тот же",
    });
    expect(parsePublicNote(body("None - same screen"))).toEqual({
      kind: "none",
      reason: "same screen",
    });
    expect(parsePublicNote(body("none —"))).toEqual({ kind: "none" });
  });

  it("invalid: a note left under `none` is never dropped silently (#4802)", () => {
    expect(parsePublicNote(body(`none\n\n${NOTE}`)).kind).toBe("invalid");
    expect(parsePublicNote(body(`none — причина\n\n${NOTE}`)).kind).toBe(
      "invalid",
    );
  });

  it("the four-part shape → note with site, headline, copy and ordered shots", () => {
    const parsed = parsePublicNote(body(NOTE));
    expect(parsed).toMatchObject({
      kind: "note",
      site: "Академия",
      headline: "Ближайший вебинар — на главной",
      copy: "Теперь вы видите ближайший вебинар на главной. Он открывается одним нажатием.",
      shots: [
        "public-home-webinar-after.png",
        "public-home-webinar-before.png",
      ],
    });
  });

  it("accepts every site value: Академия | Витрина врача | оба", () => {
    for (const site of ["Академия", "Витрина врача", "оба"]) {
      const parsed = parsePublicNote(
        body(NOTE.replace("Сайт: Академия", `Сайт: ${site}`)),
      );
      expect(parsed.kind).toBe("note");
    }
  });

  it("invalid: the domain «doctor.school» is not a site name (owner decision 2026-12-11: «Витрина врача»)", () => {
    const parsed = parsePublicNote(
      body(NOTE.replace("Сайт: Академия", "Сайт: doctor.school")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("Сайт: Академия | Витрина врача | оба");
  });

  it("invalid: unknown site", () => {
    const parsed = parsePublicNote(
      body(NOTE.replace("Сайт: Академия", "Сайт: портал")),
    );
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("Сайт:");
  });

  const HEADLINE = "Заголовок: Ближайший вебинар — на главной";

  it.each([
    ["missing", NOTE.replace(`${HEADLINE}\n`, "")],
    ["empty", NOTE.replace(HEADLINE, "Заголовок:")],
    ["a placeholder", NOTE.replace(HEADLINE, "Заголовок: <что изменилось>")],
    ["after the text", NOTE.replace(/(Заголовок.*)\n(Теперь.*)/, "$2\n$1")],
  ])("4938 invalid: headline %s → the reason shows the form", (_name, note) => {
    const parsed = parsePublicNote(body(note));
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("`Заголовок: <");
  });

  it("4938 invalid: two headlines, or one over 80 characters", () => {
    expect(
      parsePublicNote(body(NOTE.replace(HEADLINE, `${HEADLINE}\n${HEADLINE}`)))
        .reason,
    ).toContain("each appear once");
    const long = (n: number) =>
      parsePublicNote(
        body(NOTE.replace(HEADLINE, `Заголовок: ${"я".repeat(n)}`)),
      );
    expect(long(80).kind).toBe("note");
    expect(long(81).reason).toContain("80");
  });

  it.each([
    ["Обновление платформы", HEADLINE, "Заголовок: Обновление платформы"],
    ["Витрина врача", "на главной.", "на витрине врача."],
  ])("4938 invalid: «%s» in the headline or the text", (name, from, to) => {
    const parsed = parsePublicNote(body(NOTE.replace(from, to)));
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain(`«${name}»`);
  });

  it("invalid: no public-shot line", () => {
    const parsed = parsePublicNote(
      body(NOTE.split("\n").slice(0, 3).join("\n")),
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

  const shots = (names: string) =>
    parsePublicNote(
      body(NOTE.replace(/^public-shot:.*$/m, `public-shot: ${names}`)),
    );

  it("4938: one to three after shots, kept in the note's order", () => {
    const names = ["public-vote-after.png", "public-results-after.png"];
    expect(shots(names.join(" "))).toMatchObject({
      kind: "note",
      shots: names,
    });
    expect(shots(`${names.join(" ")} public-archive-after.png`).kind).toBe(
      "note",
    );
  });

  it.each([
    [
      "four after shots",
      "public-a-after.png public-b-after.png public-c-after.png public-d-after.png",
    ],
    [
      "a before shot beside two after shots",
      "public-a-after.png public-b-after.png public-a-before.png",
    ],
    ["the same shot twice", "public-a-after.png public-a-after.png"],
  ])("4938 invalid: %s", (_name, names) => {
    const parsed = shots(names);
    expect(parsed).toMatchObject({ kind: "invalid" });
    expect(parsed.reason).toContain("one to three -after.png");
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

  it("4938: the digest binds every one of several after shots", () => {
    const two = body(
      NOTE.replace(
        /^public-shot:.*$/m,
        "public-shot: public-vote-after.png public-results-after.png",
      ),
    );
    const digest = (second: string) =>
      computePublicNoteDigest({
        body: two,
        prNumber: 42,
        readShot: (path: string) =>
          Buffer.from(path.includes("results") ? second : "vote"),
      });
    expect(digest("a").kind).toBe("note");
    expect(digest("a").digest).not.toBe(digest("b").digest);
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

  it("computePublicNoteDigest: a shot that cannot be read → unreadable-shot naming the failure, never missing-shot", () => {
    const result = computePublicNoteDigest({
      body: body(NOTE),
      prNumber: 42,
      readShot: () => {
        throw new Error("gh api contents failed: HTTP 401");
      },
    });
    expect(result).toMatchObject({ kind: "unreadable-shot" });
    expect(result.reason).toContain("HTTP 401");
    expect(result.digest).toBeUndefined();
  });

  it("computePublicNoteDigest: none/absent need no shot read and no digest", () => {
    const readShot = () => {
      throw new Error("must not read");
    };
    expect(
      computePublicNoteDigest({ body: body("none"), prNumber: 1, readShot }),
    ).toEqual({ kind: "none" });
    const reasoned = computePublicNoteDigest({
      body: body("none — экран тот же"),
      prNumber: 1,
      readShot,
    });
    expect(reasoned.kind).toBe("none");
    expect(classifyPublicNoteGate(reasoned, [], "a".repeat(40))).toEqual({
      ok: true,
      required: false,
    });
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
