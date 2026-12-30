import { test, type Page } from "@playwright/test";

import {
  HOSTS,
  HOST_IDS,
  SIGN_IN_HOST,
  baseUrlFor,
  loadNavigationModel,
  type HostConfig,
} from "../hosts.js";
import {
  askAll,
  askTarget,
  idpOriginOf,
  noAnswer,
  readSource,
  reportLinks,
  secondLook,
  within,
  type Asker,
} from "../lib/link-check.js";
import { linkSources, type LinkSource } from "../lib/link-sources.js";
import type { Judgement, LinkOrigins, LinkTarget } from "../lib/page-links.js";
import { routesFor } from "../lib/slot-routes.js";
import { signInWalkDoctor } from "../lib/walk-session.js";
import type { Visitor } from "../navigation-model.js";

/**
 * The DERIVED LINK WALK — staging/regression-contour tech spec §6.3, third bullet
 * (Issue #5216).
 *
 * The two other walks open every page of a kind and every menu item; nobody
 * clicked the links INSIDE those pages: a card, a breadcrumb, a text, the footer.
 * This walk opens the same pages (`lib/link-sources.ts`: the route manifest,
 * `route-params.ts` and the navigation model, so no list of its own), as a guest
 * and as the golden signed-in doctor, reads every link of the rendered page and
 * asks every internal address once. Internal is both storefronts and the sign-in
 * host, whichever of them shows the link.
 *
 * What an answer proves, and what is never requested: `lib/page-links.ts`. How a
 * link that vanished meanwhile is told from a broken one: `reportLinks` in
 * `lib/link-check.ts`.
 *
 * One test per page, host and visitor. The tests of one host and visitor share a
 * worker (`mode: "default"`), so an address many pages link to is asked once and
 * the doctor signs in once; a test that runs alone asks everything itself.
 */

const VISITORS: readonly Visitor[] = ["guest", "doctor"];

/** The answers this worker already has, per host and visitor. */
const answered = new Map<string, Map<string, Judgement>>();

/**
 * What is left of a test's time for its own message. Two slow readings and the
 * questions between them can take longer than a test may. The walk stops by itself
 * before that, so its report never depends on what Playwright's own end cuts off.
 */
const REPORT_MS = 5_000;
let startedAt = 0;
const timeLeft = () => startedAt + test.info().timeout - REPORT_MS - Date.now();

/** The one IdP of both storefronts, read once by each worker. */
let idpOrigin: string | undefined;

function originsOfRun(): LinkOrigins {
  return {
    academy: baseUrlFor(HOSTS.academy),
    doctor: baseUrlFor(HOSTS.doctor),
    login: baseUrlFor(SIGN_IN_HOST),
  };
}

async function walkLinks(
  page: Page,
  host: HostConfig,
  visitor: Visitor,
  source: LinkSource,
): Promise<void> {
  const origins = originsOfRun();
  const url = `${baseUrlFor(host)}${source.address}`;
  // The doctor is signed in on this storefront only, and may open its door.
  const signInFormAllowed = (target: Pick<LinkTarget, "host" | "url">) =>
    visitor === "guest" ||
    target.host !== host.id ||
    new URL(target.url).pathname === host.loginPath;
  const read = () =>
    readSource(page, url, source.status, {
      signInFormAllowed: signInFormAllowed({ host: host.id, url }),
      origins,
    });

  const { page: shown, failure } = await read();
  if (failure !== undefined)
    throw new Error(
      `${host.id} ${source.address}, opened as a ${visitor}, is no page to read links from: ${failure}`,
    );

  idpOrigin ??= await idpOriginOf(
    `${baseUrlFor(host)}${host.loginPath}`,
    shown.headers,
  );
  const asker: Asker = {
    page,
    origins,
    mayAsk: new Set([
      ...Object.values(origins).map((origin) => new URL(origin).origin),
      idpOrigin,
    ]),
    headers: shown.headers,
    signInFormAllowed,
  };
  const group = `${host.id} ${visitor}`;
  const known = answered.get(group) ?? new Map<string, Judgement>();
  answered.set(group, known);
  const ask = async (target: LinkTarget) => {
    const answer = await within(timeLeft(), () =>
      askTarget(target, asker),
    ).catch(noAnswer);
    if (answer.verdict === "broken" && answer.unanswered)
      known.delete(target.key);
    else known.set(target.key, answer);
    return answer;
  };

  const fresh = shown.targets.filter(({ key }) => !known.has(key));
  const answers = new Map([...known, ...(await askAll(fresh, ask))]);
  const { broken, vanished, returned } = await reportLinks(
    answers,
    shown.targets,
    {
      readAgain: async () => secondLook(shown, await within(timeLeft(), read)),
      askAgain: ask,
    },
  );

  const note = (type: string, lines: readonly string[]) => {
    for (const description of lines) {
      test.info().annotations.push({ type, description });
      console.log(`${group} ${source.address} — ${type}: ${description}`);
    }
  };
  note("links", [
    `${shown.targets.length} shown, ${fresh.length} asked here, ${shown.excluded.length} not requested`,
  ]);
  note(
    "not requested",
    shown.excluded.map(({ label, reason }) => `${label} (${reason})`),
  );
  if (shown.landed)
    note("its links are those of another page", [
      `it settled on ${shown.landed}`,
    ]);
  if (!shown.quiet)
    note("not quiet", ["its links were read before the page fell silent"]);
  note(
    "landed on another page",
    fresh.flatMap(({ key, label }) => {
      const answer = answers.get(key);
      return answer?.verdict === "ok" && answer.landed
        ? [`${label} → ${answer.landed}`]
        : [];
    }),
  );
  note("vanished while asked", vanished);
  note("came back when asked again", returned);

  if (broken.length > 0)
    throw new Error(
      `${host.id} ${source.address}, opened as a ${visitor}, shows ${broken.length} broken link(s):\n` +
        broken.map((line) => `  ${line}`).join("\n"),
    );
}

for (const hostId of HOST_IDS) {
  const host = HOSTS[hostId];
  const served = await routesFor(host);
  const model = await loadNavigationModel(host);

  test.describe(`${hostId} links`, () => {
    if (served.kind === "unavailable") {
      test(`${hostId} route manifest is unavailable to the link walk`, () => {
        throw new Error(served.reason);
      });
      return;
    }

    for (const visitor of VISITORS) {
      test.describe(`as ${visitor}`, () => {
        test.describe.configure({ mode: "default" });
        test.beforeEach(() => void (startedAt = Date.now()));
        if (visitor === "doctor")
          test.beforeEach(({ page }) => signInWalkDoctor(page, host));

        for (const source of linkSources(hostId, served.routes, model, visitor))
          test(`${hostId} ${visitor}: the links on ${source.name}`, ({
            page,
          }) => walkLinks(page, host, visitor, source));
      });
    }
  });
}
