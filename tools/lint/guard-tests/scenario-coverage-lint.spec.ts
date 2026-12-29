import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { caseDir, ghDir, runGuard } from "./run-guard";

/**
 * Exit-code harness for `tools/lint/scenario-coverage-lint.ts` (regression-contour tech
 * spec §6.4 + §6.5, Issue #2067). Each case points three seams at a fixture case dir:
 * `LINT_FIXTURE_ROOT` (the mini spec tree), `LINT_DIFF_NAMESTATUS_FILE` (the declared
 * touched set, so severity is exercised without a real branch) and `LINT_GH_FIXTURE_DIR`
 * (canned `gh issue view` JSON, so the quarantine check runs with no GitHub round-trip).
 *
 * The three rules under test, exactly as §6.4/§6.5 write them:
 *   - an uncovered `EARS-N` in a spec THIS PR touched is a BLOCK;
 *   - the same finding in an untouched spec is a WARN row (a record, tech spec §6.7);
 *   - a quarantine that names no Issue, or names a CLOSED one, is a BLOCK wherever it
 *     sits — a test switched off with nobody tracking it is not tracked debt.
 * The `green` case carries the discriminators that must NOT fire: a `_Retired._` id
 * declares no handler, a `surface: backend-only` spec owns Vitest e2e instead of
 * scenarios (F-22), a valid `@quarantine(#N)` on an OPEN Issue is fine as long as
 * its handler still has a live scenario — and the Feature-level `@host:*` tag every
 * spec feature file now carries (§6.1, `packages/e2e/lib/host-tags.ts`) is inherited
 * onto every scenario by `parseScenarios` WITHOUT being mistaken for a handler tag or
 * a quarantine.
 */
const GUARD = "scenario-coverage-lint.ts";
const dir = (name: string) => caseDir("scenario-coverage", name);

/** Point the diff + gh seams at the case's own fixtures. */
const seams = (name: string) => ({
  env: {
    LINT_DIFF_NAMESTATUS_FILE: resolve(dir(name), "diff.txt"),
    LINT_GH_FIXTURE_DIR: ghDir("scenario-coverage", name),
  },
});

describe("scenario-coverage-lint", () => {
  it("red: a declared EARS handler with no live scenario in a TOUCHED spec → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-missing-tag-touched"),
      seams("red-missing-tag-touched"),
    );
    expect(code).toBe(1);
    expect(stderr).toContain(
      "apps/docs/content/specs/features/031-events-feed/031-scenarios.feature",
    );
    expect(stderr).toContain("uncovered handler(s): EARS-2");
    expect(stderr).toContain("touched spec(s) with an uncovered EARS handler");
  });

  it("red: a bare quarantine and a CLOSED-Issue quarantine in an UNTOUCHED spec → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-bad-quarantine"),
      seams("red-bad-quarantine"),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("@quarantine names no Issue");
    expect(stderr).toContain("tracks Issue #9001, which is CLOSED");
  });

  it("warn: an uncovered handler in an UNTOUCHED spec → exit 0 with a WARN row", () => {
    const { code, stdout } = runGuard(
      GUARD,
      dir("warn-untouched"),
      seams("warn-untouched"),
    );
    expect(code).toBe(0);
    expect(stdout).toContain(
      "WARN apps/docs/content/specs/features/033-legacy-feed/033-scenarios.feature",
    );
    expect(stdout).toContain("uncovered handler(s): EARS-2");
    expect(stdout).toContain("untouched spec(s) carry uncovered handlers");
  });

  it("green: full coverage, an OPEN-Issue quarantine, a retired id and a backend-only spec → exit 0", () => {
    const { code, stdout } = runGuard(GUARD, dir("green"), seams("green"));
    expect(code).toBe(0);
    expect(stdout).toContain("scanned 1 user-facing feature spec(s).");
    expect(stdout).toContain("PASS");
  });

  it("a host-tag-ONLY diff is a suite-selection edit, not authorship → WARN, not BLOCK", () => {
    // Same uncovered EARS-2 and the same declared touched set as the red case
    // above; the only difference is that the file's diff consists of the
    // Feature-level `@host:` line alone (tech spec §6.1). Adding a suite-selection
    // tag must not make the annotating PR inherit the spec's scenario debt.
    const { code, stdout } = runGuard(GUARD, dir("host-tag-only-diff"), {
      env: {
        ...seams("host-tag-only-diff").env,
        LINT_DIFF_CONTENT_DIR: resolve(dir("host-tag-only-diff"), "content"),
      },
    });
    expect(code).toBe(0);
    expect(stdout).toContain(
      "WARN apps/docs/content/specs/features/031-events-feed/031-scenarios.feature",
    );
    expect(stdout).toContain("uncovered handler(s): EARS-2");
  });

  // #3345 item 3 — the sign-in-host dimension. A scenario that names a door
  // (`@door:<name>`) the route-mount registry marks `mounted` on the sign-in host
  // (`apps/login/app/<name>/page.tsx`) must be bound to it (`@host:login`) or carry
  // a tracked host quarantine (`@quarantine:login(#N)`); a comment is no exclusion.
  it("red: an unbound mounted-door scenario, a comment-only exclusion, an unknown door, a bad host quarantine and a binding no project runs → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-door-binding"),
      seams("red-door-binding"),
    );
    expect(code).toBe(1);
    const feature =
      "apps/docs/content/specs/features/036-sign-in/036-scenarios.feature";
    expect(stderr).toContain(
      `${feature}:6 -> @door:login is mounted on the sign-in host, but the scenario has no @host:login binding`,
    );
    expect(stderr).toContain(
      `${feature}:13 -> @door:register is mounted on the sign-in host, but the scenario has no @host:login binding`,
    );
    expect(stderr).toContain(
      `${feature}:11 -> a comment-only sign-in-host exclusion`,
    );
    expect(stderr).toContain(`${feature}:19 -> unknown door @door:lgoin`);
    expect(stderr).toContain(
      `${feature}:25 -> @host:login and @quarantine:login(#9003) on one scenario`,
    );
    expect(stderr).toContain(
      `${feature}:31 -> @quarantine:login names no Issue`,
    );
    expect(stderr).toContain(
      "apps/docs/content/specs/features/037-doctor-doors/037-scenarios.feature:6 -> @host:login outside an Academy feature",
    );
    // The `login` project excludes `@default-auth-limits` (`signInHostTags()`), so
    // such a binding would be counted bound while no project executes it.
    expect(stderr).toContain(
      `${feature}:37 -> @host:login on a @default-auth-limits scenario; no e2e project runs that binding`,
    );
  });

  it("green: a bound door, a tracked host quarantine that keeps EARS coverage, an unmounted door → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      dir("green-door-binding"),
      seams("green-door-binding"),
    );
    // EARS-2 lives only on the host-quarantined scenario: were `@quarantine:login`
    // read as the ordinary quarantine, EARS-2 would be uncovered in a touched spec.
    expect(code).toBe(0);
    expect(stdout).toContain(
      "4 mounted-door scenario(s): 3 bound to the sign-in host, 1 host-quarantined",
    );
    // #3345 item 4 — each binding names where it runs: the PR-CI door tier or,
    // for a reason class from the fixed list, the stage suite only.
    expect(stdout).toContain(
      "4 sign-in-host binding(s): 2 on the PR-CI door tier (@pr-ci:login), 2 stage-only (mail: 1, captcha: 1)",
    );
    // The split outline counts once per tagged Examples block: its door-only
    // block on the PR-CI tier, its captcha-submitting block stage-only.
    expect(stdout).toContain("PASS");
  });

  // #3345 item 4 — a `@host:login` scenario runs EITHER on the `apps/login` PR-CI
  // tier against its API double (`@pr-ci:login`, generated there by bddgen with
  // `fail-on-gen`) OR in the stage suite only, for a reason class from the fixed
  // list (`@stage-only:login(<class>)`); a comment is no run class.
  it("red: a binding with no run class, an unlisted or missing reason class, both classes, a class without the binding → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-host-run"),
      seams("red-host-run"),
    );
    expect(code).toBe(1);
    const feature =
      "apps/docs/content/specs/features/036-sign-in/036-scenarios.feature";
    expect(stderr).toContain(
      `${feature}:6 -> @host:login names no run: tag it @pr-ci:login (the apps/login PR-CI door tier runs it) or @stage-only:login(<class>)`,
    );
    expect(stderr).toContain(
      `${feature}:13 -> @stage-only:login(slow) names no reason class from the list (live-idp, mail, sms, captcha, cross-host-session)`,
    );
    expect(stderr).toContain(
      `${feature}:19 -> @stage-only:login names no reason class from the list`,
    );
    expect(stderr).toContain(
      `${feature}:25 -> @pr-ci:login and @stage-only:login(mail) on one scenario`,
    );
    expect(stderr).toContain(
      `${feature}:31 -> @pr-ci:login without @host:login`,
    );
    // An outline's run class is read per Examples block (Gherkin tags each block):
    // a block that inherits none names no run; a block tag that contradicts the
    // outline's own run tag is both classes on that block.
    expect(stderr).toContain(
      `${feature}:46 -> @host:login names no run: tag it @pr-ci:login (the apps/login PR-CI door tier runs it) or @stage-only:login(<class>)`,
    );
    expect(stderr).not.toContain(`${feature}:42 ->`);
    expect(stderr).toContain(
      `${feature}:56 -> @pr-ci:login and @stage-only:login(mail) on one scenario`,
    );
  });

  // #5164 — the stage suite leaves out every test carrying `@quarantine(#N)`
  // (`quarantinedPattern`, `packages/e2e/lib/host-tags.ts`), whatever level the tag
  // is inherited from and whatever the spec's surface, so the guard reads them all.
  it("red: a closed or missing Issue on one Examples block, on a Rule and in a backend-only spec → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-quarantine-everywhere"),
      seams("red-quarantine-everywhere"),
    );
    expect(code).toBe(1);
    const specs = "apps/docs/content/specs/features";
    const userFacing = `${specs}/038-size-picker/038-scenarios.feature`;
    const backendOnly = `${specs}/039-outbox-relay/039-scenarios.feature`;
    const closed = "@quarantine(#9001) tracks Issue #9001, which is CLOSED";
    const bare = "@quarantine names no Issue";
    expect(stderr).toContain(`${userFacing}:15 -> ${closed}`);
    expect(stderr).toContain(`${userFacing}:20 -> ${bare}`);
    expect(stderr).toContain(`${userFacing}:38 -> ${closed}`);
    expect(stderr).toContain(`${backendOnly}:5 -> ${closed}`);
    expect(stderr).toContain(`${backendOnly}:11 -> ${bare}`);
    expect(stderr).toContain(`${backendOnly}:28 -> ${closed}`);
    // The open-Issue tags beside them are no finding.
    expect(stderr).toContain("6 untracked quarantine(s)");
    expect(stderr).not.toContain("#9002");
  });

  it("red: a tag line read as Gherkin reads it — a trailing comment, no space between tags, a description after Rule — and a tag in a title → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-quarantine-tag-forms"),
      seams("red-quarantine-tag-forms"),
    );
    expect(code).toBe(1);
    const feature =
      "apps/docs/content/specs/features/038-size-picker/038-scenarios.feature";
    const closed = "@quarantine(#9001) tracks Issue #9001, which is CLOSED";
    expect(stderr).toContain(`${feature}:12 -> ${closed}`);
    expect(stderr).toContain(`${feature}:18 -> ${closed}`);
    expect(stderr).toContain(`${feature}:33 -> ${closed}`);
    expect(stderr).toContain(
      `${feature}:24 -> @quarantine(#9001) in a title parks the test`,
    );
    expect(stderr).toContain("4 untracked quarantine(s)");
  });

  it("red: a number that names nothing or a pull request; a GitHub that does not answer stays a WARN → exit 1", () => {
    const { code, stdout, stderr } = runGuard(
      GUARD,
      dir("red-quarantine-no-such-issue"),
      seams("red-quarantine-no-such-issue"),
    );
    expect(code).toBe(1);
    const feature =
      "apps/docs/content/specs/features/038-size-picker/038-scenarios.feature";
    expect(stderr).toContain(
      `${feature}:11 -> @quarantine(#9005) names #9005, which does not exist`,
    );
    expect(stderr).toContain(
      `${feature}:17 -> @quarantine(#9003) names #9003, which is a pull request, not an Issue`,
    );
    expect(stderr).toContain("2 untracked quarantine(s)");
    expect(stdout).toContain(
      `WARN ${feature}:23 -> could not read Issue #9004 (error connecting to api.github.com)`,
    );
  });

  it("green: an open Issue on one Examples block and in a backend-only spec, whose handlers still owe no scenario → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      dir("green-quarantine-everywhere"),
      seams("green-quarantine-everywhere"),
    );
    expect(code).toBe(0);
    expect(stdout).toContain("scanned 1 user-facing feature spec(s).");
    expect(stdout).not.toContain("uncovered handler(s)");
    expect(stdout).toContain("PASS");
  });

  it("red: an outline is absent for coverage only when every Examples block is parked; a parked Rule is absent → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      dir("red-quarantine-coverage"),
      seams("red-quarantine-coverage"),
    );
    expect(code).toBe(1);
    expect(stderr).toContain(
      "uncovered handler(s): EARS-2, EARS-3 (quarantined, therefore absent: EARS-2, EARS-3)",
    );
    expect(stderr).toContain("0 untracked quarantine(s)");
  });

  it("green: a Feature-level @host: tag does not cost a handler its coverage", () => {
    const feature = readFileSync(
      resolve(
        dir("green"),
        "apps/docs/content/specs/features/034-course-player/034-scenarios.feature",
      ),
      "utf8",
    );
    // The fixture really does carry the tag the C6 suite selects by, above `Feature:`.
    expect(feature).toContain("@host:both");
    // And the guard still resolves EARS-1/EARS-3 through it: were the `@host:*` line
    // to break the Feature-level tag block, both handlers would read as uncovered and
    // the touched-spec rule would BLOCK.
    const { code, stdout } = runGuard(GUARD, dir("green"), seams("green"));
    expect(code).toBe(0);
    expect(stdout).toContain("PASS");
  });
});
