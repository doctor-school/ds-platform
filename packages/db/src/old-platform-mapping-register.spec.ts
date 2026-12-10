// The old-platform mapping register check (Issue #4449,
// tools/old-platform/mapping/README.md). It lives in this package because the
// check resolves every `map` target against this package's Drizzle schema, and the
// no-DB `unit` CI job runs it on every code PR — the last case runs the check on
// the committed register, so an unlisted or stale column fails CI.
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const CHECK = join(ROOT, "tools/old-platform/mapping/check.mjs");
const INVENTORY = join(ROOT, "tools/old-platform/mapping/inventory.mjs");

const INVENTORY_HEADER = "raw_table,ordinal,raw_column,header,rows,non_empty";
const REGISTER_HEADER = "raw_column,decision,target,rule,reason";

// Synthetic: two tables, one with a header holding a comma, a quote and Cyrillic.
const FIXTURE_INVENTORY = [
  INVENTORY_HEADER,
  "raw_bubble.user,1,email,email,3,2",
  'raw_bubble.user,2,"Имя, ""полное""","Имя, ""полное""",3,3',
  "raw_supabase.views_logs,1,id,bigint,5,5",
].join("\n");

const DECIDED_USER = [
  REGISTER_HEADER,
  "email,map,users.email,lower(trim()),",
  '"Имя, ""полное""",park,,,the profile name lands with the profile import',
].join("\n");
const UNDECIDED_LOGS = [REGISTER_HEADER, "id,undecided,,,"].join("\n");

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function fixture(
  register: Record<string, string>,
  inventory = FIXTURE_INVENTORY,
) {
  const dir = mkdtempSync(join(tmpdir(), "mapping-register-"));
  dirs.push(dir);
  writeFileSync(join(dir, "inventory.csv"), `${inventory}\n`);
  mkdirSync(join(dir, "register"));
  for (const [name, text] of Object.entries(register))
    writeFileSync(join(dir, "register", name), `${text}\n`);
  return dir;
}

function run(script: string, args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    cwd: ROOT,
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

function check(dir: string, ...extra: string[]) {
  return run(CHECK, [
    "--inventory",
    join(dir, "inventory.csv"),
    "--register",
    join(dir, "register"),
    ...extra,
  ]);
}

const VALID = {
  "raw_bubble.user.csv": DECIDED_USER,
  "raw_supabase.views_logs.csv": UNDECIDED_LOGS,
};

// Each case spawns the check, which loads the Drizzle schema through tsx (~1–3 s).
describe("old-platform mapping register check", { timeout: 30_000 }, () => {
  it("passes a complete register non-strict and prints the undecided count per schema", () => {
    const r = check(fixture(VALID));
    expect(r.out).toContain('"schema":"raw_supabase"');
    expect(r.out).toContain('"undecided":1');
    expect(r.code).toBe(0);
  });

  it("--strict fails on an undecided column", () => {
    const r = check(fixture(VALID), "--strict");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/undecided/);
  });

  it("--strict passes once every column is decided", () => {
    const r = check(
      fixture({
        ...VALID,
        "raw_supabase.views_logs.csv": [
          REGISTER_HEADER,
          "id,model-change,presence_beats.old_view_id,cast bigint,a watched view keeps its old id",
        ].join("\n"),
      }),
      "--strict",
    );
    expect(r.out).not.toMatch(/error/);
    expect(r.code).toBe(0);
  });

  it("fails on an inventory column missing from the register (unlisted)", () => {
    const r = check(
      fixture({
        ...VALID,
        "raw_bubble.user.csv": [
          REGISTER_HEADER,
          "email,map,users.email,,",
        ].join("\n"),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/raw_bubble\.user.*unlisted/);
  });

  it("fails on an inventory table with no register file", () => {
    const r = check(fixture({ "raw_bubble.user.csv": DECIDED_USER }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/raw_supabase\.views_logs.*no register file/);
  });

  it("fails on a register row the inventory no longer has (stale)", () => {
    const r = check(
      fixture({
        ...VALID,
        "raw_supabase.views_logs.csv": `${UNDECIDED_LOGS}\ngone,undecided,,,`,
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/gone.*stale/);
  });

  it("fails on a register file of a table the inventory does not have", () => {
    const r = check(
      fixture({ ...VALID, "raw_bubble.gone.csv": UNDECIDED_LOGS }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/raw_bubble\.gone.*stale/);
  });

  it.each(["drop-technical", "skip", ""])(
    "fails on the invalid decision %j",
    (decision) => {
      const r = check(
        fixture({
          ...VALID,
          "raw_supabase.views_logs.csv": [
            REGISTER_HEADER,
            `id,${decision},,,why`,
          ].join("\n"),
        }),
      );
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/invalid decision/);
    },
  );

  it("fails on a map target that is not a column of the Drizzle schema", () => {
    const r = check(
      fixture({
        ...VALID,
        "raw_supabase.views_logs.csv": [
          REGISTER_HEADER,
          "id,map,users.no_such_column,,",
        ].join("\n"),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /users\.no_such_column.*not a column of the Drizzle schema/,
    );
  });

  it.each(["model-change,presence_beats.old_view_id", "park,"])(
    "fails on %s without a reason",
    (decisionAndTarget) => {
      const r = check(
        fixture({
          ...VALID,
          "raw_supabase.views_logs.csv": [
            REGISTER_HEADER,
            `id,${decisionAndTarget},,`,
          ].join("\n"),
        }),
      );
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/needs a reason/);
    },
  );

  it("fails on a model-change without a table.column target and a park with one", () => {
    expect(
      check(
        fixture({
          ...VALID,
          "raw_supabase.views_logs.csv": [
            REGISTER_HEADER,
            "id,model-change,,,why",
          ].join("\n"),
        }),
      ).out,
    ).toMatch(/needs a target table\.column/);
    expect(
      check(
        fixture({
          ...VALID,
          "raw_supabase.views_logs.csv": [
            REGISTER_HEADER,
            "id,park,users.email,,why",
          ].join("\n"),
        }),
      ).out,
    ).toMatch(/park.*no target/);
  });

  it("fails on a column listed twice", () => {
    const r = check(
      fixture({
        ...VALID,
        "raw_supabase.views_logs.csv": `${UNDECIDED_LOGS}\nid,undecided,,,`,
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/listed twice/);
  });

  it("the inventory seed writes a missing table file all undecided and never overwrites a decided row", () => {
    const dir = fixture({
      "raw_bubble.user.csv": [REGISTER_HEADER, "email,map,users.email,,"].join(
        "\n",
      ),
    });
    const seed = run(INVENTORY, [
      "seed",
      "--inventory",
      join(dir, "inventory.csv"),
      "--register",
      join(dir, "register"),
    ]);
    expect(seed.code).toBe(0);
    const after = check(dir);
    expect(after.out).not.toMatch(/error/);
    expect(after.code).toBe(0);
    expect(
      readFileSync(join(dir, "register", "raw_bubble.user.csv"), "utf8"),
    ).toBe(
      [
        REGISTER_HEADER,
        "email,map,users.email,,",
        '"Имя, ""полное""",undecided,,,',
        "",
      ].join("\n"),
    );
    expect(
      readFileSync(
        join(dir, "register", "raw_supabase.views_logs.csv"),
        "utf8",
      ),
    ).toBe(`${UNDECIDED_LOGS}\n`);
  });

  it("the committed register matches the committed inventory (non-strict)", () => {
    const r = run(CHECK, []);
    expect(r.out).not.toMatch(/error/);
    expect(r.code).toBe(0);
  });
});
