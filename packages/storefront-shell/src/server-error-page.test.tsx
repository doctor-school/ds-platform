import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { NOT_FOUND_COPY } from "./copy/not-found";
import { SERVER_ERROR_COPY } from "./copy/server-error";
import {
  StandaloneServerError,
  StorefrontGlobalError,
  StorefrontServerError,
} from "./server-error-page";

/**
 * #1652 — the failed-page state of the platform's one error page: the retry
 * re-reads the server data, the way home stays, the page is never indexed.
 */
beforeEach(() => router.refresh.mockReset());

const retryButton = () =>
  screen.getByRole("button", { name: SERVER_ERROR_COPY.retry });

describe("server error page", () => {
  it("shows the heading, the line, the retry and one way out — the host home", () => {
    render(<StorefrontServerError reset={() => {}} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      SERVER_ERROR_COPY.title,
    );
    expect(screen.getByText(SERVER_ERROR_COPY.text)).toBeInTheDocument();
    expect(retryButton()).toBeInTheDocument();
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/");
    expect(links[0]!.textContent).toBe(NOT_FOUND_COPY.home);
  });

  it("re-reads the server data on the retry, then clears the boundary", async () => {
    const calls: string[] = [];
    router.refresh.mockImplementation(() => calls.push("refresh"));
    render(<StorefrontServerError reset={() => calls.push("reset")} />);
    await act(async () => fireEvent.click(retryButton()));
    expect(calls).toEqual(["refresh", "reset"]);
  });

  it("keeps the focus on the retry when it fails again, and takes it only then", async () => {
    const { rerender } = render(
      <StorefrontServerError key="1" reset={() => {}} />,
    );
    expect(document.activeElement).toBe(document.body);
    retryButton().focus();
    rerender(<StorefrontServerError key="2" reset={() => {}} />);
    expect(document.activeElement).toBe(retryButton());
    rerender(<p>the page</p>);
    await Promise.resolve();
    rerender(<StorefrontServerError key="3" reset={() => {}} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("titles the tab and keeps the page out of the index", () => {
    render(<StorefrontServerError reset={() => {}} />);
    expect(document.title).toBe(SERVER_ERROR_COPY.pageTitle);
    expect(
      document.querySelector('meta[name="robots"]')?.getAttribute("content"),
    ).toBe("noindex, nofollow");
  });

  it("leaves the landmark to the host frame, and draws its own where there is none", () => {
    const framed = render(<StorefrontServerError reset={() => {}} />);
    expect(screen.queryByRole("main")).toBeNull();
    framed.unmount();
    render(<StandaloneServerError reset={() => {}} />);
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });
});

describe("server error page without a root layout", () => {
  const document_ = (followSystemTheme: boolean) =>
    new DOMParser().parseFromString(
      renderToStaticMarkup(
        <StorefrontGlobalError
          html={{ className: "font-inter" }}
          followSystemTheme={followSystemTheme}
        />,
      ),
      "text/html",
    );

  it("is a whole Russian document in the host's font, with the same state in it", () => {
    const doc = document_(true);
    expect(doc.documentElement.lang).toBe("ru");
    expect(doc.documentElement.className).toBe("font-inter");
    expect(doc.querySelectorAll("main h1")).toHaveLength(1);
    expect(doc.querySelector("h1")?.textContent).toBe(SERVER_ERROR_COPY.title);
    expect(doc.querySelector('a[href="/"]')).not.toBeNull();
  });

  it("shows the retry at work and keeps the focus on it until the document is replaced", async () => {
    // jsdom has no navigation: the document stays, as it does while a slow one loads.
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<StorefrontGlobalError html={{}} followSystemTheme={false} />);
    retryButton().focus();
    await act(async () => fireEvent.click(retryButton()));
    expect(retryButton()).toHaveAttribute("aria-busy", "true");
    expect(retryButton()).toHaveAttribute("aria-disabled", "true");
    expect(retryButton().querySelector("svg")).not.toBeNull();
    expect(document.activeElement).toBe(retryButton());
  });

  it("boots the host's own theme: the system scheme only where the host follows it", () => {
    const script = (follow: boolean) =>
      document_(follow).querySelector("body script")?.textContent ?? "";
    expect(script(true)).toContain("prefers-color-scheme");
    expect(script(false)).toContain("ds-theme");
    expect(script(false)).not.toContain("prefers-color-scheme");
  });
});
