---
"@ds/api": patch
---

Eight IdP provisioning steps (role creation, the Login V2 feature, the `IAM_LOGIN_CLIENT` grant, self-registration off, the password-change notice off, password complexity, the TOTP factor and the MFA lifetimes) take effect or fail the run: `provision.sh` no longer goes on after Zitadel refuses the change.
