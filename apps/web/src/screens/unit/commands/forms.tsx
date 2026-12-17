// The commands that carry parameters: which settings to read, which to write, or raw text.
import { useState } from 'react';
import type { UnitCommandBody } from '@/api';
import { Plus, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/field/row';
import { Input, Textarea } from '@/components/ui/field/text';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL } from './meta';
import type { Commands } from './send';

export type FormName = 'config.get' | 'config.set' | 'custom';

const TEXT: Record<FormName, () => string> = {
  'config.get': m.commands_text_config_get,
  'config.set': m.commands_text_config_set,
  custom: m.commands_text_custom,
};

/** Parameter ids as people paste them from a manual: commas, spaces or new lines between. */
export const keysOf = (typed: string) => [...new Set(typed.split(/[\s,;]+/).filter(Boolean))];

export function CommandForm({
  name,
  commands,
  onClose,
}: {
  name: FormName;
  commands: Commands;
  onClose: () => void;
}) {
  const [keys, setKeys] = useState('');
  const [pairs, setPairs] = useState<[string, string][]>([['', '']]);
  const [text, setText] = useState('');

  const body = ((): UnitCommandBody | null => {
    if (name === 'config.get') {
      const list = keysOf(keys);
      return list.length ? { name, properties: { keys: list } } : null;
    }
    if (name === 'config.set') {
      const filled = pairs.filter(([k]) => k.trim());
      if (!filled.length) return null;
      return {
        name,
        properties: { values: Object.fromEntries(filled.map(([k, v]) => [k.trim(), v])) },
      };
    }
    return text.trim() ? { name, properties: { text: text.trim() } } : null;
  })();

  const go = async () => {
    if (body && (await commands.order(body))) onClose();
  };
  const put = (i: number, at: 0 | 1, value: string) =>
    setPairs(
      pairs.map((p, j) =>
        j === i ? ((at === 0 ? [value, p[1]] : [p[0], value]) as [string, string]) : p,
      ),
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={COMMAND_LABEL[name]()}
      hint={TEXT[name]()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="primary" disabled={!body || commands.busy} onClick={go}>
            {commands.busy ? m.common_badge_working() : m.commands_button_send()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {name === 'config.get' ? (
          <Row label={m.commands_field_keys()} hint={m.commands_tip_keys()}>
            <Input
              value={keys}
              onChange={(e) => setKeys(e.target.value)}
              className="font-mono"
              placeholder={m.commands_field_keys_placeholder()}
              autoFocus
            />
          </Row>
        ) : null}
        {name === 'config.set' ? (
          <div className="flex flex-col gap-2">
            {pairs.map(([k, v], i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
              <div key={i} className="flex items-center gap-2">
                <Input
                  aria-label={m.commands_field_key()}
                  placeholder={m.commands_field_key()}
                  value={k}
                  onChange={(e) => put(i, 0, e.target.value)}
                  className="w-32 font-mono"
                />
                <Input
                  aria-label={m.commands_field_value()}
                  placeholder={m.commands_field_value()}
                  value={v}
                  onChange={(e) => put(i, 1, e.target.value)}
                  className="flex-1 font-mono"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={m.common_button_remove()}
                  disabled={pairs.length === 1}
                  onClick={() => setPairs(pairs.filter((_, j) => j !== i))}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => setPairs([...pairs, ['', '']])}
            >
              <Plus className="size-4" />
              {m.commands_button_add_value()}
            </Button>
          </div>
        ) : null}
        {name === 'custom' ? (
          <Row label={m.commands_field_text()}>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="font-mono"
              maxLength={512}
              spellCheck={false}
              autoFocus
            />
          </Row>
        ) : null}
        <Problem error={commands.error} />
      </div>
    </Modal>
  );
}
