// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthLayout } from "@ds/design-system/blocks";

import { DEFAULT_AUTH_FLOW_COPY } from "../copy";
import type { AuthFlowHostConfig } from "../host-config";
import type { ReturnContextEvent } from "../server/return-context";
import {
  ACADEMY_FIXTURE,
  DOCTOR_FIXTURE,
} from "../test-support/host-config-fixtures";
import {
  ReturnContextPanel,
  ReturnContextPlate,
  returnContextSlots,
} from "./return-context-card";

/**
 * Row 46 — the return-context card beside a door, rendered by the package
 * (#2027 PR 1.5; moved from `apps/doctor/components/return-context-card.test.tsx`).
 *
 * #1955 — the ASSURANCE LINE follows the door it stands beside. The panel shipped
 * with one hardcoded line naming an email confirmation, and `/login` reused it
 * verbatim: a doctor who already has an account and arrived from a content gate
 * was told to wait for a letter that sign-in never sends. The card, the eyebrow
 * and the frame are shared; the sentence forks by VARIANT, and both variants
 * are package defaults — no host restates them.
 *
 * Rendered markup: the card is a server component and the assertion is
 * about what reaches the HTML.
 */
afterEach(cleanup);

// The viewer's zone after mount — the event page's own mechanism, pinned here.
vi.mock("@ds/events-storefront/ui", () => ({
  useViewerZone: () => "Asia/Bangkok",
}));

/** The package's two assurance lines — asserted by reference, never by wording. */
const ASSURANCE = DEFAULT_AUTH_FLOW_COPY.returnContext;

/** The HTML a subtree renders to — the assertion is about markup, not interaction. */
function renderToStaticMarkup(node: ReactNode): string {
  const { container } = render(<>{node}</>);
  const html = container.innerHTML;
  cleanup();
  return html;
}

const EVENT: ReturnContextEvent = {
  title: "Ортобиология в практике травматолога",
  school: "Школа ортобиологии",
  // 16:00Z — 19:00 МСК, 23:00 in Bangkok (МСК+4).
  startsAt: "2026-10-12T16:00:00.000Z",
  format: "online",
  venueTimeZone: null,
  specialties: ["Травматология"],
  speakers: [{ name: "Иванов И. И." }],
};

function renderPanel(variant: "register" | "login") {
  return renderToStaticMarkup(
    <ReturnContextPanel
      config={DOCTOR_FIXTURE}
      event={EVENT}
      variant={variant}
    />,
  );
}

describe("004 EARS-12 (amended): the card's time, as the event page states it", () => {
  function cardOf(event: ReturnContextEvent): HTMLElement {
    render(
      <ReturnContextPanel
        config={DOCTOR_FIXTURE}
        event={event}
        variant="login"
      />,
    );
    return document.querySelector('[data-testid="return-context-card"]')!;
  }

  it("004 EARS-12: an online or hybrid event reads in the viewer's zone with its label, as on the event page", () => {
    for (const format of ["online", "hybrid"] as const) {
      const card = cardOf({ ...EVENT, format });
      expect(card.textContent).toContain("23:00");
      expect(card.textContent).toContain("МСК+4");
      expect(card.textContent).not.toMatch(/МСК(?!\+4)/u);
      cleanup();
    }
  });

  it("004 EARS-12: an in-person event without a city stays on МСК whatever the viewer's zone", () => {
    const card = cardOf({ ...EVENT, format: "offline" });
    expect(card.textContent).toContain("19:00");
    expect(card.textContent).toMatch(/МСК(?![+−])/u);
    expect(card.textContent).toContain("12 октября 2026 · пн");
  });
});

describe("021 #1955: the return-context assurance line", () => {
  it("021 #1955.1: the login door promises the return happens on sign-in, not after an email", () => {
    const html = renderPanel("login");

    expect(html).toContain(ASSURANCE.login);
    // The registration wording is the defect this closes — it must not survive
    // anywhere in the login render.
    expect(html).not.toContain(ASSURANCE.register);
  });

  it("021 #1955.2: the registration door keeps its own confirmation wording", () => {
    const html = renderPanel("register");

    expect(html).toContain(ASSURANCE.register);
    expect(html).not.toContain(ASSURANCE.login);
  });

  it("021 #1955.3: both doors render the same shared card and eyebrow — only the line forks", () => {
    for (const variant of ["login", "register"] as const) {
      const html = renderPanel(variant);
      expect(html).toContain('data-testid="return-context-panel"');
      expect(html).toContain('data-testid="return-context-card"');
      expect(html).toContain("Вы вернётесь к этому событию");
      expect(html).toContain(EVENT.title);
    }
  });

  it("#2027: the panel's eyebrow and assurance line take the canvas panel measures (auth.dc.html 302/304)", () => {
    const { container } = render(
      <ReturnContextPanel
        config={DOCTOR_FIXTURE}
        event={EVENT}
        variant="login"
      />,
    );
    const panel = container.querySelector(
      '[data-testid="return-context-panel"]',
    );
    const [eyebrow, assurance] = [
      panel?.firstElementChild,
      panel?.lastElementChild,
    ];

    // Eyebrow: 11px/800/.14em uppercase in #D3E8FD — the brand panel's eyebrow.
    expect(eyebrow?.textContent).toBe("Вы вернётесь к этому событию");
    expect(eyebrow?.className).toContain("tracking-eyebrow");
    expect(eyebrow?.className).toContain("text-primary-surface-soft");
    expect(eyebrow?.className).not.toContain("tracking-micro");
    expect(eyebrow?.className).not.toContain("text-primary-surface-muted");

    // Assurance: 14px on the 1.6 line in #D3E8FD, capped at 44ch.
    expect(assurance?.tagName).toBe("P");
    expect(assurance?.className.split(" ").sort()).toEqual(
      [
        "leading-assurance",
        "max-w-panel-assurance",
        "text-primary-surface-soft",
        "text-sm",
      ].sort(),
    );
  });
});

describe("021 EARS-2 / EARS-3: the card renders beside the form iff the arrival resolved an event", () => {
  it("021 EARS-2: a resolved event gets both compositions, each hidden at the other's breakpoint — one render per viewport", () => {
    const slots = returnContextSlots({
      config: DOCTOR_FIXTURE,
      event: EVENT,
      variant: "login",
    });

    expect(slots.panel).toBeDefined();
    expect(slots.plate).toBeDefined();

    const panel = renderToStaticMarkup(<>{slots.panel}</>);
    const plate = renderToStaticMarkup(<>{slots.plate}</>);
    // Wide layout: the panel shows, the plate is display:none; narrow: the reverse.
    expect(panel).toMatch(
      /data-testid="return-context-panel"[^>]*class="hidden [^"]*layout:flex/,
    );
    expect(plate).toMatch(
      /data-testid="return-context-plate"[^>]*class="[^"]*layout:hidden/,
    );
    // The plate names the event once.
    expect(plate.split(EVENT.title)).toHaveLength(2);
  });

  it("021 EARS-2.6: the plate bleeds by exactly the gutter its form column stands on — no horizontal overflow at 390", () => {
    // #2556 regression: the column moved to the 16px mobile gutter while the
    // plate still bled by the old 24px, widening the 390 page to 398. The bleed
    // and the gutter must be the SAME spacing token, read off the real layout.
    const { container } = render(
      <AuthLayout logo={<span>logo</span>}>
        <ReturnContextPlate
          config={DOCTOR_FIXTURE}
          event={EVENT}
          variant="login"
        />
      </AuthLayout>,
    );
    const plate = container.querySelector(
      '[data-testid="return-context-plate"]',
    );
    const column = plate?.parentElement?.parentElement;
    const gutter = column?.className
      .split(" ")
      .find((c) => /^px-/.test(c))
      ?.slice("px-".length);
    const plateClasses = plate?.className.split(" ") ?? [];
    expect(gutter, "the form column declares a mobile gutter").toBeTruthy();
    expect(plateClasses).toContain(`-mx-${gutter}`);
    expect(plateClasses).toContain(`px-${gutter}`);
  });

  it("021 EARS-3: no resolvable return context renders no slot at all — never an empty frame", () => {
    const slots = returnContextSlots({
      config: DOCTOR_FIXTURE,
      event: null,
      variant: "login",
    });

    expect(slots).toEqual({ panel: undefined, plate: undefined });
  });

  it.each(["login", "register"] as const)(
    "021 EARS-2 (#2455): the Academy draws the same card beside the %s door — the canvas `auth` gates it on the return context alone, never on the host",
    (variant) => {
      const slots = returnContextSlots({
        config: ACADEMY_FIXTURE,
        event: EVENT,
        variant,
      });

      expect(slots.panel).toBeDefined();
      expect(slots.plate).toBeDefined();
      const panel = renderToStaticMarkup(<>{slots.panel}</>);
      expect(panel).toContain("Вы вернётесь к этому событию");
      expect(panel).toContain(EVENT.title);
    },
  );

  it("021 EARS-3: a host states no words of its own for the card — the package supplies them", () => {
    const { copy: _omit, ...withoutCopy } = DOCTOR_FIXTURE;
    const config: AuthFlowHostConfig = withoutCopy;

    const slots = returnContextSlots({
      config,
      event: EVENT,
      variant: "login",
    });

    expect(slots.panel).toBeDefined();
    expect(slots.plate).toBeDefined();
  });

  it("021 EARS-2: the plate reads its eyebrow from the host copy", () => {
    const html = renderToStaticMarkup(
      <ReturnContextPlate
        config={DOCTOR_FIXTURE}
        event={EVENT}
        variant="login"
      />,
    );

    expect(html).toContain('data-testid="return-context-card"');
    expect(html).toContain("Вы вернётесь к этому событию");
  });
});

describe("#2465: the mobile plate draws the canvas strip — eyebrow, card, then the door's assurance line", () => {
  it.each(["login", "register"] as const)(
    "021 EARS-2 (#2465): the %s plate ends with its own door's assurance line, as the wide panel does",
    (variant) => {
      const other = variant === "login" ? "register" : "login";
      const { container } = render(
        <ReturnContextPlate
          config={DOCTOR_FIXTURE}
          event={EVENT}
          variant={variant}
        />,
      );
      const plate = container.querySelector(
        '[data-testid="return-context-plate"]',
      );
      const assurance = plate?.lastElementChild;

      expect(assurance?.tagName).toBe("P");
      expect(assurance?.textContent).toBe(ASSURANCE[variant]);
      expect(plate?.textContent).not.toContain(ASSURANCE[other]);
    },
  );

  it("021 EARS-2 (#2465): the slots hand the plate the same door variant as the panel", () => {
    const slots = returnContextSlots({
      config: ACADEMY_FIXTURE,
      event: EVENT,
      variant: "register",
    });
    const plate = renderToStaticMarkup(<>{slots.plate}</>);

    expect(plate).toContain(ASSURANCE.register);
    expect(plate).not.toContain(ASSURANCE.login);
  });

  it("#2465: the plate's eyebrow and assurance line take the canvas strip measures (auth.dc.html 44/46)", () => {
    const { container } = render(
      <ReturnContextPlate
        config={DOCTOR_FIXTURE}
        event={EVENT}
        variant="login"
      />,
    );
    const plate = container.querySelector(
      '[data-testid="return-context-plate"]',
    );
    const [eyebrow, assurance] = [
      plate?.firstElementChild,
      plate?.lastElementChild,
    ];

    // The band is the section surface (canvas `sectionGray`).
    const plateClasses = plate?.className.split(" ") ?? [];
    expect(plateClasses).toContain("bg-section");
    expect(plateClasses).not.toContain("bg-muted");

    // Eyebrow: 11px/800/.14em uppercase in the AA-safe muted ink (canvas `inkMuted`).
    const eyebrowClasses = eyebrow?.className.split(" ") ?? [];
    expect(eyebrowClasses).toContain("tracking-eyebrow");
    expect(eyebrowClasses).toContain("text-muted-foreground");
    expect(eyebrowClasses).not.toContain("tracking-micro");
    expect(eyebrowClasses).not.toContain("text-faint");

    // Assurance: margin 10px 0 12px, 13px on the 1.55 line in inkMuted.
    expect(assurance?.className.split(" ").sort()).toEqual(
      [
        "mb-3",
        "mt-2.5",
        "leading-prose",
        "text-caption",
        "text-muted-foreground",
      ].sort(),
    );
  });
});
