import { describe, expect, it } from 'vitest';
import { cn } from './cn';

describe('cn', () => {
  it('merges h-sheet like any other height', () => {
    expect(cn('lg:h-sheet', 'lg:h-auto')).toBe('lg:h-auto');
    expect(cn('h-sheet w-3', 'h-auto')).toBe('w-3 h-auto');
  });

  it('keeps a text size beside a text colour', () => {
    expect(cn('text-caption', 'text-muted-foreground')).toBe('text-caption text-muted-foreground');
  });
});
