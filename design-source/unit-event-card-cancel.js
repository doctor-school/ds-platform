/* unit-event-card · отменённое событие (004 EARS-21, 020 EARS-31, #4412) — Stage A.
 * Один источник вида отметки «Отменено» на карточке WebinarCard для всех холстов
 * (unit-event-card, events-feed, account-my-events). Карточка рисуется самим
 * примитивом; холст только помечает её корень data-cancelled="" (WebinarCard
 * прокидывает лишние атрибуты на корень). Выбор владельца 2026-12-02: «всё
 * перечисленное вместе» — одна отметка из трёх частей сразу:
 *   плашка — «Отменено» тёмной плашкой внутри полосы времени (над временем, на любой
 *            ширине; плавающий стикер над краем карточки не используется — он обрезался);
 *   зачёркнутое время — время зачёркнуто;
 *   приглушённая карточка — вид прошедшего, заголовок приглушён.
 * В примитив уходит как проп `cancelled` (#4435). Только токены дизайн-системы. */
(function () {
  var LABEL = 'Отменено';
  /* Пропсы WebinarCard отменённого события: ни сигнала эфира, ни участия, ни записавшихся,
     ни «Вы записаны», ни Pul, ни мест; ссылка ведёт на отменённую страницу. */
  function apply(c) {
    var r = {};
    Object.keys(c).forEach(function (k) { r[k] = c[k]; });
    ['live', 'liveLabel', 'ctaHref', 'ctaLabel', 'signUpCount', 'signUpLabel', 'registered', 'registeredLabel',
      'pulCost', 'pulCostLabel', 'seatsLeft', 'seatsLeftLabel', 'soldOutLabel', 'recordingLabel', 'venueTimeLabel'].forEach(function (k) { delete r[k]; });
    r['data-cancelled'] = '';
    r.variant = 'past';
    r.live = true; r.liveLabel = LABEL;
    return r;
  }
  if (typeof window !== 'undefined') window.ECX = { LABEL: LABEL, apply: apply };
  if (typeof document === 'undefined' || document.getElementById('unit-event-card-cancel')) return;
  var S = '[data-webinar-card][data-cancelled]';
  var css = [
    /* плашка: стикер над краем карточки скрыт; плашка в полосе времени показана на любой ширине */
    S + '>[role="status"]{display:none!important}',
    S + ' [data-time-plate]>[role="status"]{display:inline-flex;background:var(--color-foreground);color:var(--color-background)}',
    S + ' [data-time-plate]>[role="status"]>[aria-hidden="true"]{display:none}',
    /* зачёркнутое время */
    S + ' [data-time-plate] .tabular-nums{text-decoration:line-through;text-decoration-thickness:3px}',
    /* приглушённая карточка: вид прошедшего + приглушённый заголовок */
    S + ' h3,' + S + ' h3 a{color:var(--color-muted-foreground)}'
  ].join('\n');
  var el = document.createElement('style');
  el.id = 'unit-event-card-cancel';
  el.textContent = css;
  document.head.appendChild(el);
})();
