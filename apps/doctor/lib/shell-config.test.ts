import { describe, expect, it } from "vitest";

import { doctorNav, doctorNavigationModel } from "@/lib/navigation-model";
import { DOCTOR_AUTH_ROUTES, doctorShellAuthState } from "@/lib/auth-flow-routes";
import { doctorShellConfig } from "@/lib/shell-config";

/** The production Academy — the value `readSiblingOrigin` resolves on prod. */
const DOCTOR_SHELL = doctorShellConfig("https://academy.doctor.school");

/**
 * The §6.3 invariant of the staging/regression-contour tech spec (Issue #2067),
 * stated as a test rather than as a comment: the links this storefront's chrome
 * PAINTS and the links the derived navigation walk VISITS are one list.
 *
 * Both directions matter and both are asserted below. A destination the chrome
 * paints but the model omits is a link no walk would ever open; a destination the
 * model carries but the chrome paints nowhere is a walk asserting an affordance
 * the visitor cannot reach. The first is the blindness #2067 exists to remove,
 * the second is how a stale model quietly turns green.
 */
const guest = doctorShellAuthState({ status: "guest" });
const signedIn = doctorShellAuthState({
  status: "doctor",
  claims: { sub: "doctor-1", roles: ["doctor"], mfa: false },
});

if (guest.status !== "guest" || signedIn.status !== "doctor") {
  throw new Error(
    "doctorShellAuthState no longer returns the two branches asserted here.",
  );
}

/** Every destination the shared chrome (`@ds/storefront-shell`) links to for
 *  this host: the wordmark, the nav, the search target and both auth branches. */
const paintedHrefs: readonly string[] = [
  DOCTOR_SHELL.logo.href,
  ...DOCTOR_SHELL.nav.map((item) => item.href),
  ...(DOCTOR_SHELL.search ? [DOCTOR_SHELL.search.action] : []),
  guest.loginHref,
  signedIn.profileHref,
];

describe("§6.3: the doctor chrome and the navigation model are one list", () => {
  it("paints no destination the navigation model does not carry", () => {
    const modelHrefs = doctorNavigationModel.map((item) => item.href);

    for (const href of paintedHrefs) {
      expect(modelHrefs, `chrome href ${href}`).toContain(href);
    }
  });

  it("carries no model destination the chrome paints nowhere", () => {
    for (const item of doctorNavigationModel) {
      expect(paintedHrefs, `model item ${item.id}`).toContain(item.href);
    }
  });

  it("renders the model's own copy, so moving a label changes no byte", () => {
    expect(DOCTOR_SHELL.logo.alt).toBe(doctorNav.home.label);
    expect(DOCTOR_SHELL.nav.map((item) => item.label)).toEqual([
      doctorNav.events.label,
      doctorNav.feed.label,
    ]);
    expect(guest.label).toBe(doctorNav.login.label);
    expect(signedIn.label).toBe(doctorNav.account.label);
  });

  it("keeps the header search pointed at the listing the nav already names", () => {
    expect(DOCTOR_SHELL.search?.action).toBe(doctorNav.events.href);
  });
});

describe("017 EARS-12 / LD-4: the one crossing to the sibling storefront", () => {
  it("points the footer cross-link at the Academy origin", () => {
    expect(DOCTOR_SHELL.footer.cross.href).toBe(
      "https://academy.doctor.school/",
    );
  });

  it("points it at the ENVIRONMENT's Academy, never a literal production host (#3147)", () => {
    const slot = doctorShellConfig("https://academy-pr-7.stage.doctor.school");
    expect(slot.footer.cross.href).toBe(
      "https://academy-pr-7.stage.doctor.school/",
    );
    expect(JSON.stringify(slot)).not.toContain("https://academy.doctor.school");
  });
});

describe("017 EARS-1 (#4801): the guest control knows this host's learning pages", () => {
  it("hands the chrome the same roots the auth doors accept as a return", () => {
    expect(guest.learningRoots).toEqual({
      courses: DOCTOR_AUTH_ROUTES.courses,
      schools: DOCTOR_AUTH_ROUTES.schools,
    });
  });
});
