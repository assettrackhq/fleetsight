// The edit mode's side panel for a picked card, laid out as a dashboard widget editor: how it is
// shown on top, then its data (the source, what it keeps, what a chart measures) and its display.

import { Columns3, ListChecks } from '@/components/icons';
import { deleteItem, duplicateItem, MENU_ROW, MoreMenu } from '@/components/ui/menu';
import { Panel, TitleInput } from '@/components/ui/panel';
import { MenuRow, PickManyRow, PickRow, RowGroup } from '@/components/ui/setting-rows';
import { Segmented } from '@/components/ui/tabs';
import type { Period } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import { fresh, sized, titleOf, useTemplateNames } from './cards';
import { configOf, sourceOf, sourcesIn } from './data';
import { charted } from './data/custom-panel';
import { type Config, picked, type Scope, SHOW_LABEL, type Show, showsIn } from './data/model';
import { FieldsPicker, keptFields } from './fields';
import { fits, pin, type Spot } from './layout';
import { SHOW_ICON } from './shows';
import type { Card } from './views';

function Rows({
  scope,
  config,
  mayAsk,
  period,
  onChange,
}: {
  scope: Scope;
  config: Config;
  mayAsk: boolean;
  period: Period;
  onChange: (config: Config) => void;
}) {
  const source = sourceOf(config.data);
  const every = source.useFields(scope);
  const fields = every.filter((f) => !f.hidden);
  // The card's own source stays named, also where it is not offered.
  const sources = [...new Set([...sourcesIn(scope), source])];
  const onlys = source.useOnly?.(scope) ?? [];
  const set = (patch: Partial<Config>) => onChange({ ...config, ...patch });
  // A chart the report engine answers is shown only to a role that may ask it; sensors answer here.
  /// A template card is always its table.
  const shows = (config.reportId ? [] : showsIn(source, scope)).filter(
    (s) => mayAsk || !charted(s) || !source.chart || source.key === 'sensors' || s === config.show,
  );
  // Info's number is its own fields drawn large, not a question to the report engine; every view of
  // a report card is one.
  const chart = (charted(config.show) || config.data === 'report') && Boolean(source.chart);
  return (
    <>
      {shows.length > 1 ? (
        <div className="border-b border-border p-4">
          <Segmented<Show>
            iconsOnly
            className="flex w-full"
            value={config.show}
            onChange={(show) => onChange(configOf(config.data, { ...config, show }, scope))}
            options={shows.map((s) => {
              const Icon = SHOW_ICON[s];
              return { value: s, label: SHOW_LABEL[s], icon: <Icon className="size-4" /> };
            })}
          />
        </div>
      ) : null}
      <RowGroup title={m.common_term_data()}>
        <PickRow
          icon={source.icon}
          label={m.common_term_source()}
          value={config.data}
          options={sources.map((s) => ({ value: s.key, label: s.label }))}
          onChange={(data) => onChange(configOf(data, { title: config.title }, scope))}
        />
        {(chart ? [] : onlys).map((only) => (
          <PickManyRow
            key={only.key}
            icon={ListChecks}
            label={only.label}
            // A picked value the period lacks still filters, so it stays in the list.
            options={[
              ...only.options,
              ...(config.only[only.key] ?? [])
                .filter((v) => !only.options.some((o) => o.value === v))
                .map((v) => ({ value: v, label: only.named?.(v) ?? v })),
            ]}
            value={config.only[only.key] ?? []}
            onChange={(next) => set({ only: { ...config.only, [only.key]: next } })}
          />
        ))}
        {(chart || !source.chart) && source.Extra ? (
          <source.Extra scope={scope} config={config} period={period} onChange={onChange} />
        ) : null}
      </RowGroup>
      {chart || fields.length === 0 ? null : (
        <RowGroup title={m.unit_panel_group_display()}>
          <MenuRow
            icon={Columns3}
            label={m.unit_field_fields()}
            value={
              config.fields.length === 0
                ? m.common_select_all()
                : m.common_select_shown_of({
                    shown: picked(fields, config.fields).length,
                    all: fields.length,
                  })
            }
          >
            {() => (
              <FieldsPicker
                all={fields}
                picked={config.fields}
                onChange={(f) => set({ fields: keptFields(every, config.fields, f) })}
              />
            )}
          </MenuRow>
        </RowGroup>
      )}
    </>
  );
}

/** The kinds of data, each added at its own size in the first free spot, or into a spot drawn for it. */
export function AddList({
  cards,
  onChange,
  onPick,
  at,
  scope,
}: {
  /** A scope of many units starts each card on a show that reads them all. */
  scope: Scope;
  cards: Card[];
  onChange: (cards: Card[]) => void;
  onPick: (key: string) => void;
  at?: Spot;
}) {
  return (
    <div>
      {sourcesIn(scope).map((source) => {
        const made = fresh(
          `${source.key}-${Date.now().toString(36)}`,
          configOf(source.key, {}, scope),
        );
        const card = at ? { ...sized(made, at.w, at.h), x: at.x, y: at.y } : made;
        return (
          <button
            key={source.key}
            type="button"
            onClick={() => {
              onChange(pin([...cards, card], card.key));
              onPick(card.key);
            }}
            className={MENU_ROW}
          >
            <source.icon className="text-muted-foreground" />
            {source.label}
          </button>
        );
      })}
    </div>
  );
}

export function CardPanel({
  picked,
  cards,
  scope,
  mayAsk,
  period,
  onChange,
  onPick,
}: {
  /** The picked card's key. */
  picked: string;
  cards: Card[];
  scope: Scope;
  /** Number, line and bars ask the report engine, which not every role may. */
  mayAsk: boolean;
  period: Period;
  onChange: (cards: Card[]) => void;
  onPick: (key: string | null) => void;
}) {
  const close = () => onPick(null);
  const names = useTemplateNames(cards);
  const card = cards.find((c) => c.key === picked);
  if (!card) return null;
  const put = (config: Config) =>
    onChange(cards.map((c) => (c.key === card.key ? { ...c, config } : c)));
  const copy = { ...card, key: `${card.config.data}-${Date.now().toString(36)}` };
  // Beside the original where that is free, or else under it, the cards there making way.
  const duplicate = () => {
    const { x = 0, y = 0, w, h } = card;
    const beside = { ...copy, x: x + w, y };
    onChange(
      fits(cards, beside)
        ? pin([...cards, beside])
        : pin([...cards, { ...copy, x, y: y + h }], copy.key),
    );
    onPick(copy.key);
  };
  const remove = () => {
    onChange(cards.filter((c) => c.key !== card.key));
    close();
  };
  return (
    <Panel
      title={
        <TitleInput
          aria-label={m.unit_field_title()}
          value={card.config.title ?? ''}
          placeholder={titleOf({ ...card, config: { ...card.config, title: '' } }, names)}
          onChange={(e) => put({ ...card.config, title: e.currentTarget.value })}
        />
      }
      foldable={false}
      onClose={close}
      menu={
        <MoreMenu
          items={[duplicateItem(duplicate), deleteItem(remove, m.common_button_remove())]}
        />
      }
    >
      <Rows
        key={`${card.key}:${card.config.data}`}
        scope={scope}
        config={card.config}
        mayAsk={mayAsk}
        period={period}
        onChange={put}
      />
    </Panel>
  );
}
