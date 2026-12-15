import { describe, expect, it, vi } from "vitest";

import { AUTH_SESSION_PATH, readBrowserSession } from "./session-read.js";

const claims = { sub: "person", roles: ["doctor_guest"], mfa: false };

describe("the browser's session read", () => {
  it("003 EARS-73 / 024 EARS-16: callers at one moment share one request; a later call is a new one", async () => {
    const doFetch = vi.fn(async () => ({
      status: 200,
      json: async () => claims,
    }));
    const both = await Promise.all([
      readBrowserSession(doFetch),
      readBrowserSession(doFetch),
    ]);
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(doFetch).toHaveBeenCalledWith(
      AUTH_SESSION_PATH,
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
    expect(both).toEqual([
      { status: 200, claims },
      { status: 200, claims },
    ]);
    await readBrowserSession(doFetch);
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("003 EARS-73 / 024 EARS-16: a refusal carries no claims, and a transport failure does not stick", async () => {
    await expect(
      readBrowserSession(async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toThrow("Failed to fetch");
    await expect(
      readBrowserSession(async () => ({ status: 401, json: async () => ({}) })),
    ).resolves.toEqual({ status: 401, claims: null });
  });
});
