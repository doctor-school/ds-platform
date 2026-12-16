import { SchedulerRegistry } from "@nestjs/schedule";

// Vitest setupFile — runs in EVERY test file's environment, before the file.
//
// 033 EARS-11: the developer's `.env.local` may hold the REAL webhook of the
// staffed channel «DS Лиды», and any suite that boots `AppModule` and submits an
// application would post there. No suite can: the variable is removed before the
// api reads it, and a suite that tests the notice binds a recording transport
// (`team-channel.ts`).
delete process.env["ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL"];

// 044 EARS-7: the congress intake pads every response to a route-specific
// timing floor whose PRODUCTION default is one second, and three suites drive
// that route (the intake itself, the abuse suite's 62 sequential submissions,
// the roster's possible-duplicate submissions). At the production floor those
// suites spend minutes of pure deterministic sleep and prove nothing the
// interceptor unit spec does not already prove: what an e2e asserts here is the
// response BODY parity, not the latency parity. The floor therefore belongs to
// the RUNNER, once, rather than to whichever suite happened to remember it.
//
// `??=`, not `=`: a suite that deliberately configures its own floor still wins
// inside its own file, and a suite that deletes the key in `afterAll` cannot
// take the default away from the file that runs next in the same worker.
process.env["CONGRESS_SIGNUP_TIMING_FLOOR_MS"] ??= "5";

// 044 EARS-28: the registration window is now two REQUIRED keys, so without
// them `resolveCongressSignUpSettings` refuses every submission and the suites
// that merely drive the intake would fail on a configuration they do not test.
// The runner supplies the congress's own instants - the same pair the abuse,
// confirmation and roster suites already pin their injected clocks inside or
// outside of - the same way it supplies the floor. `??=`: the intake suite sets
// them explicitly, because there the window itself is under test.
process.env["CONGRESS_SIGNUP_WINDOW_OPENS_AT"] ??=
  "2026-10-01T00:00:00.000+03:00";
process.env["CONGRESS_SIGNUP_WINDOW_CLOSES_AT"] ??=
  "2027-01-01T00:00:00.000+03:00";

// 044 EARS-34: the congress days are a required key too (the intake refuses
// without them, and the desk's attendance mark validates against them). The
// runner supplies the congress's own two days; the attendance suite pins them.
process.env["CONGRESS_SIGNUP_EVENT_DAYS"] ??= "2027-04-23,2027-04-24";

// 046 EARS-33: the deadline reminder is a 15-minute `@Cron` on the booted app,
// and every suite that boots `AppModule` would otherwise carry it, so a tick in
// an unrelated suite could claim the reminder suite's fixtures (or stamp the
// reminder outcome on another suite's drafts) against the shared database. The
// runner keeps that one job stopped the moment the scheduler registers it; the
// reminder suite drives the sweep body itself and pins that the job it finds
// by its exported name is not running (so this literal cannot drift).
const CONGRESS_SUBMISSION_REMINDER_JOB = "congress-submission-reminder";
const addCronJob = SchedulerRegistry.prototype.addCronJob;
SchedulerRegistry.prototype.addCronJob = function (name, job) {
  addCronJob.call(this, name, job);
  if (name === CONGRESS_SUBMISSION_REMINDER_JOB) job.stop();
};
