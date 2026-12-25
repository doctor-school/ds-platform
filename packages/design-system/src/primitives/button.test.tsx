import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Button, buttonVariants } from "./button";

afterEach(cleanup);

/**
 * The `secondary` variant must read as an enabled, clickable secondary action,
 * not a disabled chip (#227/#267 owner finding). The borderless light fill looked
 * disabled; the fix gives it a resting border (like `outline`) plus a clear
 * hover/active. This pins the regression: `secondary` carries a border and the
 * hover/active feedback, so it can never silently revert to the borderless look.
 */
describe("Button secondary variant reads as enabled", () => {
  it("carries a resting 2px border + hover/active feedback (not a borderless chip)", () => {
    const cls = buttonVariants({ variant: "secondary" });
    expect(cls).toMatch(/border-2/);
    expect(cls).toMatch(/border-border/);
    expect(cls).toMatch(/hover:/);
    expect(cls).toMatch(/active:/);
  });

  it("matches the bordered weight of the outline variant (both hard 2px bordered)", () => {
    expect(buttonVariants({ variant: "outline" })).toMatch(/border-2/);
    expect(buttonVariants({ variant: "secondary" })).toMatch(/border-2/);
  });
});

/**
 * #2180 — `on-primary` IS the header chip, the ONE definition both storefronts
 * and the webinar room compose from. The two storefronts drifted (194×44 vs
 * 191×48) because a second class-string constant carried the geometry beside
 * this variant; these assertions pin the canvas contract
 * (`design-source/ds-shell.dc.html` line 37) onto the variant itself.
 */
describe("Button surface-safe on-primary variant", () => {
  it("EARS-5: when the submit action sits on primary blue, the system shall render the invariant white CTA with complete interaction states", () => {
    const cls = buttonVariants({ variant: "on-primary" });

    expect(cls).toMatch(/bg-header-foreground/);
    expect(cls).toMatch(/text-header-chip-foreground/);
    expect(cls).toMatch(/(?:^|\s)shadow-header-chip(?:\s|$)/);
    expect(cls).toMatch(/hover:shadow-header-chip-hover/);
    expect(cls).toMatch(/active:shadow-none/);
    expect(cls).toMatch(/focus-visible:shadow-focus/);
    expect(cls).toMatch(/disabled:opacity-40/);
    expect(cls).not.toMatch(/bg-primary-action/);
  });

  it("EARS-5.1: the header chip carries NO border and never shrinks in the bar", () => {
    // Canvas line 37: `background:#fff` with a 3px offset cast and NO border —
    // the `border-2` this variant used to add is what made the doctor chip 48px
    // tall against the academy's 44px (#2198 Stage-B finding).
    const cls = buttonVariants({ variant: "on-primary" });
    expect(cls).not.toMatch(/\bborder-/);
    expect(cls).toMatch(/\bflex-none\b/);
    expect(cls).toMatch(/\bwhitespace-nowrap\b/);
  });

  it("EARS-5.2: the chip size IS the canvas geometry — 12×22 padding at 13.5px, token-backed", () => {
    // `px-chip-x` / `py-3` / `text-chip` are the tokens (`space.chip-x`,
    // `font.size.chip`), so the chip's size changes in ONE place for both
    // storefronts rather than in each host's own class string.
    const cls = buttonVariants({ variant: "on-primary", size: "chip" });
    expect(cls).toMatch(/\bpx-chip-x\b/);
    expect(cls).toMatch(/\bpy-3\b/);
    expect(cls).toMatch(/\btext-chip\b/);
  });

  it("EARS-5.4: the rendered chip keeps the chip INK — the size is not merged as a colour", () => {
    // The Stage-B defect lived in `cn()`, not in the variant: `text-chip` was
    // unregistered, so tailwind-merge classified it as a COLOUR and dropped
    // `text-header-chip-foreground` when the component merged its classes —
    // the chip rendered as a white box with invisible white text on both
    // storefronts. `buttonVariants()` alone cannot see this; the RENDERED class
    // list can.
    render(
      <Button variant="on-primary" size="chip">
        Log in
      </Button>,
    );
    const cls = screen.getByRole("button", { name: "Log in" }).className;
    expect(cls).toMatch(/(?:^|\s)text-header-chip-foreground(?:\s|$)/);
    expect(cls).toMatch(/(?:^|\s)text-chip(?:\s|$)/);
  });

  it("EARS-5.3: the profile chip is the same variant at the 40px avatar size, not a second constant", () => {
    const cls = buttonVariants({ variant: "on-primary", size: "avatar" });
    expect(cls).toMatch(/\bsize-10\b/);
    expect(cls).toMatch(/bg-header-foreground/);
    expect(cls).toMatch(/(?:^|\s)shadow-header-chip(?:\s|$)/);
  });
});

/**
 * #3629 — the storefront auth chip is ONE element the canvas draws in two
 * places (`design-source/ds-shell.dc.html`): below `layout` it is the `≡`
 * menu's last item, the full-width filled primary (line 53 — `btnBg`/`btnFg`,
 * 12×16 at 14px/800, no cast); from `layout` up it is the white header chip
 * (line 37). 017 EARS-1 forbids a second copy, so the two looks are one
 * variant split at the breakpoint — and the `layout` half must be the
 * `on-primary` chip class for class, so the desktop bar does not move.
 */
describe("Button header-action variant (#3629)", () => {
  const prefixed = (cls: string) =>
    cls
      .split(" ")
      .filter(Boolean)
      .map((c) => `layout:${c}`);

  it("017 EARS-14: below layout it is the canvas menu primary — filled btnBg/btnFg, no cast, no border", () => {
    const cls = buttonVariants({ variant: "header-action" }).split(" ");
    expect(cls).toContain("bg-primary-action");
    expect(cls).toContain("text-primary-foreground");
    expect(cls).toContain("font-extrabold");
    expect(cls).toContain("hover:bg-primary-hover");
    expect(cls).toContain("focus-visible:shadow-focus");
    expect(cls.filter((c) => !c.startsWith("layout:"))).not.toContain(
      "shadow-header-chip",
    );
    expect(cls.join(" ")).not.toMatch(/\bborder-/);
  });

  it("017 EARS-1: from layout up it carries every class of the on-primary chip", () => {
    const cls = buttonVariants({ variant: "header-action" }).split(" ");
    // Each on-primary class holds at `layout` either unscoped (the same at
    // both widths) or under the `layout:` scope.
    for (const c of buttonVariants({ variant: "on-primary" }).split(" ")) {
      if (!c) continue;
      expect(
        [c, `layout:${c}`].some((x) => cls.includes(x)),
        c,
      ).toBe(true);
    }
  });

  it("017 EARS-14: from layout up the focus ring outranks the hover cast", () => {
    // `layout:hover:shadow-header-chip-hover` is emitted after an unscoped
    // `focus-visible:shadow-focus` at equal specificity, so the ring needs its
    // own `layout:` copy to win on a focused chip under the pointer.
    const cls = buttonVariants({ variant: "header-action" }).split(" ");
    expect(cls).toContain("layout:focus-visible:shadow-focus");
  });

  it("017 EARS-14: the menu-chip size is the menu row below layout and the chip geometry from layout up", () => {
    const cls = buttonVariants({
      variant: "header-action",
      size: "menu-chip",
    }).split(" ");
    expect(cls).toEqual(
      expect.arrayContaining([
        "px-4",
        "py-3",
        "text-sm",
        "leading-5",
        ...prefixed("px-chip-x text-chip"),
      ]),
    );
  });

  it("017 EARS-14: the menu-avatar size is the menu row below layout and the 40px square from layout up", () => {
    const cls = buttonVariants({
      variant: "header-action",
      size: "menu-avatar",
    }).split(" ");
    expect(cls).toEqual(
      expect.arrayContaining(["px-4", "py-3", ...prefixed("size-10 p-0")]),
    );
  });

  it("017 EARS-1: the rendered chip keeps both inks — tailwind-merge drops neither half", () => {
    render(
      <Button variant="header-action" size="menu-chip">
        Войти
      </Button>,
    );
    const cls = screen
      .getByRole("button", { name: "Войти" })
      .className.split(" ");
    expect(cls).toContain("text-primary-foreground");
    expect(cls).toContain("layout:text-header-chip-foreground");
    expect(cls).toContain("text-sm");
    expect(cls).toContain("layout:text-chip");
  });
});

/**
 * Neo-brutalist re-skin contract (#512, source `design-source/ds-foundation.dc.html`).
 * The look is CSS proven live on the dev stand; this pins the token-class contract
 * jsdom can assert — square radius-0, a hard 2px border, and the PER-VARIANT offset
 * shadow colour (the brief's fidelity trap): a filled action casts in the INK
 * `shadow-btn`, a bordered surface casts in the SOFT `shadow-ghost`. They differ.
 */
describe("Button neo-brutalist offset-shadow contract (#512)", () => {
  it("primary (default) casts the INK offset shadow and fills the accessible action colour", () => {
    const cls = buttonVariants({ variant: "default" });
    expect(cls).toMatch(/\bshadow-btn\b/);
    expect(cls).toMatch(/hover:shadow-btn-hover/);
    expect(cls).toMatch(/focus-visible:shadow-btn-focus/);
    expect(cls).toMatch(/bg-primary-action/);
    expect(cls).toMatch(/font-extrabold/);
    // Not the generic blue `md` shadow (wrong colour for a filled action).
    expect(cls).not.toMatch(/\bshadow-md\b/);
  });

  it("destructive also casts the INK offset shadow", () => {
    const cls = buttonVariants({ variant: "destructive" });
    expect(cls).toMatch(/\bshadow-btn\b/);
    expect(cls).toMatch(/bg-destructive/);
  });

  it("outline + secondary (bordered surfaces) cast the SOFT offset shadow, not the ink one", () => {
    for (const variant of ["outline", "secondary"] as const) {
      const cls = buttonVariants({ variant });
      expect(cls).toMatch(/\bshadow-ghost\b/);
      expect(cls).toMatch(/focus-visible:shadow-ghost-focus/);
      expect(cls).not.toMatch(/\bshadow-btn\b/);
    }
  });

  it("presses translate INTO the cast and collapse the shadow (hover 2px → press flat)", () => {
    const cls = buttonVariants({ variant: "default" });
    expect(cls).toMatch(/hover:translate-x-0\.5/);
    expect(cls).toMatch(/active:translate-x-1\b/);
    expect(cls).toMatch(/active:shadow-none/);
    // Disabled removes the lift entirely (opacity .4, no shadow) — source §06.
    expect(cls).toMatch(/disabled:opacity-40/);
    expect(cls).toMatch(/disabled:shadow-none/);
  });

  it("every variant is square (radius 0 — no rounded-* utility in the class set)", () => {
    for (const variant of [
      "default",
      "on-primary",
      "destructive",
      "outline",
      "secondary",
      "ghost",
      "link",
    ] as const) {
      expect(buttonVariants({ variant })).not.toMatch(/\brounded-/);
    }
  });
});

/**
 * Contract harness for the Button `loading` state (ADR-0013 §7 layer 2, #273).
 * The visual states (hover/active/focus-visible ring) are CSS and are proven on
 * the live dev-stand; this pins the BEHAVIOURAL half of the contract that the
 * loading prop adds — `aria-busy`, the click block, and the spinner presence —
 * which jsdom can assert deterministically.
 */
describe("Button loading state", () => {
  it("sets aria-busy and disables the button while loading", () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole("button", { name: "Save" });
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(btn).toBeDisabled();
  });

  it("renders a spinner that is hidden from the a11y tree", () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole("button", { name: "Save" });
    const spinner = btn.querySelector("svg");
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveClass("animate-spin");
    expect(spinner).toHaveAttribute("aria-hidden", "true");
  });

  it("blocks clicks while loading", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("is interactive and announces nothing busy when not loading", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const btn = screen.getByRole("button", { name: "Save" });
    expect(btn).not.toHaveAttribute("aria-busy");
    expect(btn.querySelector("svg")).toBeNull();
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("leaves the busy presentation to the call site for asChild (single-child Slot) but still forwards aria-busy", () => {
    render(
      <Button asChild loading>
        <a href="/next">Go</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Go" });
    expect(link).toHaveAttribute("aria-busy", "true");
    // Slot must keep the single child intact — no injected spinner.
    expect(link.querySelector("svg")).toBeNull();
  });
});

describe("Button focusableWhenDisabled (052 EARS-11)", () => {
  it("052 EARS-11: turned off under the focus it keeps the focus, and a press by the keyboard or the pointer does nothing", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onSubmit = vi.fn();
    const ui = (off: boolean) => (
      <form onSubmit={onSubmit}>
        <Button
          type="submit"
          focusableWhenDisabled
          disabled={off}
          onClick={onClick}
        >
          Send
        </Button>
      </form>
    );
    const { rerender } = render(ui(false));
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).not.toHaveAttribute("aria-disabled");
    btn.focus();
    rerender(ui(true));
    expect(btn).toHaveFocus();
    expect(btn).not.toHaveAttribute("disabled");
    expect(btn).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter} ");
    btn.click();
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/**
 * The `tone` axis (#2180) — the SURFACE a control sits on. The storefront theme
 * toggle used to re-colour the `ghost` button at the call site with
 * `text-header-foreground`; the value is unchanged, it MOVED here so the guard
 * `local/no-primitive-style-override` can see the shell it ships with.
 * Canvas: `design-source/ds-shell.dc.html` line 36 (`color:#fff` on the band).
 */
describe("Button tone (#2180, canvas ds-shell.dc.html line 36)", () => {
  it("008 EARS-3: the header tone paints a quiet control in the band foreground, not the page ink", () => {
    const cls = buttonVariants({
      variant: "ghost",
      size: "icon",
      tone: "header",
    });
    expect(cls).toMatch(/(?:^|\s)text-header-foreground(?:\s|$)/);
    // `tone` emits last, so the ghost variant's own ink loses (tailwind-merge).
    expect(cls).toMatch(/(?:^|\s)size-11(?:\s|$)/);
    expect(cls).toMatch(/hover:bg-tint/);
  });

  it("008 EARS-3: the default tone adds nothing and the axis never reaches the DOM", () => {
    expect(buttonVariants({ variant: "ghost" })).not.toMatch(
      /text-header-foreground/,
    );
    render(
      <Button variant="ghost" size="icon" tone="header" aria-label="Theme">
        <span aria-hidden="true">x</span>
      </Button>,
    );
    const btn = screen.getByRole("button", { name: "Theme" });
    expect(btn).toHaveClass("text-header-foreground");
    expect(btn).not.toHaveClass("text-foreground");
    expect(btn).not.toHaveAttribute("tone");
  });
});

/**
 * The `field` size — a button that sits in one row with a text field. The
 * field controls (`Input`, `NativeSelect`, `Combobox`) are `h-11`; the default
 * size is padding-driven (`py-3` + the `text-sm` line box + a 2px border) and
 * rendered 4px taller than the field beside it (#2901).
 */
describe("Button field size (#2901, the field control height)", () => {
  it("shares the field control height and keeps the default horizontal padding for every variant", () => {
    for (const variant of [
      "default",
      "outline",
      "secondary",
      "destructive",
    ] as const) {
      const cls = buttonVariants({ variant, size: "field" });
      expect(cls).toMatch(/(?:^|\s)h-11(?:\s|$)/);
      expect(cls).toMatch(/(?:^|\s)px-5(?:\s|$)/);
      expect(cls).not.toMatch(/(?:^|\s)py-3(?:\s|$)/);
    }
  });

  it("renders the field size on the element", () => {
    render(
      <Button variant="outline" size="field">
        Copy
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Copy" })).toHaveClass(
      "h-11",
      "px-5",
    );
  });
});
