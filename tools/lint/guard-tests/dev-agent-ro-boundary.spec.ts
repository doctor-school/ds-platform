import { describe, expect, it } from "vitest";

import {
  agentRoBoundarySql,
  standPgHba,
  standPgHbaScript,
} from "../../dev/run.mjs";

/**
 * Release-pipeline spec A1 «Activation order, enforced by the box» (#4400):
 * `pnpm dev:up` applies the data box's boundary SQL as an activated box does.
 * The SQL itself runs against real clusters in tools/deploy/ds-deploy-entrypoint.test.mjs
 * (fixture cluster) and on the live stand; this pins the activation word.
 */
describe("dev:up agentRoBoundarySql()", () => {
  it("sets agent_ro LOGIN on the stand and revokes PUBLIC CONNECT on zitadel", () => {
    const sql = agentRoBoundarySql("LOGIN");
    expect(sql).toContain("ALTER ROLE agent_ro LOGIN;");
    expect(sql).toContain("REVOKE CONNECT ON DATABASE zitadel FROM PUBLIC;");
    expect(sql).not.toContain("@LOGIN@");
  });

  it("refuses any word but LOGIN / NOLOGIN", () => {
    expect(() => agentRoBoundarySql("SUPERUSER")).toThrow(/LOGIN or NOLOGIN/);
  });
});

describe("dev:up standPgHba()", () => {
  const lines = standPgHba()
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim().split(/\s+/))
    .filter((f) => f[0]);

  it("keeps the data box's lines, agent_ro's local database set to ds_dev and the branch DBs", () => {
    const local = lines.filter(
      (f) => f[0] === "local" && f[2] === "agent_ro" && f[1] !== "replication",
    );
    expect(local).toHaveLength(1);
    const re = new RegExp(local[0][1].slice(1));
    for (const db of ["ds_dev", "ds_dev_4400", "ds_dev_issue_2027"])
      expect(re.test(db), db).toBe(false);
    for (const db of ["zitadel", "postgres", "ds_golden", "ds_prod", "xds_dev"])
      expect(re.test(db), db).toBe(true);
    expect(lines.map((f) => f.join(" "))).toContain(
      "host all agent_ro all reject",
    );
  });

  it("refuses a pg_hba.conf without the data box's agent_ro database line", () => {
    expect(() => standPgHba("local all all trust\n")).toThrow(/exactly once/);
  });

  it("the install script carries the file and checks it before the reload", () => {
    const hba = standPgHba();
    const script = standPgHbaScript(hba);
    const b64 = /printf %s '([^']+)'/.exec(script)?.[1] ?? "";
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe(hba);
    expect(script.indexOf("pg_hba_file_rules")).toBeLessThan(
      script.indexOf("pg_reload_conf"),
    );
  });
});
