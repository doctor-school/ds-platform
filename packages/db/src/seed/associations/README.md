# Professional associations — the starting list

Spec: ADR-0016 design §2.3, §2.20 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4608.

No complete official register of professional associations exists. `associations.data.ts` holds the starting
list, assembled by hand from the old platform's association titles:

| Export             | Meaning                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `ASSOCIATIONS`     | slug, title, and the aliases: the old spellings that mean this association, its abbreviation included |
| `NOT_ASSOCIATIONS` | old titles that name no association (clinics, offices); the cleansing step drops them                 |

An old spelling that could mean several associations is **not** an alias: «Ассоциация травматологов-ортопедов»
without «России», «Ассоциация колопроктологов». It stays in the review queue.

## Load it

```sh
DATABASE_URL=postgres://…/<db> pnpm associations:load
# inside the api image, from the @ds/db package directory:
node dist/seed/associations/run.js
```

Then run `old-platform:cleanse`, so the old strings are matched to the organisations.

The run is one transaction. For each entry it looks for an organisation of the same slug, else of the same title
in any case:

- none → an organisation in the status `draft` with the kind «professional association». Publishing it is the
  editorial team's act; a draft is on no public page;
- one exists → only the kind is added if it is absent. The title, the status and every other field stay as they
  are, also for a retired organisation.

A second run writes nothing. It adds an entry again only if an editor changed both its slug and its title, and
the kind again if an editor took it off: such an entry is removed from the list in a reviewed change.

It prints one JSON line: `entries`, `organisations.inserted`, `organisations.existing`, `kindsAdded`. It refuses,
and changes nothing, when no active organisation role has the slug `professional-association`.

## After the start

The list is not a registry to keep complete: the editorial team adds and edits associations in the admin. An
association added there with the kind «professional association» is matched by its title too.
