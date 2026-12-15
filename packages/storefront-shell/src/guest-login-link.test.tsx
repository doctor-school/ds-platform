// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/**
 * 003 EARS-61 — the storefront «Войти» opens the entry as a top-level document
 * navigation. A Next router link prefetches its target in a production build;
 * prefetching an entry would mint a sign-in transaction (and an IdP auth
 * request) per guest page view and overwrite the in-flight `__Host-ds_oidc_tx`
 * of a real click. `next/link` is replaced by a marker so a router link shows.
 */
vi.mock("next/link", () => ({
  default: ({ href, ...rest }: { href: string }) => (
    <a data-router-link="" href={href} {...rest} />
  ),
}));
const nav = vi.hoisted(() => ({ pathname: "/webinars", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { GuestLoginLink, guestLoginHref } from "./guest-login-link";

const landed = (href: string) =>
  new URL(href, "https://doctor.test").searchParams.get("returnTo");

describe("GuestLoginLink", () => {
  it("003 EARS-61: «Войти» is a plain, non-prefetching document link to the entry", () => {
    render(<GuestLoginLink loginHref="/login" label="Войти" />);
    const login = screen.getByTestId("shell-login");
    expect(login.tagName).toBe("A");
    expect(login).toHaveAttribute("href", "/login");
    expect(login).not.toHaveAttribute("data-router-link");
    // The browser follows it: no client router takes the click over.
    expect(fireEvent.click(login)).toBe(true);
  });

  it("017 EARS-1 · 020 LD-4 (#3308): on an event page the hybrid tab rides the land-only return", () => {
    nav.pathname = "/events/ahilles-042";
    nav.search = "mode=online&utm_source=mail";
    render(<GuestLoginLink loginHref="/login" label="Войти" />);
    expect(landed(screen.getByTestId("shell-login").getAttribute("href")!)).toBe(
      "/events/ahilles-042?mode=online&intent=land",
    );
  });
});

describe("GuestLoginLink on the learning pages (#4801)", () => {
  const STEP = "/courses/osnovy-prp/steps/0b6a4c1e-4f6f-4b8e-9d1a-2f0c3e5d7a90";
  const ROOTS = { courses: "/courses", schools: "/schools" };
  const hrefOn = (pathname: string, search = "") => {
    nav.pathname = pathname;
    nav.search = search;
    const { unmount } = render(
      <GuestLoginLink loginHref="/login" label="Войти" learningRoots={ROOTS} />,
    );
    const href = screen.getByTestId("shell-login").getAttribute("href")!;
    unmount();
    return href;
  };

  it("017 EARS-1 · 024 EARS-22 · 023 EARS-8: a course path, a step and a school ride as themselves", () => {
    for (const page of ["/courses/osnovy-prp", STEP, "/schools/orto"]) {
      expect(landed(hrefOn(page))).toBe(page);
    }
  });

  it("017 EARS-1 · 023 EARS-7: the school's interest marker and any other query never ride the header link", () => {
    for (const search of ["capture=interest", "mode=online", "utm_source=mail"]) {
      expect(landed(hrefOn("/schools/orto", search))).toBe("/schools/orto");
    }
  });

  it("017 EARS-1: a foreign or malformed page, and a page of no family, keep the bare sign-in route", () => {
    for (const page of [
      "//evil.example/courses/x",
      "/courses/../account",
      "/courses/%2e%2e/account",
      "/courses-evil/x",
      "/",
      "/feed/cardiology",
      "/events/ahilles-042/room",
      "/login",
    ]) {
      expect(hrefOn(page)).toBe("/login");
    }
  });

  it("017 EARS-1 · 024 EARS-27: a host that mounts no learning page carries none", () => {
    for (const roots of [undefined, {}]) {
      expect(guestLoginHref("/login", STEP, null, roots)).toBe("/login");
    }
  });
});

describe("guestLoginHref", () => {
  it("017 EARS-1 · 020 LD-4 (#3308): an event page keeps its validated tab, both hosts", () => {
    for (const page of ["/events/ahilles-042", "/webinars/ahilles-042"]) {
      for (const mode of ["online", "offline"]) {
        expect(landed(guestLoginHref("/login", page, mode))).toBe(
          `${page}?mode=${mode}&intent=land`,
        );
      }
    }
  });

  it("017 EARS-1 · 020 LD-4 (#3308): an unknown or absent tab drops only the tab, never the page", () => {
    for (const mode of [null, undefined, "", "ONLINE", "hybrid", "online&x=1"]) {
      expect(landed(guestLoginHref("/login", "/events/ahilles-042", mode))).toBe(
        "/events/ahilles-042?intent=land",
      );
    }
  });

  it("017 EARS-1 (#3308): a page that is no event page carries nothing, tab or not", () => {
    for (const page of ["/events", "/webinars", "/", "/login", "/room/ahilles-042"]) {
      expect(guestLoginHref("/login", page, "online")).toBe("/login");
    }
  });
});
