import {
  AppliedChip,
  ChipFacet,
  ComboFacet,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
} from '@ds/design-system';

// Mirrors apps/showcase/app/blocks/blocks-view.tsx «Facet fields»: the fields
// `@ds/listing` composes into the panel of a list.
const noop = () => {};
const shared = { emptyLabel: 'Ничего не найдено', searchLabel: 'Найти' };
const topics = [
  { id: 'arthro', label: 'Артроскопия' },
  { id: 'rehab', label: 'Реабилитация' },
  { id: 'imaging', label: 'Лучевая диагностика' },
];
const topicLabels = {
  label: 'Тема',
  placeholder: 'Все темы',
  addPlaceholder: 'Добавить тему',
};

export const NothingPicked = () => (
  <div style={{ width: 384 }}>
    <ComboFacet
      facet="topic"
      labels={topicLabels}
      shared={shared}
      options={topics}
      picked={[]}
      onPick={noop}
      removeFacet="Убрать"
    />
  </div>
);

export const Picked = () => (
  <div style={{ width: 384 }}>
    <ComboFacet
      facet="topic"
      labels={topicLabels}
      shared={shared}
      options={topics}
      picked={[
        { id: 'arthro', label: 'Артроскопия', onRemove: noop },
        { id: 'rehab', label: 'Реабилитация', onRemove: noop },
      ]}
      onPick={noop}
      removeFacet="Убрать"
    />
  </div>
);

export const PanelOfFields = () => (
  <div style={{ width: 384 }} className="flex flex-col gap-8">
    <SearchFacet
      label="Поиск по названию"
      placeholder="Например, программа"
      draft=""
      onDraft={noop}
    />
    <ModeOrListFacet
      facet="specialty"
      labels={{
        label: 'Специальность',
        placeholder: 'Выбрать специальность',
        addPlaceholder: 'Добавить специальность',
      }}
      shared={shared}
      modes={[
        { id: 'mine', label: 'Моя и смежные' },
        { id: 'all', label: 'Все специальности' },
      ]}
      mode="mine"
      onMode={noop}
      options={topics}
      picked={[]}
      onPick={noop}
      removeFacet="Убрать"
    />
    <ChipFacet
      label="Формат"
      options={[
        { id: 'online', label: 'Онлайн' },
        { id: 'offline', label: 'Очно' },
        { id: 'hybrid', label: 'Очно и онлайн' },
      ]}
      values={['online']}
      onToggle={noop}
    />
    <SwitchFacet label="Только с НМО" checked onChange={noop} />
  </div>
);

export const AppliedValue = () => (
  <div className="flex">
    <AppliedChip
      id="arthro"
      label="Артроскопия"
      removeLabel="Убрать фильтр: Артроскопия"
      onRemove={noop}
    />
  </div>
);
