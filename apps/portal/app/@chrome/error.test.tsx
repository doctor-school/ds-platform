// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ErrorBoundaryHandler } from "next/dist/client/components/error-boundary";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ChromeError from "./error";

/**
 * #1652 — the Academy header's own boundary, inside the one Next wraps the slot
 * in: a failed header leaves its place empty beside the page, and a new render
 * of the layout (`router.refresh()`) reads it again.
 */
const header = { fails: true, renders: 0 };
function Header() {
  header.renders += 1;
  if (header.fails) throw new Error("the header fails");
  return <header>Шапка</header>;
}
const slot = () => (
  <StrictMode>
    <ErrorBoundaryHandler pathname="/webinars" errorComponent={ChromeError}>
      <Header />
    </ErrorBoundaryHandler>
    <main>Страница</main>
  </StrictMode>
);
const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));

beforeEach(() => {
  Object.assign(header, { fails: true, renders: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("#1652: a failed Academy header", () => {
  it("leaves its place empty and the page in place", async () => {
    render(slot());
    await settle();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.getByRole("main")).toBeTruthy();
  });

  it("comes back when the layout is rendered again and the header works", async () => {
    const { rerender } = render(slot());
    await settle();
    header.fails = false;
    rerender(slot());
    await settle();
    expect(screen.getByRole("banner").textContent).toBe("Шапка");
  });

  it("is tried once per render of the layout while it keeps failing, never in a loop", async () => {
    const { rerender } = render(slot());
    await settle();
    const atRest = header.renders;
    await settle();
    expect(header.renders).toBe(atRest);
    rerender(slot());
    await settle();
    const tried = header.renders;
    expect(tried).toBeGreaterThan(atRest);
    await settle();
    expect(header.renders).toBe(tried);
    expect(screen.queryByRole("banner")).toBeNull();
  });
});
