// tools/deploy/lib/retrying-fetch.mjs — `fetch` for the release pre-flight's reads
// (#4844): a network failure is asked again a bounded number of times, an answer
// that decides something is returned at once. Reads only (GET / HEAD).
//
// A refused pre-flight is not dispatched again for its SHA, so one dropped
// connection used to hold a good release until the next green `main`.

/** The waits before the 2nd, 3rd and 4th attempt. */
export const RETRY_DELAYS_MS = Object.freeze([2_000, 5_000, 15_000]);

/** The time limit of one attempt. */
export const ATTEMPT_TIMEOUT_MS = 10_000;

/** A server that cannot answer now; every other status is its answer. */
const isTransient = (status) => status === 429 || status >= 500;

/** undici says only «fetch failed»; what happened is in `cause`. */
export function causeOf(err) {
  if (err?.name === "TimeoutError") return "no answer in time";
  const cause = err?.cause;
  const detail = cause?.code ?? cause?.message;
  const message = err instanceof Error ? err.message : String(err);
  return detail ? `${message}: ${detail}` : message;
}

/**
 * A `fetch` that repeats a read on no connection, a time-out, 429 or 5xx. The body
 * is read inside the attempt, so a connection lost half-way is repeated too. After
 * the last attempt it throws a line that names the kind of failure, the host and the cause.
 */
export function retryingFetch({
  fetchImpl = fetch,
  delaysMs = RETRY_DELAYS_MS,
  timeoutMs = ATTEMPT_TIMEOUT_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  return async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET" && method !== "HEAD")
      throw new Error(`retryingFetch repeats reads only, not ${method}`);
    for (let attempt = 0; ; attempt += 1) {
      let problem;
      try {
        const res = await fetchImpl(url, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const body = await res.arrayBuffer();
        if (!isTransient(res.status))
          return new Response(body.byteLength > 0 ? body : null, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          });
        problem = `HTTP ${res.status}`;
      } catch (err) {
        problem = causeOf(err);
      }
      if (attempt >= delaysMs.length)
        throw new Error(
          `network or server failure, not a refusal: ${new URL(url).host} gave no usable answer in ${attempt + 1} attempts (last: ${problem})`,
        );
      await sleep(delaysMs[attempt]);
    }
  };
}
