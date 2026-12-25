import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

/**
 * `Link` primitive (#324) — the `link` row of the per-clickable interaction-state
 * matrix (ADR-0013 §7), implemented as an owned component so portal nav/footer
 * links stop being raw `<Link className="underline">` anchors with no hover, focus,
 * or disabled treatment (defect #3).
 *
 * Composes the shared `interactiveBase` (the `focus-visible` ring identical to the
 * hover affordance — WAI consistency) with the `link` states: `text-primary-action`
 * (blue.700 `#114D9E`, the brand-anchored accessible link colour — 8.14:1 on white,
 * WCAG AA for normal-weight text, where `primary`/blue.500 is only ~3.3:1 and fails
 * the axe scan), `hover:underline` (`underline-offset-4`), `active:text-primary-action/80`,
 * and the `disabled:opacity-50` dim. Cursor + `prefers-reduced-motion` come from the L1
 * `globals.css` base-reset; an `aria-disabled` link also gets `pointer-events-none`
 * so it is inert like a disabled control. Token-only throughout (no arbitrary
 * Tailwind values — the §5 / #269 guard must stay green).
 *
 * On the invariant brand surface, `tone="on-primary"` switches the resting
 * colour to full-strength `primary-surface-foreground` and the active delta to
 * AA-safe `primary-surface-muted`; hover underline and focus ring stay intact.
 *
 * Six `variant` shapes:
 *  - `standalone` (default) — a nav/footer link: NO resting underline, relies on
 *    brand colour + hover-underline + focus ring (NN/g + WCAG: a standalone link
 *    may drop the resting underline when colour + hover + focus distinguish it);
 *  - `inline` — a link inside body copy: a resting underline so it reads as a link
 *    against surrounding text (the WCAG "don't rely on colour alone" default);
 *  - `title` — a title of at most three lines, then «…» (024 EARS-59,
 *    `design-source/doctor-course.dc.html`);
 *  - `wrapper` — the link wraps non-text content (the storefront wordmark), so the
 *    hover underline has nothing to decorate and is suppressed;
 *  - `footer-nav` — a standalone link that marks the open section;
 *  - `mobile-nav-row` — one full-bleed row of the mobile nav sheet;
 *  - `chip` — one bordered entry of a wrapping row of navigation chips.
 *
 * `tone` carries the ink (`default`, `on-primary`, `header-nav` for the navy
 * band's muted nav tier, `neutral` for page ink, `name` for an organisation's name, `muted` / `danger` for quiet secondary and
 * destructive text actions), `size` the type step
 * (`default`, `sm` = the canvas 13.5px nav/footer link, `caption` = the 13px
 * quiet action) and `weight` the stroke (`default` = 700, `strong` = the canvas
 * 800 cross-storefront link, `semibold` = the 600 quiet action). Every one
 * of them is backed by a canvas (`design-source/ds-shell.dc.html`,
 * `design-source/doctor-lk-congress.dc.html`); the storefront chrome
 * composes them instead of re-styling this primitive at the call site (#2180).
 *
 * A nav link with `aria-current` (the open section) keeps its hover look at rest:
 * on the navy band the underline at full-strength ink, in the mobile sheet the
 * row's tint. No state of its own is invented.
 *
 * `asChild` (Radix `Slot`, same contract as `Button`) lets it wrap `next/link`:
 * `<Link asChild><NextLink href="…">…</NextLink></Link>` so routing stays with
 * Next while the interaction states come from this primitive.
 */
const linkVariants = cva(
  // Neo-brutalist link (#512): brand-anchored `primary-action` colour, hover
  // underline, and the flush 3px `shadow-focus` keyboard ring (the source's
  // global `:focus-visible` 3px blue outline) — consistent with every other
  // re-skinned control, instead of the generic ring-with-offset. Token-only.
  "underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:shadow-focus aria-disabled:pointer-events-none aria-disabled:opacity-50",
  {
    // Axis ORDER is the cascade: `tone` (the ink) emits first, then `variant`
    // (the shape), then `size`, then `weight` — so a shape that carries its own
    // ink wins over the tone, and the call site never has to re-order classes.
    variants: {
      tone: {
        default: "text-primary-action active:text-primary-action/80",
        "on-primary":
          "text-primary-surface-foreground active:text-primary-surface-muted",
        // The invariant navy header band (`design-source/ds-shell.dc.html`
        // line 28): the muted on-navy tier `#D3E8FD` with no resting underline,
        // and the press step one VISIBLE step below the resting tier via ELEMENT
        // opacity (#270) — the DS press tint cannot be used here because
        // `primary-action` IS the band colour and painted the label invisible
        // (#1007).
        "header-nav":
          "text-header-foreground no-underline opacity-80 active:text-header-foreground active:opacity-60 aria-[current]:underline aria-[current]:opacity-100",
        // Page ink: a link that reads as a ROW of a surface (the mobile nav
        // sheet, canvas line 46) rather than as an inline action.
        neutral: "text-foreground",
        // The name of an organisation in a text (032 EARS-34): page ink at rest,
        // the action colour on hover, as in `ProjectOrganisations`. A long name
        // wraps, and each of its lines has a whole focus ring.
        name: "box-decoration-clone text-foreground hover:text-primary-action active:text-primary-action/80",
        // A quiet secondary action beside a primary one
        // (`design-source/doctor-lk-congress.dc.html` `quietBtn`): muted ink,
        // a resting underline in the dash colour, page ink on hover.
        muted:
          "text-muted-foreground underline decoration-muted-2 hover:text-foreground hover:decoration-foreground",
        // A destructive text action (the same canvas, danger detail actions).
        danger: "text-destructive-text active:text-destructive-text/80",
      },
      variant: {
        standalone: "",
        inline: "underline",
        // Needs `leading-snug` or looser around it: the clamp hides what leaves
        // the line box, the underline of the last line included.
        title: "line-clamp-3 underline underline-offset-2",
        // A link that WRAPS non-text content (the wordmark, canvas line 19):
        // there is no text to underline, so the hover affordance is suppressed.
        wrapper: "hover:no-underline",
        // A link of the footer's sections list (`ds-shell.dc.html` line 85); the
        // open section keeps the hover underline.
        "footer-nav": "aria-[current]:underline",
        // One row of the mobile nav sheet (canvas line 46): a full-bleed target
        // with the surface tint on hover instead of an underline.
        "mobile-nav-row":
          "px-4 py-3 hover:bg-muted hover:no-underline aria-[current]:bg-muted",
        // A navigation chip — one entry of a wrapping row of links
        // (`design-source/doctor-feed.dc.html` «d-feed · смежные области»): the
        // filter chip's resting look (2px `chip-border` frame, `tint-foreground`
        // ink) on a link, the `tint` fill on hover instead of an underline. It
        // carries its own ink, so it wins over the tone.
        chip: "inline-flex items-center gap-2.5 border-2 border-chip-border px-4 py-3 text-tint-foreground hover:bg-tint hover:no-underline active:border-primary-action active:text-tint-foreground",
      },
      size: {
        default: "",
        // The canvas nav/footer link type size, 13.5px (`ds-shell.dc.html`
        // lines 85/95) — the `sm` step of the scale.
        sm: "text-sm",
        // The canvas quiet secondary action, 13px
        // (`design-source/doctor-lk-congress.dc.html` `quietBtn`) — the
        // `caption` step of the scale.
        caption: "text-caption",
      },
      weight: {
        default: "font-bold",
        // The canvas cross-storefront link, weight 800 (`ds-shell.dc.html`
        // line 99).
        strong: "font-extrabold",
        // The canvas quiet secondary action, weight 600 (`quietBtn`).
        semibold: "font-semibold",
      },
    },
    defaultVariants: {
      variant: "standalone",
      tone: "default",
      size: "default",
      weight: "default",
    },
  },
);

export interface LinkProps
  extends
    React.AnchorHTMLAttributes<HTMLAnchorElement>,
    VariantProps<typeof linkVariants> {
  asChild?: boolean;
}

const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(
  (
    { className, variant, tone, size, weight, asChild = false, ...props },
    ref,
  ) => {
    const Comp = asChild ? Slot : "a";
    return (
      <Comp
        className={cn(linkVariants({ variant, tone, size, weight, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Link.displayName = "Link";

export { Link, linkVariants };
