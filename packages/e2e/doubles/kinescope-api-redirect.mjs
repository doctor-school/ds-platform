/**
 * Loaded with `node --import` before the api: its calls to `api.kinescope.io` go to
 * the double at `KINESCOPE_DOUBLE_URL` (`kinescope-api.mjs`). A preload, so that the
 * api has no setting that could send the real token to another host.
 */
const target = process.env.KINESCOPE_DOUBLE_URL;
const real = globalThis.fetch;
if (target)
  globalThis.fetch = (input, init) =>
    typeof input === "string" && input.startsWith("https://api.kinescope.io/")
      ? real(target + input.slice("https://api.kinescope.io".length), init)
      : real(input, init);
