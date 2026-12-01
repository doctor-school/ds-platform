// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * #2228 — the root layout is the sticky-footer frame of the Academy storefront.
 *
 * 008 EARS-14 mounts the shared footer from THIS layout so it closes every
 * route's document; the owner's Stage-B finding (2026-09-16, academy
 * `/documents`) was that on a page shorter than the viewport the footer ended
 * with the content and bare background showed underneath. The mechanic is the
 * standard one: `<body>` is a min-full-height flex column, the route content
 * grows, the footer sits at the bottom edge. Asserted on the rendered markup so
 * a class edit on either side cannot silently drop it again.
 */

vi.mock("next/font/google", () => ({
  Inter: () => ({ variable: "font-inter" }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "ru",
  getMessages: async () => ({}),
  getTranslations: async () => (key: string) => key,
}));
vi.mock("next-intl", () => ({
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("../components/theme-watcher", () => ({ ThemeWatcher: () => null }));
vi.mock("../lib/shell-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/shell-config")>()),
  academyShellConfig: (_t: unknown, doctorOrigin: string) => ({ doctorOrigin }),
}));
const nav = vi.hoisted(() => ({ pathname: "/webinars" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("../lib/theme", () => ({ THEME_INIT_SCRIPT: "" }));
vi.mock("@ds/storefront-shell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/storefront-shell")>()),
  StorefrontFooter: ({ config }: { config: { doctorOrigin: string } }) => (
    <footer
      data-testid="storefront-footer"
      data-doctor-origin={config.doctorOrigin}
    />
  ),
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));

import RootLayout from "./layout";

beforeEach(() => {
  vi.stubEnv(
    "DOCTOR_PUBLIC_ORIGIN",
    "https://doctor-pr-7.stage.doctor.school/",
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function renderLayout(): Promise<Document> {
  const tree = await RootLayout({
    children: <p data-testid="route-content">short page</p>,
    chrome: <header data-testid="chrome" />,
  });
  return new DOMParser().parseFromString(
    renderToStaticMarkup(tree),
    "text/html",
  );
}

describe("008 EARS-14 (#2228): the root layout pins the footer to the viewport bottom", () => {
  it("EARS-14.1: <body> is a min-full-height flex column", async () => {
    const doc = await renderLayout();
    const body = doc.body.classList;
    expect(body.contains("min-h-screen")).toBe(true);
    expect(body.contains("flex")).toBe(true);
    expect(body.contains("flex-col")).toBe(true);
  });

  it("EARS-14.2: the route content grows (flex-1) and the footer follows it as the last body child", async () => {
    const doc = await renderLayout();
    const content = doc.querySelector('[data-testid="route-content"]');
    const growing = content?.closest(".flex-1");
    expect(growing, "route content sits inside a flex-1 area").not.toBeNull();
    // The chrome header stays OUTSIDE the growing area — it must not stretch.
    expect(growing?.querySelector('[data-testid="chrome"]')).toBeNull();
    const footer = doc.querySelector('[data-testid="storefront-footer"]');
    expect(footer).not.toBeNull();
    expect(growing?.contains(footer!)).toBe(false);
    expect(
      growing!.compareDocumentPosition(footer!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      "footer comes after the growing area",
    ).toBeTruthy();
  });
});

describe("#2664: the root layout owns the page's one main landmark", () => {
  it("#2664: a storefront route's content sits in exactly one top-level main", async () => {
    nav.pathname = "/webinars";
    const doc = await renderLayout();
    const mains = doc.querySelectorAll("main");
    expect(mains).toHaveLength(1);
    expect(
      mains[0]!.querySelector('[data-testid="route-content"]'),
    ).not.toBeNull();
    // The landmark carries the sticky-footer fill (EARS-14.2) and leaves the
    // chrome header and the footer outside it.
    expect(mains[0]!.classList.contains("flex-1")).toBe(true);
    expect(mains[0]!.querySelector('[data-testid="chrome"]')).toBeNull();
    expect(
      mains[0]!.querySelector('[data-testid="storefront-footer"]'),
    ).toBeNull();
  });

  it("#2664: on the webinar room the layout opens no main — RoomShell owns the room's landmark", async () => {
    nav.pathname = "/webinars/some-slug/room";
    const doc = await renderLayout();
    expect(doc.querySelectorAll("main")).toHaveLength(0);
    expect(
      doc.querySelector('[data-testid="route-content"]')?.closest(".flex-1"),
    ).not.toBeNull();
  });

  it("#2664 / 029 EARS-1: on / the storefront footer is the one footer, after the main — a single top-level contentinfo", async () => {
    nav.pathname = "/";
    const doc = await renderLayout();
    const main = doc.querySelector("main")!;
    const footers = doc.querySelectorAll("footer");
    expect(footers).toHaveLength(1);
    expect(footers[0]!.getAttribute("data-testid")).toBe("storefront-footer");
    expect(footers[0]!.closest("main")).toBeNull();
    expect(
      main.compareDocumentPosition(footers[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      "the footer comes after the main",
    ).toBeTruthy();
  });
});

describe("017 EARS-12 (#3147): the footer crossing leaves for the ENVIRONMENT's doctor storefront", () => {
  it("EARS-12: the root layout hands the host config the doctor origin read from the running container's env", async () => {
    const doc = await renderLayout();
    expect(
      doc
        .querySelector('[data-testid="storefront-footer"]')
        ?.getAttribute("data-doctor-origin"),
    ).toBe("https://doctor-pr-7.stage.doctor.school");
  });

  it("EARS-12: an environment without DOCTOR_PUBLIC_ORIGIN refuses by name instead of linking to production", async () => {
    vi.stubEnv("DOCTOR_PUBLIC_ORIGIN", "");
    await expect(renderLayout()).rejects.toThrow(/DOCTOR_PUBLIC_ORIGIN/);
  });
});
