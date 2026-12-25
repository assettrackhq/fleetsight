// Who a map credits, behind the information button in its corner.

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

/** Puts the credits on a map, folded until a person opens them. */
export function addCredits(map: GlMap) {
  map.addControl(
    new maplibregl.AttributionControl({ compact: true, customAttribution: credits() }),
    'bottom-left',
  );
  const control = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
  const box = control?.querySelector('.maplibregl-ctrl-attrib-inner');
  if (!control || !box) return;
  // MapLibre opens them as it adds them, and only then: this comes before the first paint.
  control.classList.remove('maplibregl-compact-show');
  control.removeAttribute('open');
  // It writes them anew whenever a source brings its own.
  const watch = new MutationObserver(() => {
    onePerLine(box);
    watch.takeRecords();
  });
  watch.observe(box, { childList: true });
}
