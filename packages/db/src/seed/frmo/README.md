# FRMO loader — the medical organisation reference book

Spec: ADR-0016 design §2.16 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4605.

Fills `med_organisations` from FRMO, the Ministry of Health's federal register of
medical organisations. The only writer of the table; nothing edits it by hand.

## Get the file

The register is public: no key, no registration. A new version is published every night.
`nsi.rosminzdrav.ru` answers **only from Russia**, so fetch it on a box there.

```sh
OID=1.2.643.5.1.13.13.11.1461
HOST=https://nsi.rosminzdrav.ru

# The host's certificate chains to the Russian Trusted Root CA. Pass that CA for
# this request only: verification stays on, the system trust store is not changed.
CA=https://gu-st.ru/content/lending
{ curl -fsS $CA/russian_trusted_root_ca_pem.crt; echo; curl -fsS $CA/russian_trusted_sub_ca_pem.crt; } > ru-ca.pem

# `version` and `publishDate` of the latest version
curl -fsS --cacert ru-ca.pem "$HOST/api/versions?identifier=$OID&page=1&size=1"

VERSION=6.2193   # from the answer above
curl -fsS --cacert ru-ca.pem -o frmo.zip "$HOST/api/dataFiles/${OID}_${VERSION}_csv.zip"
unzip frmo.zip   # checks the file's integrity; one CSV of about 103 MB
```

## Load it

Load `regions` and `settlements` first (`pnpm gar:load`): without them no settlement resolves.

```sh
DATABASE_URL=postgres://…/<db> pnpm frmo:load <file>.csv
# inside the api image, from the @ds/db package directory:
node dist/seed/frmo/run.js <file>.csv
```

The run is one transaction and can be repeated: the same file twice changes nothing. It prints one JSON line:

| Field           | Meaning                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `rows`          | records in the file, and how many carry a closing date                        |
| `organisations` | inserted / updated / retired by this run                                      |
| `settlements`   | open records by the rule that found their settlement, and `unresolved`        |
| `parents`       | records linked to their parent, and those whose parent the file does not hold |

A settlement is looked up by the address's FIAS code, then as the region that is itself a city, then by name in
the region. The name counts only together with the address's type (`prefixArea`, rules in `frmoPlace`):

| `prefixArea`                                           | May match                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `г`                                                    | a city                                                                                     |
| `г.о.`, `г.п.`, `м.о.`                                 | a city, else `пгт` / `рп` / `гп`; «город …» in the name: only a city; «поселок …»: no city |
| `с`, `д`, `п`, `пгт`, `рп`, `х`, `ст-ца`, …            | that type; if the region has none of it, the only settlement of that name                  |
| empty                                                  | a city, else the only settlement of that name                                              |
| `р-н`, `м.р-н`, `с.п.`, `тер`, `мкр`, … or any unknown | nothing                                                                                    |

More than one match leaves the link empty: an empty link is better than a wrong one. A re-run corrects stored links.

## When it refuses

The book stays as it was if the file is empty, lacks a column the loader reads, is not UTF-8, ends inside a
quoted field or in the middle of a record, or misses more than 1 % of the book's open organisations. FRMO
keeps a closed organisation in the file with a `deleteDate`, so many missing at once mean a partial file.
If FRMO really did drop that many, raise `MAX_ABSENT_SHARE` in `load.ts` in a reviewed change.

A first load has no book to compare with, so a file cut exactly between two records passes: compare
`rows.total` with the record count FRMO publishes for that version.
