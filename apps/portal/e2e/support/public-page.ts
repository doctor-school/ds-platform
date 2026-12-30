import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { type APIRequestContext, type Page, expect } from "@playwright/test";

/** What the specs of the partner page and of the partners catalogue share (032). */

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

export const VIEWS = [
  { width: 1280, theme: "light" },
  { width: 1280, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 390, theme: "dark" },
] as const;

export const cookieOf = (session: string) => `__Host-ds_session=${session}`;

/** `open` is `openPlayerPage` (`@ds/e2e/page-ready`) for an event page (#5116). */
export async function openIn(
  page: Page,
  { width, theme }: { width: number; theme: "light" | "dark" },
  path: string,
  open: (page: Page, path: string) => Promise<unknown> = (to, address) =>
    to.goto(address),
) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: theme });
  await open(page, path);
  // What follows measures text: the page's own fonts, which `load` waits for
  // and an event page's opening does not.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
  );
}

export async function expectFitsAndPassesAxe(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "no sideways scroll",
  ).toBe(true);
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(WCAG_TAGS)
    // #2189 / #2180 — the leaf exclusions every storefront axe scan carries.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(
    violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.flatMap((node) => node.target),
    })),
  ).toEqual([]);
}

/** The bytes a visitor gets for an address: the page and its RSC payload. */
export async function answersOf(
  request: APIRequestContext,
  path: string,
  cookie?: string,
): Promise<string[]> {
  const own: Record<string, string> = cookie ? { cookie } : {};
  const texts: string[] = [];
  for (const headers of [own, { ...own, RSC: "1" }]) {
    const res = await request.get(path, { headers });
    expect(res.status(), path).toBe(200);
    texts.push(await res.text());
  }
  const [html, payload] = texts;
  expect(html).toContain("<title>");
  expect(payload).not.toContain("<!DOCTYPE");
  return texts;
}
