# 004 — the public webinar DISCOVERY journey on the live portal, translated from
# 004-scenarios.feature to the browser surface via playwright-bdd. The api-level
# guarantees (the publish-safe projection EARS-1/2/10, the visibility policy
# EARS-6, the nearest-first ordering EARS-7) are asserted in the apps/api Vitest
# e2e; the per-EARS render pins live in the sibling plain-`@playwright/test` specs
# (event-page.e2e.spec.ts, webinars-listing.e2e.spec.ts, listing-consistency.e2e.spec.ts).
# HERE we drive the CONNECTED user journey no single handler owns — the requirements
# Verification `all` row: a guest opens a sponsor-distributed direct link → reads
# the page → opens the listing → clicks a card → back, across the upcoming / live /
# ended / hidden lifecycle states. The whole run rides a deliberately non-Moscow
# browser timezone (playwright.config `bdd` project, America/New_York), so the
# listing's time rule is proven against a real viewer zone: an online or hybrid
# card reads in the viewer's zone with that zone's label, an in-person card in the
# time of its city (004 «Amendment — 2026-12-29», EARS-12 as amended).
#
# Seeded fixture events (004↔007 fixture seam, parent #549): the journey drives the
# shared seeded lifecycle events (apps/api/scripts/seed-events.ts), read by slug from
# env. "Done against the real dependency" = the journey runs on events authored +
# transitioned through 007, at which point the seed is retired.

Feature: 004 Public webinar discovery — a guest reads an event page and scans upcoming broadcasts

  Background:
    Given the live dev stand is available

  # --- The connected discovery arc: direct link → read → listing → card → back (US-1/US-4) ---

  @EARS-1 @EARS-8 @happy
  Scenario: A guest opens a sponsor link, reads the page, scans the listing, and returns via a card
    Given a guest opens the seeded upcoming event by its direct link
    Then the full event page is server-rendered without authentication
    And the page carries the title, a start time in the viewer's zone, and one «Участвовать» CTA
    When the guest opens the upcoming-broadcasts listing
    Then the seeded upcoming event appears as a card labeled with the viewer's zone
    When the guest activates that listing card
    Then the guest lands on that same event's page
    When the guest navigates back to the listing
    Then the upcoming-broadcasts listing is shown again

  # --- Lifecycle renders from the single state machine (US-6) ---

  @EARS-4 @happy
  Scenario Outline: The event page reflects each lifecycle state from the single state machine
    Given a guest opens the seeded "<state>" event by its direct link
    Then the event page hero shows the "<badge>" lifecycle signal
    And the participation affordance matches the "<state>" lifecycle state

    Examples:
      | state     | badge         |
      | published | Скоро         |
      | live      | В эфире       |
      | ended     | Эфир завершён |

  # --- Hidden direct link degrades gracefully (US-5/US-6) ---

  @EARS-5 @failure
  Scenario: A hidden direct link degrades to a public notice, not a dead end
    Given a guest opens the seeded hidden event by its direct link
    Then the hidden page is a reachable 200 on the same URL, not a 404 or a redirect
    And the «мероприятие скрыто» notice is shown with no participation CTA

  # --- Cross-cutting: the viewer-zone time rule (US-2/US-6/US-8; 004 «Amendment — 2026-12-29») ---

  @EARS-12 @happy
  Scenario: Listing times follow the viewer's zone for online and hybrid events and the zone of the city for in-person ones
    Given a guest opens the seeded upcoming event by its direct link
    Then every time on the page reads in the zone the format and the city of the event set
    When the guest opens the upcoming-broadcasts listing
    Then every online or hybrid card time reads in the viewer's zone and every in-person card time in the zone of its city
