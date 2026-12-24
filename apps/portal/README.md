# `@ds/portal`

The DS Platform **user portal** — `academy.doctor.school` (ADR-0004 §3). The
multi-role cabinet surface (doctor / expert / clinic / investor), built as a
Next.js 16 App Router app with custom React on the shared design system — **not**
Refine (Refine is `apps/admin` only; ADR-0004 §5.3 / §7).

The app owns both the public Academy home and the authenticated cabinet. Public
`/` is the Feature 029 Academy home; cabinet, webinar, and authentication
routes keep their existing application behavior.

## Stack (ADR-0004)

| Concern       | Choice                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------- |
| Framework     | Next.js 16 App Router + RSC, `output: 'standalone'` (self-host, no Vercel runtime — §2.3) |
| Design system | `@ds/design-system`, transpiled as source via `transpilePackages` (§6)                    |
| Forms         | React Hook Form + `@hookform/resolvers/zod` + shadcn `<Form>` (§9)                        |
| Styling       | Tailwind CSS 4 (tokens from `@ds/design-system/globals.css`)                              |
| Data fetching | Tanstack Query v5 + RSC hybrid — added when the first data-bound cabinet lands (§8)       |

## Layout

```
app/
├── @chrome/
│   ├── page.tsx                 # persistent AcademyShellHeader on public /
│   └── [...catchAll]/page.tsx   # persistent AcademyShellHeader elsewhere
├── globals.css                  # shared tokens + Tailwind
├── layout.tsx                   # root providers, theme baseline, chrome slot, shell footer
├── page.tsx                     # Academy home (Feature 029)
└── login/page.tsx               # sign-in surface

components/
└── academy-shell-header.tsx     # server component: `shell` catalogue + request auth → StorefrontHeader

lib/
├── shell-auth.ts                # server read: @ds/auth-flow/server + self-profile → the shell's `auth` DATA prop
└── shell-config.ts              # the host-config VALUES the shared shell renders
```

The header and footer are `@ds/storefront-shell` (#2180), built from the
owner-approved `design-source/ds-shell.dc.html` canvas and shared with the
Doctor showcase; this app contributes configuration values and the auth slot
only. The footer mounts from the root layout, so it appears on every route the
config does not hide (`/login`, `/register`, `/verify`, `/reset` and
`/webinars/*/room`).

The Academy home (Feature 029, `app/academy-home-view.tsx`) is a server
composition built from the owner-approved `design-source/academy-home.dc.html`
canvas: the host-only hero, «Кто мы» and persona entries, plus the mounted owner
blocks — the shared `EventsFeed` of `@ds/events-storefront/feed` (`limit: 3`)
and the 048 materials rail (`app/materials-feed-section.tsx`). The hero's count
lines (`app/academy-home-counts.ts`) read `GET /v1/public/projects?limit=1`
(the number is the `running` option of its stage facet),
`GET /v1/public/experts/count` and `GET /v1/public/organisations/count` per
request, each settled on its own: a failed or zero read drops only its own
segment. The home carries no fixture data and no form; its expert entries lead
to `/apply` (033), its expert cards to the expert pages and its partner entries
to `/investors` (034).

The expert page (Feature 031, `app/experts/[slug]/`) is the shared module
`@ds/events-storefront/expert-page`, which doctor.school mounts too: change the
page there, not here. This host holds the route file, `error.tsx`, the server
action behind «Повторить» and the routes `ACADEMY_EXPERT_PAGE`
(`lib/events-storefront.host-config.ts`). The person is read before anything is
sent, so an expert who is not public answers the site's 404; no `loading.tsx` may
stand at or above this route. A broadcast for doctors opens on doctor.school
(`DOCTOR_PUBLIC_ORIGIN`), one for experts on the Academy.

The experts catalogue (`app/experts/(catalog)/`, `/experts`) is the list module
`@ds/listing` under the settings of `app/experts/experts-list.tsx`, built from
`design-source/academy-experts.dc.html`. Its `loading.tsx` stands in the route
group, beside the expert page and not above it.

The partner page (Feature 032, `app/partners/[slug]/`) is built from the approved
`design-source/academy-partner.dc.html`. An organisation that is not public
answers the site's 404, so no `loading.tsx` may stand at or above this route. A
guest causes the public reads alone. For a visitor with a session the page waits
for the events (`@ds/events-storefront/organisation-events`) and the signed-in
experts read, ten seconds at most: a `401` or `403` from either gives exactly the
guest's page, which cannot be done once a part of «Мероприятия» is sent. Every
section has its own length in the address (`projects`, `events`, `experts`).

The partners catalogue (`app/partners/(catalog)/`, `/partners`) is the list module
under the settings of `app/partners/partners-list.tsx`, built from
`design-source/academy-partners.dc.html`; it shares the page frame with the experts
catalogue (`app/catalogue-frame.tsx`). For a confirmed session each render reads
`GET /v1/organisations/event-counts` once, ten seconds at most, and puts the numbers
on the cards; without them the cards stand as a guest sees them. A guest causes the
public read alone.

## Commands

```bash
pnpm --filter @ds/portal dev        # next dev (local)
pnpm --filter @ds/portal build      # next build → .next/standalone
pnpm --filter @ds/portal typecheck  # tsc --noEmit
pnpm --filter @ds/portal test:e2e:ci # backend-free production-build browser checks
```
