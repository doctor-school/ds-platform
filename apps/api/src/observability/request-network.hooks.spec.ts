import { describe, expect, it } from "vitest";
import { buildRefusalLogLine } from "./request-network.hooks.js";
import { currentIp24, requestNetworkStore } from "./request-network.context.js";
import { withRequestNetwork } from "../auth/session/auth-audit.ledger.js";

describe("buildRefusalLogLine (#4331 api.refusal stdout line)", () => {
  const base = { requestId: "req-1", ip24: "203.0.113.0/24" };

  it("writes one line per 401/403/429 with the route template and the body code", () => {
    for (const status of [401, 403, 429]) {
      expect(
        buildRefusalLogLine({
          ...base,
          status,
          routeTemplate: "/v1/admin/events/:id",
          payload: JSON.stringify({ code: "csrf_mismatch", message: "x" }),
        }),
      ).toEqual({
        evt: "api.refusal",
        status,
        route: "/v1/admin/events/:id",
        reason: "csrf_mismatch",
        requestId: "req-1",
        ip24: "203.0.113.0/24",
      });
    }
  });

  it("falls back to the body message, and to null for a non-JSON body", () => {
    expect(
      buildRefusalLogLine({
        ...base,
        status: 401,
        routeTemplate: "/v1/admin/auth/login",
        payload: JSON.stringify({ message: "invalid credentials" }),
      })?.reason,
    ).toBe("invalid credentials");
    expect(
      buildRefusalLogLine({
        ...base,
        status: 401,
        routeTemplate: undefined,
        payload: "<html>",
      }),
    ).toMatchObject({ reason: null, route: "unmatched" });
  });

  it("writes nothing for a non-refusal status", () => {
    for (const status of [200, 204, 400, 404, 500]) {
      expect(
        buildRefusalLogLine({
          ...base,
          status,
          routeTemplate: "/v1/x",
          payload: "{}",
        }),
      ).toBeNull();
    }
  });
});

describe("withRequestNetwork (#4331 ip24 on every auth.* row)", () => {
  const row = {
    eventType: "auth.session.rejected",
    subjectId: null,
    sid: null,
    reason: "fingerprint_mismatch",
    metadata: { tier: "admin" },
  };

  it("stamps the request's masked network inside a request scope", () => {
    requestNetworkStore.run(
      { ip24: "198.51.100.0/24", requestId: "r", receivedAt: null },
      () => {
        expect(currentIp24()).toBe("198.51.100.0/24");
        expect(withRequestNetwork(row).metadata).toEqual({
          tier: "admin",
          ip24: "198.51.100.0/24",
        });
      },
    );
  });

  it("keeps an explicit ip24 and adds nothing outside a request", () => {
    const explicit = { ...row, metadata: { ip24: "203.0.113.0/24" } };
    requestNetworkStore.run(
      { ip24: "198.51.100.0/24", requestId: "r", receivedAt: null },
      () => {
        expect(withRequestNetwork(explicit).metadata).toEqual({
          ip24: "203.0.113.0/24",
        });
      },
    );
    expect(withRequestNetwork(row)).toEqual(row);
  });

  it("leaves auth.mfa.reset unstamped (011 LD-2 shape identity with the break-glass row)", () => {
    const reset = { ...row, eventType: "auth.mfa.reset", reason: null };
    requestNetworkStore.run(
      { ip24: "198.51.100.0/24", requestId: "r", receivedAt: null },
      () => {
        expect(withRequestNetwork(reset)).toEqual(reset);
      },
    );
  });
});
