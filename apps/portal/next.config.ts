import path from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

import { PUBLISHED_FILES } from "@ds/product-model/assets";
import { bffApiRewrite } from "@ds/schemas/internal-api";
import createNextIntlPlugin from "next-intl/plugin";

const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * next-intl plugin (#177). Points at the single-locale request config
 * (`i18n/request.ts`, fixed `ru`). No `[locale]` routing or middleware — the
 * portal is RU-only with no switcher, so this is the minimal non-routing setup.
 */
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

/**
 * Same-origin BFF proxy upstream (#131, EARS-8 invariant). The session is carried
 * by the `__Host-ds_session` cookie, which `__Host-` LOCKS to the exact origin
 * that set it (no Domain attribute — see `apps/api/.../session.cookie.ts`). So the
 * portal must serve the BFF under its OWN origin: every auth form fetches the
 * relative `/v1/auth/*` path with `credentials: "include"`, Next rewrites it to
 * this upstream server-side, and the `Set-Cookie` comes back on the portal's
 * origin where `__Host-` accepts it. No CORS, no cross-origin cookie, no token in
 * JS. The upstream is env-driven so dev (local api on :3000) and prod (internal
 * service URL) differ by config only; the default targets the api's local port.
 */
const API_PROXY_TARGET = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

const config: NextConfig = {
  reactStrictMode: true,
  // Self-host as a Node container, no Vercel runtime (ADR-0004 §2.3 / §18).
  output: "standalone",
  // Pin the file-tracing root to the monorepo root (two levels up from apps/portal).
  // Next infers the root from the nearest lockfile; in a pnpm workspace that is the
  // repo root, but pinning it makes the standalone layout DETERMINISTIC — the server
  // entry lands at apps/portal/server.js with the traced node_modules nested under
  // the app, exactly the path the on-box Docker image COPYs (apps/portal/Dockerfile,
  // DSO-100). Without this Next may warn about an inferred workspace root and, on a
  // machine with a stray lockfile, root the trace elsewhere and break the COPY.
  outputFileTracingRoot: path.join(configDir, "../../"),
  // The published legal texts of `@ds/legal-content` are READ AT RUNTIME with
  // `fs` (028 EARS-12: a document exists because its file exists), so Next's
  // module tracer — which follows imports, never a `join()` computed at runtime —
  // leaves them out of the standalone output. `apps/portal/Dockerfile` ships ONLY
  // that output, so without this include the production image has an empty
  // /documents list and every /documents/:slug answers 404, while every local
  // `next dev` and every jsdom test passes. Turbopack rewrites the loader's
  // `import.meta.url` to its source path under the tracing root, which is why the
  // files must land at `<standalone>/packages/legal-content/documents/`; the glob
  // below is what puts them there.
  outputFileTracingIncludes: {
    "/documents": ["../../packages/legal-content/documents/**"],
    "/documents/[slug]": ["../../packages/legal-content/documents/**"],
    // 033 EARS-6 — «Подать заявку» stamps the form with the consent's version tag.
    "/apply": ["../../packages/legal-content/documents/**"],
  },
  // Consume @ds/design-system as source (.tsx) — owned-code shadcn model,
  // no separate build step for the internal package (ADR-0004 §6).
  // `@ds/storefront-shell` (#2180) is the same shape — the shared chrome ships
  // .tsx sources whose "use client" boundaries only become real client
  // components once Next transpiles them; left out, its hook-bearing parts are
  // pulled into the SSR graph and the render dies with
  // «useState is not a function». `@ds/account` (#2073) mounts `/account`, and
  // its cabinet reads the `@ds/congress-submissions/client` section read on a
  // host that configures one — both ship .tsx/.ts sources. `@ds/room-page`
  // (#2073) mounts `/webinars/:slug/room` and ships its client wrapper as .tsx.
  // `@ds/applications` (033) mounts `/apply` and ships its form as .tsx.
  // `@ds/product-model` (053) holds the `/model` page and ships .ts/.tsx.
  transpilePackages: [
    "@ds/account",
    "@ds/applications",
    "@ds/auth-flow",
    "@ds/congress-submissions",
    "@ds/design-system",
    "@ds/event-page",
    "@ds/events-storefront",
    "@ds/listing",
    "@ds/product-model",
    "@ds/room",
    "@ds/room-page",
    "@ds/storefront-shell",
  ],
  // Reverse-proxy the live `/v1/*` BFF under the portal origin so the `__Host-`
  // session cookie is set/sent same-origin (see API_PROXY_TARGET above). The
  // capture covers the whole versioned api surface (`/v1/auth/*` today) so the
  // portal never needs CORS or an absolute api URL in client code.
  async rewrites() {
    return [
      // ADR-0015 §4 req 2: the shared source refuses the internal API prefix.
      bffApiRewrite(API_PROXY_TARGET),
    ];
  },
  // 003 EARS-44 leak control: `/login` may carry a Congress hand-off reference
  // in its query until the page strips it, so no request leaving it may send
  // that address as a Referer.
  async headers() {
    return [
      {
        source: "/login",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      // 053 EARS-10: the files of the 3D model carry a hash of their content, so
      // a browser may keep them for good. The rule names the files one by one: a
      // pattern would also mark the 404 of a file this build does not have, and
      // a browser would keep that. The page `/model` itself never matches.
      {
        source: `/model/:file(${PUBLISHED_FILES.join("|").replaceAll(".", "\\.")})`,
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default withNextIntl(config);
