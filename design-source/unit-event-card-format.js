/* unit-event-card · метка формата события (019 EARS-2, #4803).
 * Один источник метки «Онлайн / Очно / Очно и онлайн» для карточки WebinarCard, месячного
 * календаря, повестки дня и «Моих событий» на всех холстах. Значок всегда идёт вместе со словом,
 * цвет не единственный признак. Город стоит внутри метки; без города метка остаётся одна.
 * Вид — плашка в полосе времени (выбор владельца 2026-12-17: «Берём»): у очных и гибридных рамка,
 * у онлайн только значок и слово. Только токены дизайн-системы. */
(function () {
  var WORD = { 'онлайн': 'Онлайн', 'офлайн': 'Очно', 'гибрид': 'Очно и онлайн' };
  var PIN = ['M12 21.5s-7-6.3-7-11.7a7 7 0 0 1 14 0c0 5.4-7 11.7-7 11.7z', 'M12 12.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z'];
  var CAM = ['M3 6.5h12v11H3z', 'M15 10.8l6-3.6v9.6l-6-3.6z'];
  function h() { return window.React.createElement.apply(null, arguments); }
  function icon(paths, size, key) {
    return h('svg', { key: key, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinejoin: 'miter', 'aria-hidden': 'true', style: { flex: 'none', display: 'inline-block' } },
      paths.map(function (d, i) { return h('path', { key: i, d: d }); }));
  }
  function icons(f, size) {
    return h('span', { key: 'i', style: { display: 'inline-flex', gap: '3px', flex: 'none', verticalAlign: '-2px' } },
      f !== 'онлайн' ? icon(PIN, size, 'p') : null, f !== 'офлайн' ? icon(CAM, size, 'c') : null);
  }
  /* В тесной ячейке календаря один значок: контурный — очно, залитый — очно и онлайн. */
  function calIcon(f, size) {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', stroke: 'currentColor', strokeWidth: 2.6, fill: f === 'гибрид' ? 'currentColor' : 'none', 'aria-hidden': 'true', style: { display: 'inline-block', flex: 'none', verticalAlign: '-2px' } }, h('path', { d: PIN[0] }), f === 'гибрид' ? null : h('path', { d: PIN[1] }));
  }
  function word(f, city) { return WORD[f] + (city && f !== 'онлайн' ? ' · ' + city : ''); }
  function mark(f, city) {
    return h('span', { 'data-format-mark': 'plate', 'data-format': f === 'онлайн' ? 'online' : f === 'офлайн' ? 'offline' : 'hybrid' }, icons(f, 13), h('span', { key: 't', 'data-format-word': city && f !== 'онлайн' ? 'city' : '', style: { whiteSpace: 'nowrap' } }, WORD[f]), city && f !== 'онлайн' ? h('span', { key: 'c', 'data-format-city': '' }, city) : null);
  }
  /* Карточка: формат уходит из строки вида в метку, отдельного чипа города больше нет. */
  function apply(c, f, city) {
    if (!WORD[f] || !window.React) return c;
    var r = Object.assign({}, c);
    delete r.formatLabel; delete r.city;
    r.kindLabel = h(window.React.Fragment, null, mark(f, city), c.kindLabel ? h('span', { key: 'k', style: { display: 'block' } }, c.kindLabel) : null);
    return r;
  }
  /* Календарь: значок перед временем только у очных и гибридных; слово — для экранного диктора и в легенде. */
  function pillTime(f, time) {
    if (f === 'онлайн' || !WORD[f]) return time;
    return h(window.React.Fragment, null, h('span', { 'aria-hidden': 'true', style: { marginRight: '4px' } }, calIcon(f, 12)), h('span', { className: 'sr-only' }, WORD[f] + ', '), time);
  }
  function legend(last) {
    var item = function (f) { return h('span', { key: f, style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, calIcon(f, 14), WORD[f]); };
    return h('span', { style: { display: 'inline-flex', flexWrap: 'wrap', gap: '8px 20px' } }, h('span', { key: 'l' }, last), item('офлайн'), item('гибрид'));
  }
  /* Строка повестки дня и «Моих событий»: метка отдельной строкой над школой. */
  function rowSchool(f, city, school) {
    if (!WORD[f]) return school;
    return h(window.React.Fragment, null, h('span', { 'data-format-mark': 'row', 'data-format': f === 'онлайн' ? 'online' : 'place' }, icons(f, 14), h('span', null, word(f, city))), school);
  }
  if (typeof window !== 'undefined') window.EFM = { WORD: WORD, apply: apply, pillTime: pillTime, legend: legend, rowSchool: rowSchool };
  if (typeof document === 'undefined' || document.getElementById('unit-event-card-format')) return;
  var M = '[data-format-mark]';
  var css = [
    M + '{display:inline-flex;align-items:flex-start;gap:5px;max-width:100%;text-transform:none;letter-spacing:0;font-size:var(--font-size-caption,13px);font-weight:800;line-height:1.3}',
    M + '[data-format-mark="plate"]{margin:2px 0 10px;padding:5px;border:2px solid transparent}',
    M + '[data-format-mark="plate"][data-format="online"]{padding:0;border:0;margin:0 0 6px}',
    M + '[data-format-mark="plate"]:not([data-format="online"]){background:var(--color-card);color:var(--color-card-foreground);border-color:currentColor}',
    '.bg-muted ' + M + '[data-format-mark="plate"]:not([data-format="online"]){color:var(--color-muted-foreground)}',
    M + '[data-format-mark="row"]{display:flex;margin:0 0 6px}',
    M + '{flex-wrap:wrap}',
    M + ' [data-format-word="city"]::after{content:" ·"}',
    M + ' [data-format-city]{margin-left:-1.5px;overflow-wrap:anywhere}',
    /* Узкая полоса времени на широком экране: город отдельной строкой, без точки. */
    '@media (min-width:901px){[data-time-plate] ' + M + '{flex-wrap:wrap;row-gap:2px}[data-time-plate] ' + M + ' [data-format-city]{margin-left:0;flex-basis:100%;overflow-wrap:anywhere}[data-time-plate] ' + M + ' [data-format-word]::after{content:none}}'
  ].join('\n');
  var el = document.createElement('style'); el.id = 'unit-event-card-format'; el.textContent = css; document.head.appendChild(el);
})();
