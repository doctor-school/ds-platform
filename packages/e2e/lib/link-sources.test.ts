import { golden } from "@ds/db/seed/golden";
import { describe, expect, it } from "vitest";

import type { NavigationModel } from "../navigation-model.js";
import { linkSources } from "./link-sources.js";

const MODEL: NavigationModel = [
  {
    id: "events",
    label: "",
    href: "/events",
    landing: { h1: "x" },
    audience: "both",
  },
  {
    id: "login",
    label: "",
    href: "/login",
    landing: { h1: "x" },
    audience: "guest",
  },
];
const ROUTES = ["/", "/auth/refused", "/events", "/events/[slug]", "/new/[id]"];

describe("linkSources", () => {
  it("is every page the two other walks open, once each", () => {
    expect(linkSources("doctor", ROUTES, MODEL, "guest")).toEqual([
      { name: "/", address: "/", status: 200 },
      { name: "/auth/refused", address: "/auth/refused", status: 404 },
      { name: "/events", address: "/events", status: 200 },
      {
        name: "/events/[slug]",
        address: `/events/${golden.events.upcoming.slug}`,
        status: 200,
      },
      { name: "/login", address: "/login", status: 200 },
    ]);
  });

  it("offers a doctor no menu item of a guest", () => {
    expect(
      linkSources("doctor", ROUTES, MODEL, "doctor").map((s) => s.name),
    ).not.toContain("/login");
  });
});
