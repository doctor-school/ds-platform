import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CLOUD_ENV_MARKER,
  assertCloudEnv,
  renderCloudEnv,
  setEnvValues,
  startAptRelay,
} from "../../dev/cloud.mjs";
import { parseEnv } from "../../dev/run.mjs";

/**
 * Unit cover for `tools/dev/cloud.mjs` (#5044): the env file it generates and
 * the refusal of one that is not its own or names another stand (#5070). The
 * stand itself is proven live.
 */
const REPO_ROOT = resolve(__dirname, "..", "..", "..");
const template = readFileSync(
  join(REPO_ROOT, "infra/dev-stand/.env.example"),
  "utf8",
);
const paths = { override: "/repo/cloud/compose.yml", home: "/state" };
const render = () => renderCloudEnv(template, paths);

describe("renderCloudEnv()", () => {
  it("leaves no template placeholder in any value", () => {
    for (const [key, value] of Object.entries(parseEnv(render()))) {
      expect(value, key).not.toMatch(/CHANGE_ME|<hex>/);
      expect(value, key).not.toMatch(/(^|[/@])HOST(:|$)/);
    }
  });

  it("refuses a template placeholder it does not know", () => {
    expect(() =>
      renderCloudEnv(`${template}\nNEW_SERVICE_KEY=CHANGE_ME\n`, paths),
    ).toThrow(/NEW_SERVICE_KEY/);
  });

  it("draws fresh secrets on every call and shares each between its readers", () => {
    const a = parseEnv(render());
    const b = parseEnv(render());
    for (const key of [
      "POSTGRES_PASSWORD",
      "MINIO_ROOT_PASSWORD",
      "IDP_SECRET_KEY",
      "AUDIT_IDENTIFIER_PEPPER",
      "SIGN_IN_RECORD_KEY",
      "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
    ])
      expect(a[key], key).not.toBe(b[key]);
    expect(new URL(a.DATABASE_URL).password).toBe(a.POSTGRES_PASSWORD);
    expect(a.S3_SECRET_KEY).toBe(a.MINIO_ROOT_PASSWORD);
    expect(a.UNLEASH_API_TOKEN).toBe(a.UNLEASH_INIT_CLIENT_API_TOKEN);
  });

  it("meets the format each service checks at boot", () => {
    const env = parseEnv(render());
    expect(env.IDP_SECRET_KEY).toHaveLength(32);
    expect(Buffer.from(env.SIGN_IN_RECORD_KEY, "base64")).toHaveLength(32);
    expect(env.IDP_LOGIN_SESSION_COOKIE_SECRET.length).toBeGreaterThan(31);
    expect(env.IDP_BOOTSTRAP_ADMIN_PASSWORD).toMatch(
      /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/,
    );
  });

  it("drives the local daemon, with delivery kept in the sinks", () => {
    const env = parseEnv(render());
    expect(env.DEV_SSH_HOST).toBe("");
    expect(env.DEV_COMPOSE_OVERRIDE).toBe(paths.override);
    expect(env.EMAIL_DELIVERY_MODE).toBe("mailpit");
    expect(env.SMS_DELIVERY_MODE).toBe("sink");
  });
});

describe("assertCloudEnv()", () => {
  const check = (text: string, shell = {}) =>
    assertCloudEnv(text, "/state/.env.local", { template, shell });
  const withValues = (values: Record<string, string>) =>
    setEnvValues(render(), values);

  it("accepts a file this command generated", () => {
    expect(render().startsWith(CLOUD_ENV_MARKER)).toBe(true);
    expect(() => check(render())).not.toThrow();
  });

  it("refuses a developer's own file", () => {
    expect(() => check("DEV_SSH_HOST=box\n")).toThrow(/was not generated/);
  });

  it.each([
    ["DEV_SSH_HOST", "box"],
    ["DEV_SSH_HOST", "localhost"],
    ["DOCKER_HOST", "ssh://box"],
    ["DATABASE_URL", "postgres://ds:pw@box:5432/ds_dev"],
    ["DATABASE_URL", '"postgres://ds:pw@box:5432/ds_dev"'],
    ["DATABASE_URL", "postgres://ds:pw@localhost,box:5432/ds_dev"],
    ["IDP_ISSUER", "http://box:9080"],
    ["IDP_EXTERNAL_DOMAIN", "box"],
    ["S3_ENDPOINT", "http://localhost.example.test:9000"],
    ["MAILER_SMTP_HOST", "box:1025"],
  ])("refuses a generated file with %s=%s, by name only", (name, value) => {
    let message = "";
    try {
      check(withValues({ [name]: value }));
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/another machine/);
    expect(message).toContain(name);
    expect(message).not.toContain("pw");
  });

  it("refuses a host the shell supplies for a name the file leaves empty", () => {
    expect(() => check(render(), { DOCKER_HOST: "tcp://box:2375" })).toThrow(
      /DOCKER_HOST/,
    );
    const noDatabase = render().replace(/^DATABASE_URL=.*\n/m, "");
    expect(() =>
      check(noDatabase, { DATABASE_URL: "postgres://ds:pw@box/ds_dev" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("lets a local socket and a value the file overrides pass", () => {
    expect(() =>
      check(render(), {
        DOCKER_HOST: "unix:///var/run/docker.sock",
        DATABASE_URL: "postgres://ds:pw@box/ds_dev",
      }),
    ).not.toThrow();
  });
});

describe("dev:cloud start", () => {
  it.each([
    ["a foreign env file", () => "DEV_SSH_HOST=box\n", /was not generated/],
    [
      "a generated env file that names a remote stand",
      () => setEnvValues(render(), { DEV_SSH_HOST: "box" }),
      /another machine.*DEV_SSH_HOST/,
    ],
  ])("refuses %s before it touches Docker", (_case, text, message) => {
    const dir = mkdtempSync(join(tmpdir(), "dev-cloud-"));
    try {
      const file = join(dir, ".env.local");
      writeFileSync(file, text());
      // Stand-ins ahead of the real commands: each leaves a file when called.
      for (const name of ["docker", "dockerd", "ssh"])
        writeFileSync(
          join(dir, name),
          `#!/bin/sh\n: > "${join(dir, `${name}.called`)}"\nexit 1\n`,
          { mode: 0o755 },
        );
      const before = readdirSync(dir).sort();
      const r = spawnSync(
        process.execPath,
        [join(REPO_ROOT, "tools/dev/cloud.mjs"), "start"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}${delimiter}${process.env.PATH}`,
            DS_PLATFORM_ENV_FILE: file,
          },
        },
      );
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(message);
      expect(readdirSync(dir).sort()).toEqual(before);
      expect(readFileSync(file, "utf8")).toContain("DEV_SSH_HOST=box");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("setEnvValues()", () => {
  it("replaces a value in place, appends a new one, keeps every other line", () => {
    expect(setEnvValues("# c\nA=1\nB=\n", { B: "2", C: "3" })).toBe(
      "# c\nA=1\nB=2\nC=3\n",
    );
  });

  it("writes a value holding `$&` literally", () => {
    expect(setEnvValues("A=1\n", { A: "x$&y" })).toBe("A=x$&y\n");
  });
});

describe("startAptRelay()", () => {
  it("serves only the apt hosts of the images it builds", async () => {
    const relay = await startAptRelay({});
    try {
      const ask = (path: string) =>
        new Promise((done, fail) => {
          request(relay.url, { path }, (res) => done(res.statusCode))
            .on("error", fail)
            .end();
        });
      expect(await ask("http://example.test/")).toBe(403);
      expect(await ask("/")).toBe(403);
    } finally {
      relay.close();
    }
  });
});
