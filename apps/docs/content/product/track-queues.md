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
  goal: Врач находит курс и проходит его — исправления на живых страницах, список школ и вход с главной, личный кабинет, документы и НМО
  queue: [5347, 4550, 5307, 2918, 3452, 2925, 4024, 1486, 1791, 1797, 1798, 4020, 4023]
platform:
  goal: Все списки обоих сайтов ищут, фильтруют и листаются одним модулем; релиз не прерывает работу посетителей
  queue: [5030, 5158, 5178, 4822, 4823, 4825]
migration:
  goal: Вся старая платформа — каждая строка каждого источника — как можно скорее в одной базе DS; врачи входят без регистрации
  queue: [1825, 873, 4293]
requests:
  goal: Согласованные владельцем запросы команды и пользователей — в том порядке, который он задал
  queue: [4985, 4984, 4995, 4986, 4310, 4987, 4988, 4992, 4990, 4989, 4991, 4577]
dependencies:
  goal: Обновления компонентов, устранение уязвимостей и регулярная проверка версий
  queue: [4937, 3384, 4720, 4939, 3374, 2108, 4940, 2105, 2103, 4941]
process:
  goal: "Практики разработки из треда bcherny: быстрые проверки PR, еженедельный авторемонт тестов, один навык проверки в работающем приложении, короткие правила для агентов, принципы продукта и модель угроз"
  queue: [5090, 5088, 5089]
```
