"use client";

/** How long one playlist may take: a request that hangs is not an answer. */
const PLAYLIST_ANSWER_MS = 10_000;

async function read(url: string, signal: AbortSignal): Promise<string> {
  // One signal out of two by hand: older Safari has no `AbortSignal.any`.
  const stop = new AbortController();
  const abort = () => stop.abort();
  const timer = setTimeout(abort, PLAYLIST_ANSWER_MS);
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort);
  try {
    const res = await fetch(url, {
      // The provider's CDN, never the platform: no cookie of ours goes there.
      credentials: "omit",
      // A held copy of a live playlist would hide its end.
      cache: "no-store",
      signal: stop.signal,
    });
    if (!res.ok) throw new Error("the playlist was refused");
    return await res.text();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

/**
 * 006 EARS-24 — is the stream behind this HLS address over? Only the end mark of
 * its media playlist (`#EXT-X-ENDLIST`, RFC 8216 §4.3.3.4) says yes; a playlist
 * that cannot be read says nothing, so the answer is no.
 */
export async function streamIsOver(
  masterSource: string,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    let lines = (await read(masterSource, signal)).split(/\r?\n/);
    const variants = lines.findIndex((l) => l.startsWith("#EXT-X-STREAM-INF"));
    if (variants >= 0) {
      const first = lines
        .slice(variants + 1)
        .find((l) => l.trim() !== "" && !l.startsWith("#"));
      if (!first) return false;
      const media = new URL(first.trim(), masterSource).href;
      lines = (await read(media, signal)).split(/\r?\n/);
    }
    return lines.some((l) => l.trim() === "#EXT-X-ENDLIST");
  } catch {
    return false;
  }
}
