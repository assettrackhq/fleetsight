// Entry point: the reader's stored look lands on <html> before anything paints, then the app mounts.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { prefetchGlyphs } from '@/components/animated/lazy';
import { applyStoredAppearance } from './app/appearance.ts';
import { App } from './app.tsx';
import './styles/index.css';

// A deploy replaces the hashed chunks, so a tab opened before it fails to load the next screen.
// Reload once to pick up the new build; the stamp stops a loop if the chunk is truly missing.
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('fs.reloadedAt') ?? 0);
  if (Date.now() - last < 10_000) return;
  sessionStorage.setItem('fs.reloadedAt', String(Date.now()));
  event.preventDefault();
  location.reload();
});

applyStoredAppearance();

// How wide this browser draws a scrollbar (0 where they float over the content): a page's sheet
// takes it off its right padding, so the gutter it keeps leaves both sides the same distance.
{
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:absolute;top:-99px;width:50px;height:50px;overflow:scroll;scrollbar-width:thin';
  document.body.append(probe);
  document.documentElement.style.setProperty(
    '--scrollbar',
    `${probe.offsetWidth - probe.clientWidth}px`,
  );
  probe.remove();
}

// VITE_FS_DEMO=1 answers every /v1 call from fixtures in the browser. A dynamic import keeps
// the whole demo fleet out of the production bundle.
const demo =
  import.meta.env.VITE_FS_DEMO === '1'
    ? import('./mock/demo.ts').then(({ installDemo }) => installDemo())
    : Promise.resolve();

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
// The first request leaves on mount, so the fixtures must be in place before React runs.
void demo.then(() => {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  prefetchGlyphs();
});
