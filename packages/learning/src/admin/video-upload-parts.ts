import type { StartLearningVideoUploadResponse } from "@ds/schemas";

// 024 EARS-45 (design §10.2) — the browser's half of the lesson video upload:
// every presigned part URL gets its slice of the file by `PUT`, straight into
// the private DS bucket (never through the API), and the storage's `ETag` of
// each part is what the API completes the multipart upload with. The uploaded
// share is the browser's own count of the bytes sent — no server contract
// carries it (EARS-46 shows it only to the person uploading).

/** PUTs one part and answers the storage's `ETag` of it. */
export type PutVideoPart = (
  url: string,
  body: Blob,
  onSent: (bytes: number) => void,
) => Promise<string>;

/** A part the storage refused, or answered without a readable `ETag`. */
export class VideoPartFailed extends Error {
  constructor(
    readonly partNumber: number,
    reason: string,
  ) {
    super(`video part ${partNumber}: ${reason}`);
  }
}

/**
 * The real part PUT: an `XMLHttpRequest`, because `fetch` reports no upload
 * progress. The `ETag` is read from the response — the bucket's CORS rule must
 * expose it (`ExposeHeaders: ETag`), or the browser hides it and the part is
 * a failure, never a guessed value.
 */
export const putVideoPartXhr: PutVideoPart = (url, body, onSent) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => {
      const etag = xhr.getResponseHeader("ETag");
      if (xhr.status >= 200 && xhr.status < 300 && etag) {
        onSent(body.size);
        resolve(etag);
      } else
        reject(new Error(etag ? `status ${xhr.status}` : "no readable ETag"));
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new Error("aborted"));
    xhr.send(body);
  });

/**
 * Sends every part in part-number order and answers the `{ partNumber, etag }`
 * list the complete call takes. `onShare` gets the whole-percent share of the
 * file sent so far, rising only.
 */
export async function uploadVideoParts(
  file: Blob,
  start: Pick<StartLearningVideoUploadResponse, "partSizeBytes" | "parts">,
  onShare: (percent: number) => void,
  put: PutVideoPart = putVideoPartXhr,
): Promise<{ partNumber: number; etag: string }[]> {
  const done: { partNumber: number; etag: string }[] = [];
  let before = 0;
  let shown = -1;
  const report = (bytes: number) => {
    const percent = Math.min(100, Math.floor((bytes / Math.max(1, file.size)) * 100));
    if (percent > shown) {
      shown = percent;
      onShare(percent);
    }
  };
  report(0);
  const parts = [...start.parts].sort((a, b) => a.partNumber - b.partNumber);
  for (const { partNumber, url } of parts) {
    const from = (partNumber - 1) * start.partSizeBytes;
    const slice = file.slice(from, Math.min(file.size, from + start.partSizeBytes));
    try {
      const etag = await put(url, slice, (sent) => report(before + Math.min(sent, slice.size)));
      done.push({ partNumber, etag });
    } catch (error) {
      throw new VideoPartFailed(partNumber, error instanceof Error ? error.message : "failed");
    }
    before += slice.size;
    report(before);
  }
  return done;
}
