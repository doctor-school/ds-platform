import { describe, expect, it } from "vitest";

import { portalNav, portalNavigationModel } from "@/lib/navigation-model";
import {
  academyShellConfig,
  LOGIN_HREF,
  MY_EVENTS_HREF,
  PROFILE_HREF,
  type ShellConfigKey,
} from "@/lib/shell-config";
import catalog from "../messages/ru.json";

/**
 * The §6.3 invariant of the staging/regression-contour tech spec (Issue #2067),
 * stated as a test rather than as a comment: the links this storefront's chrome
 * PAINTS and the links the derived navigation walk VISITS are one list.
 *
 * Both directions are asserted. A destination the chrome paints but the model
 * omits is a link no walk would ever open; a destination the model carries but
 * the chrome paints nowhere is a walk asserting an affordance the visitor cannot
 * reach. The first is the blindness #2067 exists to remove, the second is how a
 * stale model quietly turns green.
 *
 * The translator is the IDENTITY on the key, so an assertion below reads the
 * message KEY the config projects rather than one locale's rendered bytes — the
 * catalog's own copy is covered by the shell tests of `@ds/storefront-shell`.
 */
const echoKey = (key: ShellConfigKey) => key;
/** The production doctor storefront — what `readSiblingOrigin` resolves on prod. */
const DOCTOR_ORIGIN = "https://doctor.school";
const config = academyShellConfig(echoKey, DOCTOR_ORIGIN);

/** Every destination the shared chrome links to for this host: the wordmark, the
 *  nav, and both branches of the auth cluster (`lib/shell-auth.ts`). */
const paintedHrefs: readonly string[] = [
  config.logo.href,
  ...config.nav.map((item) => item.href),
  LOGIN_HREF,
  PROFILE_HREF,
  // The signed-in cluster's own link — canvas `user.links` line 209, painted by
  // the package beside the chip and in the `≡` menu (#2243). It is a chrome
  // destination like any other, which is exactly why the walk must visit it.
  MY_EVENTS_HREF,
];

describe("§6.3: the academy chrome and the navigation model are one list", () => {
  it("paints no destination the navigation model does not carry", () => {
    const modelHrefs = portalNavigationModel.map((item) => item.href);

    for (const href of paintedHrefs) {
      expect(modelHrefs, `chrome href ${href}`).toContain(href);
    }
  });

  it("carries no model destination the chrome paints nowhere", () => {
    for (const item of portalNavigationModel) {
      expect(paintedHrefs, `model item ${item.id}`).toContain(item.href);
    }
  });

  it("projects the model's own message keys, so no key is stated twice", () => {
    expect(config.logo.href).toBe(portalNav.discovery.href);
    expect(config.nav).toEqual([
      { label: portalNav.discovery.label, href: portalNav.discovery.href },
      { label: portalNav.projects.label, href: portalNav.projects.href },
      { label: portalNav.experts.label, href: portalNav.experts.href },
      { label: portalNav.partners.label, href: portalNav.partners.href },
    ]);
    expect(LOGIN_HREF).toBe(portalNav.login.href);
    expect(PROFILE_HREF).toBe(portalNav.profile.href);
    expect(MY_EVENTS_HREF).toBe(portalNav.myEvents.href);
    // …and it stays OUT of the top nav, which carries the storefront's
    // sections only.
    expect(config.nav.map((item) => item.href)).not.toContain(MY_EVENTS_HREF);
  });

  it("has no header search: this host owns no results surface", () => {
    expect(config.search).toBeNull();
  });
});

/**
 * 008 EARS-2/12/13/14 — the academy host VALUES the package renders, projected
 * from the real `ru` catalog (the chrome composition itself is proven once in
 * `packages/storefront-shell/src/shell.test.tsx`, driven by BOTH host configs).
 */
describe("008 EARS-2/12/13/14: the academy host config", () => {
  const ru = academyShellConfig(
    (key: ShellConfigKey) => (catalog.shell as Record<string, string>)[key]!,
    DOCTOR_ORIGIN,
  );

  it("008 EARS-13: every string is read from the catalog, none hardcoded", () => {
    expect(ru.logo.alt).toBe(catalog.shell.logoAlt);
    expect(ru.nav[0]!.label).toBe(catalog.shell.navBroadcasts);
    expect(ru.footer.giant.text).toBe(catalog.shell.footerGiant);
  });

  it("008 EARS-2: the nav opens with «Эфиры», pointing at the canonical listing", () => {
    expect(ru.nav[0]!.href).toBe("/webinars");
    expect(ru.logo.href).toBe("/webinars");
  });

  it("030 EARS-10, 031 EARS-17, 032 EARS-25: the nav and the footer sections carry «Проекты» → /projects, «Эксперты» → /experts and «Партнёры» → /partners after «Эфиры», and the open section is marked", () => {
    expect(ru.nav).toEqual([
      { label: catalog.shell.navBroadcasts, href: "/webinars" },
      { label: "Проекты", href: "/projects" },
      { label: "Эксперты", href: "/experts" },
      { label: "Партнёры", href: "/partners" },
    ]);
    expect(ru.markCurrentSection).toBe(true);
  });

  it("008 EARS-14 (#3733): the documents column lists documents, the privacy policy, then contacts — the doctor host's order and label", () => {
    expect(ru.footer.documents).toEqual([
      { label: catalog.shell.footerDocuments, href: "/documents" },
      {
        label: "Политика персональных данных и согласия",
        href: "/documents/privacy-policy",
      },
      { label: catalog.shell.footerContacts, href: "/documents#contacts" },
    ]);
  });

  it("008 EARS-12 / 003 EARS-72: the chrome hides in the room only — a door path's refusal page sits inside it", () => {
    expect(ru.hiddenOnPaths).toEqual(["/webinars/*/room"]);
  });

  it("029 EARS-1 (#4243): the storefront footer closes / like every other route — it hides only where the chrome hides", () => {
    expect(ru.hiddenOnPaths).not.toContain("/");
  });

  it("017 EARS-12: exactly one crossing out, and it is the doctor storefront", () => {
    const crossings = JSON.stringify(ru).match(/doctor\.school/g) ?? [];
    expect(crossings).toHaveLength(1);
    expect(ru.footer.cross.href).toBe("https://doctor.school/");
  });

  it("017 EARS-12 (#3147): the crossing targets the ENVIRONMENT's doctor storefront, never a literal production host", () => {
    const slot = academyShellConfig(
      echoKey,
      "https://doctor-pr-7.stage.doctor.school",
    );
    expect(slot.footer.cross.href).toBe(
      "https://doctor-pr-7.stage.doctor.school/",
    );
    expect(JSON.stringify(slot)).not.toContain("https://doctor.school");
  });
});
