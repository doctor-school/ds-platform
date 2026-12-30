/**
 * The second try of a failed stage test (#5158; staging spec §6.5): what runs again after
 * a leg ended, and what its outcome is worth. Pure functions over Playwright's JSON
 * reports; `runLeg` of `e2e-stage.mjs` launches the runs.
 *
 * A failed test runs once more in a fresh Playwright process. With it go its whole serial
 * group (Playwright marks every test of one with a `serial` annotation) and every test
 * that did not run because of a failure. A second report is believed only when it is
 * complete; anything else leaves the first attempt as it is.
 */

/** More failed tests than this in one part are a broad break: no second try. */
export const SECOND_TRY_MAX = 10;

/** Every test of a report: its identity, and the report's own object. */
export function reportTests(report) {
  const tests = [];
  const walk = (suite, parents) => {
    const titles = !suite?.title || suite.title === suite.file ? parents : [...parents, suite.title];
    for (const spec of suite?.specs ?? [])
      for (const test of spec?.tests ?? [])
        tests.push({
          project: test?.projectName,
          file: spec.file,
          title: spec.title ? [...titles, spec.title] : titles,
          test,
        });
    for (const child of suite?.suites ?? []) walk(child, titles);
  };
  for (const suite of report?.suites ?? []) walk(suite, []);
  return tests;
}

export const testKey = ({ project, file, title }) => JSON.stringify([project, file, title]);

export const isFailed = ({ test }) => test?.status !== "expected" && test?.status !== "skipped";

/** Kept from running by a failure: skipped, though nothing in the test asked for it. */
const isUnrun = ({ test }) =>
  test?.status === "skipped" && ["passed", "failed"].includes(test.expectedStatus);

/** The outermost serial group of a test (Playwright lists it first), or undefined. */
function serialGroup({ project, file, test }) {
  const mark = (test?.annotations ?? []).find((a) => a?.type === "serial");
  return mark && JSON.stringify([project, file, mark.location?.line, mark.location?.column]);
}

/**
 * A line of Playwright's `--test-list`. Its format splits at `›` and trims, so a title it
 * cannot hold is cut there and everything under its parent runs.
 */
export function testListLine({ project, file, title }) {
  const cut = title.findIndex((t) => /[›\r\n]/.test(t) || t !== t.trim());
  return [`[${project}]`, file, ...(cut === -1 ? title : title.slice(0, cut))].join(" › ");
}

/**
 * What the second try of a leg runs, or null when it gets none: no failed test, an error
 * outside the tests, or a test the report does not name.
 */
export function secondTryPlan(report) {
  if ((report?.errors ?? []).length > 0) return null;
  const tests = reportTests(report);
  const failed = tests.filter(isFailed);
  if (failed.length === 0) return null;
  const hit = tests.filter((t) => isFailed(t) || isUnrun(t));
  const groups = new Set(hit.map(serialGroup).filter(Boolean));
  const asked = tests.filter((t) => hit.includes(t) || groups.has(serialGroup(t)));
  if (asked.some((t) => !t.project || !t.file || t.title.length === 0)) return null;
  return {
    failed: failed.length,
    keys: asked.map(testKey),
    lines: [...new Set(asked.map(testListLine))],
  };
}

/**
 * The leg's report after its second try. `usable: false` = it died, ran fewer tests than
 * asked or left no complete report: the first attempt stands and its tests stay failed.
 * Else each asked test has its second outcome, and one that failed first and passed now
 * carries `secondTry: true` with both results; `recovered` names those.
 *
 * @returns {{ usable: boolean, ok: boolean, report: object, recovered: object[] }}
 */
export function foldSecondTry({ first, plan, second, status }) {
  const unusable = { usable: false, ok: false, report: first, recovered: [] };
  if ((second?.errors ?? []).length > 0) return unusable;
  const ran = reportTests(second);
  const byKey = Map.groupBy(ran, testKey);
  if (plan.keys.some((key) => byKey.get(key)?.length !== 1)) return unusable;
  const anyFailed = ran.some(isFailed);
  // Nothing failed, so nothing explains a red exit or a test that did not run.
  if (!anyFailed && (status !== 0 || ran.some(isUnrun))) return unusable;

  const report = JSON.parse(JSON.stringify(first));
  delete report.stats;
  const recovered = [];
  const asked = new Set(plan.keys);
  for (const before of reportTests(report)) {
    if (!asked.has(testKey(before))) continue;
    const [now] = byKey.get(testKey(before));
    const results = [...(before.test.results ?? []), ...(now.test.results ?? [])];
    if (isFailed(now)) Object.assign(before.test, now.test, { results });
    else if (isUnrun(before)) Object.assign(before.test, now.test);
    else if (isFailed(before) && now.test.status === "expected") {
      Object.assign(before.test, now.test, { results, secondTry: true });
      const { project, file, title } = before;
      recovered.push({ project, file, title });
    }
    // A failed test that did not run again or skipped itself stays failed.
  }
  const left = reportTests(report);
  const ok = status === 0 && !anyFailed && !left.some((t) => isFailed(t) || isUnrun(t));
  return { usable: true, ok, report, recovered };
}

/** A test's name for a public log or comment: no line break, no URL. */
export function publicTestName({ project, file, title }) {
  return `[${project}] ${file} > ${title.join(" > ")}`
    .replace(/\s+/g, " ")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>");
}
