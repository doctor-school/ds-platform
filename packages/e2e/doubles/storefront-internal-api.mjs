// The upstream double of the storefronts' backend-free Playwright tiers
// (#3172): answers the API's storefront-only internal transaction endpoint
// (`POST /v1/internal/oidc/transaction`, 003 EARS-61, shaped by
// `StorefrontTransactionResponseSchema`) so the built storefront's real sign-in
// entries (`/login`, `/register`, `/reset`, `/verify`) answer their `303` with
// no api, IdP or DB.
//
// The double holds the storefront's bearer like the API does: a request
// without `Authorization: Bearer <STOREFRONT_DOUBLE_TOKEN>` is refused `401`.
// `GET /__transactions` returns every accepted transaction body in order, so a
// spec asserts what the entry asked for (door, return path, intent).
// `GET /__requests` returns every OTHER request the double received
// (`{ method, path, cookie }`, in order), so a tier that points the
// storefront's SERVER-side reads here (`API_PROXY_TARGET`) can assert what a
// route read upstream — and what it did not (029 V-8, #4244).
//
// Env: STOREFRONT_DOUBLE_PORT (listen port), STOREFRONT_DOUBLE_TOKEN (bearer),
// STOREFRONT_DOUBLE_AUTHORIZE (the authorize URL base the answer points at).
import { createServer } from "node:http";

const PORT = Number(process.env.STOREFRONT_DOUBLE_PORT ?? 3217);
const TOKEN = process.env.STOREFRONT_DOUBLE_TOKEN ?? "storefront-double-token";
const AUTHORIZE =
  process.env.STOREFRONT_DOUBLE_AUTHORIZE ??
  "https://idp.invalid/oauth/v2/authorize";

const transactions = [];
const requests = [];

function json(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw));
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/health") return json(res, 200, { status: "ok" });
  if (url.pathname === "/__transactions") return json(res, 200, transactions);
  if (url.pathname === "/__requests") return json(res, 200, requests);
  requests.push({
    method: req.method,
    path: url.pathname,
    cookie: req.headers.cookie ?? "",
  });
  if (
    url.pathname === "/v1/internal/oidc/transaction" &&
    req.method === "POST"
  ) {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      return json(res, 401, { message: "internal bearer refused" });
    }
    const raw = (await readBody(req)) || "{}";
    // 003 EARS-72 (#3379): a transaction naming `refuse-429`,
    // `refuse-429-bare` or `refuse-503` (as its return path or event target)
    // is refused like the API's per-IP limit (429, with or without
    // `Retry-After`) or an API failure (503).
    if (raw.includes("refuse-429-bare")) {
      return json(res, 429, { message: "Too Many Requests" });
    }
    if (raw.includes("refuse-429")) {
      return json(
        res,
        429,
        { message: "Too Many Requests" },
        { "retry-after": "105" },
      );
    }
    if (raw.includes("refuse-503")) {
      return json(res, 503, { message: "Service Unavailable" });
    }
    const body = JSON.parse(raw);
    transactions.push(body);
    const txId = `tx-${transactions.length}`;
    const authorize = new URL(AUTHORIZE);
    authorize.searchParams.set("client_id", `${body.client}-client`);
    authorize.searchParams.set("state", txId);
    return json(res, 200, { txId, authorizeUrl: authorize.toString() });
  }
  json(res, 404, { message: "not in the storefront entry double" });
}).listen(PORT, "127.0.0.1");
