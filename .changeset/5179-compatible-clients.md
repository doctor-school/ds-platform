---
"@ds/api": patch
"@ds/schemas": patch
"@ds/room": patch
---

The room chat now makes its first reconnection attempt after 100–200 ms. The API uses the updated Redis and feature flag clients and encodes images with the new `webp-2` profile.

An upload retried with an idempotency key bound to the previous profile returns 409 `IDEMPOTENCY_KEY_REUSED`. Requests without a file keep their original fingerprint and can replay across the upgrade. Existing images remain unchanged.
