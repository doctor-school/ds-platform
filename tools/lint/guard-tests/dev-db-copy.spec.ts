import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assertCopyName, copyTarget, recipeScript } from "../../dev/run.mjs";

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

  it("rollback on a recipe without copies is an error, not a silent success", () => {
    const r = cli(["rollback", "pre-mig-auto"], "", STAND);
    expect(r.status).toBe(1);
  });
});
