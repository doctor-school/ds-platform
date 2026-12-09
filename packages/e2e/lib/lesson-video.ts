import { fileURLToPath } from "node:url";

/**
 * A short lesson video for a live upload into a `video` step (024 V-27): 8 s,
 * 320×180, H.264 baseline + a mono AAC tone, `faststart`, ~84 KB — a generated
 * test pattern (ffmpeg `testsrc2` + `sine`), no real person and no content. Kept
 * tiny on purpose: every stage main run sends its own copy into the stage
 * Kinescope project, where nothing deletes it (024 EARS-55), so the size is the
 * per-run accumulation.
 */
export const LESSON_VIDEO_PATH: string = fileURLToPath(
  new URL("../fixtures/lesson-video.mp4", import.meta.url),
);

/** Its length in seconds — the `video` step's typed length (`payload.durationSec`). */
export const LESSON_VIDEO_DURATION_SEC = 8;
