import type { CSSProperties } from "react";
import { Inter } from "next/font/google";

/**
 * Inter is the brand UI base font (`font.family.base`, brand → token map §2). The
 * design-system token `--font-sans` already declares an Inter-leading stack; here
 * we self-host Inter via `next/font` and bind the loaded face to `--font-sans` on
 * `<html>`, so the rendered UI is the actual Inter webfont (not a fallback) while
 * the token stays the single source of truth for which family is the base.
 */
const inter = Inter({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-inter",
});

/**
 * The `<html>` attributes of the root layout and of `global-error.tsx`, which
 * replaces that layout when it fails (#1652).
 */
export const ROOT_HTML = {
  className: inter.variable,
  style: {
    // Resolve the `--font-sans` token to the self-hosted Inter face first,
    // keeping the token's emoji/system fallbacks after it.
    // Narrow, intentional exception to no-token-redefinition (#234): this
    // does NOT fork the token's *value* to a hardcoded one — it binds the
    // `next/font` loaded Inter face (`--font-inter`) into the SAME family
    // the token already names (brand→token map §2), so the rendered UI is
    // the real webfont while the token stays the SoT for which family is base.
    // eslint-disable-next-line local/no-token-redefinition -- bind self-hosted next/font Inter into the token's own family stack; not a value fork
    "--font-sans":
      "var(--font-inter), ui-sans-serif, system-ui, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol', 'Noto Color Emoji'",
  } as CSSProperties,
};
