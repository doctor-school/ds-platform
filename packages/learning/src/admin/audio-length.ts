// 024 EARS-28 — the length a podcast form prefills, read by the browser from
// the picked file's own metadata before anything is uploaded.

const READ_TIMEOUT_MS = 10_000;

/**
 * Whole seconds, rounded down: a length past the recording's real end could
 * never be listened to in full (EARS-10). Null = the browser cannot tell.
 */
export function readAudioLength(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement("audio");
    const finish = (length: number | null) => {
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      URL.revokeObjectURL(url);
      resolve(length);
    };
    const timer = setTimeout(() => finish(null), READ_TIMEOUT_MS);
    audio.preload = "metadata";
    audio.onloadedmetadata = () =>
      finish(
        Number.isFinite(audio.duration)
          ? Math.max(1, Math.floor(audio.duration))
          : null,
      );
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}
