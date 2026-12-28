---
title: "verify"
description: "Procedural skill (inline): check a finished change in the running app before you hand it over. Use it for every change that a user or an API client can notice, a screen as well as an endpoint. Not for docs, tests or intermediate commits."
name: verify
mode: inline
---

# verify

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use.

**Goal:** you have seen the finished change work, and refuse, in the running app, and you can show it. Tests, build, lint and review do not replace this: none of them proves what the user gets.

## When

- **Applies** to a change that a user or an API client can notice. For a UI change with no visible difference the proof is different: [change-tiers.md][tiers] → Stage-B and stands.
- **Does not apply** to docs, tests, a change without runtime effect, or a Ship-tier change (copy, a value substitution, a small look tweak).
- **An intermediate commit goes on without it.** Drive once, on the finished change. Drive again only when a later edit changes what you drove.
- **Who drives.** A cloud session: itself. Locally: a subagent for interactive browser work, because its payloads fill the lead's context (it returns the verdict and the screenshot paths); the lead for a scripted check with a short pass/fail output; an implementer only when its brief says so.

## What to start

- Start commands, apps, accounts and sign-in: [infra/dev-stand/README.md](../../../../../infra/dev-stand/README.md) (cloud: «Cloud VM»). Only the apps the change needs, built from the code you check: an older server shows the old code.
- Cloud: the session's own stand. Locally: the shared stand; check it yourself (`pnpm dev:status`) and bring it up, never ask whether it is on; take free ports, and use a branch database when the change has a migration. Rules, captcha and startup failures: [dev-stand.md][stand].
- Sign-in, email or SMS, captcha, integrations, migrations, infra: a local run is not enough, the PR slot decides ([change-tiers.md][tiers] → Stage-B and stands).
- Drive the changed journey, never the whole suite ([dev-stand.md][stand] → «The workstation runs no full regression»). Test tiers and ready helpers: [packages/e2e/README.md](../../../../../packages/e2e/README.md).

## UI change

Walk the changed journey in a real browser (Playwright), signed in as the role that uses it. Take routes from the route tree and ids from the stand database, not from memory. Then its dependent states: loading, empty, filled, error, disabled, and each lifecycle state of the entity (an event: upcoming, live, ended). A link or button that leads nowhere is a defect.

Then try to break it, as a user would and not along the script:

- **Refusals:** for each touched field one rejected and one accepted value; the text is in the user's language, appears at the right moment, and goes away after the next success.
- **Order:** click twice, click out of order, make every transition from every state, save a form between transitions, leave and come back, reload.
- **Data:** none, one, very many, very long.
- **Look:** 390 and 1280 px, light and dark theme; hover with a pointer cursor, pressed, disabled, and a visible focus ring when you walk with Tab.
- **Meaning:** say from the label and the hint alone what a user would enter or expect. If you cannot, it is a defect, even when saving works.

Wait for the loaded content before you read a screen: `load` fires while the page still shows its placeholder. Reproduce anything odd: «it was still loading» is a guess.

## API change

Call the running api over HTTP; a unit test does not pass the guards and the validation. Send a signed-in call with `fetch` from a page of the app where that role is signed in. The session is bound to the browser: on a local stand `curl` and Playwright's `context.request` get 401 even for a role that may.

- **Roles:** each role that may, first, so that a refusal means something; each that may not (403); no session (401). A doctor's session on an admin route is no session there: take a staff account without the role (`bootstrap…Account` of `@ds/e2e/admin-events`).
- **Requests:** valid, invalid, and the same one repeated.
- **Result:** read back what is stored (`pnpm dev:psql` or a second request), not only the status code; after a refusal nothing has changed.
- When a screen uses the endpoint, drive that screen too.

## What to show

In the PR body, or in your return to the lead:

- what you drove, as which role, and the SHA. Commit first: a run on uncommitted code proves no SHA;
- the accepted and the refused cases, each with the result you saw;
- for a UI change the screenshots, each opened and looked at whole, not only at the changed element;
- plainly, what you did not check and why.

Fix a defect you find and drive the affected part again. The drive never replaces an owner approval: Stage-B, Stage-check and their records stay with [change-tiers.md][tiers], canvas parity with [parity-evidence.md](../build-ui-from-design-system/parity-evidence.md).

[tiers]: ../../../../../.claude/rules/change-tiers.md
[stand]: ../../../../../.claude/rules/dev-stand.md
