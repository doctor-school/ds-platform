#!/usr/bin/env node
// tools/public-notes/public-shot.mjs — `pnpm public-shot`: the annotated
// screenshot a public note names (#4679; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §5.3). The look is the owner-approved canvas design-source/unit-public-shot.dc.html
// (Stage A 2026-12-11): the shot is the site page as is, no scrim, and neutral
// «Было / Стало» marks only on a before/after pair. The red frame and its caption
// pill point at a place (owner, 2026-12-29, #4938): they are drawn when the change
// is a small part of the shot, never around an element that fills it.
//
// The overlay is drawn in the page itself with the design-system custom
// properties the page already carries, so light and dark come from the page's
// own tokens; a page without them is refused, never drawn with stand-in colours.
//
// Golden data only (design §6): a stand is a stage slot (`main`, `pr-<N>`, cloned
// from the golden template) or a local stand origin; a production host is refused.
//
// Usage: pnpm public-shot --slug <slug> --site academy|doctor|admin --path </route>
//          --target <css> [--target <css>…] [--caption <text>]
//          --at <slot|origin> [--before <slot|origin>]
//          [--close-up] [--viewport 1280|390] [--theme light|dark] (--pr <N> | --out <dir>)
// A slot needs nothing exported: the gate is read from the stage box over ssh, and
// `--site admin` signs in as the agent admin (stand-access.mjs). The exported trio
// STAGE_BASE_DOMAIN, E2E_HTTP_USER, E2E_HTTP_PASS wins over the box. See README.md.

/* global document, getComputedStyle, localStorage, requestAnimationFrame, window -- the in-page functions below run in the browser */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { preflightVerdict, slotHealthUrl } from "../staging/e2e-stage.mjs";
import {
  SLOT_NAME_RE,
  basicAuthHeader,
  slotHostnames,
} from "../staging/slot.mjs";
import { pngText } from "./png-text.mjs";
import {
  GATE_COOKIE,
  exportedGate,
  gateCookie,
  readAgentAdmin,
  signInAgentAdmin,
  stageGate,
} from "./stand-access.mjs";

/** The canvas frames: 1280 × 800 (ratio 0.625) and 390 × 844 (ratio 2.16). */
export const VIEWPORTS = Object.freeze({
  1280: Object.freeze({ width: 1280, height: 800 }),
  390: Object.freeze({ width: 390, height: 844 }),
});
export const THEMES = Object.freeze(["light", "dark"]);
export const SITES = Object.freeze(["academy", "doctor", "admin"]);
export const MARKS = Object.freeze({ before: "Было", after: "Стало" });
/** One short line on the frame's top edge; longer text does not fit a 390 shot. */
export const CAPTION_MAX = 40;
/** From this share of the shot up, the targets are the shot: no frame, no pill. */
export const FRAME_MAX_SHARE = 1 / 3;
/** A page shot grows downwards to this many screens to keep the page's heading in it. */
const PAGE_MAX_SCREENS = 2;
/** What stays free around a target, and above a close-up for a sticky site header. */
const MARGIN = 16;
const HEADER_ROOM = 120;
/** Telegram shows a photo at up to 1280 px on its long side. */
const TELEGRAM_LONG_SIDE = 1280;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEALTH_TIMEOUT_MS = 15_000;

/** Every design-system custom property the overlay styles read; the page must define each. */
export const OVERLAY_TOKENS = Object.freeze([
  "--border-width-4",
  "--color-background",
  "--color-destructive",
  "--color-destructive-foreground",
  "--color-foreground",
  "--font-family-sans",
  "--font-line-height-tight",
  "--font-size-sm",
  "--font-weight-bold",
  "--space-1",
  "--space-2",
  "--space-3",
]);

function usage(message) {
  const err = new Error(
    `public-shot: ${message}\nusage: pnpm public-shot --slug <slug> --site academy|doctor|admin --path </route> --target <css> [--target <css>…] [--caption <text>] --at <slot|origin> [--before <slot|origin>] [--close-up] [--viewport 1280|390] [--theme light|dark] (--pr <N> | --out <dir>)`,
  );
  err.exitCode = 2;
  return err;
}

/** A route of the stand itself: `//host/x` and `/\host/x` resolve to another origin. */
function isOwnRoute(path) {
  const base = "http://stand.invalid";
  return path.startsWith("/") && URL.parse(path, base)?.origin === base;
}

export function parseArgs(argv) {
  const o = {
    slug: null,
    site: null,
    path: null,
    targets: [],
    caption: null,
    at: null,
    before: null,
    closeUp: false,
    viewport: "1280",
    theme: "light",
    out: null,
  };
  let pr = null;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--"))
        throw usage(`${flag} needs a value`);
      return v;
    };
    if (flag === "--slug") o.slug = value();
    else if (flag === "--site") o.site = value();
    else if (flag === "--path") o.path = value();
    else if (flag === "--target") o.targets.push(value());
    else if (flag === "--caption") o.caption = value().trim();
    else if (flag === "--at") o.at = value();
    else if (flag === "--before") o.before = value();
    else if (flag === "--close-up") o.closeUp = true;
    else if (flag === "--viewport") o.viewport = value();
    else if (flag === "--theme") o.theme = value();
    else if (flag === "--pr") pr = value();
    else if (flag === "--out") o.out = value();
    else throw usage(`unknown argument ${flag}`);
  }
  if (!SLUG_RE.test(o.slug ?? ""))
    throw usage("--slug takes lower-case kebab-case (public-<slug>-after.png)");
  if (!SITES.includes(o.site))
    throw usage("--site takes academy, doctor or admin");
  if (!isOwnRoute(o.path ?? ""))
    throw usage(
      "--path takes a route of the stand, starting with one / (never another host)",
    );
  if (o.targets.length === 0)
    throw usage("--target names the changed element (a CSS selector)");
  // Optional here: only the rendered page tells whether a frame, and so a pill, is drawn.
  if (
    o.caption !== null &&
    !(o.caption && [...o.caption].length <= CAPTION_MAX)
  )
    throw usage(`--caption takes the pill text, 1–${CAPTION_MAX} characters`);
  if (o.closeUp && o.caption !== null)
    throw usage(
      "--close-up draws no frame and no pill, so it takes no --caption",
    );
  if (o.closeUp && o.before)
    throw usage(
      "--before belongs to a page shot: a pair has no other picture that shows the place",
    );
  if (!o.at)
    throw usage("--at takes the stand of the change: a slot or an origin");
  if (!Object.hasOwn(VIEWPORTS, o.viewport))
    throw usage("--viewport takes 1280 or 390");
  if (!THEMES.includes(o.theme)) throw usage("--theme takes light or dark");
  if (pr !== null) {
    if (!/^[1-9][0-9]*$/.test(pr)) throw usage("--pr takes a PR number");
    o.out ??= `.github/ui-evidence/${pr}`;
  }
  if (!o.out)
    throw usage(
      "--pr <N> (writes .github/ui-evidence/<N>/) or --out <dir> is required",
    );
  return o;
}

/** The file names a note's `public-shot:` line names (design §5.1). */
export function shotNames(slug, withBefore) {
  const names = { after: `public-${slug}-after.png` };
  if (withBefore) names.before = `public-${slug}-before.png`;
  return names;
}

function isProductionHost(hostname) {
  // `doctor.school.` is the same host: the trailing dot only marks the name absolute.
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return (
    host === "doctor.school" ||
    (host.endsWith(".doctor.school") && !host.endsWith(".stage.doctor.school"))
  );
}

/**
 * Where a shot renders. `main` / `pr-<N>` → that stage slot's host behind the stand's
 * gate, with its api health URL; `http(s)://…` → a local stand origin as given. A
 * production host is refused: public shots show golden data only. `gate` is the way
 * through the stage gate (stand-access.mjs). It is sent to stage hosts only: the
 * basic-auth pair to the shot's own origin, the cookie to the stage base domain.
 */
export function resolveStand(where, site, gate) {
  if (/^https?:\/\//i.test(where)) {
    const url = new URL(where);
    if (isProductionHost(url.hostname))
      throw usage(
        `${url.origin} is production — public shots come from golden data only (a stage slot or a local stand)`,
      );
    if (site === "admin")
      throw usage(
        "--site admin takes a stage slot (main | pr-<N>): the agent admin exists on the stage only",
      );
    const onStage =
      gate?.httpCredentials &&
      url.protocol === "https:" &&
      url.hostname.endsWith(`.${gate.baseDomain}`);
    return {
      label: url.origin,
      origin: url.origin,
      healthUrl: null,
      httpCredentials: onStage
        ? { ...gate.httpCredentials, origin: url.origin }
        : null,
      gateCookie: null,
    };
  }
  if (!SLOT_NAME_RE.test(where))
    throw usage(
      `--at / --before takes a stage slot (main | pr-<N>) or a stand origin http(s)://…, not ${JSON.stringify(where)}`,
    );
  const origin = `https://${slotHostnames(where, gate.baseDomain)[site]}`;
  return {
    slot: where,
    label: `slot ${where}`,
    origin,
    healthUrl: slotHealthUrl(where, gate.baseDomain),
    httpCredentials: gate.httpCredentials
      ? { ...gate.httpCredentials, origin }
      : null,
    gateCookie: gate.token ? gateCookie(gate) : null,
  };
}

// --- the overlay (canvas unit-public-shot) ---------------------------------------

const px = (n) => `${Math.round(n * 100) / 100}px`;
/** Frame offset outside the element: the gap plus the frame's own border. */
const OUT = "var(--space-2) - var(--border-width-4)";

/**
 * The share of the shot (0–1) that the target rectangles cover: only what the
 * viewport shows counts, and overlapping targets count once.
 */
export function coveredShare(rects, { width, height }) {
  const clamp = (n, max) => Math.min(Math.max(n, 0), max);
  const boxes = rects.map((r) => ({
    x1: clamp(r.left, width),
    x2: clamp(r.left + r.width, width),
    y1: clamp(r.top, height),
    y2: clamp(r.top + r.height, height),
  }));
  const xs = [...new Set(boxes.flatMap((b) => [b.x1, b.x2]))].sort(
    (a, b) => a - b,
  );
  let area = 0;
  for (let i = 1; i < xs.length; i += 1) {
    // The union of the boxes that span this vertical strip.
    const spans = boxes
      .filter((b) => b.x1 <= xs[i - 1] && b.x2 >= xs[i])
      .sort((a, b) => a.y1 - b.y1);
    let end = 0;
    let filled = 0;
    for (const s of spans) {
      filled += Math.max(0, s.y2 - Math.max(s.y1, end));
      end = Math.max(end, s.y2);
    }
    area += filled * (xs[i] - xs[i - 1]);
  }
  return area / (width * height);
}

/** Device pixels per pixel that keep a close-up sharp in Telegram. */
export function closeUpScale({ width, height }) {
  const scale = Math.ceil(TELEGRAM_LONG_SIDE / Math.max(width, height));
  return Math.min(Math.max(scale, 2), 4);
}

/** The box around all targets, in viewport pixels. */
function unionBox(rects) {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return {
    left,
    top,
    right: Math.max(...rects.map((r) => r.left + r.width)),
    bottom: Math.max(...rects.map((r) => r.top + r.height)),
  };
}

/**
 * The overlay for one shot, as positioned elements with token-only styles.
 * `rects` are viewport rectangles of the target elements to frame; the before shot
 * and a shot its targets fill pass none and no caption. The pill sits on the first frame's top edge, the mark in
 * the bottom-right corner of the viewport.
 */
export function overlayModel({ rects, caption, mark }) {
  const frames = rects.map((r) => ({
    left: r.left,
    top: r.top,
    style: [
      "position:fixed",
      `left:calc(${px(r.left)} - ${OUT})`,
      `top:calc(${px(r.top)} - ${OUT})`,
      `width:calc(${px(r.width)} + 2 * (var(--space-2) + var(--border-width-4)))`,
      `height:calc(${px(r.height)} + 2 * (var(--space-2) + var(--border-width-4)))`,
      "box-sizing:border-box",
      "border:var(--border-width-4) solid var(--color-destructive)",
      "pointer-events:none",
      "z-index:2147483646",
    ].join(";"),
  }));
  const first = rects[0];
  const pill =
    first && caption
      ? {
          text: caption,
          style: [
            "position:fixed",
            `left:calc(${px(first.left)} - ${OUT} + var(--space-3))`,
            `top:calc(${px(first.top)} - var(--space-2) - var(--border-width-4) / 2)`,
            "transform:translateY(-50%)",
            "padding:var(--space-1) var(--space-3)",
            "font-family:var(--font-family-sans)",
            "font-size:var(--font-size-sm)",
            "font-weight:var(--font-weight-bold)",
            "line-height:var(--font-line-height-tight)",
            "white-space:nowrap",
            "background:var(--color-destructive)",
            "color:var(--color-destructive-foreground)",
            "pointer-events:none",
            "z-index:2147483647",
          ].join(";"),
        }
      : null;
  const markEl = mark
    ? {
        text: mark,
        style: [
          "position:fixed",
          "right:var(--space-3)",
          "bottom:var(--space-3)",
          "padding:var(--space-1) var(--space-3)",
          "font-family:var(--font-family-sans)",
          "font-size:var(--font-size-sm)",
          "font-weight:var(--font-weight-bold)",
          "line-height:var(--font-line-height-tight)",
          "background:var(--color-foreground)",
          "color:var(--color-background)",
          "pointer-events:none",
          "z-index:2147483647",
        ].join(";"),
      }
    : null;
  return { frames, pill, mark: markEl };
}

// --- in-page functions (serialised by Playwright; no closure over module scope) --

/** Theme the page resolved and the overlay tokens it does not define. */
function readyInPage({ tokens }) {
  const css = getComputedStyle(document.documentElement);
  return {
    dark: document.documentElement.classList.contains("dark"),
    missingTokens: tokens.filter((t) => css.getPropertyValue(t).trim() === ""),
  };
}

/**
 * Scroll the first target into the upper part of the viewport (room for the pill
 * above it) or to a given position, then return the visible targets' viewport
 * rectangles and the selectors that matched no visible element.
 */
export async function measureInPage({ targets, scrollY }) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      r.width > 0 &&
      r.height > 0 &&
      s.visibility !== "hidden" &&
      s.display !== "none"
    );
  };
  const groups = targets.map((sel) =>
    [...document.querySelectorAll(sel)].filter(visible),
  );
  const missing = targets.filter((_, i) => groups[i].length === 0);
  const els = groups.flat();
  if (typeof scrollY === "number") window.scrollTo(0, scrollY);
  else if (els[0]) {
    // The site header stays in the shot unless the target lies below the fold.
    const r = els[0].getBoundingClientRect();
    const fits =
      r.top + window.scrollY >= 48 &&
      r.bottom + window.scrollY <= window.innerHeight - 16;
    if (!fits)
      window.scrollTo(
        0,
        Math.max(0, r.top + window.scrollY - window.innerHeight * 0.2),
      );
    else window.scrollTo(0, 0);
  }
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  const rects = els.map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  return { missing, rects, scrollY: window.scrollY };
}

/** Insert the overlay; keep the pill inside the viewport, report when it cannot fit. */
export function drawInPage({ model }) {
  const root = document.createElement("div");
  root.setAttribute("data-public-shot-overlay", "");
  const add = (style, text) => {
    const el = document.createElement("div");
    el.setAttribute("style", style);
    if (text) el.textContent = text;
    root.appendChild(el);
    return el;
  };
  for (const f of model.frames) add(f.style);
  const pill = model.pill ? add(model.pill.style, model.pill.text) : null;
  if (model.mark) add(model.mark.style, model.mark.text);
  document.body.appendChild(root);
  // A full-bleed target would push the frame past the viewport edge and clip it:
  // the frame is kept whole inside the shot.
  for (const el of root.querySelectorAll("div")) {
    if (el === pill || el.textContent) continue;
    const r = el.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, window.innerWidth);
    if (left !== r.left || right !== r.right) {
      el.style.left = `${left}px`;
      el.style.width = `${right - left}px`;
    }
  }
  let overflow = false;
  if (pill) {
    const margin = 8;
    const r = pill.getBoundingClientRect();
    if (r.width > window.innerWidth - 2 * margin) overflow = true;
    else if (r.right > window.innerWidth - margin)
      pill.style.left = `${window.innerWidth - margin - r.width}px`;
    else if (r.left < margin) pill.style.left = `${margin}px`;
  }
  return { overflow };
}

// --- the run ----------------------------------------------------------------------

async function checkHealth(stand, fetchHealth) {
  if (!stand.healthUrl) return null;
  const { gateCookie: cookie, httpCredentials: pair } = stand;
  const health = await fetchHealth(stand.healthUrl, {
    ...(cookie
      ? { cookie: `${GATE_COOKIE}=${cookie.value}` }
      : { authorization: basicAuthHeader(pair.username, pair.password) }),
    accept: "application/json",
  });
  const verdict = preflightVerdict(health);
  if (!verdict.ok)
    throw new Error(
      `public-shot: ${stand.label} health check failed (${verdict.reason}${health.error ? `: ${health.error}` : ""}) — raise the slot first (pnpm stage:slot up <slot>)`,
    );
  return verdict.sha;
}

/** The shot shows the stand it names: a redirect elsewhere (production too) is refused. */
function assertOnStand(page, stand, path) {
  const { origin } = new URL(page.url());
  if (origin !== stand.origin)
    throw new Error(
      `public-shot: ${stand.label}${path} left the stand for ${origin}`,
    );
}

/**
 * Frame a page shot: the page from its top, grown downwards until the targets are in
 * it, so one picture shows the page's own heading and the new part. Targets too far
 * down for {@link PAGE_MAX_SCREENS} screens are scrolled to instead. A page whose
 * layout follows the window height is measured again after each step.
 */
async function framePage(page, view, measure) {
  let m = await measure(null);
  let { height } = view;
  for (let i = 0; i < 3; i += 1) {
    if (!m.rects.length) return { m, height };
    const need = Math.ceil(unionBox(m.rects).bottom + m.scrollY + MARGIN);
    if (need <= height) return { m, height };
    if (need > view.height * PAGE_MAX_SCREENS) break;
    height = need;
    await page.setViewportSize({ width: view.width, height });
    m = await measure(0);
  }
  if (height !== view.height) {
    await page.setViewportSize(view);
    m = await measure(null);
  }
  return { m, height: view.height };
}

/** Frame a close-up: the targets whole, in the middle of the window, and their clip. */
async function frameCloseUp(page, view, measure) {
  let m = await measure(null);
  let box = unionBox(m.rects);
  const tall = box.bottom - box.top;
  const height = Math.max(view.height, Math.ceil(tall + 2 * HEADER_ROOM));
  const tooTall = () =>
    new Error(
      `public-shot: the target is ${Math.round(tall)} px tall, too tall for one close-up — name a smaller element`,
    );
  if (height > view.height * PAGE_MAX_SCREENS) throw tooTall();
  if (height !== view.height) {
    await page.setViewportSize({ width: view.width, height });
    m = await measure(0);
    box = unionBox(m.rects);
  }
  const middle = (box.top + box.bottom) / 2 + m.scrollY;
  m = await measure(Math.max(0, Math.round(middle - height / 2)));
  box = unionBox(m.rects);
  if (box.top < 0 || box.bottom > height) throw tooTall();
  const x = Math.max(0, Math.floor(box.left - MARGIN));
  const y = Math.max(0, Math.floor(box.top - MARGIN));
  const clip = {
    x,
    y,
    width: Math.min(view.width, Math.ceil(box.right + MARGIN)) - x,
    height: Math.min(height, Math.ceil(box.bottom + MARGIN)) - y,
  };
  return { m, height, clip };
}

async function render(browser, stand, o, how) {
  const { highlight, mark, scrollY, signIn, scale = 2 } = how;
  const base = VIEWPORTS[o.viewport];
  const view = { width: base.width, height: how.height ?? base.height };
  const context = await browser.newContext({
    baseURL: stand.origin,
    viewport: view,
    deviceScaleFactor: scale,
    colorScheme: o.theme,
    reducedMotion: "reduce",
    // The readers' locale and clock, not those of the machine that takes the shot.
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    ...(stand.httpCredentials
      ? { httpCredentials: stand.httpCredentials }
      : {}),
  });
  try {
    if (stand.gateCookie) await context.addCookies([stand.gateCookie]);
    const page = await context.newPage();
    // The visitor's explicit theme choice (the shell toggle's `ds-theme` key): both
    // storefronts honour it, while only the Academy also follows the system scheme.
    await page.addInitScript((theme) => {
      localStorage.setItem("ds-theme", theme);
    }, o.theme);
    if (signIn) await signIn(page, stand);
    await page.goto(o.path, { waitUntil: "networkidle" });
    assertOnStand(page, stand, o.path);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const ready = await page.evaluate(readyInPage, {
      op: "ready",
      tokens: OVERLAY_TOKENS,
    });
    if (ready.dark !== (o.theme === "dark"))
      throw new Error(
        `public-shot: ${stand.label}${o.path} did not render the ${o.theme} theme`,
      );
    if (ready.missingTokens.length)
      throw new Error(
        `public-shot: ${stand.label}${o.path} does not define the design-system tokens ${ready.missingTokens.join(", ")}`,
      );
    const measure = async (y) => {
      const m = await page.evaluate(measureInPage, {
        op: "measure",
        targets: highlight ? o.targets : [],
        scrollY: y,
      });
      if (highlight && m.missing.length)
        throw new Error(
          `public-shot: --target ${m.missing.join(", ")} matches no visible element on ${stand.label}${o.path}`,
        );
      return m;
    };
    const { m, height, clip } = !highlight
      ? { m: await measure(scrollY), height: view.height }
      : o.closeUp
        ? await frameCloseUp(page, view, measure)
        : await framePage(page, view, measure);
    // The scale belongs to the context, and the element's size is known only now.
    if (clip && closeUpScale(clip) !== scale && !how.scale)
      return await render(browser, stand, o, {
        ...how,
        scale: closeUpScale(clip),
      });
    const share = coveredShare(m.rects, { width: view.width, height });
    const framed = highlight && !o.closeUp && share < FRAME_MAX_SHARE;
    const percent = `${(share * 100).toFixed(1)}%`;
    if (framed && !o.caption)
      throw new Error(
        `public-shot: the target covers ${percent} of the shot, so the red frame is drawn and its pill needs --caption`,
      );
    const model = overlayModel({
      rects: framed ? m.rects : [],
      caption: framed ? o.caption : null,
      mark,
    });
    const drawn = await page.evaluate(drawInPage, { op: "draw", model });
    if (drawn.overflow)
      throw new Error(
        `public-shot: the caption «${o.caption}» does not fit the ${o.viewport} viewport — shorten --caption`,
      );
    assertOnStand(page, stand, o.path);
    const png = await page.screenshot({
      type: "png",
      fullPage: false,
      animations: "disabled",
      ...(clip ? { clip } : {}),
    });
    if (clip)
      return {
        png,
        made: "close-up",
        why: [
          `close-up of the element, ${clip.width * scale} × ${clip.height * scale} px, no red frame: it answers «what is it»; the picture before it shows the page`,
        ],
      };
    const frame = framed
      ? `red frame drawn: the target covers ${percent} of the shot, under a third, so the frame points at the place`
      : `no red frame: the target covers ${percent} of the shot, a third or more, so it is the shot itself${o.caption ? " (--caption is not used)" : ""}`;
    const place =
      m.scrollY === 0
        ? `the page from its top, ${view.width} × ${height}, so the picture shows where the new part is`
        : `the target lies too far down the page, so it was scrolled to and the page's heading is not in the picture`;
    return {
      png,
      height,
      scrollY: m.scrollY,
      made: !highlight ? "before" : framed ? "page framed" : "page unframed",
      why: [place, frame],
    };
  } finally {
    await context.close();
  }
}

/**
 * Render the after shot (and the before shot), then write them. Nothing is
 * written unless every shot rendered: a half pair never reaches the PR.
 */
export async function publicShot(o, effects) {
  const { env, launch, fetchHealth, log = () => {} } = effects;
  const names = shotNames(o.slug, Boolean(o.before));
  // The box is read only for a slot whose gate is not exported.
  const gate = [o.at, o.before].some((w) => w && SLOT_NAME_RE.test(w))
    ? await effects.stageGate(env)
    : exportedGate(env);
  const after = resolveStand(o.at, o.site, gate);
  const before = o.before ? resolveStand(o.before, o.site, gate) : null;
  const served = {};
  const afterSha = await checkHealth(after, fetchHealth);
  if (afterSha) served.after = afterSha;
  if (before) {
    const beforeSha = await checkHealth(before, fetchHealth);
    if (beforeSha) served.before = beforeSha;
  }
  let signIn = null;
  if (o.site === "admin") {
    // `main` and the PR slots have different agent admins (#5118).
    const secrets = new Map();
    for (const { slot } of [after, before].filter(Boolean))
      if (!secrets.has(slot)) secrets.set(slot, await effects.readAgentAdmin(slot));
    signIn = (page, stand) =>
      effects.signIn(page, { stand, secrets: secrets.get(stand.slot) });
  }
  const browser = await launch();
  let shots;
  let why;
  try {
    const a = await render(browser, after, o, {
      highlight: true,
      mark: before ? MARKS.after : null,
      scrollY: null,
      signIn,
    });
    const b = before
      ? await render(browser, before, o, {
          highlight: false,
          mark: MARKS.before,
          scrollY: a.scrollY,
          height: a.height,
          signIn,
        })
      : null;
    why = a.why;
    shots = [[names.after, a], ...(b ? [[names.before, b]] : [])];
  } finally {
    await browser.close();
  }
  await effects.mkdir(o.out, { recursive: true });
  const files = [];
  for (const [name, { png, made }] of shots) {
    const file = join(o.out, name).replace(/\\/g, "/");
    await effects.writeFile(file, pngText(png, "public-shot", made));
    files.push(file);
  }
  for (const [key, sha] of Object.entries(served))
    log(
      `[public-shot] ${key}: ${key === "after" ? after.label : before.label} serves ${sha.slice(0, 12)}`,
    );
  for (const line of why) log(`[public-shot] ${line}`);
  for (const f of files) log(`[public-shot] wrote ${f}`);
  return { files, served };
}

async function fetchHealthReal(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    // The gate secret goes to this URL only: a redirect is an answer, never followed.
    const res = await fetch(url, {
      headers,
      redirect: "manual",
      signal: controller.signal,
    });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return {
      status: 0,
      body: "",
      error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load Playwright. It reads DEBUG once, on load, and its protocol log prints cookies and
 * typed values, so the variable is dropped first whenever the run holds a stage secret.
 */
export async function loadBrowser(env, { at, before }, { load, warn }) {
  const secret =
    exportedGate(env) || [at, before].some((w) => w && SLOT_NAME_RE.test(w));
  if (secret && env.DEBUG) {
    delete env.DEBUG;
    warn(
      "[public-shot] DEBUG is ignored: Playwright's log would print the stage secrets",
    );
  }
  return load();
}

async function main(argv) {
  const o = parseArgs(argv);
  const { chromium } = await loadBrowser(process.env, o, {
    load: () => import("playwright"),
    warn: (line) => process.stderr.write(`${line}\n`),
  });
  await publicShot(o, {
    env: process.env,
    launch: () => chromium.launch(),
    fetchHealth: fetchHealthReal,
    stageGate,
    readAgentAdmin,
    signIn: signInAgentAdmin,
    mkdir,
    writeFile,
    log: (line) => process.stdout.write(`${line}\n`),
  });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`${err?.message ?? err}\n`);
      process.exitCode = err?.exitCode ?? 1;
    },
  );
