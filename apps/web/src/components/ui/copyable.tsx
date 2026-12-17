// A secret or a config shown whole in monospace, with a button beside it that copies it.

import { Check, Copy } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useCopy } from '@/components/ui/copy';
import { m } from '@/paraglide/messages.js';

export function Copyable({ value, multiline = false }: { value: string; multiline?: boolean }) {
  const [copied, copy] = useCopy();
  return (
    <div className="flex items-start gap-2">
      <pre
        className={`min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-label ${
          multiline ? 'whitespace-pre' : 'truncate'
        }`}
      >
        {value}
      </pre>
      <Button
        variant="outline"
        size="icon"
        aria-label={m.common_button_copy()}
        onClick={() => copy(value)}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </Button>
    </div>
  );
}
