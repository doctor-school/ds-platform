import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ThemeWatcher } from "@ds/storefront-shell/theme-watcher";

import { THEME_FOUC_GUARD } from "@/lib/theme";

import { ROOT_HTML } from "./root-html";

export const metadata: Metadata = {
  title: "Doctor.School",
  description: "Doctor.School — витрина врача",
};

/**
 * Root layout of the doctor storefront (`doctor.school`, ADR-0015 §2).
 *
 * RU-only, and deliberately thinner than the portal's: no `next-intl` provider
 * (there is no client copy to translate yet — a literal `lang="ru"` is honest
 * for a single-locale shell), no `@chrome` parallel route (there are no
 * application routes to wrap). Each of those is a portal facility this app
 * adopts WHEN it gains the surface that needs it, not before — an unused
 * provider would be scaffolding.
 *
 * It DOES carry the pre-paint theme guard (#1478): the 017 shell ships a theme
 * control, so a remembered dark choice must be applied on `<html>` before first
 * paint or every load flashes light first. The script is inline and synchronous
 * for exactly that reason — a component effect runs too late to prevent the flash.
 * A document Next renders on the client (a page-level `notFound()`) never runs
 * that inline script, so {@link ThemeWatcher} re-applies the stored choice on
 * mount (#2478); this storefront does not follow the system scheme.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" {...ROOT_HTML} suppressHydrationWarning>
      <head>
        <script
          // Applies the remembered theme before first paint (see the doc block).
          dangerouslySetInnerHTML={{ __html: THEME_FOUC_GUARD }}
        />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <ThemeWatcher followSystem={false} />
        {children}
      </body>
    </html>
  );
}
