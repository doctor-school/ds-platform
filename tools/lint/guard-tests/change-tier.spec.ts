import { afterAll, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";

import {
  API_COPY_ALLOWLIST,
  classifyChangeTier,
  isEnvironmentSensitivePath,
  E2E_PATH_LOADED_MODULES,
  E2E_RUN_SELECTION_MODULES,
  isNonRuntimePath,
  isTestPath,
  normalizeTierFiles,
  isStorefrontVisiblePath,
  parseDeclaredTier,
  requiresStageCheck,
  resolveTier,
  type ChangeTierFile,
} from "../lib/change-tier";
import { runGuard } from "./run-guard";

const mod = (path: string, additions = 2, deletions = 2): ChangeTierFile => ({
  path,
  status: "modified",
  additions,
  deletions,
});
const copy = mod("apps/doctor/messages/ru.json");
const SHIP = "Change-tier: ship — date substitution in the promo copy";

describe("change-tier classifier (#2584)", () => {
  it("an Ask path forces minimum ask", () => {
    for (const path of [
      "packages/db/src/schema/users.ts",
      "apps/api/src/auth/auth.service.ts",
      "tools/lint/foo.ts",
      ".github/workflows/ci.yml",
      "apps/doctor/package.json",
      "apps/doctor/next.config.ts",
      "apps/doctor/middleware.ts",
      "apps/api/drizzle/0048_event_kinds.sql",
      "AGENTS.md",
    ])
      expect(classifyChangeTier([copy, mod(path)]).minimum, path).toBe("ask");
  });

  it("a renamed file's old path is checked too", () => {
    expect(
      classifyChangeTier([
        {
          ...mod("apps/doctor/lib/x.ts"),
          status: "renamed",
          previousPath: "packages/schemas/src/x.ts",
        },
      ]).minimum,
    ).toBe("ask");
  });

  it("an added, removed or renamed non-test file ⇒ show", () => {
    for (const status of ["added", "removed", "renamed"])
      expect(classifyChangeTier([{ ...copy, status }]).minimum, status).toBe(
        "show",
      );
  });

  it("size cap: 80 changed lines is ship, 81 is show", () => {
    expect(
      classifyChangeTier([mod("apps/doctor/messages/ru.json", 40, 40)]).minimum,
    ).toBe("ship");
    expect(
      classifyChangeTier([mod("apps/doctor/messages/ru.json", 41, 40)]).minimum,
    ).toBe("show");
  });

  it("tests and changesets are excluded from the cap and may be added", () => {
    expect(
      classifyChangeTier([
        mod("apps/doctor/messages/ru.json", 40, 40),
        { ...mod("apps/doctor/app/page.test.tsx", 300, 0), status: "added" },
        { ...mod(".changeset/quiet-fox.md", 5, 0), status: "added" },
        mod("apps/doctor/e2e/promo.spec.ts", 100, 100),
      ]).minimum,
    ).toBe("ship");
  });

  it("the apps/api email copy allowlist is ship-eligible", () => {
    for (const path of API_COPY_ALLOWLIST)
      expect(classifyChangeTier([mod(path)]).minimum, path).toBe("ship");
    expect(
      classifyChangeTier([mod("apps/api/src/mailer/smtp-mailer.ts")]).minimum,
    ).toBe("ask");
  });

  it("ship is an allowlist: server, route, auth, proxy and procedure paths never ship (auth / route / action are ask, #2808)", () => {
    const expected: Record<string, "show" | "ask"> = {
      "apps/doctor/proxy.ts": "ask",
      "packages/auth-flow/src/server/session.ts": "ask",
      "packages/auth-flow/src/server/auth-route-guard.ts": "ask",
      "packages/auth-flow/src/return-target.ts": "ask",
      "apps/portal/app/academy-partnership-action.ts": "ask",
      "packages/events-storefront/src/server/register-action.ts": "ask",
      "apps/admin/lib/admin-auth.ts": "ask",
      "apps/docs/content/agent-discipline.md": "ask",
      "packages/congress-submissions/src/model/model.ts": "show",
      "apps/portal/app/foo/page.tsx": "show",
      "apps/portal/app/foo/route.ts": "ask",
      "apps/doctor/instrumentation.ts": "show",
      "packages/events-storefront/src/server/card.tsx": "show",
      "apps/portal/lib/shell-auth.ts": "ask",
    };
    for (const [path, minimum] of Object.entries(expected))
      expect(classifyChangeTier([mod(path)]).minimum, path).toBe(minimum);
  });

  it("ship accepts UI source, copy modules, the email allowlist and plain product docs", () => {
    for (const path of [
      "packages/congress-submissions/src/copy.ts",
      "packages/congress-submissions/src/ui/submission-detail.tsx",
      "packages/events-storefront/src/storefront-copy.ts",
      "packages/events-storefront/src/copy/ru.ts",
      "apps/api/src/mailer/notice-emails.ts",
      "apps/doctor/components/hero.tsx",
      "apps/docs/content/product/glossary/pul.md",
    ])
      expect(classifyChangeTier([mod(path)]).minimum, path).toBe("ship");
  });

  it("an empty or incomplete file set is ask", () => {
    expect(classifyChangeTier([]).minimum).toBe("ask");
    expect(classifyChangeTier([copy], 2).minimum).toBe("ask");
  });
});

describe("change-tier declaration (#2584)", () => {
  it("parses ship/show/ask case-insensitively with a reason", () => {
    expect(parseDeclaredTier(SHIP)).toBe("ship");
    expect(parseDeclaredTier("Change-tier: SHOW - new badge state")).toBe(
      "show",
    );
    expect(parseDeclaredTier("Change-tier: ask")).toBe("ask");
  });

  it("absent or malformed declarations are ask", () => {
    for (const body of [
      "",
      "Change-tier: ship",
      "Change-tier: ship — TBD",
      "Change-tier: shipit — copy",
      "Change-tier: fast — copy",
      `${SHIP}\nChange-tier: show — twice`,
    ])
      expect(parseDeclaredTier(body), body).toBe("ask");
  });

  it("a declaration below the minimum resolves to BLOCK", () => {
    expect(resolveTier(SHIP, [mod("packages/db/x.ts")])).toMatchObject({
      declared: "ship",
      minimum: "ask",
      effective: null,
    });
    expect(resolveTier(SHIP, [copy]).effective).toBe("ship");
    expect(resolveTier("", [copy]).effective).toBe("ask");
  });

  it("normalises gh pr view and REST file shapes alike", () => {
    expect(
      normalizeTierFiles([
        { path: "a.tsx", additions: 1, deletions: 0, changeType: "MODIFIED" },
        {
          filename: "b.tsx",
          status: "renamed",
          additions: 0,
          deletions: 0,
          previous_filename: "c.tsx",
        },
      ]),
    ).toEqual([
      { path: "a.tsx", status: "modified", additions: 1, deletions: 0 },
      {
        path: "b.tsx",
        status: "renamed",
        additions: 0,
        deletions: 0,
        previousPath: "c.tsx",
      },
    ]);
  });
});

describe("change-tier guard (#2584)", () => {
  const dirs: string[] = [];
  afterAll(() =>
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
  );
  function run(body: string, files: Record<string, unknown>[]) {
    const root = mkdtempSync(join(tmpdir(), "change-tier-"));
    dirs.push(root);
    const gh = join(root, "gh");
    mkdirSync(gh);
    writeFileSync(
      join(gh, "pr-view-2584.json"),
      JSON.stringify({ number: 2584, body, changedFiles: files.length, files }),
    );
    return runGuard("change-tier-lint.ts", root, {
      env: {
        GITHUB_EVENT_NAME: "pull_request",
        PR_NUMBER: "2584",
        PR_BODY: body,
        LINT_GH_FIXTURE_DIR: gh,
      },
    });
  }
  const ghCopy = {
    path: "apps/doctor/messages/ru.json",
    additions: 2,
    deletions: 2,
    changeType: "MODIFIED",
  };

  it("passes a verified ship declaration", () => {
    const { code, stdout } = run(SHIP, [ghCopy]);
    expect(code).toBe(0);
    expect(stdout).toContain("tier ship (minimum ship)");
  });

  it("passes an undeclared PR as ask", () => {
    const { code, stdout } = run("", [
      { ...ghCopy, path: "packages/db/src/x.ts" },
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("tier ask (minimum ask)");
  });

  it("blocks a declaration below the minimum, naming the reasons", () => {
    const { code, stderr } = run(SHIP, [
      { ...ghCopy, path: "packages/db/src/x.ts" },
    ]);
    expect(code).toBe(1);
    expect(stderr).toContain("require at least ask");
    expect(stderr).toContain("ask path: packages/db/src/x.ts");
  });
});

describe("#2699: evidence captures and non-runtime / environment-sensitive paths", () => {
  it("`.github/ui-evidence/**` is evidence, not CI config: it no longer raises the minimum", () => {
    const evidence: ChangeTierFile = {
      path: ".github/ui-evidence/2699/after.png",
      status: "added",
      additions: 0,
      deletions: 0,
    };
    expect(classifyChangeTier([copy, evidence]).minimum).toBe("ship");
    expect(
      classifyChangeTier([copy, mod(".github/workflows/ci.yml")]).minimum,
    ).toBe("ask");
  });
  it("non-runtime = tests, changesets, ui-evidence captures, docs content and .feature files", () => {
    for (const path of [
      "apps/portal/src/app/room/header.test.tsx",
      "apps/portal/e2e/room.spec.ts",
      ".changeset/room.md",
      ".github/ui-evidence/2699/after.png",
      "apps/docs/content/specs/features/001-x/001-design.md",
      "apps/docs/content/adr/0001-x.md",
      "apps/docs/content/skills/x/SKILL.md",
      "apps/docs/content/product/glossary/x.mdx",
      "apps/docs/content/specs/features/001-x/room.feature",
    ])
      expect(isNonRuntimePath(path), path).toBe(true);
    for (const path of [
      "apps/portal/src/app/room/header.tsx",
      "apps/api/src/mailer/notice-emails.ts",
      ".github/workflows/ci.yml",
      "apps/docs/app/page.tsx",
      "AGENTS.md",
    ])
      expect(isNonRuntimePath(path), path).toBe(false);
  });
  it("environment-sensitive = auth paths, migrations, infra, the mailer, IdP/captcha tooling", () => {
    for (const path of [
      // auth: every path the change-tier auth rules match + the auth pages
      "apps/portal/lib/shell-auth.ts",
      "apps/doctor/lib/auth-flow-client.ts",
      "apps/api/src/auth/auth.service.ts",
      "apps/api/src/authz/roles.guard.ts",
      "packages/auth-flow/src/login/login-form.tsx",
      "packages/schemas/src/auth/login.ts",
      "apps/portal/app/login/page.tsx",
      "apps/portal/app/verify/verify-form.tsx",
      "apps/doctor/app/(auth)/register/page.tsx",
      "apps/admin/app/mfa/enroll/page.tsx",
      // request routing in front of every page
      "apps/portal/middleware.ts",
      "apps/doctor/proxy.ts",
      // schema: the real migration layout + the Drizzle schema
      "apps/api/drizzle/0048_event_kinds.sql",
      "apps/api/drizzle/meta/0048_snapshot.json",
      "packages/db/src/schema/users.ts",
      // infra, mail, IdP, captcha / bot protection
      "infra/deploy/zitadel.env.example",
      "infra/dev-stand/idp/provision.sh",
      "apps/api/src/mailer/notice-emails.ts",
      "tools/staging/idp.mjs",
      "tools/deploy/idp-policy.mjs",
      "packages/db/src/seed/golden/idp.ts",
      "apps/api/src/bot-protection/bot-protection.guard.ts",
      "apps/portal/components/captcha-widget.tsx",
    ])
      expect(isEnvironmentSensitivePath(path), path).toBe(true);
    for (const path of [
      "apps/portal/app/room/header.tsx",
      "packages/design-system/src/ui/button.tsx",
      "apps/portal/app/room/header.test.tsx",
      "apps/portal/middleware.test.ts",
    ])
      expect(isEnvironmentSensitivePath(path), path).toBe(false);
  });
});

describe("#3205: requiresStageCheck — the owner-consented Stage-check classes", () => {
  it("auth / session, IdP, email / SMS code delivery and captcha runtime files need the agent's slot check", () => {
    for (const path of [
      "tools/staging/idp.mjs",
      "tools/deploy/idp-storefront-clients.mjs",
      "infra/dev-stand/idp/provision.sh",
      "apps/api/src/auth/idp/provision-storefront-clients.ts",
      "apps/api/src/auth/sms-budget/sms-budget.service.ts",
      "packages/auth-flow/src/login.ts",
      "apps/portal/lib/auth-session.ts",
      "apps/doctor/lib/account-session.ts",
      "apps/portal/app/login/page.tsx",
      "apps/portal/middleware.ts",
      "apps/doctor/proxy.ts",
      "apps/api/src/mailer/transport.ts",
      "apps/api/src/bot-protection/captcha.guard.ts",
    ])
      expect(requiresStageCheck(path), path).toBe(true);
  });
  it("docs, templates, the rest of infra, migrations and tests do not", () => {
    for (const path of [
      "infra/deploy/README.md",
      "infra/dev-stand/idp/bootstrap.md",
      "infra/deploy/api.env.example",
      "infra/dev-stand/.env.example",
      "infra/deploy/terraform/network.tf",
      "infra/deploy/bin/release-driver",
      "infra/dev-stand/compose.core.yml",
      "apps/api/drizzle/0050_x.sql",
      "packages/db/src/schema/users.ts",
      "tools/staging/idp.test.mjs",
      "apps/api/src/auth/README.md",
      "tools/deploy/prod.mjs",
    ])
      expect(requiresStageCheck(path), path).toBe(false);
  });
  it("#3249: a vendored canvas is never built or deployed — non-runtime, no Stage-check, not environment-sensitive", () => {
    for (const path of [
      "design-source/auth.dc.html",
      "design-source/archive/auth/login.dc.html",
      "design-source/auth-flow.js",
    ]) {
      expect(isNonRuntimePath(path), path).toBe(true);
      expect(requiresStageCheck(path), path).toBe(false);
      expect(isEnvironmentSensitivePath(path), path).toBe(false);
    }
    for (const path of [
      "apps/portal/app/(auth)/login/page.tsx",
      "packages/auth-flow/src/x.ts",
    ]) {
      expect(requiresStageCheck(path), path).toBe(true);
      expect(isEnvironmentSensitivePath(path), path).toBe(true);
    }
  });
});

describe("#4304: the runtime-app auth rules skip workstation / CI tooling under tools/**, not the box-run tools/{staging,deploy}/**", () => {
  it("#4304: workstation / CI tooling with an auth segment, a lib auth or session module, an auth page or a middleware file is neither Stage-check nor environment-sensitive", () => {
    for (const path of [
      "tools/loadtest/auth-burst.mjs",
      "tools/ops/auth-events.mjs",
      "tools/lint/endpoint-authz-lint.ts",
      "tools/lint/eslint-rules/no-raw-auth-field-input.mjs",
      "tools/lint/guard-tests/fixtures/x/packages/auth-flow/src/host-config.ts",
      "tools/x/lib/auth.ts",
      "tools/x/lib/session-store.ts",
      "tools/x/app/login/page.tsx",
      "tools/lint/guard-tests/fixtures/x/apps/portal/middleware.ts",
    ]) {
      expect(requiresStageCheck(path), path).toBe(false);
      expect(isEnvironmentSensitivePath(path), path).toBe(false);
    }
  });
  it("#4304: auth / session code under tools/staging/** and tools/deploy/** runs on the stage and prod boxes and stays in its classes", () => {
    for (const path of [
      "tools/staging/auth-slot.mjs",
      "tools/deploy/lib/auth-check.mjs",
    ]) {
      expect(requiresStageCheck(path), path).toBe(true);
      expect(isEnvironmentSensitivePath(path), path).toBe(true);
    }
    for (const path of [
      "tools/staging/lib/session-probe.mjs",
      "tools/deploy/lib/session-check.mjs",
    ])
      expect(requiresStageCheck(path), path).toBe(true);
  });
  it("#4304: deployed auth / session / middleware code and the IdP / captcha tooling stay in both classes", () => {
    for (const path of [
      "apps/portal/app/(auth)/login/page.tsx",
      "apps/api/src/auth/x.ts",
      "packages/auth-flow/src/login.ts",
      "apps/portal/lib/auth-session.ts",
      "apps/portal/middleware.ts",
      "tools/staging/idp.mjs",
      "tools/deploy/idp-policy.mjs",
      "tools/staging/captcha-keys.mjs",
    ]) {
      expect(requiresStageCheck(path), path).toBe(true);
      expect(isEnvironmentSensitivePath(path), path).toBe(true);
    }
  });
  it("#4304: a deployed lib session module and SMS tooling stay in the Stage-check class", () => {
    for (const path of [
      "apps/doctor/lib/account-session.ts",
      "tools/ops/sms-delivery.mjs",
    ])
      expect(requiresStageCheck(path), path).toBe(true);
  });
});

describe("#2807: test-only class, docs follow the code, wider Ship allowlist", () => {
  const added = (path: string): ChangeTierFile => ({
    ...mod(path),
    status: "added",
  });
  const feature = (patch?: string, status = "modified"): ChangeTierFile => ({
    ...mod("apps/docs/content/specs/features/003-x/003-scenarios.feature"),
    status,
    ...(patch === undefined ? {} : { patch }),
  });
  const TAG_ONLY_PATCH = [
    "@@ -339,7 +339,9 @@ Feature: Net-new web authentication",
    "     # status/body and interleaved triad median timing.",
    " ",
    "-  @EARS-34 @EARS-16 @happy",
    "+  @EARS-34 @EARS-16 @EARS-41 @happy @verified-login-email-code",
    "   Scenario: A login-email-code request arms the challenge unchanged",
    "+    # Retained native challenge proof: apps/api/src/auth/idp/x.spec.ts",
    "+",
  ].join("\n");
  const STEP_TEXT_PATCH = [
    "@@ -340,3 +340,3 @@",
    "   Scenario: A login-email-code request arms the challenge unchanged",
    "-    Given a verified doctor_guest user",
    "+    Given a uniquely registered and verified Academy account",
  ].join("\n");

  it("EARS-1: test-only PRs (packages/e2e, apps/api/test, other test paths) are the test-only ship class", () => {
    for (const files of [
      [mod("packages/e2e/tests/auth/login-otp.spec.ts", 200, 40)],
      [added("packages/e2e/tests/support/academy-mail.ts")],
      [mod("apps/api/test/auth/login-otp.e2e-spec.ts", 120, 3)],
      [mod("apps/api/test/support/mail-capture.ts")],
      [added("packages/db/src/schema/users.spec.ts")],
      [mod("apps/api/src/auth/auth.service.spec.ts"), mod(".changeset/x.md")],
    ]) {
      const result = classifyChangeTier(files);
      expect(result.minimum, files[0].path).toBe("ship");
      expect(result.testOnly, files[0].path).toBe(true);
    }
  });

  it("EARS-1: a .feature edit that changes only tags, comments or blank lines is a test", () => {
    const result = classifyChangeTier([
      feature(TAG_ONLY_PATCH),
      mod("packages/e2e/tests/auth/login-otp.spec.ts"),
    ]);
    expect(result.minimum).toBe("ship");
    expect(result.testOnly).toBe(true);
  });

  it("EARS-1: a .feature edit that changes scenario text stays ask (spec change)", () => {
    for (const patch of [
      STEP_TEXT_PATCH,
      "@@ -1 +1 @@\n-Feature: Old\n+Feature: New",
      "@@ -9 +9 @@\n-  Scenario: Old title\n+  Scenario: New title",
      "@@ -9 +9 @@\n-      | a | b |\n+      | a | c |",
    ]) {
      const result = classifyChangeTier([
        feature(patch),
        mod("packages/e2e/tests/auth/login-otp.spec.ts"),
      ]);
      expect(result.minimum, patch).toBe("ask");
      expect(result.testOnly ?? false).toBe(false);
    }
  });

  it("EARS-1: a tag edit touching an @host: tag selects CI projects — ask", () => {
    for (const patch of [
      "@@ -9 +9 @@\n-  @EARS-1 @happy\n+  @EARS-1 @happy @host:doctor",
      "@@ -9 +9 @@\n-  @EARS-1 @host:academy\n+  @EARS-1",
      "@@ -9 +9 @@\n-  @EARS-1 @host:academy\n+  @EARS-1 @host:doctor",
      // moved from one scenario to another: the patch-wide set is unchanged
      "@@ -9,3 +9,3 @@\n-  @EARS-1 @host:admin\n+  @EARS-1\n   Scenario: One\n@@ -20,3 +20,3 @@\n-  @EARS-2\n+  @EARS-2 @host:admin\n   Scenario: Two",
    ])
      expect(classifyChangeTier([feature(patch)]).minimum, patch).toBe("ask");
    expect(
      classifyChangeTier([
        feature(
          "@@ -9 +9 @@\n-  @EARS-1 @host:doctor @host:academy\n+  @host:academy @EARS-1 @EARS-2 @host:doctor",
        ),
      ]).testOnly,
    ).toBe(true);
  });

  it("EARS-1: `# language:` and `#` lines inside a doc string are not comments — ask", () => {
    for (const patch of [
      "@@ -1 +1 @@\n-# language: en\n+# language: ru",
      '@@ -20,4 +20,4 @@\n     """\n-    # heading\n+    # other heading\n     """',
      '@@ -20,3 +20,3 @@\n     """\n     body\n-    # heading\n+    # other heading',
      '@@ -19,4 +19,4 @@\n     Given the mail body\n     """\n-    # heading\n+    # other heading',
    ])
      expect(classifyChangeTier([feature(patch)]).minimum, patch).toBe("ask");
    expect(
      classifyChangeTier([
        feature(
          '@@ -19,6 +19,7 @@\n     Given the mail body\n     """\n     body\n     """\n+    # a real comment',
        ),
      ]).testOnly,
    ).toBe(true);
  });

  it("EARS-1: a spec .feature without a patch, or added, stays ask (text unproven / new spec)", () => {
    expect(classifyChangeTier([feature()]).minimum).toBe("ask");
    expect(classifyChangeTier([feature(TAG_ONLY_PATCH, "added")]).minimum).toBe(
      "ask",
    );
  });

  it("EARS-1: CI / config / dependency files stay ask even when they look like tests", () => {
    for (const path of [
      "tools/lint/guard-tests/change-tier.spec.ts",
      "packages/e2e/package.json",
      "packages/e2e/playwright.config.ts",
      ".github/workflows/e2e.yml",
    ])
      expect(classifyChangeTier([mod(path)]).minimum, path).toBe("ask");
  });

  it("EARS-1: a test change alongside runtime code is not test-only", () => {
    const result = classifyChangeTier([
      copy,
      mod("apps/doctor/e2e/home.spec.ts"),
    ]);
    expect(result.minimum).toBe("ship");
    expect(result.testOnly ?? false).toBe(false);
  });

  it("EARS-2: a modified ADR or skill alongside code still forces ask", () => {
    for (const path of [
      "apps/docs/content/adr/0013-x.md",
      "apps/docs/content/skills/x/SKILL.md",
    ]) {
      const result = classifyChangeTier([copy, mod(path)]);
      expect(result.minimum, path).toBe("ask");
      expect(result.reasons, path).toContain(`ask path: ${path}`);
    }
  });

  it("EARS-2: a modified spec doc follows the code's tier", () => {
    for (const path of [
      "apps/docs/content/specs/features/001-x/001-design.md",
      "apps/docs/content/specs/features/001-x/001-requirements.md",
    ]) {
      expect(classifyChangeTier([copy, mod(path, 60, 40)]).minimum, path).toBe(
        "ship",
      );
      expect(
        classifyChangeTier([mod("apps/portal/lib/x.ts"), mod(path)]).minimum,
        path,
      ).toBe("show");
      expect(
        classifyChangeTier([mod("apps/api/src/x.ts"), mod(path)]).minimum,
        path,
      ).toBe("ask");
    }
  });

  it("EARS-2: an added spec / ADR / skill, a docs-only change, or instruction files stay ask", () => {
    const spec = "apps/docs/content/specs/features/001-x/001-design.md";
    expect(classifyChangeTier([copy, added(spec)]).minimum).toBe("ask");
    expect(classifyChangeTier([mod(spec)]).minimum).toBe("ask");
    expect(
      classifyChangeTier([mod(spec), mod("apps/portal/e2e/x.spec.ts")]).minimum,
    ).toBe("ask");
    expect(
      classifyChangeTier([
        copy,
        { ...mod(spec), status: "renamed", previousPath: `${spec}.old` },
      ]).minimum,
    ).toBe("ask");
    for (const path of [
      "AGENTS.md",
      "CLAUDE.md",
      "apps/docs/content/agent-discipline.md",
      ".claude/rules/change-tiers.md",
    ])
      expect(classifyChangeTier([copy, mod(path)]).minimum, path).toBe("ask");
  });

  it("EARS-3: DEBT.md and package / module README.md are on the Ship allowlist", () => {
    for (const path of [
      "DEBT.md",
      "packages/design-system/README.md",
      "apps/portal/README.md",
      "apps/api/src/auth/README.md",
      "packages/db/README.md",
    ])
      expect(classifyChangeTier([copy, mod(path)]).minimum, path).toBe("ship");
    for (const path of [
      "packages/design-system/design-source/README.md",
      "apps/docs/content/specs/product/x/README.md",
    ])
      expect(classifyChangeTier([mod(path)]).minimum, path).toBe("ask");
  });

  it("EARS-3: .feature has one status — non-runtime, a test when its text is unchanged", () => {
    expect(isNonRuntimePath(feature().path)).toBe(true);
    expect(classifyChangeTier([feature(TAG_ONLY_PATCH)]).testOnly).toBe(true);
  });

  it("normalises the REST patch onto the tier file", () => {
    expect(
      normalizeTierFiles([
        {
          filename: "a.feature",
          status: "modified",
          additions: 1,
          deletions: 1,
          patch: "@@ -1 +1 @@\n-@a\n+@b",
        },
      ]),
    ).toEqual([
      {
        path: "a.feature",
        status: "modified",
        additions: 1,
        deletions: 1,
        patch: "@@ -1 +1 @@\n-@a\n+@b",
      },
    ]);
  });
});

describe("#2807: change-tier guard reads .feature patches", () => {
  const dirs: string[] = [];
  afterAll(() =>
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true })),
  );
  const path = "apps/docs/content/specs/features/003-x/003-scenarios.feature";
  function run(body: string, patch: string) {
    const root = mkdtempSync(join(tmpdir(), "change-tier-"));
    dirs.push(root);
    const gh = join(root, "gh");
    mkdirSync(gh);
    const files = [
      { path, additions: 1, deletions: 1, changeType: "MODIFIED" },
    ];
    writeFileSync(
      join(gh, "pr-view-2807.json"),
      JSON.stringify({ number: 2807, body, changedFiles: 1, files }),
    );
    writeFileSync(
      join(gh, "pr-files-2807.json"),
      JSON.stringify([
        [
          {
            filename: path,
            status: "modified",
            additions: 1,
            deletions: 1,
            patch,
          },
        ],
      ]),
    );
    return runGuard("change-tier-lint.ts", root, {
      env: {
        GITHUB_EVENT_NAME: "pull_request",
        PR_NUMBER: "2807",
        PR_BODY: body,
        LINT_GH_FIXTURE_DIR: gh,
      },
    });
  }
  const TEST_ONLY = "Change-tier: ship — test-only: binds 003 steps";

  it("passes a test-only ship declaration over a tag-only .feature edit", () => {
    const { code, stdout } = run(TEST_ONLY, "@@ -1 +1 @@\n-  @a\n+  @a @b");
    expect(code).toBe(0);
    expect(stdout).toContain("tier ship (minimum ship, test-only)");
  });

  it("blocks ship when the .feature scenario text changed", () => {
    const { code, stderr } = run(
      TEST_ONLY,
      "@@ -1 +1 @@\n-    Given a\n+    Given b",
    );
    expect(code).toBe(1);
    expect(stderr).toContain("scenario text");
  });
});

describe("#2808: auth, server endpoints and server actions are Ask paths", () => {
  const AUTH_SERVER = [
    "packages/auth-flow/src/flow/login.ts",
    "apps/portal/lib/auth/session.ts",
    "apps/doctor/app/(auth)/login/page.tsx",
    "apps/portal/app/api/auth/callback/route.ts",
    "apps/portal/app/actions/register.ts",
    "apps/admin/app/login/page.tsx",
    "apps/portal/app/register/page.tsx",
    "apps/admin/providers/auth-provider.ts",
    "apps/admin/lib/admin-session-cache.ts",
    "apps/portal/app/feed/route.ts",
    "apps/admin/app/api/events/list.ts",
    "apps/portal/lib/session-auth.ts",
    "apps/portal/components/register-action.ts",
    "apps/portal/components/submitAction.tsx",
  ];

  it.each(AUTH_SERVER)("%s forces minimum ask", (path) => {
    expect(classifyChangeTier([mod(path)]).minimum).toBe("ask");
  });

  it("a plain UI route file (page/layout/loading/error) stays show", () => {
    for (const path of [
      "apps/portal/app/feed/page.tsx",
      "apps/doctor/app/events/layout.tsx",
      "apps/portal/app/feed/loading.tsx",
      "apps/portal/app/feed/error.tsx",
    ])
      expect(classifyChangeTier([mod(path)]).minimum).toBe("show");
  });

  it("an interaction / transaction UI file is not a server action", () => {
    expect(
      classifyChangeTier([mod("packages/ui/src/interaction-states.tsx")])
        .minimum,
    ).not.toBe("ask");
  });

  it("a test under an auth / server path does not raise the tier", () => {
    expect(
      classifyChangeTier([mod("packages/auth-flow/src/flow/login.test.ts")])
        .minimum,
    ).toBe("ship");
  });
});

describe("#2819: CI runner scripts under e2e/ are not test paths", () => {
  it("EARS-1: default auth-limit selection is Ask, not a test-only exemption", () => {
    const path = "packages/e2e/lib/default-auth-limits.ts";
    const result = classifyChangeTier([mod(path)]);
    expect(isTestPath(path)).toBe(false);
    expect(isNonRuntimePath(path)).toBe(false);
    expect(result.minimum).toBe("ask");
    expect(result.testOnly ?? false).toBe(false);
    expect(resolveTier(SHIP, [mod(path)]).effective).toBeNull();
    expect(requiresStageCheck(path)).toBe(false);
    expect(isEnvironmentSensitivePath(path)).toBe(false);
  });

  it("EARS-1: registered e2e execution controls keep their tier classification without requiring a shipping-runtime slot", () => {
    for (const path of [
      ...E2E_RUN_SELECTION_MODULES,
      "apps/doctor/e2e/run-ci-tiers.mjs",
      "packages/e2e/bin/check-host-tags.ts",
    ]) {
      expect(isTestPath(path), path).toBe(false);
      expect(isNonRuntimePath(path), path).toBe(false);
      expect(requiresStageCheck(path), path).toBe(false);
      expect(isEnvironmentSensitivePath(path), path).toBe(false);
    }
  });

  it("EARS-1: a PR changing only an e2e runner script is neither test-only nor ship", () => {
    for (const path of [
      "apps/doctor/e2e/run-ci-tiers.mjs",
      "packages/e2e/bin/check-host-tags.ts",
    ]) {
      const result = classifyChangeTier([mod(path)]);
      expect(result.minimum, path).toBe("show");
      expect(result.testOnly ?? false, path).toBe(false);
      expect(isNonRuntimePath(path), path).toBe(false);
    }
  });

  it("EARS-1: an e2e run-selection module or tsconfig is neither test-only nor ship", () => {
    for (const path of [
      "packages/e2e/lib/host-tags.ts",
      "packages/e2e/hosts.ts",
      "packages/e2e/tsconfig.json",
    ]) {
      const result = classifyChangeTier([
        mod(path),
        mod("packages/e2e/lib/host-tags.test.ts"),
      ]);
      expect(result.minimum, path).toBe("show");
      expect(result.testOnly ?? false, path).toBe(false);
    }
  });

  it("EARS-1: the run-selection set is exactly what the e2e config and bin/ import at runtime", () => {
    const root = resolve(__dirname, "../../..");
    const entries = [
      "packages/e2e/playwright.config.ts",
      ...readdirSync(join(root, "packages/e2e/bin")).map(
        (f) => `packages/e2e/bin/${f}`,
      ),
    ];
    const reached = new Set<string>();
    const queue = [...entries];
    while (queue.length) {
      const file = queue.pop() as string;
      const src = readFileSync(join(root, file), "utf8");
      for (const m of src.matchAll(
        /^import\s+(?!type\b)[^;]*?from\s+"(\.{1,2}\/[^"]+)"/gms,
      )) {
        const target = posix
          .join(posix.dirname(file), m[1])
          .replace(/\.js$/, ".ts");
        if (!existsSync(join(root, target)) || reached.has(target)) continue;
        reached.add(target);
        queue.push(target);
      }
    }
    const underE2e = [...reached].filter((p) => /(?:^|\/)e2e\//.test(p));
    expect(underE2e.sort()).toEqual(
      E2E_RUN_SELECTION_MODULES.filter(
        (p) => !E2E_PATH_LOADED_MODULES.includes(p),
      ).sort(),
    );
    for (const path of underE2e) expect(isTestPath(path), path).toBe(false);
  });

  it("EARS-1: a path-loaded e2e module is run selection, and the reporter selection names it", () => {
    const root = resolve(__dirname, "../../..");
    const selection = readFileSync(
      join(root, "packages/e2e/lib/reporters.ts"),
      "utf8",
    );
    expect(E2E_PATH_LOADED_MODULES).toEqual([
      "packages/e2e/reporters/summary.ts",
    ]);
    for (const path of E2E_PATH_LOADED_MODULES) {
      expect(existsSync(join(root, path)), path).toBe(true);
      expect(E2E_RUN_SELECTION_MODULES).toContain(path);
      expect(isTestPath(path), path).toBe(false);
      expect(selection).toContain(
        `"../${posix.relative("packages/e2e", path)}"`,
      );
    }
  });

  it("EARS-1: e2e support, steps, lib and evidence helpers stay test-only", () => {
    for (const path of [
      "apps/doctor/e2e/support/session.ts",
      "packages/e2e/tests/steps/auth.steps.ts",
      "packages/e2e/lib/mailpit.ts",
      "apps/doctor/e2e/ui-evidence-home.mjs",
      "packages/e2e/admin/sign-in.ts",
    ]) {
      const result = classifyChangeTier([mod(path)]);
      expect(result.minimum, path).toBe("ship");
      expect(result.testOnly, path).toBe(true);
    }
  });
});

describe("isStorefrontVisiblePath (#4802)", () => {
  it.each([
    "apps/doctor/app/page.tsx",
    "apps/doctor/proxy.ts",
    "apps/portal/lib/events.ts",
    "apps/portal/messages/ru.json",
    "apps/login/public/brand/logo.svg",
    "packages/event-page/src/ui/kinescope-iframe-api.ts",
    "packages/room/src/room-shell.tsx",
    "packages/applications/src/copy.ts",
    "packages/auth-flow/src/hosts/academy.host-config.ts",
    "packages/auth-flow/src/hosts/doctor.host-config.ts",
    "packages/congress-submissions/src/model/model.ts",
    "packages/events-storefront/src/model/event-count.ts",
    "packages/events-storefront/src/model/recording-signal.ts",
    "packages/a-new-package/src/index.ts",
    "packages/design-system/tokens/semantic.json",
    "packages/legal-content/documents/privacy-policy.md",
    "apps/api/src/mailer/email-layout.ts",
    "infra/dev-stand/idp/provision.sh",
    ...API_COPY_ALLOWLIST.filter((path) => path.startsWith("apps/api/src/")),
  ])("visible: %s", (path) => {
    expect(isStorefrontVisiblePath(path)).toBe(true);
  });

  it.each([
    "apps/admin/app/page.tsx",
    "apps/mobile/app/index.tsx",
    "apps/api/src/events/events.service.ts",
    "apps/api/src/mailer/smtp-transport.ts",
    "apps/api/src/mailer/notice-emails.spec.ts",
    "apps/api/test/support/notification-subjects.ts",
    "packages/learning/src/admin/admin-copy.ts",
    "packages/learning/src/admin/course-composition.tsx",
    "packages/learning/src/server/doctor.service.ts",
    "packages/schemas/src/learning/doctor.ts",
    "packages/api-client/src/types.generated.ts",
    "packages/capabilities/content/sign-in.json",
    "packages/capabilities/src/places.ts",
    "packages/auth-flow/src/test-support/host-config-fixtures.ts",
    "packages/auth-flow/src/host-config.test.ts",
    "packages/auth-flow/package.json",
    "packages/design-system/src/styles/allowed-tokens.json",
    "apps/doctor/e2e/run-ci-tiers.mjs",
    "apps/doctor/components/a.test.tsx",
    "apps/doctor/vitest.setup.ts",
    "apps/doctor/vitest.config.ts",
    "apps/doctor/package.json",
    "apps/doctor/tsconfig.json",
    "apps/doctor/Dockerfile",
    "apps/doctor/.env.example",
    "apps/doctor/README.md",
    "design-source/a.dc.html",
    "apps/docs/content/product/a.md",
  ])("not visible: %s", (path) => {
    expect(isStorefrontVisiblePath(path)).toBe(false);
  });

  it("counts exactly the packages that depend on React", () => {
    const root = new URL("../../../packages/", import.meta.url);
    const manifests = readdirSync(root).filter((name) =>
      existsSync(new URL(`${name}/package.json`, root)),
    );
    expect(manifests).toContain("auth-flow");
    const withReact = manifests.filter((name) => {
      const pkg = JSON.parse(
        readFileSync(new URL(`${name}/package.json`, root), "utf8"),
      );
      return [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some(
        (deps) => deps && "react" in deps,
      );
    });
    expect(
      manifests.filter((name) =>
        isStorefrontVisiblePath(`packages/${name}/src/index.ts`),
      ),
    ).toEqual(withReact);
  });
});
