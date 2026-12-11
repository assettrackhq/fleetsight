// Note: words somebody put on the grid, which ask nothing of the data.

import { StickyNote } from '@/components/icons';
import { Textarea } from '@/components/ui/field';
import { m } from '@/paraglide/messages.js';
import type { BodyProps, ExtraProps, Source } from './model';

const Body = ({ config }: BodyProps) => (
  <p className="h-full overflow-auto text-body leading-relaxed whitespace-pre-wrap">
    {config.text}
  </p>
);

function Words({ config, onChange }: ExtraProps) {
  return (
    <div className="px-4 py-2">
      <Textarea
        aria-label={m.common_term_text()}
        value={config.text ?? ''}
        onChange={(e) => onChange({ ...config, text: e.currentTarget.value })}
        className="w-full"
      />
    </div>
  );
}

export const NOTE: Source = {
  key: 'note',
  label: m.common_term_note(),
  icon: StickyNote,
  shows: ['text'],
  many: ['text'],
  defaults: { show: 'text', fields: [], only: {}, text: '' },
  size: { w: 3, h: 2 },
  useFields: () => [],
  Body,
  Extra: Words,
};
