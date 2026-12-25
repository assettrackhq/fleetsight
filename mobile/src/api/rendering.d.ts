// React DOM is a test-only render dependency. No production screen or startup module imports it.
declare module 'react-dom/server' {
  import type { ReactNode } from 'react';

  export function renderToStaticMarkup(node: ReactNode): string;
}
