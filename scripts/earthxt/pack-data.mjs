/** Derive earthxt/data/world.bin.pack, the copy of the globe's rasters that
 * browsers download, from the checked-in earthxt/data/world.bin: the same
 * bytes through gzip at level 9, about a sixth of the size. The pack is
 * lossless and the raw file stays canonical (tests, scripts/build-map.mjs and
 * the loader's fallback read it), so rerun this whenever world.bin changes;
 * `pnpm build:earthxt-data` does that itself. It needs none of the git-ignored
 * sources in data/.
 * Usage: node scripts/earthxt/pack-data.mjs [--check]
 *   --check  write nothing; fail if the pack is missing or inflates to other bytes.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACK_NAME = 'world.bin.pack';

/** gzip with a fixed header (no name, no timestamp; the OS byte pinned to
 * "unknown"), so one zlib gives the same pack on every platform. */
export function packGeography(binary) {
  const pack = gzipSync(binary, { level: 9 });
  pack[9] = 255;
  if (!gunzipSync(pack).equals(binary)) throw new Error('The geography pack does not round-trip.');
  return pack;
}

/** Write the pack beside the raw file in `directory`; returns both sizes. */
export async function writeGeographyPack(directory) {
  const binary = await readFile(new URL('world.bin', directory));
  const pack = packGeography(binary);
  await writeFile(new URL(PACK_NAME, directory), pack);
  return { rawBytes: binary.byteLength, packBytes: pack.byteLength };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = new URL('../../earthxt/data/', import.meta.url);
  if (process.argv.includes('--check')) {
    const binary = await readFile(new URL('world.bin', directory));
    const pack = await readFile(new URL(PACK_NAME, directory));
    if (!gunzipSync(pack).equals(binary)) throw new Error(`${PACK_NAME} is stale: run node scripts/earthxt/pack-data.mjs`);
    console.log(`${PACK_NAME} matches world.bin (${pack.byteLength.toLocaleString()} of ${binary.byteLength.toLocaleString()} bytes).`);
  } else {
    const { rawBytes, packBytes } = await writeGeographyPack(directory);
    console.log(`${PACK_NAME}: ${packBytes.toLocaleString()} bytes from ${rawBytes.toLocaleString()} (${(100 * packBytes / rawBytes).toFixed(1)}%).`);
  }
}
