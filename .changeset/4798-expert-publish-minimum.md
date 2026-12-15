---
"@ds/api": minor
"@ds/admin": minor
"@ds/design-system": patch
---

012 EARS-5 (#4798): an expert publishes with a family name, a given name and at least one of the professional role and the credentials; the affiliation, bio and photo are optional, and the same rule covers a save of a published expert. `409 PUBLISH_REQUIREMENTS_NOT_MET` names only what is missing; the either-or gap is one entry at `professionalRole`. The public event speaker line (`credentials`) carries the professional role when the credentials are empty and the link's caption does not already say it. The admin marks the gap at its field, opens the form from the refused publish, and explains the position, the regalia and the workplace with an example each. `<ExpertCard>` renders no line for an empty role.
