// Zones out of a KML or KMZ file: each placemark with polygons is one zone, a polygon a part of it
// and its inner boundaries its holes. Points and lines are passed over. The XML is read here rather
// than by DOMParser so the same reader runs under the test suite, which has no DOM.

import type { ZonePart } from '@/api';
import { firstEntry, ImportProblem, isZip } from './zip';

export type KmlZone = {
  name: string;
  description: string | null;
  /** #rrggbb from the placemark's polygon or line style, when it has one. */
  colour: string | null;
  parts: ZonePart[];
};

type El = { name: string; attrs: Record<string, string>; kids: El[]; text: string };

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) =>
    e.startsWith('#')
      ? String.fromCodePoint(Number(e[1] === 'x' || e[1] === 'X' ? `0${e.slice(1)}` : e.slice(1)))
      : (ENTITIES[e] ?? all),
  );

const TOKEN =
  /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const local = (name: string) => name.slice(name.indexOf(':') + 1);

/** Elements by local name, namespaces dropped; refuses what is not well-formed. */
function parseXml(text: string): El {
  const root: El = { name: '', attrs: {}, kids: [], text: '' };
  const open = [root];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const t = TOKEN.exec(text);
    const top = open.at(-1) as El;
    if (!t) throw new ImportProblem('not_xml');
    const [, cdata, close, tag, attrs = '', empty, chars] = t;
    if (cdata !== undefined) top.text += cdata;
    else if (chars !== undefined) top.text += decode(chars);
    else if (close !== undefined) {
      if (open.length < 2 || top.name !== local(close)) throw new ImportProblem('not_xml');
      open.pop();
    } else if (tag !== undefined) {
      const el: El = { name: local(tag), attrs: {}, kids: [], text: '' };
      for (const [, k = '', a, b] of attrs.matchAll(ATTR))
        el.attrs[local(k)] = decode(a ?? b ?? '');
      top.kids.push(el);
      if (!empty) open.push(el);
    }
  }
  if (open.length !== 1 || root.kids.length === 0) throw new ImportProblem('not_xml');
  return root;
}

const kid = (el: El | undefined, name: string) => el?.kids.find((k) => k.name === name);
const kids = (el: El | undefined, name: string) => el?.kids.filter((k) => k.name === name) ?? [];
const textOf = (el: El | undefined) => el?.text.trim() ?? '';
function all(el: El, name: string): El[] {
  return el.kids.flatMap((k) => (k.name === name ? [k] : []).concat(all(k, name)));
}

/** KML writes colour as aabbggrr. */
function colourOf(style: El | undefined): string | null {
  for (const kind of ['PolyStyle', 'LineStyle']) {
    const c = textOf(kid(kid(style, kind), 'color'));
    if (/^[0-9a-f]{8}$/i.test(c))
      return `#${c.slice(6, 8)}${c.slice(4, 6)}${c.slice(2, 4)}`.toLowerCase();
  }
  return null;
}

/** lon,lat[,alt] tuples; a closing corner that repeats the first is dropped. */
function ringOf(el: El | undefined) {
  const points = textOf(kid(el, 'coordinates'))
    .split(/\s+/)
    .map((tuple) => tuple.split(',').map(Number))
    .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))
    .map(([lon, lat]) => ({ lat: lat as number, lon: lon as number }));
  const [first] = points;
  const last = points.at(-1);
  if (points.length > 1 && first && last && first.lat === last.lat && first.lon === last.lon)
    points.pop();
  return points;
}

/// Tags go until none is left: one pass leaves `<scr<b>ipt>` as a tag, and decoding can make one.
function untagged(text: string): string {
  let out = text;
  for (let before = ''; before !== out; ) {
    before = out;
    out = out.replace(/<[^>]*>/g, '');
  }
  return out;
}

/** A description is often HTML; a zone's is plain text. */
function plain(text: string): string | null {
  const flat = text.includes('<')
    ? untagged(decode(untagged(text.replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n'))))
    : text;
  const lines = flat.split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  return lines.filter(Boolean).join('\n') || null;
}

export function readKml(text: string): KmlZone[] {
  const doc = parseXml(text);
  const styles = new Map<string, string>();
  for (const s of all(doc, 'Style')) {
    const c = colourOf(s);
    if (s.attrs.id && c) styles.set(s.attrs.id, c);
  }
  const styleOf = (url: string) => styles.get(url.slice(url.indexOf('#') + 1));
  for (const map of all(doc, 'StyleMap')) {
    const normal = kids(map, 'Pair').find((p) => textOf(kid(p, 'key')) === 'normal');
    const c = styleOf(textOf(kid(normal, 'styleUrl')));
    if (map.attrs.id && c) styles.set(map.attrs.id, c);
  }
  return all(doc, 'Placemark').flatMap((mark) => {
    const parts = all(mark, 'Polygon').flatMap((poly) => {
      const points = ringOf(kid(kid(poly, 'outerBoundaryIs'), 'LinearRing'));
      const holes = kids(poly, 'innerBoundaryIs')
        .flatMap((b) => kids(b, 'LinearRing'))
        .map(ringOf)
        .filter((h) => h.length >= 3);
      return points.length >= 3 ? [{ points, holes }] : [];
    });
    if (parts.length === 0) return [];
    return [
      {
        name: textOf(kid(mark, 'name')),
        description: plain(kid(mark, 'description')?.text ?? ''),
        colour: colourOf(kid(mark, 'Style')) ?? styleOf(textOf(kid(mark, 'styleUrl'))) ?? null,
        parts,
      },
    ];
  });
}

/** The zones a picked file holds: KML as it is, KMZ by its first .kml entry. */
export async function readZoneFile(file: Blob): Promise<KmlZone[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kml = isZip(bytes) ? await firstEntry(bytes, (n) => /\.kml$/i.test(n)) : bytes;
  const zones = readKml(new TextDecoder().decode(kml));
  if (zones.length === 0) throw new ImportProblem('no_polygons');
  return zones;
}
