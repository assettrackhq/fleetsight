// Cuts GeoNames' list of populated places down to what infra/towns.ts reads. The output is committed:
//   curl -O https://download.geonames.org/export/dump/cities500.zip
//   unzip -p cities500.zip | npx tsx scripts/gen-towns.ts
import { writeFileSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';

const OUT = new URL('../data/towns.tsv.gz', import.meta.url);

/// Parts of a town, and places that are abandoned, historical or destroyed: not towns to be near.
const LEFT_OUT = new Set(['PPLX', 'PPLQ', 'PPLH', 'PPLCH', 'PPLW']);

const towns = (await text(process.stdin))
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => line.split('\t'))
  .filter((row) => !LEFT_OUT.has(row[7] ?? ''))
  // Three decimals are about 100 m, finer than the whole kilometres shown.
  .map((row) => ({ name: row[1] ?? '', lat: Number(row[4]), lon: Number(row[5]) }))
  .map(({ name, lat, lon }) => ({ name, lat: lat.toFixed(3), lon: lon.toFixed(3) }))
  .sort((a, b) => Number(a.lat) - Number(b.lat) || Number(a.lon) - Number(b.lon));

const credit = `# GeoNames cities500 (https://www.geonames.org), CC BY 4.0, taken ${new Date().toISOString().slice(0, 10)}. Changed: town parts and gone places left out, three columns kept, coordinates rounded, sorted by latitude.`;
const lines = towns.map(({ name, lat, lon }) => `${lat}\t${lon}\t${name}`);
writeFileSync(OUT, gzipSync([credit, ...lines].join('\n'), { level: 9 }));
console.log(`${towns.length} towns`);
