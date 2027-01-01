/**
 * Loaded with `node --import` before the api: its calls to `api.kinescope.io` go to
 * the double at `KINESCOPE_DOUBLE_URL` (`kinescope-api.mjs`), and a call to any other
 * Kinescope host is refused here. A preload, so that the api has no setting that
 * could send the real token to another host.
 */
const double = process.env.KINESCOPE_DOUBLE_URL;
const real = globalThis.fetch;
const API = "https://api.kinescope.io/";

if (double)
  globalThis.fetch = (input, init) => {
    // A `Request` carries its address in `url`; a string and a `URL` are one.
    const url = String(input.url ?? input);
    if (url.startsWith(API))
      return real(`${double}/${url.slice(API.length)}`, init);
    if (new URL(url).hostname.endsWith("kinescope.io"))
      return Promise.reject(new TypeError("no Kinescope here"));
    return real(input, init);
  };
