import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

/* docs/data-sources.md: a distance in `nearestCity` is straight-line from the
   pin, rounded, unless the value says "by road". This holds the places whose
   pin was moved to that rule, so a pin cannot move again without its distance
   being re-derived. Town positions are gazetteer values, good to a few km. */
const TOWNS = {
  Skardu: [35.297, 75.633],
  Morondava: [-20.285, 44.317],
};

const win = {};
runInNewContext(await readFile(new URL('../../js/data.js', import.meta.url), 'utf8'), { window: win });

function pin(place) {
  const m = /^(-?[\d.]+)° ([NS]), (-?[\d.]+)° ([EW])$/.exec(place.coordinates);
  assert.ok(m, `${place.id}: coordinates "${place.coordinates}"`);
  return [m[2] === 'S' ? -m[1] : +m[1], m[4] === 'W' ? -m[3] : +m[3]];
}

function kilometres([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

test('a nearest-town distance is straight-line from the pin unless it says "by road"', () => {
  let checked = 0;
  for (const place of win.ATLAS_DATA.places) {
    for (const part of place.nearestCity.split(' / ')) {
      const m = /^(.+?) \(≈ ([\d,]+) km( by road)?\)$/.exec(part);
      if (!m || !TOWNS[m[1]]) continue;
      checked++;
      if (m[3]) continue;
      const stated = Number(m[2].replace(/,/g, ''));
      const actual = kilometres(pin(place), TOWNS[m[1]]);
      assert.ok(Math.abs(stated - actual) <= Math.max(3, actual * 0.1),
        `${place.id}: "${part}" but the pin is ${actual.toFixed(0)} km from ${m[1]} in a straight line`);
    }
  }
  assert.equal(checked, Object.keys(TOWNS).length, 'every town in the table is still a nearest town');
});
