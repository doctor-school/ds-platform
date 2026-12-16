# Professional associations — the starting list

Spec: ADR-0016 design §2.3, §2.20 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4608.

No complete official register of professional associations exists. `associations.data.ts` holds the starting
list, assembled by hand from the old platform's association titles:

| Export             | Meaning                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `ASSOCIATIONS`     | slug, title, and the aliases: the old spellings that mean this association, its abbreviation included |
| `NOT_ASSOCIATIONS` | old titles that name no association (clinics, offices); the cleansing step drops them                 |

An old spelling that could mean several associations is **not** an alias: «Ассоциация травматологов-ортопедов»
without «России», «Ассоциация колопроктологов», «Ассоциация хирургов-вертебрологов». It stays in the review queue,
and so does «Ao», which may mean the AO Foundation.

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
- one exists → only the kind is added if it is absent, and then `version` and `updated_at` are raised: an admin
  form opened before the run gets its conflict instead of dropping the kind. The title, the status and every other
  field stay as they are, also for a retired organisation.

A second run writes nothing, with two exceptions: it adds an entry again if an editor changed both its slug and
its title, and it restores the kind if an editor took it off. To take an association out, retire the organisation:
the match leaves a retired one out, and the run does not bring it back.

It prints one JSON line: `entries`, `organisations.inserted`, `organisations.existing`, `kindsAdded`. It refuses,
and changes nothing, when no active organisation role has the slug `professional-association`.

The run finds an existing organisation by its slug or title, not by the key the cleansing step matches with: an
association an editor added under another slug, with a legal form in its title («РОО «…»»), gets a second draft.

## After the start

The list is not a registry to keep complete: the editorial team adds and edits associations in the admin. An
association added there with the kind «professional association» is matched by its title too.
