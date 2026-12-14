import { describe, expect, it } from 'vitest';
import { readKml, readZoneFile } from './kml';
import { firstEntry, ImportProblem } from './zip';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Style id="red"><LineStyle><color>ff0000ff</color></LineStyle></Style>
  <StyleMap id="pair"><Pair><key>normal</key><styleUrl>#red</styleUrl></Pair></StyleMap>
  <Placemark>
    <name>Yard &amp; gate</name>
    <description><![CDATA[<p>Loading <b>bays</b></p><p>Gate&nbsp;2 &amp; 3</p>]]></description>
    <styleUrl>#pair</styleUrl>
    <MultiGeometry>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>
        0,0,0 1,0,0 1,1,0 0,1,0 0,0,0
      </coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>0.25,0.25 0.75,0.25 0.75,0.75</coordinates></LinearRing></innerBoundaryIs>
      </Polygon>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>5,5 6,5 6,6</coordinates></LinearRing></outerBoundaryIs></Polygon>
      <Point><coordinates>9,9</coordinates></Point>
    </MultiGeometry>
  </Placemark>
  <Placemark><name>A road</name><LineString><coordinates>0,0 1,1</coordinates></LineString></Placemark>
  <Placemark>
    <Style><PolyStyle><color>8000ff00</color></PolyStyle></Style>
    <Polygon><outerBoundaryIs><LinearRing><coordinates>2,2 3,2 3,3</coordinates></LinearRing></outerBoundaryIs></Polygon>
  </Placemark>
</Document></kml>`;

const square = [
  { lat: 0, lon: 0 },
  { lat: 0, lon: 1 },
  { lat: 1, lon: 1 },
  { lat: 1, lon: 0 },
];

/** A one-entry zip, deflated or stored, as a KMZ writer makes one. */
async function zip(name: string, text: string, method: 0 | 8 | 12) {
  const raw = new TextEncoder().encode(text);
  const data =
    method === 8
      ? new Uint8Array(
          await new Response(
            new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw')),
          ).arrayBuffer(),
        )
      : raw;
  const file = new TextEncoder().encode(name);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(8, method, true);
  local.setUint32(18, data.length, true);
  local.setUint32(22, raw.length, true);
  local.setUint16(26, file.length, true);
  const entry = new DataView(new ArrayBuffer(46));
  entry.setUint32(0, 0x02014b50, true);
  entry.setUint16(10, method, true);
  entry.setUint32(20, data.length, true);
  entry.setUint32(24, raw.length, true);
  entry.setUint16(28, file.length, true);
  entry.setUint32(42, 0, true);
  const dirAt = 30 + file.length + data.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, 46 + file.length, true);
  end.setUint32(16, dirAt, true);
  return new Blob([local, file, data, entry, file, end]);
}

describe('reading KML', () => {
  it('makes a zone of each placemark with polygons or a line, parts and holes as drawn', () => {
    const [yard, road, green, ...rest] = readKml(KML);
    expect(road?.shape.kind).toBe('line');
    expect(rest).toEqual([]);
    expect(yard).toEqual({
      name: 'Yard & gate',
      description: 'Loading bays\nGate 2 & 3',
      colour: '#ff0000',
      shape: {
        kind: 'polygon',
        parts: [
          {
            points: square,
            holes: [
              [
                { lat: 0.25, lon: 0.25 },
                { lat: 0.25, lon: 0.75 },
                { lat: 0.75, lon: 0.75 },
              ],
            ],
          },
          {
            points: [
              { lat: 5, lon: 5 },
              { lat: 5, lon: 6 },
              { lat: 6, lon: 6 },
            ],
            holes: [],
          },
        ],
      },
    });
    expect(green).toMatchObject({ name: '', description: null, colour: '#00ff00' });
  });

  it('leaves no tag in a description, nested or written as entities', () => {
    const ring = '0,0 1,0 1,1 0,1 0,0';
    const [zone] = readKml(`<kml><Placemark><name>x</name>
      <description><![CDATA[<p>a<scr<b>ipt>b &lt;script&gt;c</p>]]></description>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark></kml>`);
    expect(zone?.description).not.toMatch(/<[^>]*>/);
  });

  it('reads spaces round the commas, and refuses a ring it cannot read rather than drop it', () => {
    const one = (coordinates: string, name = '<name>Gate</name>') =>
      `<kml><Placemark>${name}<Polygon><outerBoundaryIs><LinearRing><coordinates>${coordinates}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;
    expect(
      readKml(one('0 , 0 , 5  1, 0 1 ,1')).map((z) =>
        z.shape.kind === 'polygon' ? z.shape.parts[0]?.points : null,
      ),
    ).toEqual([
      [
        { lat: 0, lon: 0 },
        { lat: 0, lon: 1 },
        { lat: 1, lon: 1 },
      ],
    ]);
    const why = (text: string) => {
      try {
        readKml(text);
        return null;
      } catch (e) {
        return [(e as ImportProblem).code, (e as ImportProblem).zone];
      }
    };
    const gate = ['bad_ring', { name: 'Gate', n: 1 }];
    expect(why(one('0,0 1,0'))).toEqual(gate);
    expect(why(one('0,0 1,,0 1,1'))).toEqual(gate);
    expect(why(one('0,0 x,0 1,1'))).toEqual(gate);
    expect(why(one(''))).toEqual(gate);
    expect(why(one('0,0 1,0 1,1', ''))).toBeNull();
    expect(why(one('0,0 1,0', ''))).toEqual(['bad_ring', { name: '', n: 1 }]);
  });

  it('makes a line zone of each line in a placemark without polygons', () => {
    const line = (coordinates: string) =>
      `<kml><Placemark><name>Road</name><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark></kml>`;
    expect(readKml(line('0,0 1,0 0,0')).map((z) => z.shape)).toEqual([
      {
        kind: 'line',
        points: [
          { lat: 0, lon: 0 },
          { lat: 0, lon: 1 },
          { lat: 0, lon: 0 },
        ],
      },
    ]);
    expect(() => readKml(line('0,0'))).toThrow(ImportProblem);
  });

  it('refuses what is not XML', () => {
    expect(() => readKml('<kml><Placemark></kml>')).toThrow(ImportProblem);
    expect(() => readKml('just text')).toThrow(ImportProblem);
  });
});

describe('reading KMZ', () => {
  it('reads the first .kml entry, deflated or stored', async () => {
    for (const method of [8, 0] as const) {
      const zones = await readZoneFile(await zip('doc.kml', KML, method));
      expect(zones.map((z) => z.name)).toEqual(['Yard & gate', 'A road', '']);
    }
  });

  it('says why a KMZ cannot be read', async () => {
    const code = (run: Promise<unknown>) =>
      run.then(
        () => null,
        (e: ImportProblem) => e.code,
      );
    const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
    expect(await code(firstEntry(await bytes(await zip('doc.kml', KML, 12)), () => true))).toBe(
      'zip_method',
    );
    expect(await code(readZoneFile(await zip('photo.png', KML, 0)))).toBe('no_kml');
    expect(await code(readZoneFile(new Blob(['PK not a zip'])))).toBe('not_zip');
    expect(await code(readZoneFile(new Blob(['<kml/>'])))).toBe('no_polygons');
  });
});
