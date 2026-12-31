// Tests for tools/public-notes/public-shot.mjs (#4679; design §5.3, canvas
// design-source/unit-public-shot.dc.html). The browser is a recording fake: the
// rendering itself is proven by the live run recorded on the PR.
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers";

import { pngText, readPngText } from "./png-text.mjs";
import {
  MARKS,
  OVERLAY_TOKENS,
  VIEWPORTS,
  closeUpScale,
  coveredShare,
  drawInPage,
  loadBrowser,
  measureInPage,
  overlayModel,
  parseArgs,
  publicShot,
  resolveStand,
  shotNames,
} from "./public-shot.mjs";
import { stageGate } from "./stand-access.mjs";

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

/** The exported pair, and the token read from the box: the two ways through the gate. */
const PAIR_GATE = {
  baseDomain: "stage.example.test",
  httpCredentials: { username: "stage", password: "secret" },
  token: null,
};
const TOKEN = "ab12".repeat(16);
const COOKIE_GATE = {
  baseDomain: "stage.example.test",
  httpCredentials: null,
  token: TOKEN,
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
    // Each of these resolves to another host than the stand.
    [[...without("--path"), "--path", "//admin.example.test/x"], /--path/],
    [[...without("--path"), "--path", "/\\admin.example.test/x"], /--path/],
    [[...without("--path"), "--path", "/\t/admin.example.test/x"], /--path/],
    [[...without("--path"), "--path", "//"], /--path/],
    [without("--target"), /--target/],
    [[...without("--caption"), "--caption", " "], /--caption/],
    [[...without("--caption"), "--caption", "x".repeat(41)], /--caption/],
    [without("--at"), /--at/],
    [without("--pr"), /--pr|--out/],
    [[...BASE, "--viewport", "1440"], /--viewport/],
    [[...BASE, "--theme", "sepia"], /--theme/],
    [[...BASE, "--bogus"], /unknown argument/],
  ])
    assert.throws(() => parseArgs(argv), pattern);
});

test("4938 parseArgs: --caption may be left out; whether a frame needs it is known from the page", () => {
  const i = BASE.indexOf("--caption");
  const o = parseArgs([...BASE.slice(0, i), ...BASE.slice(i + 2)]);
  assert.equal(o.caption, null);
});

test("4938 parseArgs: a close-up has no frame, no pill and no before shot", () => {
  const i = BASE.indexOf("--caption");
  const plain = [...BASE.slice(0, i), ...BASE.slice(i + 2)];
  assert.equal(parseArgs(BASE).closeUp, false);
  assert.equal(parseArgs([...plain, "--close-up"]).closeUp, true);
  assert.throws(() => parseArgs([...BASE, "--close-up"]), /--caption/);
  assert.throws(
    () => parseArgs([...plain, "--close-up", "--before", "main"]),
    /--before/,
  );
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

test("resolveStand: a slot resolves to its host; the basic-auth pair is scoped to that origin", () => {
  const s = resolveStand("pr-4711", "academy", PAIR_GATE);
  assert.equal(s.origin, "https://academy-pr-4711.stage.example.test");
  assert.equal(s.healthUrl, "https://api-pr-4711.stage.example.test/v1/health");
  assert.deepEqual(s.httpCredentials, {
    username: "stage",
    password: "secret",
    origin: "https://academy-pr-4711.stage.example.test",
  });
  assert.equal(s.gateCookie, null);
  const d = resolveStand("main", "doctor", PAIR_GATE);
  assert.equal(d.origin, "https://doctor-main.stage.example.test");
  const a = resolveStand("main", "admin", PAIR_GATE);
  assert.equal(a.origin, "https://admin-main.stage.example.test");
});

test("resolveStand: the gate token becomes a Secure cookie of the stage base domain only", () => {
  const s = resolveStand("main", "doctor", COOKIE_GATE);
  assert.equal(s.httpCredentials, null);
  assert.deepEqual(s.gateCookie, {
    name: "ds_stage_gate",
    value: TOKEN,
    domain: ".stage.example.test",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
  });
});

test("resolveStand: an origin outside the stage gets neither the pair nor the cookie", () => {
  for (const origin of [
    "http://localhost:3001",
    "https://example.test",
    "https://evilstage.example.test",
    "http://doctor-main.stage.example.test",
  ])
    for (const gate of [null, PAIR_GATE, COOKIE_GATE]) {
      const s = resolveStand(origin, "academy", gate);
      assert.equal(s.origin, origin);
      assert.equal(s.httpCredentials, null, origin);
      assert.equal(s.gateCookie, null, origin);
      assert.equal(s.healthUrl, null);
    }
  const stage = "https://doctor-main.stage.example.test";
  assert.deepEqual(resolveStand(stage, "doctor", PAIR_GATE).httpCredentials, {
    username: "stage",
    password: "secret",
    origin: stage,
  });
});

test("resolveStand: the admin is shot on a stage slot only", () => {
  assert.throws(
    () => resolveStand("http://localhost:3200", "admin", null),
    /--site admin takes a stage slot/,
  );
});

test("resolveStand: production is never a source (golden data only)", () => {
  for (const origin of [
    "https://doctor.school",
    "https://academy.doctor.school",
    "https://www.doctor.school/",
    "https://api.doctor.school",
    "https://doctor.school./",
    "https://Academy.Doctor.School.",
  ])
    assert.throws(
      () => resolveStand(origin, "academy", PAIR_GATE),
      /production/,
      origin,
    );
  for (const where of ["prod", "pr-x", "ftp://host"])
    assert.throws(
      () => resolveStand(where, "academy", PAIR_GATE),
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

/** A real 1 × 1 PNG: the tool writes its shot record into the file. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function fakeBrowser({
  targetsFound = 1,
  dark = null,
  tokens = true,
  overflow = false,
  rects = null,
  pageTop = null,
  scrolled = 0,
  landsOn = [],
} = {}) {
  const log = [];
  let theme = "light";
  let height = 800;
  const pageFor = (ctxOpts) => ({
    async goto(url, opts) {
      log.push(["goto", url, opts?.waitUntil]);
    },
    // Where the page is at each origin check: on its stand unless the case moves it.
    url: () => `${landsOn.shift() ?? ctxOpts.origin}/events`,
    async setViewportSize(size) {
      height = size.height;
      log.push(["viewport", size]);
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
      // A target at a page offset, seen from the scroll position asked for.
      if (name === "measure" && pageTop !== null && arg.targets.length) {
        const { top, ...size } = pageTop;
        const inFirst = top + size.height <= height - 16;
        const y = arg.scrollY ?? (inFirst ? 0 : top - height * 0.2);
        return { missing: [], rects: [{ ...size, top: top - y }], scrollY: y };
      }
      if (name === "measure")
        return {
          missing: targetsFound ? [] : arg.targets,
          rects:
            arg.targets.length && rects
              ? rects
              : Array.from(
                  { length: arg.targets.length ? targetsFound : 0 },
                  (_, i) => ({
                    left: 10,
                    top: 300 + i * 100,
                    width: 300,
                    height: 80,
                  }),
                ),
          scrollY: arg.scrollY ?? scrolled,
        };
      if (name === "draw") return { overflow };
      return null;
    },
    async screenshot(opts) {
      log.push(["screenshot", opts]);
      return pngText(PNG, "origin", ctxOpts.origin);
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
            async addCookies(cookies) {
              log.push(["cookies", cookies]);
            },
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
      stageGate: (env) =>
        stageGate(env, () => assert.fail("the box is not read with the trio")),
      readAgentAdmin: () =>
        assert.fail("no admin credentials for a storefront"),
      signIn: () => assert.fail("no sign-in for a storefront"),
      async fetchHealth(url, headers) {
        browser.log.push(["health", url, headers]);
        return health;
      },
      async mkdir() {},
      async writeFile(path, bytes) {
        written.push([path, bytes]);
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
  assert.equal(ctx.locale, "ru-RU");
  assert.equal(ctx.timezoneId, "Europe/Moscow");
  assert.equal(ctx.baseURL, "https://academy-pr-4711.stage.example.test");
  assert.deepEqual(ctx.httpCredentials, {
    username: "stage",
    password: "secret",
    origin: "https://academy-pr-4711.stage.example.test",
  });
  assert.ok(!b.log.some((l) => l[0] === "cookies"));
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

const WIDE = { left: 0, width: 1280 };
/** One target of the whole 1280 × 800 viewport width; a third of 800 is 266.67. */
const shoot = async (height, { argv = BASE, top = 0 } = {}) => {
  const b = fakeBrowser({ rects: [{ ...WIDE, top, height }] });
  const e = effects(b);
  const lines = [];
  const run = publicShot(parseArgs(argv), {
    ...e.effects,
    log: (l) => lines.push(l),
  });
  return { b, e, lines, run };
};
const drawnModel = (b) =>
  b.log.find((l) => l[0] === "evaluate" && l[1] === "draw")[2].model;
const NO_CAPTION = BASE.filter(
  (a, i) => a !== "--caption" && BASE[i - 1] !== "--caption",
);

test("4938: a target under a third of the shot gets the frame and the pill, and the tool says why", async () => {
  const s = await shoot(266);
  await s.run;
  const model = drawnModel(s.b);
  assert.equal(model.frames.length, 1);
  assert.equal(model.pill.text, "Новое: ближайшие события");
  assert.ok(
    s.lines.some((l) => /red frame drawn.*33\.3%.*under a third/.test(l)),
  );
});

test("4938: from a third up the element is the shot: no frame, no pill, no caption needed", async () => {
  for (const argv of [BASE, NO_CAPTION]) {
    const s = await shoot(267, { argv });
    await s.run;
    const model = drawnModel(s.b);
    assert.deepEqual(model.frames, []);
    assert.equal(model.pill, null);
    assert.equal(s.e.written.length, 1);
    assert.ok(
      s.lines.some((l) => /no red frame.*33\.4%.*a third or more/.test(l)),
    );
    assert.equal(
      s.lines.some((l) => /--caption is not used/.test(l)),
      argv === BASE,
    );
  }
});

test("4938: a small target without --caption is refused, nothing written", async () => {
  const s = await shoot(100, { argv: NO_CAPTION });
  await assert.rejects(s.run, /--caption/);
  assert.deepEqual(s.e.written, []);
});

const at = (top, height = 100, width = 600) => ({
  pageTop: { left: 100, width, top, height },
});
const run = async (page, argv) => {
  const b = fakeBrowser(page);
  const e = effects(b);
  const lines = [];
  await publicShot(parseArgs(argv), {
    ...e.effects,
    log: (l) => lines.push(l),
  });
  const last = (name) =>
    b.log.filter((l) => l[0] === "evaluate" && l[1] === name).at(-1)?.[2];
  const heights = b.log
    .filter((l) => l[0] === "viewport")
    .map((l) => l[1].height);
  return { b, e, lines, last, heights };
};
const CLOSE_UP = [...NO_CAPTION, "--close-up"];

test("4938: a page shot grows downwards until the page's heading and the new part are both in it", async () => {
  const r = await run(at(1200), BASE);
  assert.deepEqual(r.heights, [1316]);
  assert.equal(r.last("measure").scrollY, 0);
  assert.equal(r.last("draw").model.frames.length, 1);
  assert.ok(r.lines.some((l) => /page from its top.*1280 × 1316/.test(l)));
});

test("4938: the before shot takes the grown height too", async () => {
  const r = await run(at(1200), [...BASE, "--before", "main"]);
  const views = r.b.log
    .filter((l) => l[0] === "context")
    .map((l) => l[1].viewport.height);
  assert.deepEqual(views, [800, 1316]);
});

test("4938: a new part too far down is scrolled to, and the tool says the heading is not in the picture", async () => {
  const r = await run(at(3000), BASE);
  assert.deepEqual(r.heights, []);
  assert.ok(r.lines.some((l) => /heading is not in the picture/.test(l)));
});

test("4938 --close-up: only the element with a small margin, no frame, sharp enough for Telegram", async () => {
  const r = await run(at(3000, 200, 300), CLOSE_UP);
  const [, shot] = r.b.log.find((l) => l[0] === "screenshot");
  assert.deepEqual(
    [shot.clip.x, shot.clip.width, shot.clip.height],
    [84, 332, 232],
  );
  assert.equal(shot.clip.y, 284, "in the middle, clear of a sticky header");
  assert.deepEqual(r.last("draw").model.frames, []);
  assert.equal(r.last("draw").model.pill, null);
  // 332 px wide: the second pass renders it at four device pixels per pixel.
  assert.deepEqual(
    r.b.log
      .filter((l) => l[0] === "context")
      .map((l) => l[1].deviceScaleFactor),
    [2, 4],
  );
  assert.equal(readPngText(r.e.written[0][1], "public-shot"), "close-up");
  assert.ok(r.lines.some((l) => /close-up/.test(l)));
});

test("4938 --close-up: an element too tall for one picture is refused", async () => {
  await assert.rejects(run(at(100, 1500), CLOSE_UP), /too tall/);
});

test("4938: closeUpScale brings the long side to 1280 device pixels, between 2 and 4", () => {
  assert.equal(closeUpScale({ width: 1200, height: 400 }), 2);
  assert.equal(closeUpScale({ width: 500, height: 300 }), 3);
  assert.equal(closeUpScale({ width: 200, height: 100 }), 4);
});

test("4938: coveredShare counts what the shot shows, and overlapping targets once", () => {
  const view = { width: 1000, height: 100 };
  const r = (left, top, width, height) => ({ left, top, width, height });
  assert.equal(coveredShare([r(0, 0, 500, 100)], view), 0.5);
  // The part below the fold and left of the page is not in the shot.
  assert.equal(coveredShare([r(-500, 50, 1000, 900)], view), 0.25);
  assert.equal(
    coveredShare([r(0, 0, 500, 100), r(100, 0, 100, 100)], view),
    0.5,
  );
  assert.equal(
    coveredShare([r(0, 0, 100, 100), r(500, 0, 100, 100)], view),
    0.2,
  );
  assert.equal(coveredShare([r(0, 200, 100, 100)], view), 0);
});

test("publicShot --before: the after shot marked «Стало», the before shot at the same scroll, marked «Было», no highlight", async () => {
  // Too far down for one picture with the page's heading: the page is scrolled.
  const b = fakeBrowser({ scrolled: 2000 });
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
    2000,
    "the before page scrolls to the after page's position",
  );
  assert.deepEqual(res.files, [
    ".github/ui-evidence/4711/public-expert-events-after.png",
    ".github/ui-evidence/4711/public-expert-events-before.png",
  ]);
  assert.deepEqual(
    e.written.map(([, png]) => [
      readPngText(png, "origin"),
      readPngText(png, "public-shot"),
    ]),
    [
      ["https://academy-pr-4711.stage.example.test", "page framed"],
      ["https://academy-main.stage.example.test", "before"],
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

test("publicShot fails closed: a page that left the stand, by a redirect or just before the shot", async () => {
  const stand = "https://academy-pr-4711.stage.example.test";
  for (const landsOn of [
    ["https://academy.doctor.school"],
    [stand, "https://academy.doctor.school"],
  ]) {
    const b = fakeBrowser({ landsOn: [...landsOn] });
    const e = effects(b);
    await assert.rejects(
      publicShot(parseArgs(BASE), e.effects),
      /left the stand for https:\/\/academy\.doctor\.school/,
    );
    assert.deepEqual(e.written, []);
    assert.ok(!b.log.some((l) => l[0] === "screenshot"));
  }
});

test("loadBrowser: Playwright never loads with a DEBUG value while a secret is in play", async () => {
  const load = async (env, where) => {
    const lines = [];
    const seen = await loadBrowser(
      env,
      { at: where, before: null },
      {
        load: async () => ("DEBUG" in env ? env.DEBUG : null),
        warn: (line) => lines.push(line),
      },
    );
    return { seen, warned: lines.length };
  };
  const local = "http://localhost:3001";
  for (const DEBUG of ["pw:*", "*", "pw:protocol"]) {
    assert.deepEqual(await load({ DEBUG }, "main"), { seen: null, warned: 1 });
    assert.deepEqual(await load({ DEBUG, ...STAGE_ENV }, local), {
      seen: null,
      warned: 1,
    });
    // A local stand without credentials keeps the protocol log.
    assert.deepEqual(await load({ DEBUG }, local), { seen: DEBUG, warned: 0 });
  }
  assert.deepEqual(await load({}, "main"), { seen: null, warned: 0 });
});

test("publicShot fails closed: an unhealthy slot is never shot", async () => {
  const b = fakeBrowser();
  const e = effects(b, { status: 502, body: "" });
  await assert.rejects(publicShot(parseArgs(BASE), e.effects), /health/);
  assert.deepEqual(e.written, []);
});

test("publicShot without the trio: the token read from the box opens the pages and the health check", async () => {
  const b = fakeBrowser();
  const e = effects(b);
  const lines = [];
  await publicShot(parseArgs([...BASE, "--before", "main"]), {
    ...e.effects,
    env: {},
    stageGate: (env) =>
      stageGate(env, async () => ({
        STAGE_BASE_DOMAIN: "stage.example.test",
        STAGE_GATE_TOKEN: TOKEN,
      })),
    log: (line) => lines.push(line),
  });
  const health = b.log.filter((l) => l[0] === "health");
  assert.equal(health.length, 2);
  for (const [, , headers] of health)
    assert.deepEqual(headers, {
      cookie: `ds_stage_gate=${TOKEN}`,
      accept: "application/json",
    });
  const cookies = b.log.filter((l) => l[0] === "cookies").map((l) => l[1]);
  assert.equal(cookies.length, 2);
  for (const [cookie] of cookies)
    assert.equal(cookie.domain, ".stage.example.test");
  for (const [, opts] of b.log.filter((l) => l[0] === "context"))
    assert.equal(opts.httpCredentials, undefined);
  assert.doesNotMatch(lines.join("\n"), new RegExp(TOKEN));
});

test("publicShot --site admin: signs in on the slot's admin before opening the page", async () => {
  const b = fakeBrowser();
  const e = effects(b);
  const secrets = { marker: "agent of pr-4711" };
  const argv = [...BASE];
  argv[argv.indexOf("--site") + 1] = "admin";
  argv[argv.indexOf("--path") + 1] = "/events";
  await publicShot(parseArgs(argv), {
    ...e.effects,
    readAgentAdmin: async (slot) => ({ marker: `agent of ${slot}` }),
    signIn: async (_page, arg) => {
      b.log.push(["signIn", arg.stand.origin, arg.secrets]);
    },
  });
  const order = b.log.map((l) => l[0]);
  assert.deepEqual(
    b.log.find((l) => l[0] === "signIn"),
    ["signIn", "https://admin-pr-4711.stage.example.test", secrets],
  );
  assert.ok(order.indexOf("signIn") < order.indexOf("goto"));
});

// --- the in-page scroll and clamp, over a minimal page --------------------------

/** A window of 1280 × 800 whose elements sit at fixed page offsets. */
async function inPage({ elements = {}, scrollY = 0 }, run) {
  const win = {
    scrollY,
    innerWidth: 1280,
    innerHeight: 800,
    scrollTo(_x, y) {
      win.scrollY = y;
    },
  };
  const el = ({ top, height, left = 100, width = 400, hidden = false }) => ({
    hidden,
    getBoundingClientRect: () => ({
      left,
      top: top - win.scrollY,
      width,
      height,
      right: left + width,
      bottom: top - win.scrollY + height,
    }),
  });
  const bySelector = Object.fromEntries(
    Object.entries(elements).map(([sel, list]) => [sel, list.map(el)]),
  );
  // A drawn box: the case passes [left, width] as its style; the code under test may
  // then overwrite `left` / `width`.
  const drawn = [];
  const makeDiv = () => {
    const node = {
      style: {},
      children: [],
      textContent: "",
      setAttribute(name, value) {
        if (name === "style") node.box = JSON.parse(value);
      },
      appendChild(child) {
        node.children.push(child);
        drawn.push(child);
      },
      querySelectorAll: () => node.children,
      getBoundingClientRect() {
        const { left: l, width: w } = node.style;
        const left = l ? parseFloat(l) : node.box[0];
        const width = w ? parseFloat(w) : node.box[1];
        return { left, width, right: left + width };
      },
    };
    return node;
  };
  const globals = {
    window: win,
    document: {
      querySelectorAll: (sel) => bySelector[sel] ?? [],
      createElement: makeDiv,
      body: { appendChild() {} },
    },
    getComputedStyle: (node) => ({
      visibility: node.hidden ? "hidden" : "visible",
      display: "block",
    }),
    requestAnimationFrame: (cb) => setImmediate(cb),
  };
  const saved = Object.keys(globals).map((k) => [
    k,
    Object.getOwnPropertyDescriptor(globalThis, k),
  ]);
  for (const [k, value] of Object.entries(globals))
    Object.defineProperty(globalThis, k, { value, configurable: true });
  try {
    return { result: await run(), drawn };
  } finally {
    for (const [k, d] of saved)
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
  }
}

const measure = async (page, arg) =>
  (await inPage(page, () => measureInPage(arg))).result;

test("measureInPage: a target in the first screen keeps the page at the top", async () => {
  const m = await measure(
    { elements: { "#a": [{ top: 300, height: 200 }] }, scrollY: 900 },
    { targets: ["#a"], scrollY: null },
  );
  assert.equal(m.scrollY, 0);
  assert.deepEqual(m.rects, [{ left: 100, top: 300, width: 400, height: 200 }]);
});

test("measureInPage: a target below the fold is scrolled to the upper fifth; the scroll is never negative", async () => {
  const below = await measure(
    { elements: { "#a": [{ top: 2000, height: 300 }] } },
    { targets: ["#a"], scrollY: null },
  );
  assert.equal(below.scrollY, 1840);
  assert.equal(below.rects[0].top, 160);
  const top = await measure(
    { elements: { "#a": [{ top: 10, height: 100 }] } },
    { targets: ["#a"], scrollY: null },
  );
  assert.equal(top.scrollY, 0);
});

test("measureInPage: the before shot takes the given scroll; hidden and absent targets are reported", async () => {
  assert.deepEqual(await measure({}, { targets: [], scrollY: 640 }), {
    missing: [],
    rects: [],
    scrollY: 640,
  });
  const m = await measure(
    {
      elements: {
        "#shown": [{ top: 100, height: 50 }],
        "#hidden": [{ top: 100, height: 50, hidden: true }],
        "#empty": [{ top: 100, height: 0 }],
      },
    },
    { targets: ["#shown", "#hidden", "#empty", "#absent"], scrollY: null },
  );
  assert.deepEqual(m.missing, ["#hidden", "#empty", "#absent"]);
  assert.equal(m.rects.length, 1);
});

/** Draw one frame and one pill given as [left, width]; returns their final boxes. */
async function draw(frame, pill) {
  const { result, drawn } = await inPage({}, () =>
    drawInPage({
      model: {
        frames: [{ style: JSON.stringify(frame) }],
        pill: { style: JSON.stringify(pill), text: "Новое" },
        mark: null,
      },
    }),
  );
  const box = (n) => {
    const r = n.getBoundingClientRect();
    return [r.left, r.width];
  };
  return { ...result, frame: box(drawn[0]), pill: box(drawn[1]) };
}

test("drawInPage: a full-bleed frame and a pill past either edge stay inside the viewport", async () => {
  assert.deepEqual(await draw([-12, 1304], [1200, 200]), {
    overflow: false,
    frame: [0, 1280],
    pill: [1072, 200],
  });
  assert.deepEqual(await draw([100, 400], [-4, 200]), {
    overflow: false,
    frame: [100, 400],
    pill: [8, 200],
  });
});

test("drawInPage: a pill wider than the viewport is reported, not clipped", async () => {
  assert.equal((await draw([0, 1280], [0, 1270])).overflow, true);
  assert.equal((await draw([0, 1280], [8, 1264])).overflow, false);
});
