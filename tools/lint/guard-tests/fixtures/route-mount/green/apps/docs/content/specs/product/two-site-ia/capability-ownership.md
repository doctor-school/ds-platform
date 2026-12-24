# Capability ownership

## Host-file allowlist

Answer key for every scanned host file. Route files are excluded here and answer to «Route-file registry» below.

## Route-file registry

Answer key for every `apps/{portal,doctor}/app/**/{page,layout}.tsx`.

### `apps/doctor/app`

| path                                    | package                | until     | list |
| --------------------------------------- | ---------------------- | --------- | ---- |
| `apps/doctor/app/(auth)/login/page.tsx` | `@ds/auth-flow`        | mounted   | —    |
| `apps/doctor/app/layout.tsx`            | — brand frame per host | permanent | —    |

### `apps/portal/app`

| path                                | package         | until          | list |
| ----------------------------------- | --------------- | -------------- | ---- |
| `apps/portal/app/webinars/page.tsx` | `@ds/auth-flow` | wave 1 (#2027) | —    |
