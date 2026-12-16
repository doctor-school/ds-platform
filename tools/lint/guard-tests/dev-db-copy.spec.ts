import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertCopyDescription,
  assertCopyName,
  copyTarget,
  recipeScript,
} from "../../dev/run.mjs";

/**
 * Unit cover for `dev:snapshot` / `dev:rollback` in `tools/dev/run.mjs` (#4863):
 * which database is copied, what is refused before the box is contacted. The
 * copy and the restore themselves need a real Postgres and are verified there.
 */
const STAND = "postgres://ds:secret@stand.test:5442/ds_dev";

describe("copyTarget()", () => {
  it("names the one database DATABASE_URL points at", () => {
    expect(
      copyTarget("postgres://ds:secret@stand.test:5442/ds_dev_4863", STAND),
    ).toBe("ds_dev_4863");
    expect(copyTarget(STAND, STAND)).toBe("ds_dev");
  });

  it.each([undefined, "", "  "])(
    "refuses an unset DATABASE_URL (%j)",
    (url) => {
      expect(() => copyTarget(url, STAND)).toThrow(/DATABASE_URL is not set/);
    },
  );

  it("refuses a server other than the stand, without printing the password", () => {
    const other = "postgres://ds:secret@localhost:5432/ds_dev";
    expect(() => copyTarget(other, STAND)).toThrow(/localhost:5432/);
    expect(() => copyTarget(other, STAND)).not.toThrow(/secret/);
    expect(() => copyTarget("ds:secret", STAND)).not.toThrow(/secret/);
    expect(() => copyTarget(STAND, "")).toThrow(/\.env\.local/);
  });

  it.each(["", "postgres", "template1", "a%20b", "a/b", 'x"y', "Ds_Dev"])(
    "refuses the database name %j",
    (db) => {
      expect(() =>
        copyTarget(`postgres://ds:secret@stand.test:5442/${db}`, STAND),
      ).toThrow();
    },
  );
});

describe("assertCopyName()", () => {
  it("accepts a description and a full copy name", () => {
    expect(() => assertCopyName("pre-mig-auto")).not.toThrow();
    expect(() =>
      assertCopyName("pre-mig-auto-20261216T131500123Z"),
    ).not.toThrow();
  });

  it.each(["../x", "a/b", "a b", "-rf", ".hidden", "a;b", "a".repeat(101)])(
    "refuses %j",
    (name) => {
      expect(() => assertCopyName(name)).toThrow();
    },
  );
});

describe("assertCopyDescription()", () => {
  const stamp = "-20261216T130551919Z"; // what snapshot.sh appends

  it("accepts only descriptions whose printed copy name can be restored", () => {
    const longest = "a".repeat(80);
    expect(() => assertCopyDescription(longest)).not.toThrow();
    expect(() => assertCopyName(longest + stamp)).not.toThrow();
    expect(() => assertCopyDescription("a".repeat(81))).toThrow(/80/);
    expect(() => assertCopyDescription("a b")).toThrow();
  });
});

describe("retention (stale_files in common.sh)", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "dev-db-retention-"));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const DAY = 24 * 60 * 60;
  const stale = (name: string, files: Record<string, number>, keep: number) => {
    const dir = join(root, name);
    mkdirSync(dir);
    const now = Date.now() / 1000;
    for (const [file, ageDays] of Object.entries(files)) {
      writeFileSync(join(dir, file), "");
      utimesSync(join(dir, file), now - ageDays * DAY, now - ageDays * DAY);
    }
    const common = resolve(
      __dirname,
      "../../dev/recipes/truenas-hybrid/common.sh",
    );
    const r = spawnSync(
      "bash",
      ["-c", `. "${common.replaceAll("\\", "/")}"; stale_files . ${keep}`],
      { encoding: "utf8", cwd: dir },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    return r.stdout.split("\n").filter(Boolean).sort();
  };
  const auto = (n: number) =>
    `pre-mig-auto-202612${String(n).padStart(2, "0")}T130551919Z.dump`;

  it("automatic copies do not push out a copy made by hand, nor the reverse", () => {
    expect(
      stale(
        "both",
        {
          "pre-mig-risky-20261201T130551919Z.dump": 9,
          "pre-mig-auto-by-hand-20261201T130551919Z.dump": 10,
          "older-20261201T130551919Z.dump": 11,
          [auto(4)]: 1,
          [auto(3)]: 2,
          [auto(2)]: 3,
          [auto(1)]: 4,
        },
        2,
      ),
    ).toEqual([
      "./older-20261201T130551919Z.dump",
      `./${auto(1)}`,
      `./${auto(2)}`,
    ]);
  });

  it("names unfinished files older than a day, never a running copy's", () => {
    expect(
      stale(
        "partial",
        { ".partial-old": 2, ".partial-now": 0, [auto(1)]: 5 },
        2,
      ),
    ).toEqual(["./.partial-old"]);
  });
});

describe("recipeScript()", () => {
  it.each(["snapshot.sh", "rollback.sh"])(
    "%s is sent together with the shared settings",
    (name) => {
      const script = recipeScript(name);
      expect(script).toContain("COPY_DIR=");
      expect(script).not.toContain("\r");
      expect(script).not.toMatch(/\bzfs\b/);
    },
  );
});

describe("command line", () => {
  let dir = "";
  const env = (sshHost: string) => {
    const file = join(dir, `env-${sshHost || "local"}`);
    writeFileSync(file, `DEV_SSH_HOST=${sshHost}\nDATABASE_URL=${STAND}\n`);
    return file;
  };
  const cli = (args: string[], sshHost: string, databaseUrl?: string) => {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      DS_PLATFORM_ENV_FILE: env(sshHost),
      DATABASE_URL: databaseUrl,
    };
    if (databaseUrl === undefined) delete childEnv.DATABASE_URL;
    return spawnSync(
      process.execPath,
      [resolve(__dirname, "../../dev/run.mjs"), ...args],
      { encoding: "utf8", env: childEnv },
    );
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "dev-db-copy-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each([["snapshot"], ["rollback"]])(
    "%s without DATABASE_URL exits 1 before contacting the box",
    (verb) => {
      const r = cli([verb, "pre-mig-auto"], "unreachable.invalid");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("DATABASE_URL is not set");
      expect(r.stderr).not.toContain("ssh");
    },
  );

  it("a host-only recipe, which copies nothing, does not refuse another server", () => {
    const other = "postgres://ds:secret@127.0.0.1:5442/ds_dev";
    const r = cli(["snapshot", "pre-mig-auto"], "", other);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("makes no database copies");
    expect(cli(["snapshot", "pre-mig-auto"], "").status).toBe(1);
  });

  it("rollback on a recipe without copies is an error, not a silent success", () => {
    const r = cli(["rollback", "pre-mig-auto"], "", STAND);
    expect(r.status).toBe(1);
  });
});
