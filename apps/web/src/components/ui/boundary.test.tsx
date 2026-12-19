import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from './boundary';

describe('ErrorBoundary', () => {
  it('draws its children while healthy and catches a thrown error', () => {
    const healthy = renderToStaticMarkup(
      <ErrorBoundary resetKey="/settings/users">
        <p>Section content</p>
      </ErrorBoundary>,
    );
    expect(healthy).toContain('Section content');

    const error = new Error('section broke');
    const box = new ErrorBoundary({ resetKey: '/settings/users', children: null });
    box.state = { error, resetKey: '/settings/users' };
    const broke = renderToStaticMarkup(box.render());
    expect(broke).toContain('section broke');
  });

  it('clears a caught error when the pathname changes', () => {
    const caught = ErrorBoundary.getDerivedStateFromError(new Error('section broke'));
    expect(caught.error?.message).toBe('section broke');
    const state = { ...caught, resetKey: '/settings/users' };
    expect(
      ErrorBoundary.getDerivedStateFromProps({ resetKey: '/settings/users' }, state),
    ).toBeNull();
    expect(ErrorBoundary.getDerivedStateFromProps({ resetKey: '/settings/access' }, state)).toEqual(
      {
        error: null,
        resetKey: '/settings/access',
      },
    );
  });
});
