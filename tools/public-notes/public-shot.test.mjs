// Tests for tools/public-notes/public-shot.mjs (#4679; design §5.3, canvas
// design-source/unit-public-shot.dc.html). The browser is a recording fake: the
// rendering itself is proven by the live run recorded on the PR.
import assert from "node:assert/strict";
import test from "node:test";

import {
  MARKS,
  OVERLAY_TOKENS,
  VIEWPORTS,
  overlayModel,
  parseArgs,
  publicShot,
  resolveStand,
  shotNames,
} from "./public-shot.mjs";

const BASE = [
  "--slug",
  "expert-events",
  "--site",
  "academy",
  "--path",
  "/experts/irina-sokolova",
  "--target",
  "[data-testid=expert-events]",
  "--caption",
  "Новое: ближайшие события",
  "--at",
  "pr-4711",
  "--pr",
  "4711",
];

const STAGE_ENV = {
  STAGE_BASE_DOMAIN: "stage.example.test",
  E2E_HTTP_USER: "stage",
  E2E_HTTP_PASS: "secret",
};

test("parseArgs: defaults 1280 + light, out under .github/ui-evidence/<PR>/", () => {
  const o = parseArgs(BASE);
  assert.equal(o.slug, "expert-events");
  assert.equal(o.site, "academy");
  assert.equal(o.path, "/experts/irina-sokolova");
  assert.deepEqual(o.targets, ["[data-testid=expert-events]"]);
  assert.equal(o.caption, "Новое: ближайшие события");
  assert.equal(o.at, "pr-4711");
  assert.equal(o.before, null);
  assert.equal(o.viewport, "1280");
  assert.equal(o.theme, "light");
  assert.equal(o.out, ".github/ui-evidence/4711");
});

test("parseArgs: several targets, 390 dark, --before", () => {
  const o = parseArgs([
    ...BASE,
    "--target",
    "#second",
    "--viewport",
    "390",
    "--theme",
    "dark",
    "--before",
    "main",
  ]);
  assert.deepEqual(o.targets, ["[data-testid=expert-events]", "#second"]);
  assert.equal(o.viewport, "390");
  assert.equal(o.theme, "dark");
  assert.equal(o.before, "main");
});

test("parseArgs refuses what the shot cannot honour", () => {
  const without = (flag) => {
    const i = BASE.indexOf(flag);
    return [...BASE.slice(0, i), ...BASE.slice(i + 2)];
  };
  for (const [argv, pattern] of [
    [without("--slug"), /--slug/],
    [[...without("--slug"), "--slug", "Expert_Events"], /--slug/],
    [without("--site"), /--site/],
    [[...without("--site"), "--site", "doctor.school"], /--site/],
    [without("--path"), /--path/],
    [[...without("--path"), "--path", "experts"], /--path/],
    [without("--target"), /--target/],
    [without("--caption"), /--caption/],
    [[...without("--caption"), "--caption", "x".repeat(41)], /--caption/],
    [without("--at"), /--at/],
    [without("--pr"), /--pr|--out/],
    [[...BASE, "--viewport", "1440"], /--viewport/],
    [[...BASE, "--theme", "sepia"], /--theme/],
    [[...BASE, "--bogus"], /unknown argument/],
  ])
    assert.throws(() => parseArgs(argv), pattern);
});

test("shotNames: the after shot, and the before shot only with --before (design §5.1 shape)", () => {
  assert.deepEqual(shotNames("expert-events", false), {
    after: "public-expert-events-after.png",
  });
  assert.deepEqual(shotNames("events-filter", true), {
    after: "public-events-filter-after.png",
    before: "public-events-filter-before.png",
  });
});

test("VIEWPORTS: 1280 and 390, the canvas frame ratios", () => {
  assert.deepEqual(VIEWPORTS["1280"], { width: 1280, height: 800 });
  assert.deepEqual(VIEWPORTS["390"], { width: 390, height: 844 });
});

test("resolveStand: a slot resolves to its storefront host behind the stand's basic auth", () => {
  const s = resolveStand("pr-4711", "academy", STAGE_ENV);
  assert.equal(s.origin, "https://academy-pr-4711.stage.example.test");
  assert.equal(s.healthUrl, "https://api-pr-4711.stage.example.test/v1/health");
  assert.deepEqual(s.httpCredentials, {
    username: "stage",
    password: "secret",
  });
  const d = resolveStand("main", "doctor", STAGE_ENV);
  assert.equal(d.origin, "https://doctor-main.stage.example.test");
});

test("resolveStand: a slot without the stand env is a named refusal", () => {
  assert.throws(
    () =>
      resolveStand("main", "academy", {
        STAGE_BASE_DOMAIN: "stage.example.test",
      }),
    /E2E_HTTP_USER/,
  );
  assert.throws(() => resolveStand("main", "academy", {}), /STAGE_BASE_DOMAIN/);
});

test("resolveStand: a local stand origin passes through without credentials", () => {
  const s = resolveStand("http://localhost:3001", "academy", {});
  assert.equal(s.origin, "http://localhost:3001");
  assert.equal(s.httpCredentials, null);
  assert.equal(s.healthUrl, null);
});

test("resolveStand: production is never a source (golden data only)", () => {
  for (const origin of [
    "https://doctor.school",
    "https://academy.doctor.school",
    "https://www.doctor.school/",
    "https://api.doctor.school",
  ])
    assert.throws(
      () => resolveStand(origin, "academy", STAGE_ENV),
      /production/,
      origin,
    );
  for (const where of ["prod", "pr-x", "ftp://host"])
    assert.throws(
      () => resolveStand(where, "academy", STAGE_ENV),
      /--at|--before|slot|origin/,
    );
});

test("overlayModel: a red destructive frame per target and one red pill on the first frame's top edge, no scrim", () => {
  const m = overlayModel({
    rects: [
      { left: 100, top: 300, width: 400, height: 120 },
      { left: 100, top: 460, width: 400, height: 80 },
    ],
    caption: "Новое: ближайшие события",
    mark: null,
  });
  assert.equal(m.frames.length, 2);
  for (const f of m.frames) {
    assert.match(
      f.style,
      /border:\s*var\(--border-width-4\) solid var\(--color-destructive\)/,
    );
    assert.match(f.style, /pointer-events:\s*none/);
    assert.doesNotMatch(f.style, /background|box-shadow/);
  }
  // The frame sits outside the element by the --space-2 gap.
  assert.equal(m.frames[0].left, 100);
  assert.equal(m.frames[0].top, 300);
  assert.match(
    m.frames[0].style,
    /calc\(100px - var\(--space-2\) - var\(--border-width-4\)\)/,
  );
  assert.equal(m.pill.text, "Новое: ближайшие события");
  assert.match(m.pill.style, /background:\s*var\(--color-destructive\)/);
  assert.match(m.pill.style, /color:\s*var\(--color-destructive-foreground\)/);
  assert.match(m.pill.style, /translateY\(-50%\)/);
  assert.equal(m.scrim, undefined);
  assert.equal(m.mark, null);
});

test("OVERLAY_TOKENS lists every token the overlay styles use, so the page check covers them all", () => {
  const m = overlayModel({
    rects: [{ left: 0, top: 0, width: 10, height: 10 }],
    caption: "x",
    mark: MARKS.after,
  });
  const styles = [
    ...m.frames.map((f) => f.style),
    m.pill.style,
    m.mark.style,
  ].join(";");
  const used = [
    ...new Set([...styles.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((x) => x[1])),
  ].sort();
  assert.deepEqual([...OVERLAY_TOKENS].sort(), used);
  for (const t of [
    "--color-destructive",
    "--color-destructive-foreground",
    "--color-foreground",
    "--color-background",
  ])
    assert.ok(OVERLAY_TOKENS.includes(t), t);
});

test("overlayModel: the before shot carries no highlight, only its neutral mark", () => {
  const m = overlayModel({ rects: [], caption: null, mark: MARKS.before });
  assert.deepEqual(m.frames, []);
  assert.equal(m.pill, null);
  assert.equal(m.mark.text, "Было");
  assert.match(m.mark.style, /background:\s*var\(--color-foreground\)/);
  assert.match(m.mark.style, /color:\s*var\(--color-background\)/);
  assert.match(m.mark.style, /position:\s*fixed/);
  assert.match(m.mark.style, /right:\s*var\(--space-3\)/);
  assert.match(m.mark.style, /bottom:\s*var\(--space-3\)/);
  assert.doesNotMatch(m.mark.style, /destructive/);
});

test("overlayModel: no style carries a raw colour (tokens only)", () => {
  const m = overlayModel({
    rects: [{ left: 0, top: 0, width: 10, height: 10 }],
    caption: "x",
    mark: MARKS.after,
  });
  const styles = [
    ...m.frames.map((f) => f.style),
    m.pill.style,
    m.mark.style,
  ].join(";");
  assert.doesNotMatch(styles, /#[0-9a-f]{3,8}\b|rgba?\(|oklch\(|hsl\(/i);
});

// --- the run, with a recording fake browser --------------------------------------

function fakeBrowser({
  targetsFound = 1,
  dark = null,
  tokens = true,
  overflow = false,
} = {}) {
  const log = [];
  let theme = "light";
  const pageFor = (ctxOpts) => ({
    async goto(url, opts) {
      log.push(["goto", url, opts?.waitUntil]);
    },
    async addInitScript() {
      log.push(["initScript"]);
    },
    async evaluate(fn, arg) {
      const name = arg?.op ?? "eval";
      log.push(["evaluate", name, arg]);
      if (name === "ready")
        return {
          dark: dark ?? theme === "dark",
          missingTokens: tokens ? [] : ["--color-destructive"],
        };
      if (name === "measure")
        return {
          missing: targetsFound ? [] : arg.targets,
          rects: Array.from(
            { length: arg.targets.length ? targetsFound : 0 },
            (_, i) => ({
              left: 10,
              top: 300 + i * 100,
              width: 300,
              height: 80,
            }),
          ),
          scrollY: arg.scrollY ?? 600,
        };
      if (name === "draw") return { overflow };
      return null;
    },
    async screenshot(opts) {
      log.push(["screenshot", opts]);
      return Buffer.from(`png:${ctxOpts.origin}`);
    },
  });
  return {
    log,
    async launch() {
      return {
        async newContext(opts) {
          theme = opts.colorScheme;
          log.push(["context", opts]);
          return {
            async newPage() {
              return pageFor({ origin: opts.baseURL });
            },
            async close() {},
          };
        },
        async close() {
          log.push(["close"]);
        },
      };
    },
  };
}

function effects(
  browser,
  health = { status: 200, body: '{"version":"abc123"}' },
) {
  const written = [];
  return {
    written,
    effects: {
      launch: browser.launch,
      env: STAGE_ENV,
      async fetchHealth(url, creds) {
        return { url, creds, ...health };
      },
      async mkdir() {},
      async writeFile(path, bytes) {
        written.push([path, String(bytes)]);
      },
      log() {},
    },
  };
}

test("publicShot: one highlighted after shot, no mark, at the chosen viewport and theme", async () => {
  const b = fakeBrowser();
  const e = effects(b);
  const res = await publicShot(
    parseArgs([...BASE, "--viewport", "390", "--theme", "dark"]),
    e.effects,
  );
  const ctx = b.log.find((l) => l[0] === "context")[1];
  assert.deepEqual(ctx.viewport, VIEWPORTS["390"]);
  assert.equal(ctx.colorScheme, "dark");
  assert.equal(ctx.baseURL, "https://academy-pr-4711.stage.example.test");
  assert.deepEqual(ctx.httpCredentials, {
    username: "stage",
    password: "secret",
  });
  assert.ok(
    b.log.some((l) => l[0] === "goto" && l[1] === "/experts/irina-sokolova"),
  );
  const draw = b.log.find((l) => l[0] === "evaluate" && l[1] === "draw")[2];
  assert.equal(draw.model.frames.length, 1);
  assert.equal(draw.model.pill.text, "Новое: ближайшие события");
  assert.equal(draw.model.mark, null);
  assert.deepEqual(
    e.written.map((w) => w[0]),
    [".github/ui-evidence/4711/public-expert-events-after.png"],
  );
  assert.deepEqual(res.files, [
    ".github/ui-evidence/4711/public-expert-events-after.png",
  ]);
  assert.deepEqual(res.served, { after: "abc123" });
  // A viewport shot, never the full page: the post shows what a reader sees on screen.
  const shot = b.log.find((l) => l[0] === "screenshot")[1];
  assert.equal(shot.fullPage, false);
});

test("publicShot --before: the after shot marked «Стало», the before shot at the same scroll, marked «Было», no highlight", async () => {
  const b = fakeBrowser();
  const e = effects(b);
  const res = await publicShot(
    parseArgs([...BASE, "--before", "main"]),
    e.effects,
  );
  const contexts = b.log
    .filter((l) => l[0] === "context")
    .map((l) => l[1].baseURL);
  assert.deepEqual(contexts, [
    "https://academy-pr-4711.stage.example.test",
    "https://academy-main.stage.example.test",
  ]);
  const draws = b.log
    .filter((l) => l[0] === "evaluate" && l[1] === "draw")
    .map((l) => l[2].model);
  assert.equal(draws[0].frames.length, 1);
  assert.equal(draws[0].mark.text, "Стало");
  assert.deepEqual(draws[1].frames, []);
  assert.equal(draws[1].pill, null);
  assert.equal(draws[1].mark.text, "Было");
  const measures = b.log
    .filter((l) => l[0] === "evaluate" && l[1] === "measure")
    .map((l) => l[2]);
  assert.equal(
    measures[1].scrollY,
    600,
    "the before page scrolls to the after page's position",
  );
  assert.deepEqual(res.files, [
    ".github/ui-evidence/4711/public-expert-events-after.png",
    ".github/ui-evidence/4711/public-expert-events-before.png",
  ]);
  assert.deepEqual(
    e.written.map((w) => w[1]),
    [
      "png:https://academy-pr-4711.stage.example.test",
      "png:https://academy-main.stage.example.test",
    ],
  );
});

test("publicShot fails closed: a target that matches nothing writes no file", async () => {
  const b = fakeBrowser({ targetsFound: 0 });
  const e = effects(b);
  await assert.rejects(
    publicShot(parseArgs(BASE), e.effects),
    /--target.*matches no visible element/,
  );
  assert.deepEqual(e.written, []);
  assert.ok(b.log.some((l) => l[0] === "close"));
});

test("publicShot fails closed: the page did not take the requested theme", async () => {
  const b = fakeBrowser({ dark: false });
  const e = effects(b);
  await assert.rejects(
    publicShot(parseArgs([...BASE, "--theme", "dark"]), e.effects),
    /theme/,
  );
  assert.deepEqual(e.written, []);
});

test("publicShot fails closed: a page without the design-system tokens", async () => {
  const b = fakeBrowser({ tokens: false });
  const e = effects(b);
  await assert.rejects(
    publicShot(parseArgs(BASE), e.effects),
    /--color-destructive/,
  );
  assert.deepEqual(e.written, []);
});

test("publicShot fails closed: a caption pill past the viewport edge", async () => {
  const b = fakeBrowser({ overflow: true });
  const e = effects(b);
  await assert.rejects(publicShot(parseArgs(BASE), e.effects), /caption/);
  assert.deepEqual(e.written, []);
});

test("publicShot fails closed: an unhealthy slot is never shot", async () => {
  const b = fakeBrowser();
  const e = effects(b, { status: 502, body: "" });
  await assert.rejects(publicShot(parseArgs(BASE), e.effects), /health/);
  assert.deepEqual(e.written, []);
});
