import type { StorefrontShellConfig } from "@ds/storefront-shell";
import { doctorNav, doctorTopNav } from "@/lib/navigation-model";

/**
 * 017 EARS-1 / EARS-12 · 008 EARS-13 — the doctor storefront's HOST VALUES for
 * the shared chrome (`@ds/storefront-shell`, #2180 / epic #2020).
 *
 * This file is values only, by design: the chrome composition lives once in the
 * package and no component there branches on the host (ADR-0013 A1). Everything
 * `doctor.school` renders differently from `academy.doctor.school` — the
 * wordmark's destination, the nav, the footer columns, the giant wordmark's
 * container-query size — is a value here. A change that cannot be expressed as a
 * value in {@link StorefrontShellConfig} is a missing config field, never an
 * `if (host === "doctor")` in the package.
 *
 * The DESTINATIONS are not literals here either: the wordmark's target and the
 * nav come from `lib/navigation-model.ts`, the one list the derived navigation
 * walk visits (§6.3, Issue #2067). A link the chrome paints is therefore a link
 * the regression contour opens, without either side being kept in step by hand.
 *
 * `hiddenOnPaths` is deliberately ABSENT: the storefront chrome is scoped by the
 * `app/(storefront)/` route group, so the auth screens and the room — which own
 * their own chrome — never render this layout at all. Omitting it also keeps the
 * package's route-visibility client boundary out of the tree entirely.
 *
 * The ONE value that is not the host's is `academyOrigin`, the footer
 * crossing's target (017 EARS-12 / LD-4): it is the ENVIRONMENT's Academy —
 * production, a stage slot or the local stand — so the layout resolves it at
 * request time with `readSiblingOrigin` (`@ds/storefront-shell/sibling-origin`,
 * #3147) and hands it in.
 */
export function doctorShellConfig(
  academyOrigin: string,
): StorefrontShellConfig {
  return {
    host: "doctor",

    logo: { alt: doctorNav.home.label, href: doctorNav.home.href },

    /** The BBM announcement micro-band — the same brand line on both storefronts
     *  (owner decision 2026-09-10); a value, not a package constant. */
    topbar: { text: "BBM: Академия смыслов" },

    /**
     * The header search submits to the events listing — the ONE surface this
     * storefront has that answers a query today. The dedicated results surface is
     * #1492; until it ships, the input's target is a real, shipped route rather
     * than an invented `/search` that would 404 (AGENTS.md §6 — no stub
     * affordance). The form submits `q` by GET, at the listing the nav already
     * names — the same model row, so the two cannot point at different routes.
     */
    search: {
      placeholder: "Поиск по эфирам",
      action: doctorNav.events.href,
    },

    /**
     * «Эфиры» and «Моя лента». The canvas `ds-shell.dc.html` draws four items
     * on the academy artboard, but the owner decision of 2026-09-10 (Issue
     * #2180, merged 008 / 017 deltas) is that the nav carries only shipped
     * destinations and grows as features ship: «Моя лента» joined with the 018
     * specialty feed (owner decision on #3674, 2026-11-04). A nav item pointing
     * at an unbuilt route is the placeholder affordance §6 forbids.
     */
    nav: doctorTopNav.map((item) => ({ label: item.label, href: item.href })),

    footer: {
      navTitle: "Разделы",
      documentsTitle: "Документы и контакты",
      /**
       * The storefront legal surface (`#d-docs`, 028 EARS-1 / #1967) — all three
       * are shipped routes. There is deliberately NO «Пользовательское
       * соглашение» row: that document has no owner-approved text and no page, and
       * a footer link into nothing is a placeholder.
       */
      documents: [
        { label: "Документы и контакты", href: "/documents" },
        {
          label: "Политика персональных данных и согласия",
          href: "/documents/privacy-policy",
        },
        { label: "Контакты", href: "/documents#contacts" },
      ],
      /** 017 EARS-12 / LD-4 — the ONE crossing to the sibling storefront. Its
       *  origin is the environment's Academy (`readSiblingOrigin`, #3147), handed
       *  in by the layout at request time — a slot's crossing stays on the slot. */
      cross: {
        title: "Экспертам и партнёрам",
        label: "Academy.Doctor.School ↗",
        href: `${academyOrigin}/`,
        note: "Закулисье платформы: проекты, эксперты, партнёры.",
      },
      /** The note makes no statement about money, price or who pays (017
       *  «Amendment — 2026-11-10», owner hard rule) — no sponsor, funding or
       *  free-of-charge wording here. */
      note: ["Образование для врачей."],
      copyright: "© Doctor.School",
      giant: { text: "Doctor.School", fontSize: "min(15.07cqw,240px)" },
    },
  };
}
