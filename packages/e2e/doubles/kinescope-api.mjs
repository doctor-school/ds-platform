/**
 * A double of `api.kinescope.io` for the live calls of a broadcast (007
 * EARS-29…34): CI and the cloud have no Kinescope. It answers over HTTP as it was
 * measured on #4987, so the api runs its real client; every answer about a live
 * event carries the secrets of that event, as Kinescope's do.
 *
 *   node packages/e2e/doubles/kinescope-api.mjs            # 127.0.0.1:4599
 *   NODE_OPTIONS="--import=<abs>/packages/e2e/doubles/kinescope-api-redirect.mjs" \
 *     KINESCOPE_DOUBLE_URL=http://127.0.0.1:4599 <start the api>
 *
 * A spec drives it at `/__double`: `GET` the state, `POST` a partial `plan`.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

/** The secrets of every event of the double: known, so a leak can be searched for. */
export const FAKE_STREAM_KEY = "fake-stream-key-of-the-double";
export const FAKE_SRT_PASSPHRASE = "fake-srt-passphrase-of-the-double";
export const FAKE_SERVER = "rtmp://fake-ingest.kinescope.double/live";

const NOTHING_TO_END = 400223;

export class KinescopeDouble {
  /** Every live event, in the order of creation. */
  events = [];
  /** `"METHOD /path"` of every call, in order. */
  calls = [];
  plan = {
    /** Kinescope answers nothing at all. */
    silent: false,
    /** The list of events answers nothing: a lookup decides nothing. */
    lookupSilent: false,
    /** The DRM callback is not confirmed. */
    drmRefused: false,
    /**
     * One outcome per create, in order; then `accept`. `lost`: no answer, no event.
     * `created`: no answer, the event exists. `twice`: no answer, two events exist.
     */
    creates: [],
  };
  #clock = Date.parse("2026-12-30T00:00:00Z");

  /** `null` = the connection is dropped without an answer. */
  handle(method, url, body) {
    const { pathname, searchParams } = new URL(url, "https://api.kinescope.io");
    this.calls.push(`${method} ${pathname}`);
    if (this.plan.silent) return null;
    if (/^\/v1\/drm\/auth\/[^/]+$/.test(pathname) && method === "PUT")
      return this.plan.drmRefused
        ? { status: 500, json: {} }
        : { status: 200, json: { data: {} } };
    if (pathname === "/v2/live/events") {
      if (method === "POST") return this.#create(body);
      if (this.plan.lookupSilent) return null;
      const data = this.events.filter(
        (e) => e.parent_id === searchParams.get("project_id"),
      );
      return {
        status: 200,
        json: {
          data: Number(searchParams.get("page") ?? 1) === 1 ? data : [],
          meta: { pagination: { page: 1, per_page: 100, total: data.length } },
        },
      };
    }
    const [, id, complete] =
      /^\/v2\/live\/events\/([^/]+)(\/complete)?$/.exec(pathname) ?? [];
    const event = this.events.find((e) => e.id === id);
    if (!event) return { status: 404, json: { error: { code: 404001 } } };
    if (complete) {
      if (!event.on_air)
        return { status: 400, json: { error: { code: NOTHING_TO_END } } };
      event.on_air = false;
    }
    if (method === "DELETE")
      this.events = this.events.filter((e) => e !== event);
    return { status: 200, json: { data: event } };
  }

  #create(body) {
    const next = this.plan.creates.shift() ?? "accept";
    if (next === "refuse")
      return {
        status: 400,
        // A refusal that quotes the secrets: nothing of it may travel on.
        json: {
          error: { code: 400001, message: `bad ${FAKE_STREAM_KEY}` },
          streamkey: FAKE_STREAM_KEY,
        },
      };
    if (next === "lost") return null;
    const event = this.#add(body);
    if (next === "twice") this.#add(body);
    return next === "accept" ? { status: 200, json: { data: event } } : null;
  }

  #add(body) {
    this.#clock += 1000;
    const event = {
      ...body,
      id: randomUUID(),
      created_at: new Date(this.#clock).toISOString(),
      on_air: false,
      rtmp_link: FAKE_SERVER,
      streamkey: FAKE_STREAM_KEY,
      srt_link: "srt://fake-ingest.kinescope.double",
      srt_passphrase: FAKE_SRT_PASSPHRASE,
    };
    this.events.push(event);
    return event;
  }

  /** The double as the `fetchImpl` of the api's own client, in one process. */
  fetch = (url, init) => {
    const answer = this.handle(
      init.method,
      url,
      init.body ? JSON.parse(init.body) : undefined,
    );
    return answer
      ? Promise.resolve(Response.json(answer.json, { status: answer.status }))
      : Promise.reject(new TypeError("fetch failed"));
  };
}

async function bodyOf(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text === "" ? undefined : JSON.parse(text);
}

export function serveKinescopeDouble(port, double = new KinescopeDouble()) {
  return createServer(async (request, response) => {
    const body = await bodyOf(request);
    let answer;
    if (request.url === "/__double") {
      if (request.method === "POST") Object.assign(double.plan, body);
      // Without the secrets: a spec's report may print this.
      const events = double.events.map(({ id, name, on_air }) => ({
        id,
        name,
        on_air,
      }));
      answer = {
        status: 200,
        json: { plan: double.plan, calls: double.calls, events },
      };
    } else answer = double.handle(request.method, request.url, body);
    if (!answer) return request.socket.destroy();
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.json));
  }).listen(port, "127.0.0.1");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  serveKinescopeDouble(Number(process.env.KINESCOPE_DOUBLE_PORT ?? 4599));
