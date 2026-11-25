import test from 'node:test'; import assert from 'node:assert/strict';
import { estimateFare } from '../fare.js';
import { rankDrivers, transition, haversine, cumulative, pointAlong, nearestIndex, instruction } from '../dispatch.js';
test('minimum fare applies to tiny trips', () => assert.equal(estimateFare({ meters: 100, seconds: 30 }).total, 10));
test('Rocapulco spec: 5mi/15min = $3.50+$12.50+$6 = $22.00', () => assert.equal(estimateFare({ meters: 5 * 1609.344, seconds: 900 }).total, 22));
test('airport flat rates', () => { assert.equal(estimateFare({ meters: 20000, seconds: 1800, dropoff: 'JFK Terminal 4' }).total, 75); assert.equal(estimateFare({ meters: 30000, seconds: 2400, dropoff: 'LaGuardia Airport' }).total, 82.5); });
test('fare grows with distance and time', () => {
  const a = estimateFare({ meters: 5000, seconds: 900 }), b = estimateFare({ meters: 10000, seconds: 1500 });
  assert.ok(b.total > a.total); assert.ok(a.low === a.total && a.high === a.total && a.binding);
});

test('no surge, ever: a surge input is ignored', () => assert.equal(estimateFare({ meters: 8000, seconds: 900, surge: 3 }).total, estimateFare({ meters: 8000, seconds: 900 }).total));
test('rejects bad input', () => assert.throws(() => estimateFare({ meters: -1, seconds: 1 })));
test('haversine ~1.11km per 0.01 lat', () => assert.ok(Math.abs(haversine({ lat: 40.7, lng: -73.8 }, { lat: 40.71, lng: -73.8 }) - 1112) < 5));
test('dispatch ranks nearest fresh available drivers, skips stale/busy/declined/far', () => {
  const now = 1e6, p = { lat: 40.75, lng: -73.85 };
  const ds = [
    { id: 'far', lat: 41.2, lng: -73.85, status: 'available', ts: now },
    { id: 'near', lat: 40.751, lng: -73.85, status: 'available', ts: now },
    { id: 'mid', lat: 40.76, lng: -73.85, status: 'available', ts: now },
    { id: 'busy', lat: 40.7501, lng: -73.85, status: 'busy', ts: now },
    { id: 'stale', lat: 40.7501, lng: -73.85, status: 'available', ts: now - 60000 },
    { id: 'declined', lat: 40.7502, lng: -73.85, status: 'available', ts: now },
  ];
  assert.deepEqual(rankDrivers(ds, p, { now, exclude: ['declined'] }).map(d => d.id), ['near', 'mid']);
});
test('trip state machine', () => {
  let s = 'requested';
  for (const e of ['offer', 'decline', 'offer', 'accept', 'arrive', 'start', 'complete']) s = transition(s, e);
  assert.equal(s, 'completed');
  assert.throws(() => transition('completed', 'cancel')); assert.throws(() => transition('requested', 'start'));
});
test('route geometry helpers', () => {
  const c = [[-73.8, 40.7], [-73.8, 40.71], [-73.8, 40.72]], cum = cumulative(c);
  assert.ok(Math.abs(pointAlong(c, cum, cum[2] / 2).lat - 40.71) < 1e-4);
  assert.equal(nearestIndex(c, { lat: 40.719, lng: -73.8 }).index, 2);
});
test('turn instructions', () => {
  assert.equal(instruction({ name: 'Queens Blvd', maneuver: { type: 'turn', modifier: 'left' } }), 'Turn left onto Queens Blvd');
  assert.equal(instruction({ maneuver: { type: 'arrive' } }), 'Arrive at destination');
});
import { offerEconomics, capSurge, SURGE_CAP, split, POPULAR, matchFlatRate, DISPATCH_TEL, PAYMENTS } from '../fare.js';
import { homeFilterOk, rankByRoad, cancelStatus, noShowAllowed, scheduleState, smooth, FREE_CANCEL_MS, SCHED_LEAD_MS } from '../dispatch.js';
test('breakdown lines sum exactly to total (no hidden fees)', () => {
  for (const [m, s, sg] of [[100, 30, 1], [8000, 900, 1], [8000, 900, 1.4], [50000, 3000, 3]]) {
    const f = estimateFare({ meters: m, seconds: s, surge: sg });
    assert.equal(Math.round(f.lines.reduce((a, l) => a + l[1], 0) * 100) / 100, f.total);
  }
});
test('surge is always 1', () => { assert.equal(estimateFare({ meters: 8000, seconds: 900, surge: 2 }).surge, 1); assert.equal(capSurge(3), 1); assert.equal(SURGE_CAP, 1); });
test('70/30 split adds up', () => { for (const f of [8, 22, 50, 55, 33.33]) { const x = split(f); assert.equal(Math.round((x.driver + x.company) * 100) / 100, f); } assert.equal(split(50).driver, 35); assert.equal(split(50).company, 15); });
test('six popular Far Rockaway destinations incl JFK/LGA flat rates', () => { assert.equal(POPULAR.length, 6); assert.equal(matchFlatRate(POPULAR[0].label), 'jfk'); assert.equal(matchFlatRate(POPULAR[1].label), 'laguardia'); });
test('dispatch number and payments', () => { assert.equal(DISPATCH_TEL, '+17184747100'); assert.deepEqual(Object.keys(PAYMENTS), ['cash', 'card', 'zelle', 'venmo']); });
test('surge never applies to airport flat rates', () => assert.equal(estimateFare({ meters: 20000, seconds: 1800, dropoff: 'JFK', surge: 1.5 }).total, 75));
test('offer economics $/mi', () => { const e = offerEconomics({ fare: 20, tripMeters: 1609.344 * 4, pickupMeters: 1609.344 }); assert.equal(e.perTripMile, 5); assert.equal(e.perTotalMile, 4); assert.equal(e.driverTake, 14); });
test('heading-home filter', () => {
  const home = { lat: 40.60, lng: -73.75 }, driver = { lat: 40.70, lng: -73.80 };
  assert.ok(homeFilterOk({ driver, home, dest: { lat: 40.62, lng: -73.76 } }));
  assert.ok(!homeFilterOk({ driver, home, dest: { lat: 40.78, lng: -73.85 } }));
  assert.ok(homeFilterOk({ driver, home: null, dest: { lat: 0, lng: 0 } }));
});
test('rank by road ETA beats straight line', () => {
  const r = rankByRoad([{ id: 'a', dist: 300 }, { id: 'b', dist: 900 }, { id: 'c', dist: 100 }], [600, 120, null]);
  assert.deepEqual(r.map(x => x.id), ['b', 'a', 'c']);
});
test('free-cancel window and late-driver exception', () => {
  assert.ok(cancelStatus({ matchedAt: 0, now: 1000, promisedEtaSec: 300, currentEtaSec: 280 }).free);
  assert.ok(!cancelStatus({ matchedAt: 0, now: FREE_CANCEL_MS + 1, promisedEtaSec: 600, currentEtaSec: 100 }).free);
  assert.ok(cancelStatus({ matchedAt: 0, now: FREE_CANCEL_MS + 1, promisedEtaSec: 120, currentEtaSec: 600 }).late);
});
test('no-show allowed 5 min after promised arrival', () => {
  assert.ok(!noShowAllowed({ matchedAt: 0, now: 400e3, promisedEtaSec: 300, arrived: false }));
  assert.ok(noShowAllowed({ matchedAt: 0, now: 601e3, promisedEtaSec: 300, arrived: false }));
  assert.ok(!noShowAllowed({ matchedAt: 0, now: 9e9, promisedEtaSec: 300, arrived: true }));
});
test('schedule states', () => {
  const T = 10 * SCHED_LEAD_MS;
  assert.equal(scheduleState({ pickupAt: T, now: T - SCHED_LEAD_MS - 1, matched: false }), 'waiting');
  assert.equal(scheduleState({ pickupAt: T, now: T - SCHED_LEAD_MS + 1, matched: false }), 'dispatching');
  assert.equal(scheduleState({ pickupAt: T, now: T - 1000, matched: true }), 'matched');
  assert.equal(scheduleState({ pickupAt: T, now: T + 16 * 60e3, matched: false }), 'expired');
});
test('eta smoothing', () => { assert.equal(smooth(null, 100), 100); assert.ok(smooth(100, 200) > 100 && smooth(100, 200) < 200); });

import { anonymize, popularPickups, busyHour } from '../learn.js';
test('learn: anonymizes, suggests popular pickups, predicts busy-hour wait', () => {
  const at = Date.now();
  const row = anonymize({ pickup: { lat: 40.605432, lng: -73.755111, label: '1012 Beach 20th St, Far Rockaway' }, dest: { label: 'JFK Airport, Queens' }, waitSec: 240, rideSec: 900, at });
  assert.equal(row.pu.lat, 40.605); assert.equal(row.puName, 'Beach 20th St'); assert.ok(!JSON.stringify(row).includes('1012'));
  const data = [1, 2, 3].map(i => ({ ...row, wait: 200 + i * 20 }));
  assert.equal(popularPickups({ lat: 40.6, lng: -73.75 }, { data })[0].count, 3);
  assert.equal(popularPickups({ lat: 40.75, lng: -73.99 }, { data }).length, 0); // far away
  assert.equal(busyHour({ at, data }).avgWaitSec, 240);
  assert.equal(busyHour({ at, data: data.slice(0, 2) }), null);
});

// Black SUV = 1.5x every Sedan rule
import { ratesFor, split as splitF } from '../fare.js';
test('SUV metered fare is 1.5x Sedan: 5mi/15min = $33.00', () => { assert.equal(estimateFare({ meters: 5 * 1609.344, seconds: 900, vclass: 'suv' }).total, 33); assert.equal(estimateFare({ meters: 5 * 1609.344, seconds: 900, vclass: 'sedan' }).total, 22); });
test('SUV minimum $15, Sedan minimum $10', () => { assert.equal(estimateFare({ meters: 100, seconds: 30, vclass: 'suv' }).total, 15); assert.equal(estimateFare({ meters: 100, seconds: 30 }).total, 10); });
test('SUV airport flats: JFK $112.50, LGA $123.75', () => { assert.equal(estimateFare({ meters: 20000, seconds: 1800, dropoff: 'JFK Terminal 4', vclass: 'suv' }).total, 112.5); assert.equal(estimateFare({ meters: 30000, seconds: 2400, dropoff: 'LaGuardia Airport', vclass: 'suv' }).total, 123.75); });
test('SUV breakdown lines sum to total and show SUV rates', () => { const f = estimateFare({ meters: 12345, seconds: 1234, vclass: 'suv' }); assert.equal(Math.round(f.lines.reduce((a, l) => a + l[1], 0) * 100) / 100, f.total); assert.ok(f.lines.some(l => /\$3\.75/.test(l[0]))); assert.equal(ratesFor('suv').base, 5.25); });
test('driver earnings 70/30 on SUV airport fare', () => { const s = splitF(112.5); assert.equal(s.driver, 78.75); assert.equal(s.company, 33.75); });
test('unknown class falls back to Sedan pricing', () => assert.equal(estimateFare({ meters: 100, seconds: 30, vclass: 'limo' }).total, 10));

import { addressVariants, AIRPORTS, LANDMARKS } from '../places.js';
import { matchFlatRate as mfr } from '../fare.js';
test('Queens hyphenated addresses: 5- and 4-digit, typed and untyped streets', () => {
  assert.deepEqual(addressVariants('12345 101 Ave'), ['123-45 101st Avenue', '12345 101 Ave']);
  assert.deepEqual(addressVariants('3412 31st st'), ['34-12 31st Street', '3412 31st st']);
  const v = addressVariants('11025 71'); assert.ok(v.includes('110-25 71st Avenue') && v.includes('110-25 71st Street'));
  assert.deepEqual(addressVariants('123-45 Queens Blvd'), ['123-45 Queens Blvd']);
  assert.ok(addressVariants('30 Ave and Steinway, Astoria').some(x => x.endsWith('Astoria, Queens, NY')));
});
test('airport terminals keep flat pricing (JFK/LGA) and EWR is metered', () => {
  for (const t of AIRPORTS.JFK.terminals) assert.equal(mfr(t[1]), 'jfk');
  for (const t of AIRPORTS.LGA.terminals) assert.equal(mfr(t[1]), 'laguardia');
  for (const t of AIRPORTS.EWR.terminals) assert.equal(mfr(t[1]), null);
  assert.ok(LANDMARKS.length >= 20 && LANDMARKS.every(l => l.lat > 40.4 && l.lat < 41 && l.lng < -73 && l.lng > -74.3));
});
import { passengerHours } from '../hours.js';
test('TLC passenger hours: 10 h/24 h with 8 h reset, 60 h/week', () => {
  const now = new Date('2026-10-22T20:00:00').getTime(), H = 36e5;
  const trips = Array.from({ length: 10 }, (_, i) => ({ startAt: now - (i + 1) * 1.05 * H, endAt: now - (i + 1) * 1.05 * H + H })); // 10 h of rides back to back
  assert.ok(passengerHours(trips, now).blocked);
  const rested = trips.map(t => ({ startAt: t.startAt - 9 * H - 11 * H, endAt: t.endAt - 9 * H - 11 * H }));
  assert.ok(!passengerHours(rested, now).blocked);           // 9 h break since last ride → reset
  assert.equal(Math.round(passengerHours([{ startAt: now - 2 * H, endAt: now - H }], now).dayH), 1);
});

import { inSandbox } from '../sandbox.js';
test('sandbox requires sandbox=1, transport=local in the query, and an sbx namespace', () => {
  assert.equal(inSandbox('?sandbox=1&transport=local&ns=sbxabc', ''), true);
  assert.equal(inSandbox('?transport=local&ns=sbxcs123', '#/rider?sandbox=1'), true);
  assert.equal(inSandbox('?sandbox=1&transport=local&ns=nyc', ''), false);
  assert.equal(inSandbox('?sandbox=1&ns=sbxabc', ''), false);
  assert.equal(inSandbox('?transport=local&ns=sbxabc', ''), false);
  assert.equal(inSandbox('?sandbox=1&transport=nostr&ns=sbxabc', ''), false);
  assert.equal(inSandbox('', '#/rider?sandbox=1&transport=local&ns=sbx1'), false);
});
