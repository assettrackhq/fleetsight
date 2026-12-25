// Who a map credits, behind the information button beside its scale.

import { TOWNS_LICENCE_URL, TOWNS_URL } from '@routly/contract/plain';
import type { Map as GlMap } from 'maplibre-gl';
import * as maplibregl from 'maplibre-gl';
import { m } from '@/paraglide/messages.js';

const link = (url: string, text: string) =>
  `<a href="${url}" target="_blank" rel="noreferrer">${text}</a>`;

/** Every credit the console adds, one entry each. The basemap's own come with its style. */
const credits = () => [
  // The links GeoNames' licence asks for where its towns are shown.
  `${link(TOWNS_URL, m.parts_text_towns_credit())}, ${link(TOWNS_LICENCE_URL, m.parts_text_towns_licence())}`,
];

/** MapLibre runs the credits together, " | " between sources and "©" between the names within one. */
function onePerLine(box: Element) {
  const lines: HTMLElement[] = [];
  let open = false;
  const add = (node: Node) => {
    if (!open) lines.push(document.createElement('p'));
    open = true;
    lines.at(-1)?.append(node);
  };
  for (const node of [...box.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE) {
      if (node.textContent?.startsWith('©')) open = false;
      add(node);
      continue;
    }
    for (const [i, part] of (node.textContent ?? '').split(/ \| |,? *(?=©)/).entries()) {
      if (i > 0) open = false;
      if (part) add(document.createTextNode(part));
    }
  }
  box.replaceChildren(...lines);
}

/** Lucide's Info, in the colour of its button. */
const ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';

/** Puts the credits on a map, folded until a person opens them. Added after the scale, they stand
 *  before it: MapLibre puts the last control of a bottom corner first. */
export function addCredits(map: GlMap) {
  map.addControl(
    new maplibregl.AttributionControl({ compact: true, customAttribution: credits() }),
    'bottom-right',
  );
  const control = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
  const box = control?.querySelector('.maplibregl-ctrl-attrib-inner');
  if (!control || !box) return;
  // MapLibre opens them as it adds them, and only then: this comes before the first paint.
  control.classList.remove('maplibregl-compact-show');
  control.removeAttribute('open');
  control.querySelector('summary')?.insertAdjacentHTML('beforeend', ICON);
  // It writes them anew whenever a source brings its own.
  const watch = new MutationObserver(() => {
    onePerLine(box);
    watch.takeRecords();
  });
  watch.observe(box, { childList: true });
}
