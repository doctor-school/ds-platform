# Capability ownership

## Host-file allowlist

Empty.

## Route-file registry

| path                                   | package     | until     | list                                    |
| -------------------------------------- | ----------- | --------- | --------------------------------------- |
| `apps/portal/app/exception/page.tsx`   | — host-only | permanent | exception:                              |
| `apps/portal/app/neighbour/page.tsx`   | — host-only | permanent | module                                  |
| `apps/portal/app/layout.tsx`           | — host-only | permanent | module                                  |
| `apps/portal/app/missing/page.tsx`     | — host-only | permanent |                                         |
| `apps/portal/app/not-mounted/page.tsx` | — host-only | permanent | module                                  |
| `apps/portal/app/stale/page.tsx`       | — host-only | permanent | exception: moves to the module in #4824 |
| `apps/portal/app/stale-panel/page.tsx` | — host-only | permanent | exception: moves to the module in #4822 |
| `apps/portal/app/undeclared/page.tsx`  | — host-only | permanent | —                                       |
| `apps/portal/app/unknown/page.tsx`     | — host-only | permanent | yes                                     |

### Rows written before the column

| path                             | package     | until     |
| -------------------------------- | ----------- | --------- |
| `apps/portal/app/short/page.tsx` | — host-only | permanent |
