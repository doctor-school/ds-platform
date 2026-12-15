import { afterEach, describe, expect, it, vi } from "vitest";
import { learningAdminTransport } from "./learning-admin-transport";

// 024 EARS-28 / EARS-29 (#4011) — the admin host's learning transport speaks the
// 012 admin write contract: a fresh `Idempotency-Key` on every write, `If-Match`
// of the version the screen rendered from on every write after a create, the
// step file as multipart with its one `file` part, and a refusal thrown as the
// problem body the screens read.

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

const ID = "00000000-0000-4000-8000-000000000001";

function stubFetch(status = 200, body: unknown = {}) {
  const stub = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  globalThis.fetch = stub as unknown as typeof fetch;
  return stub;
}

const headersOf = (init: RequestInit | undefined) =>
  init?.headers as Record<string, string>;

describe("learningAdminTransport", () => {
  it("023 EARS-26: edits and publishes a school under its If-Match", async () => {
    const stub = stubFetch();
    await learningAdminTransport.updateSchool(ID, { title: "Школа" }, 3);
    await learningAdminTransport.publishSchool(ID, 4);
    const [editUrl, edit] = stub.mock.calls[0]!;
    expect(editUrl).toBe(`/v1/admin/learning/schools/${ID}`);
    expect(edit?.method).toBe("PATCH");
    expect(headersOf(edit)["if-match"]).toBe('W/"3"');
    expect(JSON.parse(String(edit?.body))).toEqual({ title: "Школа" });
    const [publishUrl, publish] = stub.mock.calls[1]!;
    expect(publishUrl).toBe(`/v1/admin/learning/schools/${ID}/publish`);
    expect(headersOf(publish)["if-match"]).toBe('W/"4"');
    expect(headersOf(publish)["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("024 EARS-28: reads one page of a lesson's feedback", async () => {
    const page = { data: [], total: 200, page: 3, pageSize: 20 };
    const stub = stubFetch(200, page);
    await expect(learningAdminTransport.lessonFeedback(ID, 3)).resolves.toEqual(
      page,
    );
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/lessons/${ID}/feedback?page=3`);
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
  });

  it("023 EARS-27: orders a school's courses and a course's modules under the parent's If-Match", async () => {
    const stub = stubFetch();
    await learningAdminTransport.reorderCourses(ID, [ID], 2);
    await learningAdminTransport.reorderModules(ID, [ID], 5);
    await learningAdminTransport.updateModule(ID, { title: "Модуль" }, 1);
    expect(stub.mock.calls.map(([u, i]) => [u, i?.method])).toEqual([
      [`/v1/admin/learning/schools/${ID}/course-order`, "PUT"],
      [`/v1/admin/learning/courses/${ID}/module-order`, "PUT"],
      [`/v1/admin/learning/modules/${ID}`, "PATCH"],
    ]);
    expect(headersOf(stub.mock.calls[1]![1])["if-match"]).toBe('W/"5"');
  });

  it("023 EARS-27: reads a school's courses through the course list", async () => {
    const stub = stubFetch(200, { data: [] });
    expect(await learningAdminTransport.schoolCourses(ID)).toEqual([]);
    expect(stub.mock.calls[0]![0]).toBe(`/v1/admin/learning/courses?schoolId=${ID}`);
  });

  it("EARS-4: publishes a lesson under its If-Match with a fresh idempotency key", async () => {
    const stub = stubFetch();
    await learningAdminTransport.publishLesson(ID, 4);
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/lessons/${ID}/publish`);
    expect(init?.method).toBe("POST");
    expect(headersOf(init)["if-match"]).toBe('W/"4"');
    expect(headersOf(init)["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("EARS-28: a create carries no If-Match; its body is the request JSON", async () => {
    const stub = stubFetch(201);
    await learningAdminTransport.createStep({
      lessonId: ID,
      type: "download",
      title: "Памятка",
      durationMin: 3,
      payload: { fileName: "a.pdf" },
    });
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe("/v1/admin/learning/steps");
    expect(headersOf(init)["if-match"]).toBeUndefined();
    expect(JSON.parse(String(init?.body))).toMatchObject({ type: "download" });
  });

  it("EARS-28: uploads a step file as multipart with the one `file` part under the step's If-Match", async () => {
    const stub = stubFetch();
    const file = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    await learningAdminTransport.setStepMedia(ID, file, 2);
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/steps/${ID}/media`);
    expect(init?.method).toBe("PUT");
    expect(headersOf(init)["if-match"]).toBe('W/"2"');
    expect(headersOf(init)["idempotency-key"]).toBeDefined();
    expect((init?.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("024 EARS-28: rewrites a test's questions with a PATCH of the step under its If-Match", async () => {
    const stub = stubFetch();
    const payload = { kind: "exit", questions: [] };
    await learningAdminTransport.updateStep(ID, { payload }, 3);
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/steps/${ID}`);
    expect(init?.method).toBe("PATCH");
    expect(headersOf(init)["if-match"]).toBe('W/"3"');
    expect(JSON.parse(String(init?.body))).toEqual({ payload });
  });

  it("024 EARS-32: uploads a question image as multipart with its `file` and `alt` parts under the test step's If-Match", async () => {
    const stub = stubFetch();
    const file = new File([new Uint8Array([137, 80])], "knee.png", { type: "image/png" });
    await learningAdminTransport.setQuestionMedia(ID, file, "МРТ колена", 4);
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/questions/${ID}/media`);
    expect(init?.method).toBe("PUT");
    expect(headersOf(init)["if-match"]).toBe('W/"4"');
    expect(headersOf(init)["idempotency-key"]).toBeDefined();
    const form = init?.body as FormData;
    expect(form.get("file")).toBeInstanceOf(File);
    expect(form.get("alt")).toBe("МРТ колена");
  });

  it("024 EARS-28: puts and removes a card's image under the step's If-Match", async () => {
    const stub = stubFetch();
    const file = new File(["x"], "p.png", { type: "image/png" });
    await learningAdminTransport.setCardImage(ID, "card-1", file, "Зубец P", 4);
    await learningAdminTransport.removeCardImage(ID, "card-1", 5);
    const [putUrl, put] = stub.mock.calls[0]!;
    expect(putUrl).toBe(`/v1/admin/learning/steps/${ID}/cards/card-1/image`);
    expect(put?.method).toBe("PUT");
    expect(headersOf(put)["if-match"]).toBe('W/"4"');
    expect((put?.body as FormData).get("alt")).toBe("Зубец P");
    const [deleteUrl, del] = stub.mock.calls[1]!;
    expect(deleteUrl).toBe(putUrl);
    expect(del?.method).toBe("DELETE");
    expect(headersOf(del)["if-match"]).toBe('W/"5"');
  });

  it("024 EARS-28: reports the share of a step file sent, under the same headers, and throws a refusal's problem body", async () => {
    const sent: Record<string, string> = {};
    class FakeXhr {
      static reply = { status: 200, body: { version: 3 } as unknown };
      upload: { onprogress?: (e: unknown) => void } = {};
      onload?: () => void;
      status = 0;
      responseText = "";
      withCredentials = false;
      open = vi.fn();
      setRequestHeader = (name: string, value: string) => {
        sent[name] = value;
      };
      getResponseHeader = () => "application/json";
      send = () => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 3 });
        this.status = FakeXhr.reply.status;
        this.responseText = JSON.stringify(FakeXhr.reply.body);
        this.onload?.();
      };
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    try {
      const file = new File(["ID3"], "a.mp3", { type: "audio/mpeg" });
      const onShare = vi.fn();
      await expect(
        learningAdminTransport.setStepMedia(ID, file, 2, onShare),
      ).resolves.toEqual({ version: 3 });
      expect(onShare).toHaveBeenCalledWith(33);
      expect(sent["if-match"]).toBe('W/"2"');
      expect(sent["idempotency-key"]).toBeDefined();
      FakeXhr.reply = {
        status: 422,
        body: {
          errorCode: "MEDIA_INVALID",
          errors: [{ path: "file", message: "not audio" }],
        },
      };
      await expect(
        learningAdminTransport.setStepMedia(ID, file, 2, onShare),
      ).rejects.toMatchObject({
        errorCode: "MEDIA_INVALID",
        fieldErrors: [{ path: "file", message: "not audio" }],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("EARS-29: applies a preset on a course layer still at version 0", async () => {
    const stub = stubFetch();
    await learningAdminTransport.applyPreset("course", ID, ID, 0);
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/rules/course/${ID}/apply-preset`);
    expect(headersOf(init)["if-match"]).toBe('W/"0"');
    expect(JSON.parse(String(init?.body))).toEqual({ presetId: ID });
  });

  it("EARS-4: a refused publish is thrown as the problem body with its field errors", async () => {
    stubFetch(409, {
      errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
      errors: [{ path: "exitTest", message: "the rules require an exit test" }],
    });
    await expect(learningAdminTransport.publishLesson(ID, 1)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
      fieldErrors: [{ path: "exitTest", message: "the rules require an exit test" }],
    });
  });
  it("024 EARS-42: sets a series part's source under the step's If-Match and reads the expert registry", async () => {
    const PART = "00000000-0000-4000-8000-000000000002";
    let stub = stubFetch();
    await learningAdminTransport.setSeriesPartSource(
      ID,
      PART,
      { provider: "rutube", embedRef: "0123456789abcdef0123456789abcdef", durationSec: 130 },
      7,
    );
    const [url, init] = stub.mock.calls[0]!;
    expect(url).toBe(`/v1/admin/learning/steps/${ID}/parts/${PART}/source`);
    expect(init?.method).toBe("PUT");
    expect(headersOf(init)["if-match"]).toBe('W/"7"');
    stub = stubFetch(200, {
      data: [{ id: ID, slug: "krivov", name: "Кривов М. М.", professionalRole: null, status: "published", version: 1, updatedAt: "" }],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    expect(await learningAdminTransport.experts("Крив")).toEqual([{ id: ID, name: "Кривов М. М." }]);
    expect(String(stub.mock.calls[0]![0])).toBe(
      `/v1/admin/experts?status=published&pageSize=20&q=${encodeURIComponent("Крив")}`,
    );
    stub = stubFetch(200, { id: ID, name: "Кривов М. М.", photoUrl: "https://cdn.example/a.webp", initials: "КМ", status: "published" });
    expect(await learningAdminTransport.expert(ID)).toEqual({
      id: ID,
      name: "Кривов М. М.",
      photoUrl: "https://cdn.example/a.webp",
      initials: "КМ",
    });
    expect(String(stub.mock.calls[0]![0])).toBe(`/v1/admin/experts/${ID}`);
  });
});
