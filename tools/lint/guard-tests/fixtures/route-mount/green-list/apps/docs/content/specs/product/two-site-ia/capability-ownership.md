# Capability ownership

## Host-file allowlist

Empty.

## Route-file registry

| path                                | package     | until     | list                                    |
| ----------------------------------- | ----------- | --------- | --------------------------------------- |
| `apps/portal/app/about/page.tsx`    | — host-only | permanent | —                                       |
| `apps/portal/app/experts/page.tsx`  | — host-only | permanent | module                                  |
| `apps/portal/app/layout.tsx`        | — host-only | permanent | —                                       |
| `apps/portal/app/partners/page.tsx` | — host-only | permanent | module                                  |
| `apps/portal/app/projects/page.tsx` | — host-only | permanent | exception: moves to the module in #4824 |
| `apps/portal/app/webinars/page.tsx` | — host-only | permanent | module                                  |
