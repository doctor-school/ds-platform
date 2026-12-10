import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACADEMY_AUTH_FLOW } from "@ds/auth-flow/hosts";

import { InvestorsRoute } from "./investors-route";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("034 InvestorsRoute", () => {
  it("EARS-3: renders the page and its form for a visitor with no session read — the form needs no account", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <InvestorsRoute
        config={{ authFlow: ACADEMY_AUTH_FLOW, homeHref: "/" }}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Инвесторам" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("form", { name: "Обсудить проект — оставить заявку" }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
