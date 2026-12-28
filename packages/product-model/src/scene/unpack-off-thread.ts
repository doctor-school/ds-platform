import { ModelFileError, type ModelPart } from "./unpack";
import type { UnpackAnswer } from "./unpack.worker";

/**
 * Unpacks the model file in a worker: on the main thread it takes seconds on a
 * phone, and the page has to scroll meanwhile (053 EARS-8). It rejects without
 * workers and on any error in one, and the page stays with its text.
 */
export function unpackOffThread(
  file: ArrayBuffer,
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, ModelPart>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL("./unpack.worker.ts", import.meta.url), {
      type: "module",
    });
    const refuse = (cause: unknown) => {
      worker.terminate();
      reject(cause);
    };
    signal?.addEventListener("abort", () => refuse(signal.reason), {
      once: true,
    });
    worker.onerror = (event) =>
      refuse(new ModelFileError(event.message || "the worker did not start"));
    worker.onmessage = ({ data }: MessageEvent<UnpackAnswer>) => {
      if ("error" in data) return refuse(new ModelFileError(data.error));
      worker.terminate();
      resolve(data.parts);
    };
    worker.postMessage(file, [file]);
  });
}
