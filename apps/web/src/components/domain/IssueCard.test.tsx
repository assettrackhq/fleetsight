import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { IssueCard } from './IssueCard';

it('keeps the stretched title overlay anchored to the card, not the content wrapper', () => {
  const out = renderToStaticMarkup(
    <IssueCard
      frames={[]}
      unit={{ name: 'Van' }}
      at="2026-01-01T00:00:00.000Z"
      title="Clip"
      onOpen={() => {}}
    />,
  );
  const container = out.match(/<div class="([^"]*@container[^"]*)"/)?.[1] ?? '';
  expect(container.split(' ')).toContain('@container');
  expect(container).toContain('min-h-6');
  expect(container).not.toContain('flex-1');
});
