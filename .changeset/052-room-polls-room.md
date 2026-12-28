---
"@ds/room": minor
"@ds/design-system": minor
"@ds/doctor": minor
"@ds/portal": minor
---

052 EARS-5, EARS-6, EARS-8 and EARS-11 (#5026), room part: the poll in the broadcast room of both storefronts. An open poll gets a tab beside the chat (three tabs on a phone), a dot on that tab and a line that calls to it; it never opens by itself, covers the player or takes the focus from the chat. The viewer chooses, votes once and sees the results in percent with the own choice marked; the vote is there after a reload. A closed poll stays with its results until the next one opens or the broadcast ends. The opening, the outcome of a vote and the closing are announced politely to assistive technology. A viewer who votes with the keyboard keeps the focus on the button while the vote is sent and repeated, and then goes on from the question. In the dark theme a closed tab of the room is `#AED4FB`, as on the canvas. `Button` takes `focusableWhenDisabled`. Polls stay switched off in production.
