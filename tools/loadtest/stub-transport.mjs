// Test helper: replaces what `timedFetch` of lib.mjs sends with — `fetch`, and the
// node:http / node:https of a navigation — so that a sign-in test which names a
// production host can never reach it. Not replaced: `http.get` and `WebSocket`.

import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { mock } from "node:test";

/** `answer(url, init)` returns a `Response`. Returns the function that restores all. */
export function stubTransport(answer) {
  const request = (url, init, onResponse) => {
    const req = new EventEmitter();
    req.end = async () => {
      try {
        const res = await answer(String(url), init);
        const incoming = Readable.from([Buffer.from(await res.text())]);
        incoming.statusCode = res.status;
        incoming.rawHeaders = [...res.headers].flat();
        onResponse(incoming);
      } catch (error) {
        req.emit("error", error);
      }
    };
    return req;
  };
  const stubs = [
    mock.method(globalThis, "fetch", async (url, init = {}) =>
      answer(String(url), init),
    ),
    mock.method(http, "request", request),
    mock.method(https, "request", request),
  ];
  return () => stubs.forEach((stub) => stub.mock.restore());
}
