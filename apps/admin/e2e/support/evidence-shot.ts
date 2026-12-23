import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";

/**
 * Evidence screenshots of an approved non-canvas admin route (the
 * `responsive-web` profile of `tools/lint/ui-parity-lint.ts`): the current
 * state at 1440 (or `desktopWidth`) and 390, light and dark, as `<name>-<desktop|mobile>-<light|dark>.png`
 * under `E2E_SHOT_DIR`. A no-op when `E2E_SHOT_DIR` is unset, so the specs run
 * the same in CI.
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;

/** The admin's dark palette is the `.dark` token block on the document root. */
export async function setPalette(page: Page, palette: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, palette);
  await page.waitForFunction((mode) => {
    const channels = getComputedStyle(document.body).backgroundColor.match(
      /[\d.]+/g,
    );
    if (!channels || channels.length < 3) return false;
    const [r, g, b] = channels.map(Number);
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    return mode === "dark" ? luminance < 128 : luminance >= 128;
  }, palette);
}

/**
 * The controls fade their colours (`transition-colors`): a shot or a contrast
 * scan taken mid-fade after a palette or width switch reads washed-out fields.
 * A looping animation (a focused OTP cell's blinking caret) never finishes, so
 * only finite ones are waited out.
 */
export async function coloursSettled(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== "running" ||
          a.effect?.getTiming().iterations === Infinity,
      ),
  );
}

export interface EvidenceShotOptions {
  /**
   * Runs after every width/palette switch, before the shot: a DS `Sheet` swaps
   * between its modal (below lg) and inspector modes on a width change, which
   * remounts its content, so unsaved form input is re-entered and the block in
   * question scrolled into view here.
   */
  prepare?: () => Promise<void>;
  /** `false` for a fixed overlay (a `Sheet`) that a full-page shot would clip. */
  fullPage?: boolean;
  /** The desktop width of the capture; 1440 unless the evidence asks otherwise. */
  desktopWidth?: number;
  /** Other widths than the two, each under its own file-name label. */
  widths?: readonly (readonly [label: string, width: number])[];
}

/** The state at both widths and both palettes; the page is left at its viewport, light. */
export async function evidenceShot(
  page: Page,
  name: string,
  {
    prepare,
    fullPage = true,
    desktopWidth = 1440,
    widths = [
      ["desktop", desktopWidth],
      ["mobile", 390],
    ],
  }: EvidenceShotOptions = {},
): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
  for (const [label, width] of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const palette of ["light", "dark"] as const) {
      await setPalette(page, palette);
      await prepare?.();
      await coloursSettled(page);
      await page.screenshot({
        path: path.join(SHOT_DIR, `${name}-${label}-${palette}.png`),
        fullPage,
      });
    }
  }
  await setPalette(page, "light");
  await page.setViewportSize(viewport);
  await prepare?.();
}
