import { Component, type ReactNode } from 'react';
import { m } from '@/paraglide/messages.js';
import { FailedState } from './feedback';

/**
 * Catches an exception a screen throws while rendering, so the frame around it stays up. A change
 * of `resetKey` (the location) clears a caught error without remounting a healthy subtree. `failed`
 * draws something smaller than the whole-page error, and is given what clears it.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey: string; failed?: (clear: () => void) => ReactNode },
  { error: Error | null; resetKey: string }
> {
  state: { error: Error | null; resetKey: string } = {
    error: null,
    resetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { error: Error | null; resetKey: string },
  ) {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const clear = () => this.setState({ error: null });
    if (this.props.failed) return this.props.failed(clear);
    return <FailedState title={m.shell_error_page_broke()} error={error.message} onRetry={clear} />;
  }
}
