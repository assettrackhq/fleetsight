// What narrows a unit's chronology, kept in the address: `show=` one kind, `type=` a task type,
// `who=` a person the tasks are assigned to, `q=` free text over places, tasks and people.

import { useSearchParams } from 'react-router-dom';
import type { EventRow, People } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { eventName } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { KINDS, type LegKind, type Narrow } from './list';

export const NARROW_PARAMS = ['show', 'type', 'who', 'q'] as const;

export function useNarrow() {
  const [params, setParams] = useSearchParams();
  const narrow: Narrow = {
    kind: KINDS.find((k) => k.value === params.get('show'))?.value ?? null,
    type: params.get('type'),
    who: params.get('who'),
    q: params.get('q') ?? '',
  };
  const set = (key: (typeof NARROW_PARAMS)[number], value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );
  return { narrow, set };
}

export function ChronologyFind({
  narrow,
  set,
  tasks,
  people,
}: ReturnType<typeof useNarrow> & { tasks: EventRow['event'][]; people: People | null }) {
  const name = (id: string) => people?.users.find((u) => u.id === id)?.name ?? id;
  const types = [...new Set(tasks.map((t) => t.type))];
  const who = [...new Set(tasks.flatMap((t) => (t.assigneeId ? [t.assigneeId] : [])))];
  const kindLabel = (k: LegKind) => KINDS.find((x) => x.value === k)?.label ?? k;
  return (
    <div className="min-w-60 flex-1">
      <FindBar
        placeholder={m.unit_field_search_chronology()}
        chips={[
          ...(narrow.kind
            ? [{ key: 'show', label: kindLabel(narrow.kind), onRemove: () => set('show', null) }]
            : []),
          ...(narrow.type
            ? [{ key: 'type', label: eventName(narrow.type), onRemove: () => set('type', null) }]
            : []),
          ...(narrow.who
            ? [{ key: 'who', label: name(narrow.who), onRemove: () => set('who', null) }]
            : []),
          ...(narrow.q
            ? [
                {
                  key: 'q',
                  label: m.common_text_quoted({ text: narrow.q }),
                  onRemove: () => set('q', null),
                },
              ]
            : []),
        ]}
        picks={[
          ...KINDS.map((k) => ({
            group: m.unit_select_group_show(),
            label: k.label,
            pick: () => set('show', k.value),
          })),
          ...types.map((t) => ({
            group: m.unit_term_task(),
            label: eventName(t),
            pick: () => set('type', t),
          })),
          ...who.map((id) => ({
            group: m.common_term_person(),
            label: name(id),
            pick: () => set('who', id),
          })),
        ]}
        onText={(text) => set('q', text)}
      />
    </div>
  );
}
