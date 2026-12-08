// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STREAM_PROVIDERS, type LearningVideoUpload } from "@ds/schemas";

import { LessonCompositionScreen } from "./lesson-composition";
import { VIDEO_UPLOAD_POLL_MS, VideoUploadField } from "./video-upload";
import { putVideoPartXhr, uploadVideoParts } from "./video-upload-parts";
import { AID, fakeTransport, lesson, refusal, videoStep, videoUploadRead } from "./__tests__/fixtures";

// 024 EARS-45 / EARS-46 — the `VideoUpload` field: the browser PUTs the file's
// parts to the presigned URLs, shows its own uploaded share, completes with the
// storage's ETags, and from then on shows the state the step read carries
// (`sending`, `processing`, `done`, `error` with its reason) and «Отправить
// заново» when the master is stored.

const PROVIDERS = Object.fromEntries(STREAM_PROVIDERS.map((p) => [p, `Площадка ${p}`])) as Record<
  (typeof STREAM_PROVIDERS)[number],
  string
>;

const FILE = () => new File(["0123456789"], "lekciya.mp4", { type: "video/mp4" });

function mountLesson(transport = fakeTransport()) {
  render(<LessonCompositionScreen lessonId={AID.lesson} transport={transport} providerLabels={PROVIDERS} />);
  return transport;
}

const field = () => screen.findByTestId(`step-${AID.s1}-video`);

function pick(root: HTMLElement, file: File) {
  fireEvent.change(within(root).getByLabelText("Видеофайл"), { target: { files: [file] } });
}

describe("024 VideoUpload (EARS-45, EARS-46)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("EARS-45: a video step uploads its file part by part with the browser's share, completes with every ETag and re-reads the lesson", async () => {
    const transport = fakeTransport();
    const onChanged = vi.fn();
    const sent: { url: string; text: string }[] = [];
    let release: (() => void) | undefined;
    const putPart = vi.fn(async (url: string, body: Blob, onSent: (n: number) => void) => {
      sent.push({ url, text: await body.text() });
      onSent(body.size);
      if (url.endsWith("part-1")) await new Promise<void>((r) => (release = r));
      return `"etag-${url.slice(-1)}"`;
    });
    render(
      <VideoUploadField
        id={`step-${AID.s1}`}
        stepId={AID.s1}
        upload={null}
        editable
        busy={false}
        port={transport}
        putPart={putPart}
        onChanged={onChanged}
      />,
    );
    const root = await field();
    expect(within(root).getByText("Видео ещё не загружали.")).toBeInTheDocument();
    pick(root, FILE());
    fireEvent.click(within(root).getByRole("button", { name: "Загрузить видео" }));
    // The first part is in flight: 4 of 10 bytes → the browser's own share.
    await waitFor(() => expect(within(root).getByText(/^Загружено 40\s%$/)).toBeInTheDocument());
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveAttribute("data-state", "uploading");
    expect(transport.startVideoUpload).toHaveBeenCalledWith(AID.s1, {
      fileName: "lekciya.mp4",
      contentType: "video/mp4",
      sizeBytes: 10,
    });
    act(() => release!());
    await waitFor(() => expect(transport.completeVideoUpload).toHaveBeenCalled());
    // Each part is its own slice of the file, sent in part-number order.
    expect(sent).toEqual([
      { url: "https://storage.example/part-1", text: "0123" },
      { url: "https://storage.example/part-2", text: "4567" },
    ]);
    expect(transport.completeVideoUpload).toHaveBeenCalledWith(AID.upload, {
      parts: [
        { partNumber: 1, etag: '"etag-1"' },
        { partNumber: 2, etag: '"etag-2"' },
      ],
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("EARS-45: after the upload completes the field goes straight to the handed-off state — never back to «Видео ещё не загружали.» while the lesson is re-read", async () => {
    const transport = fakeTransport();
    let finishRead: (() => void) | undefined;
    function Host() {
      const [upload, setUpload] = useState<LearningVideoUpload | null>(null);
      return (
        <VideoUploadField
          id={`step-${AID.s1}`}
          stepId={AID.s1}
          upload={upload}
          editable
          busy={false}
          port={transport}
          putPart={async (_url, body, onSent) => {
            onSent(body.size);
            return '"etag"';
          }}
          onChanged={() =>
            new Promise<void>((resolve) => {
              finishRead = () => {
                setUpload(videoUploadRead({ state: "sending" }));
                resolve();
              };
            })
          }
        />
      );
    }
    render(<Host />);
    const root = await field();
    pick(root, FILE());
    fireEvent.click(within(root).getByRole("button", { name: "Загрузить видео" }));
    await waitFor(() => expect(transport.completeVideoUpload).toHaveBeenCalled());
    await waitFor(() => expect(finishRead).toBeDefined());
    // The re-read is in flight: the field still shows the finished upload.
    expect(within(root).queryByText("Видео ещё не загружали.")).toBeNull();
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveAttribute("data-state", "uploading");
    await act(async () => finishRead!());
    expect(within(root).queryByText("Видео ещё не загружали.")).toBeNull();
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveAttribute("data-state", "sending");
  });

  it("EARS-45: a file the API refuses (size over the limit, not a video) is named in words and nothing is sent", async () => {
    const transport = fakeTransport({
      startVideoUpload: vi.fn(async () => {
        throw refusal("VALIDATION_FAILED", [{ path: "sizeBytes", message: "too big" }], 422);
      }),
    });
    const putPart = vi.fn();
    render(
      <VideoUploadField
        id={`step-${AID.s1}`}
        stepId={AID.s1}
        upload={null}
        editable
        busy={false}
        port={transport}
        putPart={putPart}
        onChanged={vi.fn()}
      />,
    );
    const root = await field();
    pick(root, FILE());
    fireEvent.click(within(root).getByRole("button", { name: "Загрузить видео" }));
    expect(await within(root).findByText("Файл больше допустимого размера.")).toBeInTheDocument();
    expect(putPart).not.toHaveBeenCalled();
  });

  it("EARS-45: a part the storage does not confirm with an ETag fails the upload — nothing is completed", async () => {
    const transport = fakeTransport();
    render(
      <VideoUploadField
        id={`step-${AID.s1}`}
        stepId={AID.s1}
        upload={null}
        editable
        busy={false}
        port={transport}
        putPart={vi.fn(async () => {
          throw new Error("no readable ETag");
        })}
        onChanged={vi.fn()}
      />,
    );
    const root = await field();
    pick(root, FILE());
    fireEvent.click(within(root).getByRole("button", { name: "Загрузить видео" }));
    expect(
      await within(root).findByText("Файл не загрузился в хранилище — проверьте соединение и загрузите заново."),
    ).toBeInTheDocument();
    expect(transport.completeVideoUpload).not.toHaveBeenCalled();
  });

  it.each([
    ["sending", "Передаётся в Kinescope · lekciya.mp4 · 700 МБ"],
    ["processing", "Kinescope обрабатывает видео · lekciya.mp4 · 700 МБ"],
    ["done", "Готово — видео играет в уроке · lekciya.mp4 · 700 МБ"],
  ] as const)("EARS-46: the composition screen shows a video step's latest upload %s", async (state, line) => {
    mountLesson(
      fakeTransport({
        lesson: vi.fn(async () => lesson({ steps: [videoStep({ videoUpload: videoUploadRead({ state }) })] })),
      }),
    );
    const root = await field();
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveTextContent(line);
    expect(within(root).queryByRole("button", { name: "Отправить заново" })).toBeNull();
  });

  it("EARS-46: an error shows its reason and «Отправить заново» resends the stored master, then the lesson is re-read", async () => {
    const transport = mountLesson(
      fakeTransport({
        lesson: vi.fn(async () =>
          lesson({
            steps: [
              videoStep({
                videoUpload: videoUploadRead({ state: "error", errorReason: "processing-failed", resendable: true }),
              }),
            ],
          }),
        ),
      }),
    );
    const root = await field();
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveTextContent(
      "Ошибка: Kinescope не смог обработать видео · lekciya.mp4 · 700 МБ",
    );
    const reads = transport.lesson.mock.calls.length;
    fireEvent.click(within(root).getByRole("button", { name: "Отправить заново" }));
    await waitFor(() => expect(transport.resendVideoUpload).toHaveBeenCalledWith(AID.upload));
    await waitFor(() => expect(transport.lesson.mock.calls.length).toBeGreaterThan(reads));
  });

  it("EARS-46: an abandoned upload offers no resend — the file is uploaded again", async () => {
    mountLesson(
      fakeTransport({
        lesson: vi.fn(async () =>
          lesson({
            steps: [videoStep({ videoUpload: videoUploadRead({ state: "error", errorReason: "abandoned" }) })],
          }),
        ),
      }),
    );
    const root = await field();
    expect(within(root).getByTestId(`step-${AID.s1}-video-state`)).toHaveTextContent(
      "Ошибка: загрузка не завершилась — загрузите файл заново",
    );
    expect(within(root).queryByRole("button", { name: "Отправить заново" })).toBeNull();
    expect(within(root).getByRole("button", { name: "Загрузить видео" })).toBeInTheDocument();
  });

  it("EARS-46: while Kinescope has the video the screen re-reads it until the state moves on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onChanged = vi.fn();
    render(
      <VideoUploadField
        id={`step-${AID.s1}`}
        stepId={AID.s1}
        upload={videoUploadRead({ state: "processing" })}
        editable
        busy={false}
        port={fakeTransport()}
        onChanged={onChanged}
      />,
    );
    act(() => vi.advanceTimersByTime(VIDEO_UPLOAD_POLL_MS));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("EARS-4: a publish refused for a video not yet done names the step in words", async () => {
    mountLesson(
      fakeTransport({
        lesson: vi.fn(async () => lesson({ steps: [videoStep({ videoUpload: videoUploadRead() })] })),
        publishLesson: vi.fn(async () => {
          throw refusal("PUBLISH_REQUIREMENTS_NOT_MET", [{ path: "steps.0.videoUpload", message: "not done" }]);
        }),
      }),
    );
    await field();
    fireEvent.click(screen.getByRole("button", { name: "Опубликовать урок" }));
    expect(await screen.findByTestId("publish-refusal")).toHaveTextContent(
      "Шаг 1 «Разбор ЭКГ»: видео ещё не готово в Kinescope — дождитесь «Готово».",
    );
  });
});

describe("024 EARS-45 — the part PUT and its ETag", () => {
  afterEach(() => vi.unstubAllGlobals());

  class FakeXhr {
    static etag: string | null = '"abc"';
    static status = 200;
    upload: { onprogress?: (e: { loaded: number }) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    status = 0;
    method = "";
    url = "";
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    getResponseHeader(name: string) {
      return name === "ETag" ? FakeXhr.etag : null;
    }
    send() {
      this.upload.onprogress?.({ loaded: 2 });
      this.status = FakeXhr.status;
      this.onload?.();
    }
  }

  it("EARS-45: the storage's ETag of the part is read from the PUT response", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    FakeXhr.etag = '"abc"';
    const sent: number[] = [];
    await expect(putVideoPartXhr("https://s/p1", new Blob(["1234"]), (n) => sent.push(n))).resolves.toBe('"abc"');
    expect(sent).toEqual([2, 4]);
  });

  it("EARS-45: a response whose ETag the browser cannot read is a failed part, never a guessed one", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    FakeXhr.etag = null;
    await expect(putVideoPartXhr("https://s/p1", new Blob(["1234"]), () => {})).rejects.toThrow("no readable ETag");
  });

  it("EARS-45: the share rises with the bytes sent across parts and ends at 100 %", async () => {
    const shares: number[] = [];
    await uploadVideoParts(
      new Blob(["0123456789"]),
      { partSizeBytes: 5, parts: [{ partNumber: 2, url: "b" }, { partNumber: 1, url: "a" }] },
      (p) => shares.push(p),
      async (_url, body, onSent) => {
        onSent(body.size);
        return "e";
      },
    );
    expect(shares).toEqual([0, 50, 100]);
  });
});
