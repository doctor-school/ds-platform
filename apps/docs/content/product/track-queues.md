---
title: "Track queues"
description: "The owner's order of work per product track; pnpm bootstrap prints each track's next item from it."
---

# Track queues

The order in which each product track's Issues are taken, set by the owner. The lead changes it on the owner's word in one Ship-tier PR; titles, state, claims and blockers are never stored here — `pnpm bootstrap` and `pnpm backlog:triage` read them live from GitHub. A queue item is an outcome Issue — a feature parent or a delivery Issue — never a spec or discovery step; bootstrap expands a parent to its next open child.

A key is a track label without the `track:` prefix. A new track needs its key here, its `track:*` label and its entry in the one track taxonomy `tools/gh/lib/roadmap-taxonomy.mjs`, which `pnpm issue:create`, `pr-track-sync` and `backlog:triage` all read — without that entry `pnpm issue:create` refuses the label.

<!-- prettier-ignore -->
```yaml
academy:
  goal: Каталог экспертов и страница эксперта на сайте Академии
  queue: [1801, 3403]
doctor:
  goal: Наполнение пути — редактор вносит курс через админку, врач проходит его на сайте
  queue: [1497, 1500, 1501, 4014, 4274, 4013, 4015, 4020, 4021, 4022, 4016, 4023]
platform:
  goal: Данные людей не попадают в логи, чужой сбой видеохостинга не держит релизы, база dev-стенда откатывается
  queue: [4829, 4844, 4863]
migration:
  goal: Вся старая платформа — каждая строка каждого источника — как можно скорее в одной базе DS; врачи входят без регистрации
  queue: [1825, 873, 4293]
requests:
  goal: Согласованные владельцем запросы команды и пользователей — в том порядке, который он задал
  queue: [4985, 4984, 4995, 4986, 4310, 4987, 4988, 4992, 4990, 4989, 4991, 4577]
dependencies:
  goal: Обновления компонентов, устранение уязвимостей и регулярная проверка версий
  queue: [4937, 3384, 4720, 4939, 3374, 2108, 4940, 2105, 2103, 4941]
```
