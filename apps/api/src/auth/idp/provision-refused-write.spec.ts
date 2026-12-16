import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #4820 — a step of `infra/dev-stand/idp/provision.sh` takes effect or ends the
// run. Each step's own bash fragment runs with the script's own `api`
// helpers against a fake `curl` (no PAT, no network, no stand).
const script = readFileSync(
  new URL("../../../../../infra/dev-stand/idp/provision.sh", import.meta.url),
  "utf8",
).replace(/\r/g, "");

function fragment(from: string, to: string) {
  const start = script.indexOf(from);
  const end = script.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`fragment not found: ${from}`);
  return script.slice(start, end);
}
// The script keeps the last API error in one fixed file; parallel runs of this
// spec would overwrite each other's, so every run gets its own.
const helpers = fragment(
  "\napi() {",
  "\n# Like api(), but for the SMTP/SMS provider",
).replaceAll("/tmp/.idperr", '"$IDPERR"');

const bash =
  process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash"; // no-hardcoded-path-ok: fixture requires Git Bash rather than WSL bash on Windows

interface Step {
  name: string;
  /** What the FATAL line must name. */
  fatal: string;
  /** The line the step logs once its write is accepted. */
  success: string;
  body: string;
  write: string;
  reads: Record<string, unknown>;
}

const LOGIN = "/admin/v1/policies/login";
const SECOND_FACTORS = `${LOGIN}/second_factors`;
const MFA = fragment('MFA_INIT_SKIP_LIFETIME="', "\n# Converged MFA posture");
const MFA_CONVERGED = {
  mfaInitSkipLifetime: "60s",
  secondFactorCheckLifetime: "300s",
  multiFactorCheckLifetime: "300s",
};

const roleStep: Step = {
  name: "role creation",
  fatal: "role doctor_guest",
  success: "created role doctor_guest",
  body: `PROJECT_ID=p1; SEED_ROLE=doctor_guest,expert\n${fragment("IFS=',' read -r -a _roles", "\n# ── 3. ")}`,
  write: "POST /management/v1/projects/p1/roles",
  reads: { "POST /management/v1/projects/p1/roles/_search": { result: [] } },
};

const totpStep: Step = {
  name: "TOTP second factor",
  fatal: "TOTP",
  success: "registered TOTP",
  body: MFA,
  write: `POST ${SECOND_FACTORS}`,
  reads: {
    [`POST ${SECOND_FACTORS}/_search`]: { result: [] },
    [`GET ${LOGIN}`]: { policy: MFA_CONVERGED },
  },
};

/** Steps that create: Zitadel answers a duplicate with gRPC code 6. */
const createSteps = [roleStep, totpStep];

/** Steps that update: Zitadel answers an unchanged value with gRPC code 9. */
const updateSteps: Step[] = [
  {
    name: "Login V2 feature",
    fatal: "loginV2 feature",
    success: "loginV2 feature ensured",
    body: `LOGIN_BASE_URI=https://id.example.test/ui/v2/login\n${fragment("api_idempotent PUT /v2/features/instance", "\n# ── 5. ")}`,
    write: "PUT /v2/features/instance",
    reads: {},
  },
  {
    name: "IAM_LOGIN_CLIENT grant",
    fatal: "IAM_LOGIN_CLIENT",
    success: "granted IAM_LOGIN_CLIENT",
    body: fragment('BOOTSTRAP_USERNAME="', "\n# ── 6. "),
    write: "PUT /admin/v1/members/u1",
    reads: {
      "POST /v2/users": { result: [{ userId: "u1" }] },
      "POST /admin/v1/members/_search": {
        result: [{ userId: "u1", roles: ["IAM_OWNER"] }],
      },
    },
  },
  {
    name: "public self-registration",
    fatal: "self-registration",
    success: "disabled public self-registration",
    body: fragment(
      'LOGIN_POLICY="$(api GET',
      "\n# Registration-adjacent door sweep",
    ),
    write: `PUT ${LOGIN}`,
    reads: { [`GET ${LOGIN}`]: { policy: { allowRegister: true } } },
  },
  {
    name: "password-change notice",
    fatal: "password-change notice",
    success: "disabled password-change notice",
    body: fragment('NOTIFICATION_POLICY="$(api GET', "\n# ── 8.sexies. "),
    write: "PUT /admin/v1/policies/notification",
    reads: {
      "GET /admin/v1/policies/notification": {
        policy: { passwordChange: true },
      },
    },
  },
  {
    name: "password complexity",
    fatal: "password complexity policy",
    success: "converged to length-only",
    body: fragment("PASSWORD_POLICY_MIN_LENGTH=8", "\n# Verdict line from"),
    write: "PUT /admin/v1/policies/password/complexity",
    reads: {
      "GET /admin/v1/policies/password/complexity": {
        policy: { minLength: "8", hasSymbol: true },
      },
    },
  },
  {
    name: "MFA lifetimes",
    fatal: "MFA lifetimes",
    success: "converged MFA lifetimes",
    body: MFA,
    write: `PUT ${LOGIN}`,
    reads: {
      [`POST ${SECOND_FACTORS}/_search`]: {
        result: ["SECOND_FACTOR_TYPE_OTP"],
      },
      [`GET ${LOGIN}`]: {
        policy: { ...MFA_CONVERGED, mfaInitSkipLifetime: "2592000s" },
      },
    },
  },
];

type Answer = { http: number; body: unknown };
const ACCEPTED: Answer = { http: 200, body: {} };
const REFUSED: Answer = {
  http: 400,
  body: { code: 3, message: "refused (COMMAND-test)" },
};
// The message is localized by Zitadel; the gRPC code is what the script matches.
const NO_CHANGES: Answer = {
  http: 400,
  body: { code: 9, message: "unchanged (COMMAND-test)" },
};
const ALREADY_EXISTS: Answer = {
  http: 409,
  body: { code: 6, message: "duplicate (COMMAND-test)" },
};

function provision(step: Step, answer: Answer, refusedRead?: string) {
  const arms = Object.entries(step.reads)
    .map(([call, body]) =>
      call === refusedRead
        ? `    "${call}") printf '%s\\n${REFUSED.http}' '${JSON.stringify(REFUSED.body)}' ;;`
        : `    "${call}") printf '%s\\n200' '${JSON.stringify(body)}' ;;`,
    )
    .join("\n");
  const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
    input: `set -euo pipefail
BASE_URL=http://idp.test; PAT_VALUE=fake
IDPERR="$(mktemp)"; trap 'rm -f "$IDPERR"' EXIT
curl() {
  local method="" url=""
  cat >/dev/null
  while (( $# )); do
    case "$1" in
      -X) method="$2"; url="$3"; shift 3 ;;
      *) shift ;;
    esac
  done
  echo "CALL $method \${url#"$BASE_URL"}" >&3
  case "$method \${url#"$BASE_URL"}" in
${arms}
    "${step.write}") printf '%s\\n${answer.http}' '${JSON.stringify(answer.body)}' ;;
    *) echo "unexpected API call $method $url" >&2; return 91 ;;
  esac
}
exec 3>&1
${helpers}
${step.body}
echo "AFTER STEP"
`,
    encoding: "utf8",
    timeout: 60000,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  const lines = result.stdout.split("\n").map((line) => line.trim());
  return {
    status: result.status,
    stderr: result.stderr,
    writes: lines.filter((line) => line === `CALL ${step.write}`).length,
    continued: lines.includes("AFTER STEP"),
  };
}

function expectFatal(
  run: ReturnType<typeof provision>,
  step: Step,
  attemptedWrites: number,
) {
  expect(run.writes).toBe(attemptedWrites);
  expect(run.stderr).toContain("COMMAND-test");
  expect(run.status).toBe(1);
  const fatal = run.stderr
    .split("\n")
    .filter((line) => line.startsWith("FATAL: "));
  expect(fatal).toHaveLength(1);
  expect(fatal[0]).toContain(step.fatal);
  expect(run.stderr).not.toContain(step.success);
  expect(run.continued).toBe(false);
}

function expectConverged(run: ReturnType<typeof provision>) {
  expect(run.status).toBe(0);
  expect(run.writes).toBeGreaterThan(0);
  expect(run.stderr).not.toContain("FATAL");
  expect(run.continued).toBe(true);
}

describe("provision.sh: a step takes effect or ends the run (#4820)", () => {
  it.each([...createSteps, ...updateSteps])(
    "$name: a refused write ends the run with a FATAL line",
    (step) => expectFatal(provision(step, REFUSED), step, 1),
  );

  it.each([...createSteps, ...updateSteps])(
    "$name: an accepted write is reported and the run goes on",
    (step) => {
      const run = provision(step, ACCEPTED);
      expectConverged(run);
      expect(run.stderr).toContain(step.success);
    },
  );

  it.each(updateSteps)(
    '$name: a code-9 "no changes" answer is a converged step',
    (step) => {
      const run = provision(step, NO_CHANGES);
      expectConverged(run);
      expect(run.stderr).toContain("already converged");
    },
  );

  it.each(createSteps)(
    '$name: a code-6 "already exists" answer is a converged step',
    (step) => {
      const run = provision(step, ALREADY_EXISTS);
      expectConverged(run);
      expect(run.stderr).toContain("already exists");
    },
  );

  it.each(updateSteps)("$name: a code-6 answer ends the run", (step) =>
    expectFatal(provision(step, ALREADY_EXISTS), step, 1),
  );

  it.each(createSteps)("$name: a code-9 answer ends the run", (step) =>
    expectFatal(provision(step, NO_CHANGES), step, 1),
  );

  it("role creation: a failed role search ends the run before any create", () => {
    const search = "POST /management/v1/projects/p1/roles/_search";
    const run = provision(roleStep, ACCEPTED, search);
    expectFatal(run, { ...roleStep, fatal: "roles" }, 0);
  });
});
