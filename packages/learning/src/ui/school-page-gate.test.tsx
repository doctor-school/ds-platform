import { beforeEach, describe, expect, it, vi } from "vitest";

const school = vi.hoisted(() => vi.fn());
const client = vi.hoisted(() => vi.fn());
const NOT_FOUND = new Error("NEXT_NOT_FOUND");

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
  useRouter: () => ({}),
}));
vi.mock("../client/index", async (original) => ({
  ...(await original<typeof import("../client/index")>()),
  createLearningClient: client.mockImplementation(() => ({ school })),
}));

const { LearningClientError } = await import("../client/index");
const { SchoolPageGate } = await import("./pages");

const gate = () =>
  SchoolPageGate({
    params: Promise.resolve({ schoolSlug: "no-such-school" }),
    children: "the page",
  });

describe("023 EARS-4 (#4550): the 404 is answered above the route's loading boundary", () => {
  beforeEach(() => {
    school.mockReset();
  });

  it("EARS-4: an unknown or unpublished school is not-found before the page renders", async () => {
    school.mockRejectedValue(new LearningClientError(404, null, null));
    await expect(gate()).rejects.toBe(NOT_FOUND);
  });

  it("EARS-4: a published school lets the page through", async () => {
    school.mockResolvedValue({});
    await expect(gate()).resolves.toBe("the page");
  });

  it("EARS-4: any other failed read is left to the page", async () => {
    school.mockRejectedValue(new LearningClientError(503, null, null));
    await expect(gate()).resolves.toBe("the page");
  });

  it("EARS-4: the school read has a time limit, because the response waits for it", async () => {
    school.mockResolvedValue({});
    await gate();
    const sent = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", sent);
    await client.mock.lastCall![0].fetch("http://api.test/school", {});
    vi.unstubAllGlobals();
    expect(sent.mock.lastCall![1].signal).toBeInstanceOf(AbortSignal);
  });
});
