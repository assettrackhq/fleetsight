import { Component, type ReactNode } from 'react';
import { m } from '@/paraglide/messages.js';
import { FailedState } from './feedback';

/**
 * Catches an exception a screen throws while rendering, so the frame around it stays up. A change
 * of `resetKey` (the location) clears a caught error without remounting a healthy subtree.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(before: { resetKey: string }) {
    if (this.state.error && before.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <FailedState
        title={m.shell_error_page_broke()}
        error={error.message}
        onRetry={() => this.setState({ error: null })}
      />
    );
  }
}
