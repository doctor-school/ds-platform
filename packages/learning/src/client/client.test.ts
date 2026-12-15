import { describe, expect, it, vi } from "vitest";
import type { PointsAccount } from "@ds/schemas";

import {
  createLearningClient,
  LearningClientError,
  pointsPlateBalances,
} from "./index";

// 024 EARS-14 — the course path and step screen mount the 025 points plate over
// the caller's own account read `GET /v1/me/points`.

const ACCOUNT: PointsAccount = {
  personId: "00000000-0000-4000-8000-000000000001",
  pul: { unit: "Pul", available: 120, reserved: 30 },
  bre: 34,
  con: 12,
  advance: { open: 0, remaining: 0 },
  status: "open",
};

describe("the points read for the plate", () => {
  it("EARS-14: reads the caller's own account from GET /v1/me/points with the forwarded session", async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(ACCOUNT), { status: 200 }),
    );
    const client = createLearningClient({
      baseUrl: "http://api",
      headers: { cookie: "s=1" },
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(await client.myPoints()).toEqual(ACCOUNT);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api/v1/me/points");
    expect(init.headers).toMatchObject({ cookie: "s=1" });
  });

  it("EARS-14: the plate shows the Pul the person may spend, Bre and Con", () => {
    expect(pointsPlateBalances(ACCOUNT)).toEqual({
      pul: 120,
      bre: 34,
      con: 12,
    });
  });
});

const LESSON = "00000000-0000-4000-8000-0000000000a1";
const STEP = "00000000-0000-4000-8000-0000000000b1";
const AT = "2026-12-14T09:00:00.000Z";

function clientAnswering(status: number, body: unknown) {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify(body), { status }),
  );
  return {
    client: createLearningClient({
      baseUrl: "http://api",
      fetch: fetch as unknown as typeof globalThis.fetch,
    }),
    request: () => {
      const [url, init] = fetch.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      return {
        url,
        method: init.method,
        key: new Headers(init.headers).get("idempotency-key"),
        body: JSON.parse(init.body as string) as unknown,
      };
    },
  };
}

/** The problem body the API's `LearningProblemFilter` sends (024-design §7). */
const KEY = "5f0f6f0e-7f0a-4f5e-9d0e-2f6b1c3d4e5f";
const problem = (status: number, errorCode: string, path?: string) => ({
  type: `https://errors.doctor.school/${errorCode.toLowerCase().replace(/_/g, "-")}`,
  title: errorCode,
  status,
  detail: "refused",
  instance: `/v1/me/learning/steps/${STEP}/feedback`,
  errorCode,
  traceId: "0af7651916cd43dd8448eb211c80319c",
  ...(path ? { errors: [{ path, message: "refused" }] } : {}),
});

describe("the lesson rating and the step feedback", () => {
  it("024 EARS-23: rates a lesson with PUT /v1/me/learning/lessons/{id}/rating", async () => {
    const answer = { lessonId: LESSON, stars: 4, at: AT };
    const { client, request } = clientAnswering(200, answer);
    expect(await client.rateLesson(LESSON, { stars: 4 })).toEqual(answer);
    expect(request()).toEqual({
      url: `http://api/v1/me/learning/lessons/${LESSON}/rating`,
      method: "PUT",
      key: null,
      body: { stars: 4 },
    });
  });

  it("024 EARS-23: sends feedback with POST /v1/me/learning/steps/{id}/feedback under its Idempotency-Key", async () => {
    const answer = { id: LESSON, stepId: STEP, at: AT };
    const { client, request } = clientAnswering(201, answer);
    expect(await client.sendFeedback(STEP, { text: "Полезно" }, KEY)).toEqual(
      answer,
    );
    expect(request()).toEqual({
      url: `http://api/v1/me/learning/steps/${STEP}/feedback`,
      method: "POST",
      key: KEY,
      body: { text: "Полезно" },
    });
  });

  it("024 EARS-23: a refusal carries the status, the problem's `errorCode` and its body", async () => {
    const body = problem(422, "LEARNING_FEEDBACK_NOT_TAKEN", "stepId");
    const { client } = clientAnswering(422, body);
    const refused = await client
      .sendFeedback(STEP, { text: "Отзыв" }, KEY)
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(LearningClientError);
    expect(refused).toMatchObject({
      status: 422,
      code: "LEARNING_FEEDBACK_NOT_TAKEN",
      body,
    });
  });

  it("024 EARS-18: a refused test start carries LEARNING_ATTEMPT_UNAVAILABLE, so the screen says why", async () => {
    const { client } = clientAnswering(
      409,
      problem(409, "LEARNING_ATTEMPT_UNAVAILABLE"),
    );
    await expect(client.startAttempt(STEP)).rejects.toMatchObject({
      status: 409,
      code: "LEARNING_ATTEMPT_UNAVAILABLE",
    });
  });

  it("024 EARS-23: a failure without a problem body has no code", async () => {
    const { client } = clientAnswering(502, null);
    await expect(
      client.rateLesson(LESSON, { stars: 1 }),
    ).rejects.toMatchObject({ status: 502, code: null });
  });
});
