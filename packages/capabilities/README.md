# `@ds/capabilities`: what the platform can do

The records behind «Что умеет платформа», the admin section where a colleague asks
a question in their own words and reads a short answer with its state. Only
`apps/admin` imports the package. Spec:
`apps/docs/content/specs/features/051-functional-map/`.

## Entry points

| Import                    | Holds                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `@ds/capabilities`        | `publicCapabilities()`: the records without `source`, with the shown state and the current name of the doctor site; server only |
| `@ds/capabilities/search` | `createCapabilitySearch(records)`: the ranked search; it imports nothing, so a browser component may load it (EARS-3)           |

A browser component takes the records as props and imports only types from the root.

## Where a change goes

| To change                                  | Edit                                                     |
| ------------------------------------------ | -------------------------------------------------------- |
| An answer, or a new question               | `content/<topic>.json`                                   |
| A topic, or the order of topics            | `content/topics.json` and the import in `src/content.ts` |
| The name or the address of the doctor site | `src/places.ts`, nothing else (EARS-9)                   |
| `src/issue-states.json`                    | never by hand: the image build replaces it (EARS-12)     |

## Rules for a record

1. One record answers one question about one behaviour, not about a section or a
   screen. Behaviour that is half ready is two records. The question is one concrete
   situation: «Вошёл в Академии, а на {doctorSite.prep} снова просят войти. Почему?»
2. `state` is `works`, `limit` or `missing`. A question whether something can be done,
   answered «нет» by design, is `limit`. «Работает» stays right for a «нет» that only
   removes a duty («отдельный аккаунт не нужен») or describes what happens.
3. «В работе», «В планах» and «Пока нет» are never typed: a `missing` record names its
   Issue in `source.issue`, and the state follows from it. Without an Issue it is
   «Пока нет». `works` and `limit` carry no Issue.
4. The answer begins with the answer and takes two to five short sentences, in the
   Russian you would use aloud to a colleague. Names of buttons and messages are
   copied from the screen, in «». No spec numbers, field names, Issue numbers or
   English terms outside `source`. Never «бесплатно».
5. `words` holds four to ten things people type that the question does not say, wrong
   and old names included.
6. Name the site a text talks about: `{doctorSite}` or «Академия». Never «второй»,
   «первый» or «другой сайт»; «оба сайта» only after both are named in the same text.
   `words` are free of this rule. Write the doctor site as a token: `{doctorSite}`
   («новый сайт врача»), `{doctorSite.gen}` («нового сайта врача»),
   `{doctorSite.prep}` («новом сайте врача»), `{doctorSite.host}` (the address),
   `{doctorSite.oldPlatform}` (the note on the main address). A capital letter is put
   at the start of a sentence.
7. `source.code` names the files that do it, without line numbers; take limits, button
   names and messages from the code, not from the spec. `source.live_check` says in
   one sentence how to see the behaviour live. Both are required for `works` and
   `limit`.
8. Before the merge every `works` and `limit` record a pull request adds or changes is
   checked against production: its files at the commit production runs, then
   `live_check` on the live site or in the live admin. What would create, change or
   send something is driven on the stand. The pull request lists record, live or
   stand, and result.

**The repository is public**, `source` included. A record holds no personal data,
partner terms, vulnerabilities, exact protection thresholds or internal names. «После
нескольких неудачных попыток вход временно закрывается» is fine; the numbers are not.
A gap that is a security weakness is never a record: report it to the Tech Lead.

## Checks

`pnpm --filter @ds/capabilities test` refuses a malformed record, a repeated `id`, an
unknown topic or related record, a missing source file name or live check, an Issue on
a finished behaviour, and a doctor site that is spelled out. That a cited file exists is
checked by the `product-note` guard, for the records of the pull request only.
The real questions of the team are kept in `src/search.test.ts`: add one when the search
misses it.
