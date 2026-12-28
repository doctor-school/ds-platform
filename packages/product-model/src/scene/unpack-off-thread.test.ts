import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelFileError } from "./unpack";
import { unpackOffThread } from "./unpack-off-thread";
import type { UnpackAnswer } from "./unpack.worker";

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((event: { data: UnpackAnswer }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  readonly postMessage = vi.fn();
  readonly terminate = vi.fn();
  constructor() {
    FakeWorker.last = this;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("unpacking away from the main thread", () => {
  const start = (signal?: AbortSignal) => {
    vi.stubGlobal("Worker", FakeWorker);
    const file = new ArrayBuffer(8);
    return { file, answer: unpackOffThread(file, signal) };
  };

  it("EARS-8: the file goes to a worker without a copy, and the worker ends with its answer", async () => {
    const { file, answer } = start();
    const { last } = FakeWorker;
    expect(last.postMessage).toHaveBeenCalledWith(file, [file]);
    const parts = new Map();
    last.onmessage?.({ data: { parts } });
    await expect(answer).resolves.toBe(parts);
    expect(last.terminate).toHaveBeenCalled();
  });

  it("EARS-2: a damaged file, a worker that does not start and a browser without workers are refused", async () => {
    const damaged = start();
    FakeWorker.last.onmessage?.({ data: { error: "cut" } });
    await expect(damaged.answer).rejects.toThrow(ModelFileError);

    const silent = start();
    FakeWorker.last.onerror?.({ message: "" });
    await expect(silent.answer).rejects.toThrow(ModelFileError);
    expect(FakeWorker.last.terminate).toHaveBeenCalled();

    vi.stubGlobal("Worker", undefined);
    await expect(unpackOffThread(new ArrayBuffer(8))).rejects.toThrow();
  });

  it("EARS-10: leaving the page ends the worker", async () => {
    const leave = new AbortController();
    const { answer } = start(leave.signal);
    leave.abort();
    await expect(answer).rejects.toThrow();
    expect(FakeWorker.last.terminate).toHaveBeenCalled();
  });
});
