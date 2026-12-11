---
"@ds/design-system": minor
---

`FeedCard` doctor content card (`kind: "content"`, 018 EARS-2): the full state set of `design-source/unit-content-card.dc.html` variant Б. `state` gains `gate` (still one link, to the caller's registration `href`, with the gate line in place of the call to action) and `soon` (no link, the «Скоро» badge, a dashed frame, no call to action or hover); a `started` card takes an optional caller-computed `progress { value, label }` and draws the bar and its label; an optional caller `counter` line sits in the footer before the partner mark, hidden on a `soon` card. Additive: existing callers render unchanged.
