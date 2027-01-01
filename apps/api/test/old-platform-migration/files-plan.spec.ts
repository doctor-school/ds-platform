import "reflect-metadata";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { fileKind } from "@ds/db";

import {
  FILE_COLUMNS,
  KIND_PRECEDENCE,
  RAW_FILE_TABLES,
} from "../../src/old-platform-migration/files/file-columns.js";
import {
  planContents,
  planFiles,
  planLinks,
  sourceRowKey,
  type AddressUse,
  type LinkSource,
  type OwnerState,
  type Prepared,
} from "../../src/old-platform-migration/files/files-plan.js";
import { parseManifest } from "../../src/old-platform-migration/files/files-input.js";
import { parseFilesArgs } from "../../src/old-platform-migration/files/files.service.js";
import { filesReport } from "../../src/old-platform-migration/files/files-report.js";
import { fileUses } from "../../src/old-platform-migration/files/files-state.js";
import {
  addressesIn,
  type OldFile,
} from "../../src/old-platform-migration/files/old-files.js";
import {
  storedForm,
  typeOfBytes,
} from "../../src/old-platform-migration/files/stored-form.js";
import {
  sha256,
  StillImageNormalizer,
} from "../../src/taxonomy/media/still-image-normalizer.js";

const HEAD = "source_url,status,file,size_bytes,sha256,mime_type";
const sha = (c: string) => c.repeat(64);
const at = (name: string) => `https://cdn.example/${name}`;
const ok = (name: string, c: string) => ({
  address: at(name),
  sha256: sha(c),
  path: `blobs/${c}`,
});
const use = (
  kinds: AddressUse["kinds"] extends ReadonlySet<infer K> ? K[] : never,
  system: AddressUse["system"] = "bubble",
): AddressUse => ({ kinds: new Set(kinds), system });
const stored = (key: string, mimeType = "image/webp"): Prepared => ({
  storageKey: key,
  mimeType,
  sizeBytes: 1,
  checksum: sha("0"),
});
const held = (fileId: string, mimeType = "image/webp"): OldFile => ({
  fileId,
  held: { kind: "logo", storageKey: `key-${fileId}`, mimeType },
});

describe("#4606 the addresses of a raw cell", () => {
  it("#4606: one form for `//`, `http:` and `https:`; a list gives each address once; no host is left out", () => {
    expect(
      addressesIn(
        " //cdn.example/a b.png , https://cdn.example/c.jpg?x=1&y=2 http://site.example/cdn/d.pdf,//cdn.example/a b.png",
      ),
    ).toEqual([
      "https://cdn.example/a b.png",
      "https://cdn.example/c.jpg?x=1&y=2",
      "https://site.example/cdn/d.pdf",
    ]);
    expect(addressesIn("")).toEqual([]);
    expect(addressesIn("no file")).toEqual([]);
  });

  it("#4606: a raw table is read once, with the id and the dates of its link", () => {
    expect(Object.keys(RAW_FILE_TABLES)).toHaveLength(
      new Set(FILE_COLUMNS.map((c) => `${c.schema}.${c.table}`)).size,
    );
    expect(RAW_FILE_TABLES["bubble.projects"]!.columns).toEqual([
      "cover",
      "unique id",
      "Modified Date",
      "Creation Date",
      "logo",
    ]);
  });

  it("#4606: the photo report of an event gives event photos, whichever platform holds it", () => {
    const { uses, sources } = fileUses(
      new Map([
        [
          "bubble.events",
          [{ report_photos: "//cdn.example/x, //cdn.example/y" }],
        ],
        ["directual.event", [{ report_photos: "//cdn.example/z" }]],
      ]),
    );
    expect(uses).toEqual(
      new Map([
        [at("x"), use(["event_photo"])],
        [at("y"), use(["event_photo"])],
        [at("z"), use(["event_photo"], "directual")],
      ]),
    );
    expect(sources).toEqual([]);
  });

  it("#4606: the order of the kinds names each kind once, an attachment last", () => {
    expect([...KIND_PRECEDENCE].sort()).toEqual(
      [...fileKind.enumValues].sort(),
    );
    expect(KIND_PRECEDENCE.at(-1)).toBe("attachment");
  });

  it("#4606: the audit reads the same raw columns", () => {
    const audit = readFileSync(
      resolve(
        __dirname,
        "../../../../tools/old-platform/audit/joins-links.sql",
      ),
      "utf8",
    );
    const cells = /^with cell\(v\) as \(\n([\s\S]*?)\n\),$/m.exec(audit)![1]!;
    const read = cells.split("\n").flatMap((line) => {
      const [, columns, table] =
        /select (?:unnest\(array\[(?=.*\]\)))?([^\])]+?)(?:\]\))? from raw_(\S+)$/.exec(
          line,
        )!;
      return columns!
        .split(", ")
        .map((c) => `${table}.${c.replaceAll('"', "")}`);
    });
    expect(read.sort()).toEqual(
      FILE_COLUMNS.map((c) => `${c.schema}.${c.table}.${c.column}`).sort(),
    );
  });

  it("#4606: an address held by both platforms is Bubble's and has the kinds of every column", () => {
    const { uses, sources } = fileUses(
      new Map([
        ["directual.project", [{ logo: "//cdn.example/x", cover: "" }]],
        ["bubble.events", [{ place_image: "//cdn.example/x" }]],
        ["directual.all_users", [{ id: "7", avatar: "//cdn.example/y" }]],
      ]),
    );
    expect(uses.get(at("x"))).toEqual(use(["poster", "logo"]));
    expect(uses.get(at("y"))).toEqual(use(["person_photo"], "directual"));
    expect(sources).toEqual([
      {
        target: "users",
        system: "intake-2024",
        entity: "all_users",
        id: "7",
        addresses: [at("y")],
        modifiedAt: null,
      },
    ]);
  });
});

describe("#4606 the manifest", () => {
  it("#4606: an address with its content, or the reason it has none", () => {
    const { entries } = parseManifest(
      `\uFEFF${HEAD}\r\nhttps://cdn.example/a,ok,files/blobs/a.png,5,${sha("a")},image/png\r\n"//cdn.example/b",http-404,,,,\r\nhttps://cdn.example/c,"error: at https://x.example, twice",,,,\r\n`,
      "dir",
    );
    expect(entries).toEqual([
      {
        address: at("a"),
        sha256: sha("a"),
        path: expect.stringMatching(/^dir[\\/]blobs[\\/]a\.png$/),
      },
      { address: at("b"), sha256: null, reason: "http-404" },
      { address: at("c"), sha256: null, reason: "other" },
    ]);
  });

  it.each([
    ["a column is missing", "source_url,status,file,size_bytes\n", /sha256/],
    [
      "an address stands twice",
      `${HEAD}\nhttps://cdn.example/a,http-404,,,,\n//cdn.example/a,http-404,,,,\n`,
      /1 row/,
    ],
    [
      "a downloaded row has no sha256",
      `${HEAD}\nhttps://cdn.example/a,ok,a.png,5,,image/png\n`,
      /1 row/,
    ],
    ["the file is cut", `${HEAD}\n"https://cdn.example/a`, /not a CSV/],
  ])("#4606: refuses when %s", (_, text, message) => {
    expect(() => parseManifest(text, "dir")).toThrow(message);
  });
});

describe("#4606 the arguments", () => {
  it("#4606: the directory is required; the rest is what every import takes", () => {
    const parsed = { files: "/f", rawPrefix: "x_", dryRun: true };
    expect(
      parseFilesArgs(["--", "--files", "/f", "--raw-prefix=x_", "--dry-run"]),
    ).toEqual(parsed);
    expect(
      parseFilesArgs(["--dry-run", "--files=/f", "--raw-prefix", "x_"]),
    ).toEqual(parsed);
    for (const bad of [
      [],
      ["--files"],
      ["--files", "--dry-run"],
      ["--files", "/f", "--files", "/g"],
      ["--files", "/f", "--other"],
    ])
      expect(() => parseFilesArgs(bad)).toThrow(/^usage: old-platform:files/);
  });
});

describe("#4606 the files plan", () => {
  const plan = (input: {
    manifest: Parameters<typeof planContents>[0];
    uses: [string, AddressUse][];
    carried?: [string, OldFile][];
    prepared?: [string, Prepared][];
    byKey?: [string, string][];
  }) => {
    const uses = new Map(input.uses);
    const carried = new Map(input.carried ?? []);
    let n = 0;
    return planFiles({
      manifest: input.manifest,
      uses,
      carried,
      contents: planContents(input.manifest, uses, carried),
      prepared: new Map(input.prepared ?? []),
      byKey: new Map(input.byKey ?? []),
      newId: () => `new-${++n}`,
    });
  };

  it("#4606: one content under two addresses and two kinds is one file of the first kind; every address is traced", () => {
    const p = plan({
      manifest: [ok("a", "a"), ok("b", "a"), ok("c", "a")],
      uses: [
        [at("a"), use(["person_photo"], "directual")],
        [at("b"), use(["expert_photo"])],
      ],
      prepared: [[sha("a"), stored("k1")]],
    });
    expect(p.files).toEqual([
      expect.objectContaining({
        id: "new-1",
        kind: "expert_photo",
        sourceUrl: at("a"),
      }),
    ]);
    expect(
      p.traces.map(({ record: r, targetId }) => [
        r.system,
        r.entity,
        r.id,
        targetId,
      ]),
    ).toEqual([
      ["directual", "files", at("a"), "new-1"],
      ["bubble", "files", at("b"), "new-1"],
      ["bubble", "files", at("c"), "new-1"],
    ]);
  });

  it("#4606: two contents that are one picture once stored are one file, of an earlier run too", () => {
    const manifest = [ok("a", "a"), ok("b", "b")];
    const uses: [string, AddressUse][] = [
      [at("a"), use(["cover"])],
      [at("b"), use(["logo"])],
    ];
    const prepared: [string, Prepared][] = [
      [sha("a"), stored("k1")],
      [sha("b"), stored("k1")],
    ];
    const p = plan({ manifest, uses, prepared });
    expect(p.files.map((f) => [f.kind, f.sourceUrl])).toEqual([
      ["logo", at("a")],
    ]);
    const again = plan({ manifest, uses, prepared, byKey: [["k1", "old"]] });
    expect(again.files).toEqual([]);
    expect(again.traces.map((t) => t.targetId)).toEqual(["old", "old"]);
  });

  it("#4606: a carried address is left alone, a new one of its content is traced to the same file, and a removed file does not come back", () => {
    const p = plan({
      manifest: [ok("a", "a"), ok("a2", "a"), ok("b", "b"), ok("b2", "b")],
      uses: [
        [at("a"), use(["logo"])],
        [at("b"), use(["logo"])],
      ],
      carried: [
        [at("a"), held("f1")],
        [at("b"), { fileId: "f2", held: null }],
      ],
    });
    expect(p.files).toEqual([]);
    expect(p.traces.map((t) => [t.record.id, t.targetId])).toEqual([
      [at("a2"), "f1"],
    ]);
    expect(p.addresses.map((a) => a.outcome)).toEqual([
      "carried",
      "stored",
      "removed",
      "removed",
    ]);
    expect([...p.fileOf.keys()]).toEqual([at("a"), at("a2")]);
  });

  it("#4606: a content no column holds is an attachment; one address in a column gives the content its kind", () => {
    const p = plan({
      manifest: [ok("a", "a"), ok("b", "b"), ok("b2", "b"), ok("c", "c")],
      uses: [
        [at("b2"), use(["logo"], "directual")],
        [at("c"), use(["event_photo"])],
      ],
      prepared: [
        [sha("a"), stored("k1")],
        [sha("b"), stored("k2")],
        [sha("c"), stored("k3")],
      ],
    });
    expect(p.files.map((f) => [f.sourceUrl, f.kind])).toEqual([
      [at("a"), "attachment"],
      [at("b"), "logo"],
      [at("c"), "event_photo"],
    ]);
    expect(p.addresses.map((a) => a.outcome)).toEqual(Array(4).fill("stored"));
    expect(p.traces.map((t) => [t.record.system, t.record.id])).toEqual([
      ["bubble", at("a")],
      ["bubble", at("b")],
      ["directual", at("b2")],
      ["bubble", at("c")],
    ]);
  });

  it("#4606: an attachment that is a known picture once stored keeps the known kind", () => {
    const p = plan({
      manifest: [ok("a", "a"), ok("b", "b")],
      uses: [[at("b"), use(["event_photo"])]],
      prepared: [
        [sha("a"), stored("k1")],
        [sha("b"), stored("k1")],
      ],
    });
    expect(p.files.map((f) => f.kind)).toEqual(["event_photo"]);
  });

  it("#4606: a file says whether a page can show it, one of an earlier run too", () => {
    const p = plan({
      manifest: ["a", "b", "c", "d", "e"].map((n) => ok(n, n)),
      uses: [],
      carried: [
        [at("d"), held("f-d")],
        [at("e"), held("f-e", "image/heic")],
      ],
      prepared: [
        [sha("a"), stored("k1")],
        [sha("b"), stored("k2", "image/heic")],
        [sha("c"), stored("k3", "application/pdf")],
      ],
    });
    expect(
      ["a", "b", "c", "d", "e"].map((n) => p.fileOf.get(at(n))?.picture),
    ).toEqual([true, false, false, true, false]);
  });

  it("#4606: what is not stored is said by reason, an address the manifest does not know included", () => {
    const p = plan({
      manifest: [
        ok("a", "a"),
        ok("b", "b"),
        { address: at("c"), sha256: null, reason: "http-404" },
      ],
      uses: [
        [at("b"), use(["logo"])],
        [at("d"), use(["poster"])],
      ],
      prepared: [
        [sha("a"), "unsupported-type"],
        [sha("b"), "image-broken"],
      ],
    });
    expect(p.files).toEqual([]);
    expect(p.addresses).toEqual([
      { address: at("a"), outcome: "undecodable" },
      { address: at("b"), outcome: "undecodable" },
      { address: at("c"), outcome: "missing", reason: "http-404" },
      { address: at("d"), outcome: "notInManifest" },
    ]);
  });
});

describe("#4606 the links plan", () => {
  const row = (id: string, name: string, over: Partial<LinkSource> = {}) => ({
    target: "users" as const,
    system: "bubble" as const,
    entity: "users",
    id,
    addresses: [at(name)],
    modifiedAt: new Date("2026-01-01T00:00:00Z"),
    ...over,
  });
  const links = (
    sources: LinkSource[],
    state: Partial<OwnerState> & Pick<OwnerState, "ownerOf">,
  ) => {
    const users: OwnerState = {
      owners: new Map(
        ["p1", "p2"].map((id) => [
          id,
          { id, open: true, linked: false, published: id === "p1" },
        ]),
      ),
      linkedBefore: new Set(),
      ...state,
    };
    return planLinks(
      sources,
      { users, experts: users, organisations: users, projects: users },
      new Map([
        [at("a"), { fileId: "f-a", picture: true }],
        [at("b"), { fileId: "f-b", picture: true }],
        [at("heic"), { fileId: "f-heic", picture: false }],
      ]),
    );
  };

  it("#4606: the newer photo of a person wins; one that has no file is an empty value", () => {
    const older = row("1", "a");
    const newer = row("2", "b", {
      system: "directual",
      entity: "webuser",
      modifiedAt: new Date("2026-02-01T00:00:00Z"),
    });
    const ownerOf = new Map([older, newer].map((r) => [sourceRowKey(r), "p1"]));
    expect(links([older, newer], { ownerOf }).links).toEqual([
      {
        target: "users",
        ownerId: "p1",
        published: true,
        fileId: "f-b",
      },
    ]);
    const lost = { ...newer, addresses: [at("lost")] };
    expect(links([older, lost], { ownerOf }).links[0]!.fileId).toBe("f-a");
    expect(links([lost], { ownerOf })).toEqual({
      links: [],
      outcomes: [{ target: "users", outcome: "noFile" }],
    });
  });

  it("#5331: of two old partners of one company the logo of the title that stays wins, whatever the dates; another's fills its absence; outside the list the newer wins", () => {
    const logos = (own: string, other: string, ownLogo: string) => {
      const { sources } = fileUses(
        new Map([
          [
            "bubble.partners",
            [
              [own, ownLogo, "Apr 2, 2023 1:00 am"],
              [other, "//cdn.example/b", "May 1, 2024 1:00 am"],
            ].map(([title, logo, modified], i) => ({
              "unique id": `${1679993220000 + i}x1`,
              title: title!,
              logo: logo!,
              "Creation Date": "Mar 28, 2023 3:47 pm",
              "Modified Date": modified!,
            })),
          ],
        ]),
      );
      const ownerOf = new Map(sources.map((r) => [sourceRowKey(r), "p1"]));
      return links(sources, { ownerOf }).links.map((l) => l.fileId);
    };
    const own = "//cdn.example/a";
    expect(logos("Stryker", "Stryker_материалы", own)).toEqual(["f-a"]);
    expect(logos("Stryker", "Stryker_материалы", "")).toEqual(["f-b"]);
    expect(logos("Stryker", "Stryker_материалы", "//cdn.example/heic")).toEqual(
      ["f-b"],
    );
    expect(logos("Ромашка", "РОМАШКА", own)).toEqual(["f-b"]);
  });

  it("#4606: a file no page can show fills no link: the older picture wins, and alone it is counted", () => {
    const older = row("1", "a");
    const heic = row("2", "heic", {
      modifiedAt: new Date("2026-02-01T00:00:00Z"),
    });
    const ownerOf = new Map([older, heic].map((r) => [sourceRowKey(r), "p1"]));
    expect(links([older, heic], { ownerOf }).links[0]!.fileId).toBe("f-a");
    expect(links([heic], { ownerOf })).toEqual({
      links: [],
      outcomes: [{ target: "users", outcome: "notAPicture" }],
    });
    const both = { ...heic, addresses: [at("heic"), at("b")] };
    expect(links([both], { ownerOf }).links[0]!.fileId).toBe("f-b");
  });

  it.each([
    ["alreadyLinked", { open: true, linked: true }, []],
    ["linkCleared", { open: true, linked: false }, ["p1"]],
    ["ownerClosed", { open: false, linked: false }, []],
  ])("#4606: no link when %s", (outcome, owner, before) => {
    const source = row("1", "a");
    expect(
      links([source], {
        ownerOf: new Map([[sourceRowKey(source), "p1"]]),
        owners: new Map([["p1", { id: "p1", published: false, ...owner }]]),
        linkedBefore: new Set(before),
      }),
    ).toEqual({ links: [], outcomes: [{ target: "users", outcome }] });
  });
});

describe("#4606 the stored form", () => {
  const normalizer = new StillImageNormalizer();
  const picture = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#369" } });
  const image = async (body: Buffer) => {
    const f = await storedForm(normalizer, body);
    if (typeof f === "string") throw new Error(f);
    const { width, height, format } = await sharp(f.body).metadata();
    return { ...f, width, height, format };
  };

  it("#4606: an image is stored as an upload is; the key and the row describe the stored bytes", async () => {
    const f = await image(await picture(40, 20).png().toBuffer());
    expect(f).toMatchObject({ width: 40, height: 20, format: "webp" });
    expect(f.mimeType).toBe("image/webp");
    expect(f.sizeBytes).toBe(f.body.length);
    expect(f.storageKey).toBe(`old-platform/${f.checksum}.webp`);
  });

  it("#4606: an image over the limits of an upload is scaled down to fit", async () => {
    expect(
      await image(await picture(6400, 3200).jpeg().toBuffer()),
    ).toMatchObject({ width: 6000, height: 3000 });
    const { width, height } = await image(
      await picture(5600, 5600).png().toBuffer(),
    );
    expect(width * height).toBeLessThanOrEqual(25_000_000);
    expect(width).toBeGreaterThan(4900);
  }, 60_000);

  it("#4606: a JPEG with a further frame behind it is one still image", async () => {
    const frame = await picture(40, 20).jpeg().toBuffer();
    expect(await image(Buffer.concat([frame, frame]))).toMatchObject({
      width: 40,
      height: 20,
    });
  });

  it("#4606: a drawing becomes a picture; a PDF goes in as it is", async () => {
    const svg = Buffer.from(
      `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>`,
    );
    expect(await image(svg)).toMatchObject({ width: 1024, height: 512 });
    const pdf = Buffer.from("%PDF-1.7 text");
    expect(await storedForm(normalizer, pdf)).toMatchObject({
      body: pdf,
      mimeType: "application/pdf",
      storageKey: expect.stringMatching(/^old-platform\/[0-9a-f]{64}\.pdf$/),
    });
  });

  /** The first box of an ISO base media file, and bytes behind it that name a brand no reader may see. */
  const isoMedia = (major: string, compatible: string[], behind = "") => {
    const brands = Buffer.from(`ftyp${major}\0\0\0\0${compatible.join("")}`);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(4 + brands.length);
    return Buffer.concat([size, brands, Buffer.from(behind)]);
  };

  const withSize = (size: number, body: Buffer) => {
    body.writeUInt32BE(size);
    return body;
  };

  it.each([
    ["an iPhone photo", isoMedia("heic", ["mif1", "MiHE", "heic"])],
    ["a ten-bit one", isoMedia("heix", ["mif1", "heix"])],
    ["one under the general brand", isoMedia("mif1", ["heic"])],
  ])("#4606: HEIC goes in as it is: %s", async (_, body) => {
    expect(typeOfBytes(body)).toBe("heic");
    const f = await storedForm(normalizer, body);
    expect(f).toMatchObject({
      mimeType: "image/heic",
      sizeBytes: body.length,
      storageKey: `old-platform/${sha256(body)}.heic`,
      checksum: sha256(body),
    });
    expect((f as { body: Buffer }).body.equals(body)).toBe(true);
  });

  it("#4606: what cannot be stored comes back as a reason", async () => {
    for (const other of [
      isoMedia("isom", ["mp42"], "heic"),
      isoMedia("avif", ["mif1", "miaf"]),
      isoMedia("mif1", ["avif", "miaf"]),
      isoMedia("mif1", ["miaf"]),
      withSize(0, isoMedia("mif1", ["avif", "heic"])),
      withSize(2 ** 31, isoMedia("heic", ["heic"])),
      Buffer.from("not a picture"),
      Buffer.alloc(0),
    ]) {
      expect(typeOfBytes(other)).toBeNull();
      expect(await storedForm(normalizer, other)).toBe("unsupported-type");
    }
    const cut = (await picture(400, 400).png().toBuffer()).subarray(0, 60);
    expect(await storedForm(normalizer, cut)).toBe("image-broken");
  });
});

describe("#4606 the report", () => {
  const links = { links: [], outcomes: [] };
  const report = (contents: number) => {
    const manifest = [ok("a", "a"), ok("b", "b"), ok("c", "c")];
    const uses = new Map([[at("b"), use(["event_photo"])]]);
    const carried = new Map<string, OldFile>();
    return filesReport({
      dryRun: true,
      expected: {
        addresses: 3,
        contents,
        links: { users: 0, experts: 0, organisations: 0, projects: 0 },
      },
      plan: planFiles({
        manifest,
        uses,
        carried,
        contents: planContents(manifest, uses, carried),
        prepared: new Map<string, Prepared>([
          [sha("a"), stored("k1")],
          [sha("b"), stored("k2")],
          [sha("c"), "unsupported-type"],
        ]),
        byKey: new Map(),
        newId: () => "new",
      }),
      links,
      objects: { uploaded: 0, present: 0 },
      writes: { files: 2, crosswalk: 2, links: 0 },
    });
  };

  it("#4606: every content is counted under a kind, an unknown type too, and nothing is left out", () => {
    const { addresses, contents, kinds } = report(3);
    expect(addresses).toEqual({
      expected: 3,
      stored: 2,
      carried: 0,
      removed: 0,
      missing: {},
      notInManifest: 0,
      undecodable: 1,
    });
    expect(contents).toEqual({
      expected: 3,
      stored: 2,
      carried: 0,
      removed: 0,
      undecodable: { "unsupported-type": 1, animated: 0, "image-broken": 0 },
    });
    expect(kinds.event_photo.stored).toBe(1);
    expect(kinds.attachment).toMatchObject({ stored: 1, undecodable: 1 });
    expect(
      Object.values(kinds)
        .flatMap((k) => Object.values(k))
        .reduce((a, b) => a + b),
    ).toBe(contents.expected);
  });

  it("#4606: a sum that does not close fails the run", () => {
    expect(() => report(4)).toThrow("do not add up: contents");
  });
});
