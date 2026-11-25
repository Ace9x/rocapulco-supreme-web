import { passengerHours } from './hours.js';
import { ORS_KEY } from './fare.js';
import { RATE_SCHEDULE, estimateFare, ratesFor, money, offerEconomics, split, DRIVER_SHARE, DISPATCH_PHONE, DISPATCH_TEL, PAYMENTS, TLC_BASE, POPULAR } from './fare.js';
import { rankDrivers, haversine, cumulative, pointAlong, nearestIndex, instruction, rankByRoad, homeFilterOk, cancelStatus, noShowAllowed, scheduleState, smooth } from './dispatch.js';
import { createBus } from './data.js';
import { ic } from './icons.js';
import * as learn from './learn.js';
import { sign, verify, newKeyPair, samePub } from './sign.js';
import { AIRPORTS, LANDMARKS, meetNote, addressVariants, localMatches } from './places.js';
import { initI18n, lang, setLang } from './i18n.js';
import { inSandbox } from './sandbox.js';

// Three separate apps share this code: riders (main URL), /driver/ and /dispatch/ (set window.ROC_APP before loading).
const APP = ['driver', 'dispatch'].find(a => a === (globalThis.ROC_APP || document.documentElement.dataset.app)) || 'rider';
document.body.dataset.app = APP;
const Q = new URLSearchParams(location.search);
// deep links: ?to=JFK&car=suv&ref=CODE work in the query or after the hash (#/rider?to=LGA)
const DL = new URLSearchParams([...Q, ...new URLSearchParams(location.hash.split('?')[1] || '')]);
const SITE_URL = 'https://ace9x.github.io/rocapulco-supreme-web/';
const GOOGLE_REVIEW_URL = ''; // Owner: paste the Google Business review link here; the button stays hidden until then
const myRef = () => { let c = localStorage.getItem('qc_myref'); if (!c) { c = 'R' + Array.from(crypto.getRandomValues(new Uint8Array(5)), b => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[b % 31]).join(''); localStorage.setItem('qc_myref', c); } return c; };
{ const r = (DL.get('ref') || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12); if (r && r !== localStorage.getItem('qc_myref') && !localStorage.getItem('qc_ref_in')) localStorage.setItem('qc_ref_in', JSON.stringify({ code: r, at: new Date().toISOString() })); }
const refLink = (code = myRef()) => SITE_URL + '?ref=' + encodeURIComponent(code);
let installEvt = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
// Live channels: only the production 'nyc' channel on public relays; any other ?ns= is honored only for local (on-device) test mode.
const NS0 = (Q.get('ns') || 'nyc').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'nyc';
const NS = Q.get('transport') === 'local' || NS0 === 'nyc' ? NS0 : 'nyc';
// Sandbox: try the driver / dispatch / rider apps with no login and no server. Only on-device (BroadcastChannel) and only on an sbx- channel,
// so nothing can reach real riders, drivers, bookings or relays. inSandbox() is shared with cloud.js so server calls stay blocked too.
const SANDBOX = inSandbox(location.search, location.hash);
const sandboxUrl = (path) => new URL(path + `?sandbox=1&transport=local&ns=${NS}&nosplash=1`, new URL('./', import.meta.url)).href;
const SPEED = Math.min(20, Math.max(1, +Q.get('speed') || 4)); // simulation speed multiplier
const $ = (s) => document.querySelector(s);
const sheet = $('#sheet');
const uid = () => Math.random().toString(36).slice(2, 10);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('qc_' + k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem('qc_' + k, JSON.stringify(v)) };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMin = (s) => Math.max(1, Math.round(s / 60)) + ' min';
const fmtDist = (m) => m < 160 ? Math.round(m * 3.281 / 10) * 10 + ' ft' : (m / 1609.344).toFixed(1) + ' mi';
const LEAD_MS = (+Q.get('leadmin') || 30) * 60e3;           // scheduled-ride dispatch lead (test override)
const NOSHOW_GRACE = Q.get('testfast') ? 3 : 300;            // seconds after promised ETA before "driver never showed"
const NOSHOW_SCALE = Q.get('testfast') ? 0 : 1;
const RIDER_WAIT_S = Q.get('testfast') ? 5 : 300;              // free wait at pickup before the driver may cancel as a rider no-show (no charge)
// Driver queues: FIFO by the time an available driver entered the zone. Airports are the FHV staging areas' surroundings (radius, not exact lot polygons).
const ZONES = [{ k: 'JFK', lat: 40.6441, lng: -73.7822, r: 2600, air: true }, { k: 'LGA', lat: 40.7769, lng: -73.8740, r: 1600, air: true },
  { k: 'Far Rockaway', lat: 40.6054, lng: -73.7551, r: 2500 }, { k: 'Rockaway Park', lat: 40.5806, lng: -73.8364, r: 2500 }, { k: 'Jamaica', lat: 40.7027, lng: -73.7890, r: 2500 },
  { k: 'Flushing', lat: 40.7580, lng: -73.8303, r: 2500 }, { k: 'Long Island City', lat: 40.7447, lng: -73.9485, r: 2200 }];
const zoneOf = (p) => p?.lat == null ? null : ZONES.find(z => haversine(p, z) <= z.r)?.k || null;
const queueOf = (drivers, zone, now = Date.now()) => drivers.filter(d => d.zone === zone && d.status === 'available' && now - d.ts < 60000).sort((a, b) => (a.zoneAt || 0) - (b.zoneAt || 0));
const QUEENS = { lat: 40.6054, lng: -73.7551 }; // Far Rockaway

let netT; const setNet = (s) => { const n = $('#net'); if (!n) return; clearTimeout(netT);
  n.textContent = s === 'online' ? 'Dispatch online' : s === 'local' ? 'Test mode (this device)' : s === 'offline' ? 'Offline' : 'Reconnecting…'; n.className = 'net ' + (s === 'online' || s === 'local' ? s : 'reconnecting');
  if (s !== 'online' && s !== 'local') netT = setTimeout(() => { n.innerHTML = `Dispatch offline · <a href="tel:${DISPATCH_TEL}">Call ${DISPATCH_PHONE}</a>`; n.onclick = (e) => { if (e.target.tagName !== 'A') location.reload(); }; n.title = 'Live updates paused — tap to retry, or call dispatch to book by phone.'; }, s === 'offline' ? 0 : 15000); };
setTimeout(() => { if (/connecting/i.test($('#net')?.textContent || '')) setNet('reconnecting'); }, 6000);
addEventListener('offline', () => setNet('offline'));
const bus = createBus({ transport: Q.get('transport'), ns: NS, onStatus: setNet });
// ---------- signed relay ----------
// Public relays carry every message, so nothing that changes a ride is trusted unless it is signed:
// staff (driver/dispatcher/owner) by a server-registered key, riders by a per-trip key bound to their server booking.
// Demo drivers live only inside this page (localOnly + a per-page secret), so they can't be spoofed from outside.
const SIM_SECRET = Math.random().toString(36).slice(2) + Date.now().toString(36);
const isSim = (m) => m && m._sim === SIM_SECRET;
const demoTrips = new Set();  // demo-mode rides never leave this device
let signer = null;                                   // staff signer after sign-in (driver / dispatch apps)
const riderKeys = new Map(), tripPubs = new Map();   // tripId -> my rider key / trusted rider public key
const rawPublish = bus.publish.bind(bus); let chain = Promise.resolve();
bus.publish = (topic, msg, opt = {}) => {
  if (opt.localOnly || isSim(msg) || (demoTrips.size && demoTrips.has(topic.startsWith('trip/') ? topic.slice(5) : topic.startsWith('reports/') ? msg?.trip : ''))) return rawPublish(topic, msg, { ...opt, localOnly: true });
  const tid = topic.startsWith('trip/') ? topic.slice(5) : topic.startsWith('offer/') ? msg?.trip?.id : topic.startsWith('reports/') ? msg?.trip : null;
  const rk = (!signer || opt.asRider) && tid && riderKeys.get(tid);
  const job = async () => { let out = msg; try { if (signer && !rk) out = await sign(signer.priv, signer.kid, topic, msg); else if (rk) out = await sign(rk.priv, 'r:' + tid, topic, msg); } catch (e) { console.warn('sign failed', e.message); } rawPublish(topic, out, opt); };
  chain = chain.then(job, job);
};
const vcache = new Map();
// -> null (unsigned / bad / stale) | { staff, role, name, kid } | { rider, tid, selfCert }
function check(topic, m) {
  if (SANDBOX) { const tid = topic.startsWith('trip/') ? topic.slice(5) : topic.startsWith('reports/') ? m?.trip : null; return Promise.resolve({ staff: true, role: 'dispatcher', name: 'Sandbox', kid: 'sbx:' + (m?.driver?.id || m?.id || m?.driver || 'x'), rider: true, tid, selfCert: false, sandbox: true }); }
  const g = m?.sig; if (!g?.kid) return Promise.resolve(null);
  const ck = topic + '|' + g.s; if (vcache.has(ck)) return vcache.get(ck);
  const p = (async () => {
    if (g.kid.startsWith('r:')) { const tid = g.kid.slice(2);
      // staff who didn't see the booking live (page opened later) look the rider key up on the server
      if (!tripPubs.has(tid) && signer) { const c = await import('./cloud.js'); const b = await c.verifyBooking(tid).catch(() => null); if (b?.rider_pub) tripPubs.set(tid, b.rider_pub); }
      const known = tripPubs.get(tid), self = m.trip?.id === tid ? m.trip.riderPub : null, pub = known || self;
      if (known && self && !samePub(known, self)) return null;
      return pub && await verify(pub, topic, m) ? { rider: true, tid, selfCert: !known } : null; }
    const c = await import('./cloud.js'); const k = await c.staffKey(g.kid).catch(() => null);
    return k && await verify(k.pubkey, topic, m) ? { staff: true, role: k.role, name: k.name, kid: g.kid } : null; })();
  vcache.set(ck, p); if (vcache.size > 3000) vcache.delete(vcache.keys().next().value); return p;
}
const STAFF = ['driver', 'dispatcher', 'owner'], DISPATCHERS = ['dispatcher', 'owner'];
// Rider booking must exist on the server with the same rider key and (about) the same fare before staff trust it.
async function bookingOk(t) {
  if (SANDBOX) return !!t?.id;
  if (!t?.id || !t.riderPub) return false;
  const c = await import('./cloud.js');
  for (let i = 0; i < 3; i++) { const b = await c.verifyBooking(t.id).catch(() => null);
    if (b) return samePub(b.rider_pub, t.riderPub) && !/cancel/.test(b.status || '') && (b.fare_estimate == null || Math.abs(+b.fare_estimate - +t.fare) <= Math.max(1, +t.fare * 0.05));
    await wait(1500); }
  return false;
}
const rejected = (why, m) => { (globalThis.__qcRejected ||= []).push({ why, type: m?.type || (m?.trip ? 'offer' : 'msg') }); console.info('ignored unverified message:', why); };

// ---------- map ----------
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([QUEENS.lat, QUEENS.lng], 13);
// vector tiles via map.js
void ('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Routing <a href="https://openrouteservice.org">openrouteservice</a> / <a href="https://valhalla.openstreetmap.de">Valhalla (FOSSGIS)</a> · Search <a href="https://photon.komoot.io">Photon</a>' });
const layer = L.layerGroup().addTo(map);
const icon = (html, cls = '') => L.divIcon({ html, className: 'mk ' + cls, iconSize: [34, 34], iconAnchor: [17, 17] });
const carIcon = (d) => icon('🚘', d && d.sim ? 'sim' : '');
const pinA = icon('<b>A</b>', 'pin a'), pinB = icon('<b>B</b>', 'pin b'), meIcon = icon('', 'me');

// ---------- routing / geocoding ----------
// Routing: OSRM first, Valhalla (FOSSGIS) as fallback, results cached 1 h per ~11 m grid so repeats don't hit the demo servers.
const RC = new Map(), rkey = (a, b) => [a.lat, a.lng, b.lat, b.lng].map(v => v.toFixed(4)).join(',');
function decode6(str) { let i = 0, lat = 0, lng = 0; const out = []; while (i < str.length) { for (const k of [0, 1]) { let r = 0, sh = 0, c; do { c = str.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32); const d = r & 1 ? ~(r >> 1) : r >> 1; if (k) lng += d; else lat += d; } out.push([lng / 1e6, lat / 1e6]); } return out; }
async function valhalla(a, b) {
  const q = { locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }], costing: 'auto', units: 'kilometers' };
  const j = await (await fetch('https://valhalla1.openstreetmap.de/route?json=' + encodeURIComponent(JSON.stringify(q)), { signal: AbortSignal.timeout(8000), headers: { 'X-Client-Id': 'rocapulco-supreme-web' } })).json();
  const leg = j.trip.legs[0], coords = decode6(leg.shape);
  const steps = leg.maneuvers.map(m => ({ text: m.instruction, loc: { lat: coords[m.begin_shape_index][1], lng: coords[m.begin_shape_index][0] }, dist: m.length * 1000 }));
  return pack(coords, j.trip.summary.length * 1000, j.trip.summary.time, steps, true);
}
async function route(a, b) {
  const k = rkey(a, b), hit = RC.get(k); if (hit && Date.now() - hit.t < 3600e3) return hit.r;
  const r = await route0(a, b); if (r.real) { RC.set(k, { t: Date.now(), r }); if (RC.size > 200) RC.delete(RC.keys().next().value); } return r;
}
// Routing providers, in order. OSRM's public demo server is not used (its policy forbids production use).
// 1) openrouteservice (HeiGIT) — free Standard plan allows commercial use (2,000 routes/day). Needs the owner's free key in fare.js ORS_KEY.
// 2) FOSSGIS Valhalla — interim only: identified with X-Client-Id and throttled to 1 request/second per device.
// 3) straight-line estimate, clearly labeled approximate.
async function ors(a, b) {
  const r = await fetch('https://api.openrouteservice.org/v2/directions/driving-car/geojson', { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { Authorization: ORS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ coordinates: [[a.lng, a.lat], [b.lng, b.lat]], instructions: true }) });
  if (!r.ok) throw 0; const f = (await r.json()).features[0], coords = f.geometry.coordinates, seg = f.properties.segments[0];
  const steps = seg.steps.map(st => ({ text: st.instruction, loc: { lat: coords[st.way_points[0]][1], lng: coords[st.way_points[0]][0] }, dist: st.distance }));
  return pack(coords, f.properties.summary.distance, f.properties.summary.duration, steps, true);
}
let vLast = 0; const vGate = async () => { const w = vLast + 1100 - Date.now(); vLast = Math.max(Date.now(), vLast + 1100); if (w > 0) await wait(w); };
async function route0(a, b) {
  if (ORS_KEY) try { return await ors(a, b); } catch {}
  try { await vGate(); return await valhalla(a, b); } catch {}
  const coords = [[a.lng, a.lat], [b.lng, b.lat]], d = haversine(a, b) * 1.3;
  return pack(coords, d, d / 7, [{ text: 'Head toward destination (approximate — routing unavailable)', loc: a }, { text: 'Arrive at destination', loc: b }], false);
}
function pack(coords, distance, duration, steps, real) {
  const cum = cumulative(coords);
  steps.forEach(s => s.idx = nearestIndex(coords, s.loc).index);
  return { coords, cum, distance, duration, steps, real, latlngs: coords.map(c => [c[1], c[0]]) };
}
const BOROUGHS = /^(Queens|Brooklyn|Manhattan|The Bronx|Bronx|Staten Island)$/;
async function geocode1(q, near) {
  const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${near.lat}&lon=${near.lng}`);
  const j = await r.json();
  return j.features.map(f => { const p = f.properties, boro = [p.district, p.city, p.county].find(x => BOROUGHS.test(x || ''));
    // NYC: show the borough (Atlantic Ave Brooklyn vs Queens); Long Island: show the county (Nassau vs Suffolk)
    const area = boro || [p.city, p.county && p.county !== p.city ? p.county : null].filter(Boolean).join(', ');
    return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], label: [p.name, p.housenumber && p.street ? p.housenumber + ' ' + p.street : p.street, area, p.state].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ') }; });
}
// Queens-style addresses ("12345 101 Ave"), neighborhood-as-city ("…, Astoria") and local landmarks first.
async function geocode(q, near) {
  const local = localMatches(q).map(l => ({ lat: l.lat, lng: l.lng, label: l.label, local: true }));
  const vs = addressVariants(q), res = await Promise.allSettled(vs.map(v => geocode1(v, near)));
  const seen = new Set(), out = [...local];
  for (const r of res) if (r.status === 'fulfilled') for (const x of r.value) { const k = x.label + x.lat.toFixed(4); if (!seen.has(k)) { seen.add(k); out.push(x); } }
  if (!out.length && res.every(r => r.status === 'rejected')) throw new Error('search unavailable');
  return out.slice(0, 8);
}
async function reverse(p) {
  try { const j = await (await fetch(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lng}`)).json(); const x = j.features[0].properties; return [x.housenumber && x.street ? x.housenumber + ' ' + x.street : x.name || x.street, x.district || x.city].filter(Boolean).join(', '); }
  catch { return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`; }
}
function getPos() {
  return new Promise((res) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude, real: true }), () => res(null), { enableHighAccuracy: true, timeout: 8000 }) : res(null));
}
function progress(rt, loc) {
  const n = nearestIndex(rt.coords, loc), last = rt.cum[rt.cum.length - 1];
  const remain = Math.max(0, last - rt.cum[n.index]);
  const next = rt.steps.find(s => s.idx > n.index) || rt.steps[rt.steps.length - 1];
  return { remain, eta: remain * (rt.duration / (rt.distance || 1)), next, toNext: Math.max(0, rt.cum[next.idx] - rt.cum[n.index]), offRoute: n.offRoute };
}
function autocomplete(input, list, near, onPick) {
  let t;
  list.setAttribute('role', 'listbox'); input.setAttribute('aria-autocomplete', 'list');
  input.addEventListener('keydown', (e) => { const li = [...list.querySelectorAll('li[data-i]')]; if (!li.length) return; let i = li.findIndex(x => x.classList.contains('kb'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); li[i]?.classList.remove('kb'); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + li.length) % li.length; li[i].classList.add('kb'); li[i].scrollIntoView?.({ block: 'nearest' }); input.setAttribute('aria-activedescendant', li[i].id = li[i].id || 'ac' + uid()); }
    else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); li[i].click(); } else if (e.key === 'Escape') list.innerHTML = ''; });
  input.addEventListener('input', () => {
    clearTimeout(t); const q = input.value.trim(); if (q.length < 3) { list.innerHTML = ''; return; }
    t = setTimeout(async () => {
      try { const rs = await geocode(q, near()); list.innerHTML = rs.map((r, i) => `<li data-i="${i}">${r.local ? ic('pin', 'sm') + ' ' : ''}${esc(r.label)}</li>`).join('') || '<li class="muted">No results</li>';
        list.querySelectorAll('li[data-i]').forEach(li => { li.setAttribute('role', 'option'); li.onclick = () => { const r = rs[+li.dataset.i]; input.value = r.label; list.innerHTML = ''; onPick(r); }; });
      } catch { list.innerHTML = '<li class="muted">Search unavailable — tap the map instead</li>'; }
    }, 450); // Photon fair use: debounce typing
  });
}
const speak = (t) => { if (store.get('voice', true) && 'speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(t)); } };


// ---------- shared UI helpers ----------
// Smoothly glide a marker to a new position (no jumping cars).
function animateTo(marker, to, ms) {
  const now0 = performance.now(); if (ms == null) ms = Math.min(2500, Math.max(400, marker._last ? now0 - marker._last : 900)); marker._last = now0;
  const from = marker.getLatLng(), t0 = now0; cancelAnimationFrame(marker._raf);
  if (from.distanceTo(to) > 3000) return marker.setLatLng(to);
  const stepf = (t) => { const k = Math.min(1, (t - t0) / ms), e = k; marker.setLatLng([from.lat + (to[0] - from.lat) * e, from.lng + (to[1] - from.lng) * e]); if (k < 1) marker._raf = requestAnimationFrame(stepf); };
  marker._raf = requestAnimationFrame(stepf);
}
// Road travel time from each driver to the pickup: one openrouteservice matrix call when a key is set; otherwise null (callers fall back to distance).
async function roadTimes(cands, pickup) {
  if (!ORS_KEY || !cands.length) return null;
  try { const r = await fetch('https://api.openrouteservice.org/v2/matrix/driving-car', { method: 'POST', signal: AbortSignal.timeout(6000), headers: { Authorization: ORS_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations: [[pickup.lng, pickup.lat], ...cands.map(p => [p.lng, p.lat])], sources: cands.map((_, i) => i + 1), destinations: [0], metrics: ['duration'] }) });
    if (!r.ok) throw 0; return (await r.json()).durations.map(x => x[0]); } catch { return null; }
}
function notify(text) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = text; document.body.appendChild(t);
  let y0 = null; t.addEventListener('pointerdown', e => { y0 = e.clientY; t.setPointerCapture?.(e.pointerId); }); t.addEventListener('pointermove', e => { if (y0 != null) t.style.transform = `translate(-50%, ${Math.min(0, e.clientY - y0)}px)`; });
  t.addEventListener('pointerup', e => { if (y0 != null && e.clientY - y0 < -24) t.remove(); else t.style.transform = ''; y0 = null; }); setTimeout(() => t.remove(), 4000);
  try { if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('Rocapulco Supreme', { body: text, icon: new URL('icons/icon-192.png', import.meta.url).href }); } catch {}
}
// In-trip chat between rider and driver over the trip channel.
function chatBox(box, btn, tripId, role) {
  const msgs = []; let open = false;
  const render = () => { if (!open) { btn.textContent = msgs.filter(m => m.from !== role).length ? `Message (${msgs.filter(m => m.from !== role).length})` : 'Message'; btn.insertAdjacentHTML('afterbegin', ic('chat')); return; }
    box.innerHTML = `<div class="chat"><div class="msgs" id="msgs">${msgs.map(m => `<div class="msg ${m.from === role ? 'me' : ''}">${esc(m.text)}</div>`).join('') || '<p class="fine">Messages go only to this trip.</p>'}</div><form id="cf"><input id="ci" placeholder="Type a message" maxlength="200" autocomplete="off"><button class="btn sm">Send</button></form></div>`;
    $('#cf').onsubmit = (e) => { e.preventDefault(); const v = $('#ci').value.trim(); if (!v) return; bus.publish('trip/' + tripId, { type: 'chat', from: role, text: v, id: uid() }); $('#ci').value = ''; };
    const ms = $('#msgs'); ms.scrollTop = ms.scrollHeight; };
  btn.onclick = () => { open = !open; if (!open) box.innerHTML = ''; render(); open && $('#ci')?.focus(); };
  vsub('trip/' + tripId, (m, _t, v) => { if (m.type === 'chat' && !(isSim(m) || (m.from === 'rider' ? v?.rider && !v.selfCert : v?.staff))) return rejected('chat', m); if (m.type === 'chat') { msgs.push(m); if (m.from !== role) { navigator.vibrate?.(100); if (!open) notify('New message: ' + m.text); } render(); } });
  render();
}

// ---------- simulated drivers (demo mode) ----------
const NAMES = [['Marcus', 'Black Cadillac XTS', 'T7xx'], ['Priya', 'Black Cadillac Escalade', 'T4xx'], ['Luis', 'Black Cadillac CT6', 'T9xx'], ['Danielle', 'Black Cadillac XT6', 'T2xx']];
class SimDriver {
  constructor(near, owner, i) {
    const a = Math.random() * 6.28, r = 0.006 + Math.random() * 0.01;
    const [name, car, plate] = NAMES[i % 4];
    Object.assign(this, { id: 'sim-' + uid(), name: name + ' (demo)', car, plate: plate.replace('xx', String(10 + i * 17)), owner, sim: true, status: 'available', lat: near.lat + r * Math.sin(a), lng: near.lng + r * Math.cos(a) * 1.3, rating: 4.9 });
    this.beat = setInterval(() => this.presence(), 3000); this.presence();
    this.unsub = bus.subscribe('offer/' + this.id, (m) => { if (isSim(m)) this.onOffer(m.trip); });
  }
  info() { const { id, name, car, plate, sim, owner, status, lat, lng, rating } = this; return { id, name, car, plate, sim, owner, status, lat, lng, rating, ts: Date.now() }; }
  presence() { this.pub('drivers/' + this.id, this.info()); }
  pub(topic, m) { bus.publish(topic, { ...m, _sim: SIM_SECRET }, { localOnly: true }); }
  async onOffer(trip) {
    if (this.status !== 'available') return this.pub('trip/' + trip.id, { type: 'decline', driver: this.id });
    this.status = 'busy'; await wait(1500);
    let replied = false; const un = bus.subscribe('trip/' + trip.id, (m) => { if (m.type === 'chat' && m.from === 'rider' && !replied) { replied = true; setTimeout(() => this.pub('trip/' + trip.id, { type: 'chat', from: 'driver', text: 'Got it, see you soon! (demo driver)', id: uid() }), 1200); } if (m.type === 'cancel') this.cancelled = true; if (m.type === 'edit') Object.assign(trip, { dest: m.dest, fare: m.fare, lines: m.lines }); });
    this.pub('trip/' + trip.id, { type: 'accept', driver: this.info() });
    await this.drive(await route(this, trip.pickup), trip); if (this.cancelled) { un(); this.status = 'available'; this.cancelled = false; return; }
    this.pub('trip/' + trip.id, { type: 'arrived', driver: this.id }); await wait(3000);
    this.pub('trip/' + trip.id, { type: 'start', driver: this.id });
    const rt = await route(trip.pickup, trip.dest); await this.drive(rt, trip);
    const f = { total: trip.fare, lines: trip.lines }; // upfront fare is locked
    this.pub('trip/' + trip.id, { type: 'complete', driver: this.id, lines: f.lines, fare: f.total, meters: rt.distance, seconds: rt.duration });
    setTimeout(() => this.pub('trip/' + trip.id, { type: 'paid', driver: this.id, method: trip.pay || 'cash', fare: f.total }), 2500);
    this.status = 'available'; un();
  }
  async drive(rt, trip) {
    for (let m = 0; m < rt.distance && !this.cancelled; m += 15 * SPEED) {
      Object.assign(this, pointAlong(rt.coords, rt.cum, m));
      const p = progress(rt, this);
      this.pub('trip/' + trip.id, { type: 'loc', lat: this.lat, lng: this.lng, eta: p.eta, remain: p.remain });
      await wait(1000);
    }
    Object.assign(this, pointAlong(rt.coords, rt.cum, rt.distance));
  }
  stop() { clearInterval(this.beat); this.unsub(); this.status = 'offline'; this.presence(); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- screens ----------
let cleanup = [];
function reset() { cleanup.forEach(f => f()); cleanup = []; layer.clearLayers(); }
const sub = (p, cb) => cleanup.push(bus.subscribe(p, cb));
const vsub = (p, cb) => sub(p, async (m, t) => cb(m, t, await check(t, m)));
function every(fn, ms) { const h = setInterval(fn, ms); cleanup.push(() => clearInterval(h)); }
const callBtn = (label = `Call dispatch ${DISPATCH_PHONE}`) => `<a class="btn alt call" href="tel:${DISPATCH_TEL}">${ic('phone')}${label}</a>`;
const PAY_NOTE = { cash: 'Hand cash to your driver.', card: "Pay on your driver's card reader in the car.", zelle: "Send by Zelle to the driver's number shown at drop-off.", venmo: 'Send by Venmo to your driver at drop-off.' };
const payLink = (m, amt, card) => card?.pay_handle && card.pay_kind === m ? (m === 'venmo'
    ? `<a class="btn alt" id="paylink" target="_blank" rel="noopener" href="https://venmo.com/?txn=pay&recipients=${encodeURIComponent(card.pay_handle.replace(/^@/, ''))}&amount=${amt.toFixed(2)}&note=Rocapulco%20ride">${ic('check', 'sm')}Pay ${esc(card.pay_handle)} on Venmo (verified)</a>`
    : `<button class="btn alt" id="paylink" data-copy="${esc(card.pay_handle)}">${ic('check', 'sm')}Zelle ${esc(card.pay_handle)} (verified) · tap to copy</button>`) : payLink0(m, amt);
const payLink0 = (m, amt) => m === 'venmo' ? `<a class="btn alt" target="_blank" rel="noopener" href="https://venmo.com/?txn=pay&amount=${amt.toFixed(2)}&note=Rocapulco%20ride">Open Venmo</a>` : m === 'zelle' ? `<a class="btn alt" target="_blank" rel="noopener" href="https://www.zellepay.com/">Open Zelle (use your bank app)</a>` : '';
const initials = (n = '') => n.replace(/\(.*?\)/g, '').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'R';
const RATE_TAGS = ['Clean car', 'Safe driving', 'On time', 'Friendly', 'Knew the route'];
const VCLASS = { sedan: { name: 'Black Sedan', seats: 4, icon: 'car', test: () => true }, suv: { name: 'Black SUV', seats: 6, icon: 'suv', test: (d) => /escalade|suburban|xt6|tahoe|yukon|navigator|suv|van|sienna|odyssey/i.test(d.car || '') } };
const ART = new URL('art/', import.meta.url).href;
const carArt = (k) => `<img src="${ART}rocapulco-car-${k === 'suv' ? '3q' : 'side'}.svg" alt="" width="72" height="36" loading="lazy">`;
const PAY_IC = { cash: 'cash', card: 'card', zelle: 'bank', venmo: 'phone' };
const POLICY = 'No surge, ever. No booking or service fees. If a driver cancels, you are never charged.';
const tabs = () => '';
const PLACES = [['home', 'Home', 'home'], ['work', 'Work', 'flag'], ['hospital', 'Hospital', 'plus'], ['court', 'Court', 'bank']];
const TERMS_V = '2026-10-22';
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
const newPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
const licRow = (k, v) => `<div class="row"><span>${k}</span><span>${v ? esc(v) : '<span class="tlc-blank" aria-label="not provided"></span>'}</span></div>`;
// TLC base license number comes from fare.js TLC_BASE (B00639).
const tlcLine = () => TLC_BASE ? `<span class="tlc">TLC Base # ${esc(TLC_BASE)}</span> · ` : '';
// Trust banner shown at every money moment (principle 12): exact locked price, paid once, to the driver.
const trustBanner = (amt, pay) => `<div class="trust" id="trust" role="note">${ic('shield')}<div><b>Pay ${money(amt)} once — locked price</b><span>Paid ${esc(PAYMENTS[pay] || 'directly')} to your driver at drop-off. Never pay twice, never pay extra in cash.</span></div></div>`;
// Tiny original route thumbnail (SVG polyline) for receipts.
function routeThumb(coords) {
  if (!coords || coords.length < 2) return '';
  const xs = coords.map(c => c[0]), ys = coords.map(c => c[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.max(x1 - x0, y1 - y0) || 1;
  const step = Math.max(1, Math.floor(coords.length / 80)), pts = coords.filter((_, i) => i % step === 0).concat([coords[coords.length - 1]]).map(c => `${(8 + (c[0] - x0) / k * 84).toFixed(1)},${(52 - (c[1] - y0) / k * 44).toFixed(1)}`);
  const [a, b] = [pts[0], pts[pts.length - 1]].map(q => q.split(','));
  return `<svg class="thumb" viewBox="0 0 100 60" aria-label="Route map"><polyline points="${pts.join(' ')}" fill="none" stroke="url(#tg)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><defs><linearGradient id="tg"><stop offset="0" stop-color="#7CF0B4"/><stop offset="1" stop-color="#06C167"/></linearGradient></defs><circle cx="${a[0]}" cy="${a[1]}" r="3.2" fill="#06C167"/><rect x="${b[0] - 3}" y="${b[1] - 3}" width="6" height="6" rx="1" fill="#fff"/></svg>`;
}
const ago = (ms) => ms < 60e3 ? Math.max(0, Math.round(ms / 1000)) + 's ago' : Math.round(ms / 60e3) + 'm ago'; // each app has a single section; riders never see driver or dispatch links

const ONB = [
  ['shield', 'Upfront fares, no surge — ever', '$3.50 + $2.50/mi + $0.40/min, $10 minimum. JFK $75, LGA $82.50 flat (Black SUV 1.5×). Same price at 3 AM or in the rain.'],
  ['pin', 'Set pickup, pick a car, go', 'Drag the gold pin to your exact door, choose Sedan or SUV and see the price before you book.'],
  ['wallet', 'Pay your driver your way', 'Cash, card, Zelle or Venmo, straight to the driver. A real dispatcher answers at ' + DISPATCH_PHONE + '.'],
];
function splash() {
  if (sessionStorage.getItem('qc_splash') || Q.get('nosplash')) return;
  sessionStorage.setItem('qc_splash', '1');
  const el = document.createElement('div'); el.id = 'splash'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="sp-crest"><svg viewBox="0 0 120 120"><defs><linearGradient id="spg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F5D77A"/><stop offset=".55" stop-color="#D4AF37"/><stop offset="1" stop-color="#8a6a1f"/></linearGradient></defs><circle cx="60" cy="60" r="54" fill="none" stroke="url(#spg)" stroke-width="2.5" class="sp-ring"/><path d="M42 84V36h20a14 14 0 0 1 0 28H42m18 0l18 20" fill="none" stroke="url(#spg)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" class="sp-r"/></svg></div><div class="sp-word">ROCAPULCO <span>SUPREME</span></div><div class="sp-line"></div>`;
  document.body.appendChild(el); setTimeout(() => el.classList.add('out'), 1300); setTimeout(() => el.remove(), 1900);
}
function onboarding() {
  if (store.get('onboarded') || document.getElementById('onb')) return;
  let i = 0; const el = document.createElement('div'); el.id = 'onb'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Welcome'); document.body.appendChild(el);
  const close = () => { store.set('onboarded', true); el.remove(); };
  const draw = () => { const [icn, t, d] = ONB[i];
    el.innerHTML = `<div class="onb-card"><button class="onb-skip" id="onbskip">Skip</button><div class="onb-ic">${ic(icn)}</div><h2>${t}</h2><p class="muted">${d}</p><div class="dots">${ONB.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div><button class="btn gold big" id="onbnext">${i < ONB.length - 1 ? 'Next' : 'Get started'}</button></div>`;
    $('#onbskip').onclick = close; $('#onbnext').onclick = () => (++i < ONB.length ? draw() : close()); };
  draw();
}
function home() {
  sheet.innerHTML = `<div class="brand"><div class="crest">R</div><h1>Rocapulco <span>Supreme</span></h1><p class="muted">Black-car luxury for Far Rockaway & all of NYC. Real human dispatch, upfront fares, <b>no surge, ever</b>.</p></div>
  <p class="promise" id="promise">${ic('shield')}<span>JFK <b>$75</b> flat · LGA <b>$82.50</b> · No surge, ever</span><button class="btn link sm" id="fares" aria-expanded="false">Fares</button></p>
  <div id="faresheet" hidden class="card"><div class="row"><span>Black Sedan</span><span>$3.50 + $2.50/mi + $0.40/min · $10 min</span></div><div class="row"><span>Black SUV</span><span>1.5× · $15 min · JFK $112.50 · LGA $123.75</span></div><div class="row"><span>Payment</span><span>Cash, card, Zelle or Venmo, to the driver</span></div><div class="row"><span>Tolls</span><span>Not included · paid at cost</span></div><div class="row"><span>Waiting</span><span>5 min free at pickup · no wait charges</span></div><div class="row"><span>Extra stops</span><span>One stop per booking · call dispatch for more</span></div><p class="fine">${POLICY}</p></div>
  <a class="btn big gold" href="#/rider" id="go-rider">${ic('car')}Book a ride</a>
  ${callBtn()}
  <p class="fine legal">Licensed NYC car service · ${tlcLine()}<a href="rates.html">Rates</a> · <a href="terms.html">Terms &amp; fare policy</a> · <a href="privacy.html">Privacy</a> · <a id="drivecta" href="driver/join/">Drive with us</a></p>`;
  $('#fares').onclick = () => { const f = $('#faresheet'); f.hidden = !f.hidden; $('#fares').setAttribute('aria-expanded', String(!f.hidden)); };
  onboarding();
}

function profileForm(role, done) {
  const p = store.get('profile_' + role);
  if (p) return done(p);
  sheet.innerHTML = `${tabs(role)}<h2>${role === 'rider' ? 'Your rider account' : 'Driver profile'}</h2>${role === 'rider' ? '<div id="racct"></div><div class="or"><span>or book as a guest with just your phone</span></div>' : ''}
  <form id="pf"><input required name="name" placeholder="Full name" autocomplete="name"><input required name="phone" type="tel" placeholder="Phone" autocomplete="tel">
  ${role === 'driver' ? '<input required name="car" placeholder="Vehicle (e.g. Toyota Camry, yellow)"><input required name="plate" placeholder="Plate / TLC medallion #">' : ''}
  <button class="btn">Continue</button></form><p class="fine">${role === 'rider' ? 'Guest details stay on this device.' : 'Vehicle details are saved on this device.'}</p>`;
  if (role === 'rider' && !SANDBOX) import('./cloud.js').then(c => c.mountRiderAccount($('#racct'), m => { if (m && $('#pf')) { const n = $('#pf').elements.name; if (n && !n.value) n.value = m.name || ''; } })).catch(() => $('#racct')?.remove());
  $('#pf').onsubmit = (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); d.id = (role === 'driver' ? 'drv-' : 'rdr-') + uid(); store.set('profile_' + role, d); done(d); };
}

// ===== RIDER =====
function rider() {
  // Price first: no form before the quote. Name + phone are asked right above "Request ride".
  ((done) => done(store.get('profile_rider') || { id: 'rdr-' + uid(), name: '', phone: '', guest: true }))((me) => {
    const drivers = new Map(), dmk = new Map();
    let pickup = null, dest = null, rt = null, fare = null, trip = null, sims = [], demo = DL.get('demo') === '1', payM = store.get('pay', 'cash'), vcls = store.get('vclass', 'sedan');
    let pinP, pinD, line, carMk, tick;
    vsub('drivers/+', (d, _t, v) => {
      if (isSim(d) ? d.owner !== me.id : !(v?.staff && STAFF.includes(v.role))) return;
      const prev = drivers.get(d.id); if (prev && !isSim(d) && prev.kid && prev.kid !== v.kid) return rejected('presence id reuse', d); if (v) d.kid = v.kid;
      drivers.set(d.id, d);
      if (trip) return;
      if (d.status === 'offline') { dmk.get(d.id)?.remove(); dmk.delete(d.id); return; }
      if (!dmk.has(d.id)) dmk.set(d.id, L.marker([d.lat, d.lng], { icon: carIcon(d) }).addTo(layer)); else animateTo(dmk.get(d.id), [d.lat, d.lng]);
    });
    cleanup.push(() => { sims.forEach(s => s.stop()); clearInterval(tick); });
    const spawnSims = () => { if (demo && !sims.length && pickup) sims = [0, 1, 2, 3].map(i => new SimDriver(pickup, me.id, i)); };
    const stopSims = () => { sims.forEach(s => { s.stop(); dmk.get(s.id)?.remove(); dmk.delete(s.id); drivers.delete(s.id); }); sims = []; };

    // scheduled rides: stored on this device; dispatch opens at T-30 min while the app is open
    every(() => {
      if (trip) return;
      const list = store.get('scheduled', []); let changed = false;
      for (const s of list) {
        const st = scheduleState({ pickupAt: s.pickupAt, now: Date.now(), matched: false, lead: LEAD_MS });
        if (st === 'dispatching' && !s.alerted) { s.alerted = true; changed = true; notify(`Scheduled ride at ${new Date(s.pickupAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}: finding your driver now`); pickup = s.pickup; dest = s.dest; rt = null; startRequest(s); break; }
        if (st === 'expired') { s.expired = true; changed = true; notify('A scheduled ride could not be matched and was removed. No charge.'); }
      }
      if (changed) store.set('scheduled', list.filter(s => !s.expired && !s.started));
    }, 5000);

    function plan() {
      trip = null; clearInterval(tick); dmk.forEach(m => m.addTo(layer));
      const sched = store.get('scheduled', []);
      const recent = store.get('history_rider', []).filter((r, i, a) => r.to && r.dlat != null && a.findIndex(x => x.to === r.to) === i).slice(0, 5);
      const pops = learn.popularPickups(pickup || QUEENS, { hour: new Date().getHours() }), bh = learn.busyHour();
      sheet.innerHTML = `${tabs('rider')}<div class="hi"><span>${me.name ? 'Hi ' + esc(me.name.split(' ')[0]) : 'Hi there'}</span><span class="hl"><a href="#" id="wal">${ic('wallet')}Wallet</a><a href="#" id="hist">${ic('history')}History</a></span></div>
      <h2 class="where">Where to?</h2>
      <div class="routebox"><div class="rte"><span class="dot a"></span><span class="ln"></span><span class="dot b"></span></div><div class="grow">
      <div class="field"><input id="pu" placeholder="Pickup — locating…" aria-label="Pickup"><button id="gps" title="Use my location" aria-label="Use my location">${ic('locate')}</button></div><ul id="pul" class="sugg"></ul>
      <div class="field"><input id="de" placeholder="Where to?" aria-label="Destination"></div><ul id="del" class="sugg"></ul></div></div>
      <div class="shortcuts" id="sc"><button class="ds-chip sc air" data-sc="jfk">${ic('plane')}JFK <b>${money(ratesFor(vcls).jfk).replace('.00', '')}</b></button><button class="ds-chip sc air" data-sc="lga">${ic('plane')}LGA <b>${money(ratesFor(vcls).laguardia)}</b></button><button class="ds-chip sc" id="terms-open" aria-expanded="false">${ic('plane')}Terminals</button>${PLACES.map(([k, n, i]) => { const pl = store.get('place_' + k); return `<button class="ds-chip sc" data-sc="${k}">${ic(i)}${pl ? n : 'Set ' + n}</button>`; }).join('')}</div>
      <div id="airp" class="card airp" hidden></div>
      ${recent.length ? `<div class="lbl">${ic('history')}Recent trips</div><div class="pop" id="recent">${recent.map((r, i) => `<button class="ds-chip" data-rc="${i}">${ic('history')}${esc(r.to.split(',')[0])}</button>`).join('')}</div>` : ''}
      <details class="popplaces" id="popd"><summary class="lbl">${ic('pin')}Popular places — landmarks, stations, hospitals</summary><div class="pop" id="lmk">${LANDMARKS.map((l, i) => `<button class="ds-chip" data-lm="${i}">${esc(l.k)}</button>`).join('')}</div>
      ${pops.length ? `<div class="lbl">${ic('spark')}Popular pickups near you</div><div class="pop" id="pps">${pops.map((d, i) => `<button class="ds-chip" data-pp="${i}">${ic('pin')}${esc(d.label)}</button>`).join('')}</div>` : ''}
      <div class="pop" id="pop">${POPULAR.map((d, i) => /^(JFK|LGA)/i.test(d.k) ? '' : `<button class="ds-chip" data-p="${i}">${esc(d.k)}</button>`).join('')}</div></details>
      <input id="note" placeholder="Note for driver (e.g. blue door, by the bodega)" maxlength="120" value="${esc(pickup?.note0 ?? pickup?.note ?? '')}">
      <div class="two eq"><input id="cross" placeholder="Cross street" maxlength="60" aria-label="Cross street" value="${esc(pickup?.cross || '')}"><input id="side" placeholder="Which side / entrance" maxlength="60" aria-label="Which side / entrance" value="${esc(pickup?.side || '')}"></div>
      <p class="fine">Drag the gold <b>A</b> pin to your exact spot. Tap the map to set the destination.</p>
      <div class="seg"><button id="wnow" class="on">${ic('clock')}Now</button><button id="wsch">Schedule</button></div><input id="when" type="datetime-local" hidden>
      <div id="vc" class="vclass"></div>
      <div class="paysel"><span class="lbl">${ic('wallet')}Pay driver with</span><div class="seg" id="pay">${Object.entries(PAYMENTS).map(([k, v]) => `<button data-m="${k}" class="${k === payM ? 'on' : ''}">${ic(PAY_IC[k])}${v}</button>`).join('')}</div></div>
      ${bh ? `<p class="fine learn" id="bh">${ic('spark')}${bh.busy ? 'Busy hour' : 'Typical hour'}: riders usually get a driver in about ${fmtMin(bh.avgWaitSec)} at this time (learned from ${bh.samples} past rides).</p>` : ''}
      <label class="tog"><input type="checkbox" id="wav" ${store.get('wav', false) ? 'checked' : ''}> ${ic('user', 'sm')} I need a wheelchair-accessible vehicle (ramp or lift)</label>
      <div id="est"></div>
      <p class="fine" id="quotenote">Enter your destination to get an accurate, binding price quote before you book. WAV rides cost the same. <a href="rates.html" target="_blank" rel="noopener">See our rates</a> · <a href="terms.html#quote" target="_blank" rel="noopener">How fares work</a></p>
      <label class="tog consent"><input type="checkbox" id="agree" ${store.get('consent')?.v === TERMS_V ? 'checked' : ''}> I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms &amp; fare policy</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a></label>
      <div class="card contact" id="contact"><div class="lbl">${ic('user', 'sm')}Your name and phone — your driver texts or calls this number</div>
        <div class="two eq"><input id="gname" name="name" placeholder="Name" autocomplete="name" maxlength="60" value="${esc(me.name)}" aria-label="Your name"><input id="gphone" name="phone" type="tel" placeholder="Mobile phone" autocomplete="tel" maxlength="20" value="${esc(me.phone)}" aria-label="Your mobile phone"></div>
        <details id="acctd"><summary class="fine">Have an account? Sign in instead</summary><div id="racct"></div></details></div>
      <button class="btn gold big" id="req" disabled>Request ride</button>
      ${sched.length ? `<h3>Upcoming</h3>${sched.map(s => `<div class="card hist sched"><div><b>${esc(s.dest.label.split(',')[0])}</b><div class="muted">${new Date(s.pickupAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })} · driver search starts 30 min before</div></div><button class="btn link sm" data-x="${s.id}">Cancel</button></div>`).join('')}` : ''}`;
      sheet.querySelectorAll('#recent [data-rc]').forEach(b => b.onclick = () => { const r = recent[+b.dataset.rc]; setDest({ lat: r.dlat, lng: r.dlng, label: r.to }, true); });
      sheet.querySelectorAll('#lmk [data-lm]').forEach(b => b.onclick = () => { const l = LANDMARKS[+b.dataset.lm]; setDest(l, true); });
      $('#terms-open').onclick = () => { const box = $('#airp'); box.hidden = !box.hidden; $('#terms-open').setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) airPicker(box); };
      sheet.querySelectorAll('#sc [data-sc]').forEach(b => b.onclick = () => { const k = b.dataset.sc;
        if (k === 'jfk' || k === 'lga') return setDest(POPULAR[k === 'jfk' ? 0 : 1], true);
        const pl = store.get('place_' + k);
        if (pl) return setDest(pl, true);
        const src = dest || pickup; if (!src) return notify('Set a pickup or destination first');
        store.set('place_' + k, { lat: src.lat, lng: src.lng, label: src.label }); notify(`${PLACES.find(p => p[0] === k)[1]} saved: ${(src.label || '').split(',')[0]}`); plan(); });
      sheet.querySelectorAll('#pps [data-pp]').forEach(b => b.onclick = () => { const d = pops[+b.dataset.pp]; setPickup(d, d.label); });
      $('#wal').onclick = (e) => { e.preventDefault(); wallet(); };
      renderClasses();
      autocomplete($('#pu'), $('#pul'), () => pickup || QUEENS, (r) => setPickup(r, r.label));
      autocomplete($('#de'), $('#del'), () => pickup || QUEENS, (r) => setDest(r));
      sheet.querySelectorAll('#pop [data-p]').forEach(b => b.onclick = () => setDest(POPULAR[+b.dataset.p]));
      sheet.querySelectorAll('#pay [data-m]').forEach(b => b.onclick = () => { payM = b.dataset.m; store.set('pay', payM); sheet.querySelectorAll('#pay button').forEach(x => x.classList.toggle('on', x === b)); });
      $('#gps').onclick = locate; $('#hist').onclick = (e) => { e.preventDefault(); history(); };
      if (demo && !$('#demoban')) { const b = document.createElement('div'); b.id = 'demoban'; b.className = 'demoban'; b.innerHTML = `<b>DEMO MODE</b> — simulated cars, no real rides or bookings. <a href="./">Exit demo</a>`; document.body.prepend(b); }
      const syncNote = () => { if (!pickup) return; pickup.note0 = $('#note').value; pickup.cross = $('#cross').value.trim(); pickup.side = $('#side').value.trim();
        pickup.note = [pickup.note0, pickup.cross && 'Cross st: ' + pickup.cross, pickup.side && 'Side/entrance: ' + pickup.side].filter(Boolean).join(' · '); };
      ['#note', '#cross', '#side'].forEach(id => $(id).oninput = syncNote);
      $('#wnow').onclick = () => { $('#wnow').classList.add('on'); $('#wsch').classList.remove('on'); $('#when').hidden = true; $('#req').textContent = 'Request ride'; };
      $('#wsch').onclick = () => { $('#wsch').classList.add('on'); $('#wnow').classList.remove('on'); const w = $('#when'); w.hidden = false; const d = new Date(Date.now() + 60 * 60e3); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); w.min = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16); w.value ||= d.toISOString().slice(0, 16); $('#req').textContent = 'Schedule ride'; };
      sheet.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { store.set('scheduled', store.get('scheduled', []).filter(s => s.id !== b.dataset.x)); plan(); });
      $('#wav').onchange = (e) => store.set('wav', e.target.checked);
      $('#agree').onchange = (e) => { store.set('consent', e.target.checked ? { v: TERMS_V, at: new Date().toISOString() } : null); syncReq(); };
      const contact = () => { me.name = $('#gname').value.trim(); me.phone = $('#gphone').value.trim(); if (me.name && me.phone.replace(/\D/g, '').length >= 10) { const { guest, ...keep } = me; store.set('profile_rider', keep); return true; } return false; };
      ['#gname', '#gphone'].forEach(id => $(id).oninput = () => { contact(); syncReq(); });
      $('#acctd').ontoggle = () => { if ($('#acctd').open && !$('#racct').childElementCount) { if (SANDBOX) { $('#racct').innerHTML = '<p class="muted">Sandbox has no accounts — book as a guest. Nothing is sent to the server.</p>'; return; } import('./cloud.js').then(c => c.mountRiderAccount($('#racct'), m => { if (m?.name && !$('#gname').value) { $('#gname').value = m.name; contact(); syncReq(); } })).catch(() => { $('#racct').textContent = 'Account sign-in is unavailable right now — book as a guest.'; }); } };
      $('#req').onclick = () => { if (!contact()) { notify('Add your name and a 10-digit mobile number so your driver can reach you'); const bad = $('#gname').value ? $('#gphone') : $('#gname'); bad.focus(); bad.setAttribute('aria-invalid', 'true'); bad.classList.remove('shake'); void bad.offsetWidth; bad.classList.add('shake'); return; } if (store.get('consent')?.v !== TERMS_V) { notify('Please agree to the Terms & Privacy policy first'); const ag = $('#agree')?.closest('label') || $('#agree'); ag?.classList.remove('shake'); void ag?.offsetWidth; ag?.classList.add('shake'); return; } $('#when').hidden ? startRequest() : schedule(); };
      // deep link (?to=JFK&car=suv) lands on a priced quote; applied once per page load
      if (!plan.dl && DL.get('to')) { plan.dl = true; const to = DL.get('to').trim(), car = (DL.get('car') || '').toLowerCase();
        if (car === 'suv' || car === 'sedan') { vcls = car; store.set('vclass', car); renderClasses(); }
        const k = to.toUpperCase(), hit = k === 'JFK' ? POPULAR[0] : k === 'LGA' ? POPULAR[1] : LANDMARKS.find(l => l.k.toLowerCase() === to.toLowerCase()) || POPULAR.find(d => d.k.toLowerCase() === to.toLowerCase());
        if (hit) setDest(hit, true); else geocode(to, pickup || QUEENS).then(r => r[0] && setDest(r[0], true)).catch(() => {}); }
      // Location only with consent: auto-locate when the browser already has permission, otherwise explain first and wait for a tap.
      if (pickup) { $('#pu').value = pickup.label || ''; } else (navigator.permissions?.query({ name: 'geolocation' }) || Promise.reject()).then(r => r.state === 'granted' ? locate() : askLoc()).catch(askLoc);
      function askLoc() { if (!$('#pu') || pickup) return; $('#pu').placeholder = 'Type your pickup address'; const n = document.createElement('div'); n.className = 'card locask'; n.id = 'locask';
        n.innerHTML = `<b>${ic('locate', 'sm')} Use your location for pickup?</b><p class="fine">Rocapulco uses your precise location only to set your pickup and show nearby cars. It is shared with your driver only during your ride. We never sell it. <a href="privacy.html">Privacy</a></p><div class="two eq"><button class="btn alt" id="locok">Use my location</button><button class="btn link" id="locnx">I'll type it</button></div>`;
        $('.routebox')?.after(n); $('#locok').onclick = () => { n.remove(); locate(); }; $('#locnx').onclick = () => n.remove(); }
      if (!dest && !plan.dl) { const d = store.get('draft'); if (d?.dest && Date.now() - d.at < 6 * 36e5) setDest(d.dest); }   // keep the draft destination across refreshes (6 h)
      if (dest) { $('#de').value = dest.label || ''; estimate(); }
    }
    let ready = false; const syncReq = () => { if ($('#req')) $('#req').disabled = !(ready && store.get('consent')?.v === TERMS_V); };  // contact is checked on tap so the price never hides behind a form
    function airPicker(box, st = { ap: 'JFK', dir: 'dep' }) {
      const A = AIRPORTS[st.ap];
      box.innerHTML = `<div class="seg" id="apseg">${Object.keys(AIRPORTS).map(k => `<button data-ap="${k}" class="${k === st.ap ? 'on' : ''}">${k}</button>`).join('')}</div>
        <div class="seg" id="dirseg"><button data-dir="dep" class="${st.dir === 'dep' ? 'on' : ''}">Departures</button><button data-dir="arr" class="${st.dir === 'arr' ? 'on' : ''}">Arrivals</button></div>
        <div class="terms">${A.terminals.map(([t, label], i) => `<button class="ds-chip" data-tm="${i}">${st.ap === 'LGA' || st.ap === 'EWR' ? 'Terminal ' : ''}${t}</button>`).join('')}</div>
        <p class="fine" id="meet">${ic('pin', 'sm')} ${esc(meetNote(st.dir))}${A.flat ? '' : ' Newark has no flat rate: standard upfront pricing applies; tolls extra.'}</p>`;
      box.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => airPicker(box, { ...st, ap: b.dataset.ap }));
      box.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => airPicker(box, { ...st, dir: b.dataset.dir }));
      box.querySelectorAll('[data-tm]').forEach(b => b.onclick = async () => { const [t, label, lat, lng] = A.terminals[+b.dataset.tm], pl = { lat, lng, label };
        if (st.dir === 'dep') await setDest(pl, true);
        else { setPickup(pl, label); $('#note').value = `Arrivals ${st.ap} ${t} — meet at the app-ride pickup`; syncNoteExt(); $('#de')?.focus(); }
        box.hidden = true; });
    }
    const syncNoteExt = () => $('#note')?.dispatchEvent(new Event('input'));
    function classEta(k) {
      if (!pickup) return null;
      const c = [...drivers.values()].filter(d => d.status === 'available' && VCLASS[k].test(d)).map(d => haversine(d, pickup)).sort((a, b) => a - b)[0];
      return c == null ? null : (c * 1.4) / 8 + 60; // straight-line x1.4 road factor at ~18 mph city speed + 1 min to roll
    }
    function renderClasses() {
      const box = $('#vc'); if (!box) return;
      box.innerHTML = Object.entries(VCLASS).map(([k, v]) => { const e = classEta(k), f = rt && dest ? estimateFare({ meters: rt.distance, seconds: rt.duration, dropoff: dest.label, vclass: k }) : null;
        const fixed = f && (f.flat || f.lines.some(l => /^Minimum/.test(l[0])));
        return `<button class="ds-option car-card" role="radio" aria-checked="${k === vcls}" data-v="${k}"><span class="car-art">${carArt(k)}</span><div class="grow"><b>${v.name}</b> <span class="muted">${ic('user', 'sm')}${v.seats}</span><div class="muted eta-l">${e != null ? '<i class="live"></i>' + fmtMin(e) + ' away' : 'Checking cars…'}</div>${f ? (fixed ? `<span class="ds-badge flat">${ic('check', 'sm')}Flat — won't change</span>` : `<span class="ds-badge up">${ic('shield', 'sm')}Upfront — locked when you book</span>`) : ''}</div><div class="vp">${f ? money(f.total) : '—'}</div></button>`; }).join('') + '<p class="fine">Black SUV is 1.5× the Sedan fare. The price you book is the price you pay — never any surge.</p>';
      box.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { vcls = b.dataset.v; store.set('vclass', vcls); if (rt && dest) estimate(); else renderClasses(); });
    }
    every(() => { if (!trip) renderClasses(); }, 4000);
    function wallet() {
      const h = store.get('history_rider', []), m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
      const month = h.filter(r => new Date(r.date) >= m0), spent = month.reduce((s, r) => s + (r.fare || 0), 0);
      sheet.innerHTML = `${tabs('rider')}<div class="hi"><a href="#" id="bk2" class="back">${ic('back')}Back</a></div><h2>Wallet</h2>
      <div class="card walletsum"><span class="fine">This month</span><div class="price">${money(spent)}</div><span class="muted">${month.length} ride${month.length === 1 ? '' : 's'} · paid directly to drivers</span></div>
      <div class="lbl">Default payment</div><div id="pm">${Object.entries(PAYMENTS).map(([k, v]) => `<button class="ds-option" role="radio" aria-checked="${k === payM}" data-m="${k}">${ic(PAY_IC[k], 'lg')}<div class="grow"><b>${v}</b><div class="muted">${PAY_NOTE[k]}</div></div>${k === payM ? ic('check') : ''}</button>`).join('')}</div>
      <p class="fine">${ic('shield', 'sm')} Rocapulco never stores cards or charges you in the app. No booking, service or cancellation fees.</p>
      <div class="lbl">Privacy</div><p class="fine"><a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a> · <a href="terms.html" target="_blank" rel="noopener">Terms</a></p><button class="btn alt danger" id="wipe">${ic('x')}Delete my data on this device</button>`;
      $('#wipe').onclick = () => { if (!confirm('Delete your profile, trips, saved places and reports from this device? This cannot be undone.')) return; Object.keys(localStorage).filter(k => k.startsWith('qc_') || k.startsWith('roca-')).forEach(k => localStorage.removeItem(k)); notify('Your data was deleted from this device.'); location.hash = '#/'; location.reload(); };
      sheet.querySelectorAll('#pm [data-m]').forEach(b => b.onclick = () => { payM = b.dataset.m; store.set('pay', payM); wallet(); });
      $('#bk2').onclick = (e) => { e.preventDefault(); plan(); };
    }
    function schedule() {
      const at = new Date($('#when').value).getTime();
      if (!(at > Date.now() + 5 * 60e3)) { $('#est').insertAdjacentHTML('beforeend', '<p class="err">Pick a time at least 5 minutes from now.</p>'); return; }
      const s = { id: 's-' + uid(), pickupAt: at, pickup: { ...pickup }, dest: { ...dest } };
      store.set('scheduled', [...store.get('scheduled', []), s]);
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      notify(`Ride scheduled for ${new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Keep Rocapulco open (or reopen it) by 30 min before — we'll alert you then.`);
      plan();
    }
    async function locate() {
      $('#pu').placeholder = 'Locating…';
      const seq = ++pickSeq; const p = await getPos();
      if (!p) { $('#pu') && ($('#pu').placeholder = 'Location blocked — type your pickup'); return; }
      const label = await reverse(p); if (seq !== pickSeq) return;   // the rider picked a pickup while GPS was resolving — keep theirs
      setPickup(p, label, true, true);
    }
    let pickSeq = 0;
    function setPickup(p, label, recenter = true, fromGps = false) {
      if (!fromGps) pickSeq++;
      pickup = { lat: p.lat, lng: p.lng, label, note: pickup?.note || '' }; if ($('#pu')) $('#pu').value = label;
      if (pinP) pinP.setLatLng(p); else { pinP = L.marker(p, { icon: pinA, draggable: true, zIndexOffset: 900 }).addTo(layer); pinP.on('dragend', async () => { const ll = pinP.getLatLng(); setPickup({ lat: ll.lat, lng: ll.lng }, await reverse({ lat: ll.lat, lng: ll.lng }), false); }); }
      if (recenter) map.setView(p, 16); if (sims.length && haversine(sims[0], p) > 3000) stopSims(); spawnSims(); estimate();
    }
    async function setDest(p, jump) { dest = { lat: p.lat, lng: p.lng, label: p.label || await reverse(p) }; store.set('draft', { dest, at: Date.now() }); if ($('#de')) $('#de').value = dest.label; pinD ? pinD.setLatLng(p) : (pinD = L.marker(p, { icon: pinB }).addTo(layer)); await estimate(); if (jump) $('#vc')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    const onTap = (e) => { if (trip) return; setDest({ lat: e.latlng.lat, lng: e.latlng.lng }); };
    const onHold = (e) => { if (trip) return; reverse(e.latlng).then(l => setPickup(e.latlng, l, false)); };
    map.on('click', onTap); map.on('contextmenu', onHold); cleanup.push(() => { map.off('click', onTap); map.off('contextmenu', onHold); });
    async function estimate() {
      if (!pickup || !dest || !$('#est')) return;
      $('#est').innerHTML = '<div class="skel" role="status" aria-label="Calculating route…"></div>';
      rt = await route(pickup, dest); fare = estimateFare({ meters: rt.distance, seconds: rt.duration, dropoff: dest.label, vclass: vcls });
      line?.remove(); line = L.polyline(rt.latlngs, { color: '#111', weight: 5 }).addTo(layer); map.fitBounds(line.getBounds(), { padding: [40, 40], paddingBottomRight: [20, 320] });
      if (!$('#est')) return;
      const n = rankDrivers([...drivers.values()], pickup).length;
      $('#est').innerHTML = `<div class="card fare"><div><b>${VCLASS[vcls].name}</b><div class="muted">${fare.miles} mi · ${fmtMin(rt.duration)} ride${rt.real ? '' : ' (approx.)'} · ${n ? n + ' car' + (n > 1 ? 's' : '') + ' nearby' : 'no cars nearby yet'}</div></div><div class="price" id="fare">${money(fare.total)}</div></div>
<p class="fine policy" id="policy">Locked price · tolls extra, paid at cost · free cancel 3 min after match · driver cancels = $0. <a href="rates.html" target="_blank" rel="noopener">Rates</a> · <a href="terms.html#fares" target="_blank" rel="noopener">Full policy</a></p><p class="nosurge" id="surge">${ic('shield')} No surge, ever — same price at 3 AM, in the rain, on New Year's Eve.</p>
      <details class="bd" id="bd"><summary>Fare breakdown — no hidden fees</summary>${fare.lines.map(l => `<div class="row"><span>${esc(l[0])}</span><span>${money(l[1])}</span></div>`).join('')}<div class="row tot"><span>Total you pay</span><b>${money(fare.total)}</b></div><p class="fine">No booking, service or cancellation fees. Tolls (if any) and tip are your choice and paid to the driver. ${fare.flat ? 'Airport flat rate is fixed.' : 'This upfront price is locked when you book — traffic or detours never change it.'}</p></details>
      <p class="fine">You'll see your driver's real ETA once a driver accepts. <b>Pay driver directly (cash, card, Zelle or Venmo)</b> — the app never charges you. If a driver cancels, you pay nothing.</p>`;
      ready = true; syncReq(); renderClasses();
    }
    // ---- dispatch: rank by road ETA (OSRM table), one offer at a time, 15 s each, auto-reassign ----
    async function startRequest(sched) {
      if (!fare || !rt) { rt = await route(pickup, dest); fare = estimateFare({ meters: rt.distance, seconds: rt.duration, dropoff: dest.label, vclass: vcls }); }
      if (sched) { sched.started = true; store.set('scheduled', store.get('scheduled', []).filter(s => s.id !== sched.id)); }
      const pin = newPin();
      trip = { pin, wav: !!$('#wav')?.checked || store.get('wav', false), vclass: vcls, pay: payM, id: 't-' + uid(), rider: { id: me.id, name: me.name, phone: me.phone }, pickup: { ...pickup, note: pickup.note || $('#note')?.value || '' }, dest, fare: fare.total, lines: fare.lines, surge: fare.surge, miles: fare.miles, minutes: fare.minutes, meters: rt.distance, ts: Date.now(), scheduledFor: sched?.pickupAt || null, excl: [], consent: store.get('consent', null), ref: !store.get('history_rider', []).length ? (JSON.parse(localStorage.getItem('qc_ref_in') || 'null')?.code || null) : null };
      trip.pinHash = await sha(trip.id + ':' + trip.pin);
      const rk = await newKeyPair(); riderKeys.set(trip.id, rk); tripPubs.set(trip.id, rk.pub); trip.riderPub = rk.pub;
      vsub('trip/' + trip.id, onTrip);
      if (SANDBOX) trip.booked = Promise.resolve(true); else if (demo) { trip.demo = true; demoTrips.add(trip.id); trip.booked = Promise.resolve(false); } else trip.booked = import('./cloud.js').then(c => c.bookRide(trip)).then(r => { trip.serverId = r.id; return true; }).catch(e => { console.warn('server booking failed — real drivers cannot verify this ride', e.message); return false; });
      await trip.booked; store.set('draft', null); bus.publish('trip/' + trip.id, { type: 'request', trip: pub(trip) }, { localOnly: !!trip.demo });
      dispatch('Finding your driver…');
    }
    // Relay messages are public: send only first name + last 4 of the phone (full details stay on the protected server booking).
    const pub = (t) => ({ ref: t.ref || null, pinHash: t.pinHash, wav: !!t.wav, riderPub: t.riderPub, consent: t.consent, vclass: t.vclass, pay: t.pay, id: t.id, rider: { id: t.rider.id, name: String(t.rider.name || '').trim().split(/\s+/)[0], phone4: String(t.rider.phone || '').replace(/\D/g, '').slice(-4) }, pickup: t.pickup, dest: t.dest, fare: t.fare, lines: t.lines, surge: t.surge, miles: t.miles, minutes: t.minutes, meters: t.meters, ts: t.ts, scheduledFor: t.scheduledFor });
    async function dispatch(title) {
      dmk.forEach(m => m.remove()); carMk?.remove(); carMk = null; clearInterval(tick);
      const radar = L.marker([pickup.lat, pickup.lng], { icon: icon('<i></i><i></i><i></i><b></b>', 'radar'), zIndexOffset: 950 }).addTo(layer); map.setView(pickup, 15);
      const msgs = ['Contacting nearby chauffeurs…', 'Checking road time to your door…', 'Matching the closest black car…']; let mi = 0;
      const rot = setInterval(() => { if (!$('#ds') || trip?.state !== 'requested') return; $('#ds').textContent = msgs[++mi % msgs.length]; }, 3000);
      const stopRadar = () => { clearInterval(rot); radar.remove(); }; cleanup.push(stopRadar);
      sheet.innerHTML = `<h2>${esc(title)}</h2><div class="radar-ui" aria-hidden="true"><i></i><i></i><i></i><b>${ic('car')}</b></div><p class="muted" id="ds">Contacting nearby chauffeurs…</p><p class="fine">No ETA is shown until a real driver accepts.${trip.wav ? ' Wheelchair-accessible cars only — dispatch can help find one faster.' : ''}</p>${callBtn(`Or call dispatch ${DISPATCH_PHONE}`)}<button class="btn alt" id="cx">Cancel (free)</button>`;
      $('#cx').onclick = () => { stopRadar(); bus.publish('trip/' + trip.id, { type: 'cancel', by: 'rider' }); import('./cloud.js').then(c => c.cancelRide(trip.id)).catch(() => {}); trip.state = 'cancelled'; plan(); };
      trip.state = 'requested'; trip.driver = null; const t0 = Date.now(), me_t = trip;
      while (trip === me_t && (trip.state === 'requested' || trip.state === 'offered')) {
        if (trip.state === 'offered') { // dispatcher one-tap assign took over this offer
          while (trip === me_t && trip.state === 'offered' && Date.now() - trip.offerAt < 18000) await wait(300);
          if (trip === me_t && trip.state === 'offered') { trip.excl.push(trip.offerTo); trip.state = 'requested'; bus.publish('trip/' + trip.id, { type: 'timeout', driver: trip.offerTo }); }
          continue;
        }
        const near = rankDrivers([...drivers.values()].filter(d => VCLASS[trip.vclass || 'sedan'].test(d) && (!trip.wav || d.wav)), pickup, { exclude: trip.excl }).slice(0, 5);
        if (!near.length) { if (Date.now() - t0 > 90000) { sheet.innerHTML = `<h2>No drivers available</h2><p class="muted">${trip.wav ? 'No wheelchair-accessible car is online near you right now.' : 'No online drivers within 9 miles right now.'} Nothing was charged. Call dispatch — a real person will find you a car.</p>${callBtn()}<button class="btn" id="bk">Back</button>`; $('#bk').onclick = plan; trip = null; return; } await wait(2000); continue; }
        const pz = ZONES.find(z => z.air && haversine(pickup, z) <= z.r), aq = pz ? queueOf(near, pz.k) : [];
        const ranked = aq.length ? aq : rankByRoad(near, await roadTimes(near, pickup)); const c = ranked[0];
        trip.state = 'offered'; trip.offerTo = c.id; if ($('#ds')) $('#ds').textContent = `Asking ${c.name}${c.roadSec != null ? ` (${fmtMin(c.roadSec)} away by road)` : ''}…`;
        const simD = sims.find(x => x.id === c.id);
        if (!simD && !(await trip.booked)) { if ($('#ds')) $('#ds').innerHTML = `We couldn't confirm your booking with our server, so drivers can't verify it. Please call dispatch at <a href="tel:${DISPATCH_TEL}">${DISPATCH_PHONE}</a>.`; trip.excl.push(c.id); await wait(2000); continue; }
        if (simD) bus.publish('offer/' + c.id, { trip: pub(trip), _sim: SIM_SECRET }, { localOnly: true });
        else bus.publish('offer/' + c.id, { trip: pub(trip) });
        trip.offerAt = Date.now(); while (trip === me_t && trip.state === 'offered' && Date.now() - trip.offerAt < 18000) await wait(300);
        if (trip === me_t && trip.state === 'offered') { trip.excl.push(trip.offerTo); trip.state = 'requested'; bus.publish('trip/' + trip.id, { type: 'timeout', driver: trip.offerTo }); }
      }
    }
    function reassign(why) { if (!trip) return; trip.driverKid = null; trip.excl.push(trip.driver?.id); bus.publish('trip/' + trip.id, { type: 'reassign', driver: trip.driver?.id, why }); notify(why + ' — finding you another driver. No charge.'); dispatch('Finding you another driver…'); }
    function onTrip(m, _t, v) {
      if (!trip || trip.state === 'cancelled') return;
      if (!isSim(m)) {
        const fromDriver = ['accept', 'arrived', 'start', 'complete', 'loc', 'decline', 'paid'].includes(m.type) || (m.type === 'cancel' && m.by === 'driver') || (m.type === 'chat' && m.from === 'driver');
        if (m.type === 'assign' && !(v?.staff && DISPATCHERS.includes(v.role))) return rejected('assign', m);
        if (fromDriver && !(v?.staff && STAFF.includes(v.role))) return rejected(m.type, m);
        if (fromDriver && trip.driverKid && !['accept', 'decline'].includes(m.type) && v.kid !== trip.driverKid) return rejected('other driver', m);
        if (!fromDriver && m.type !== 'assign' && !(v?.rider && v.tid === trip.id)) return;
        if (m.type === 'accept' && trip.state === 'offered' && m.driver?.id === trip.offerTo) trip.driverKid = v.kid;
      }
      if (m.type === 'assign' && (trip.state === 'requested' || (trip.state === 'offered' && m.driver !== trip.offerTo))) { trip.state = 'offered'; trip.offerTo = m.driver; trip.offerAt = Date.now(); if ($('#ds')) $('#ds').textContent = `Dispatch assigned ${m.name || 'a driver'} — waiting for them to accept…`; }
      if (m.type === 'decline' && trip.state === 'offered' && m.driver === trip.offerTo) { trip.excl.push(m.driver); trip.state = 'requested'; }
      if (m.type === 'accept' && trip.state === 'offered' && m.driver.id === trip.offerTo) {
        layer.eachLayer?.(l => { if (l.o?.icon?.className?.includes('radar')) l.remove(); });
        trip.state = 'accepted'; trip.driver = m.driver; trip.matchedAt = Date.now(); trip.lastLoc = Date.now(); trip.promised = null; trip.eta = null;
        carMk = L.marker([m.driver.lat, m.driver.lng], { icon: carIcon(m.driver), zIndexOffset: 1000 }).addTo(layer);
        if (trip.scheduledFor) notify(`${m.driver.name} confirmed for your scheduled ride.`);
        sheet.innerHTML = `<h2 id="st">Driver is on the way</h2><div class="card drv"><div class="ds-avatar">${esc(initials(m.driver.name))}</div><div class="grow"><b>${esc(m.driver.name)}</b> <span class="rt">${ic('star')}${esc(Number(m.driver.rating ?? 5).toFixed(1))}</span><div class="muted">${esc(m.driver.car)}</div><span class="plate">${esc(m.driver.plate)}</span></div><div class="etabox"><div class="eta" id="eta">…</div><span class="fine">away</span></div></div>
        ${m.driver.sim ? '<p class="demo">DEMO: this is a simulated driver</p>' : ''}
        <div class="pinbox" id="pinbox">${ic('shield')}<div>Your ride PIN <b id="pin">${trip.pin}</b><span>Tell it to your driver before you get in. The trip can't start without it.</span></div></div>
        <div id="dcard" class="dcard"></div>
        <div id="trustw">${trustBanner(trip.fare, trip.pay)}</div>
        <p class="muted" id="tripline">Pickup: ${esc(trip.pickup.label)}${trip.pickup.note ? ' · “' + esc(trip.pickup.note) + '”' : ''} · to <b id="tdest">${esc(dest.label.split(',')[0])}</b></p>
        <button class="btn gold big" id="ropt" aria-expanded="false" aria-controls="rmenu">${ic('menu')}Ride options</button>
        <div class="rmenu" id="rmenu" hidden>
          <button class="ra" id="rshare">${ic('share')}<span>Share trip<small>Send live details to someone you trust</small></span></button>
          ${m.driver.phone ? `<a class="ra" href="tel:${esc(m.driver.phone)}">${ic('phone')}<span>Call driver<small>${esc(m.driver.name)}</small></span></a>` : ''}
          <button class="ra" id="chatb">Message</button><div id="chat"></div>
          <button class="ra" id="redit">${ic('edit')}<span>Edit drop-off<small>New upfront price shown before you confirm</small></span></button><div id="editbox"></div>
          <button class="ra" id="r911">${ic('alert')}<span>Safety · call 911<small>Asks before dialing · never calls on its own</small></span></button><div id="sos" hidden class="card warn"><b>Call 911 now?</b><p class="fine">Tell them: Rocapulco car, plate <b>${esc(m.driver.plate)}</b>, ${esc(m.driver.car)}. You can also text 911 in NYC.</p><div class="two eq"><a class="btn danger" href="tel:911">Yes, call 911</a><button class="btn alt" id="sosno">Cancel</button></div><p class="fine">Not an emergency? Report to NYC TLC via <a href="https://portal.311.nyc.gov/" target="_blank" rel="noopener">NYC 311</a> (call 311; say "TLC complaint", base B00639) or call dispatch.</p></div>
          <a class="ra" href="tel:${DISPATCH_TEL}">${ic('dispatch')}<span>Call dispatch<small>${DISPATCH_PHONE} · a real person</small></span></a>
          <p class="fine" id="cxs"></p><button class="ra danger" id="cx">${ic('x')}<span>Cancel ride<small id="cxfee">Free — no fees, ever</small></span></button>
        </div><button class="btn danger" id="ns" hidden>Driver never showed — report & cancel</button>`;
        $('#ropt').onclick = () => { const mn = $('#rmenu'); mn.hidden = !mn.hidden; $('#ropt').setAttribute('aria-expanded', String(!mn.hidden)); };
        $('#r911').onclick = () => { $('#sos').hidden = false; }; $('#sosno').onclick = () => { $('#sos').hidden = true; };
        $('#rshare').onclick = async () => { let live = ''; try { live = await (await import('./cloud.js')).shareLink(trip.id); } catch {} const t = `I'm riding with Rocapulco Supreme (TLC Base ${TLC_BASE}): ${trip.driver.name}, ${trip.driver.car}, plate ${trip.driver.plate}. To ${dest.label}.${live ? ' Live status: ' + live : ' Booking ' + trip.id + '.'}`; try { if (navigator.share) await navigator.share({ title: 'My Rocapulco ride', text: t }); else { await navigator.clipboard.writeText(t); notify('Trip details copied — paste to share'); } } catch {} };
        $('#redit').onclick = () => { const box = $('#editbox'); if (box.innerHTML) { box.innerHTML = ''; return; }
          box.innerHTML = `<div class="field"><input id="ede" placeholder="New drop-off" aria-label="New drop-off"></div><ul id="edl" class="sugg"></ul><div id="edq"></div>`;
          autocomplete($('#ede'), $('#edl'), () => pickup, async (r) => { const nr = await route(pickup, r), nf = estimateFare({ meters: nr.distance, seconds: nr.duration, dropoff: r.label, vclass: trip.vclass });
            $('#edq').innerHTML = `<div class="card fare"><div><b>${esc(r.label.split(',')[0])}</b><div class="muted">New upfront price</div></div><div class="price">${money(nf.total)}</div></div><button class="btn gold" id="edok">Confirm new drop-off</button>`;
            $('#edok').onclick = () => { dest = { lat: r.lat, lng: r.lng, label: r.label }; Object.assign(trip, { dest, fare: nf.total, lines: nf.lines, miles: nf.miles, minutes: nf.minutes, meters: nr.distance }); pinD?.setLatLng(dest);
              import('./cloud.js').then(c => c.requote(trip.id, { dropoff_address: r.label, dropoff_lat: r.lat, dropoff_lng: r.lng, est_miles: nf.miles, est_minutes: nf.minutes, flat_rate: nf.flat === 'jfk' ? 'JFK' : nf.flat === 'laguardia' ? 'LGA' : null, quote: nf.total })).catch(e => console.warn('requote', e.message));
              bus.publish('trip/' + trip.id, { type: 'edit', dest, fare: nf.total, lines: nf.lines, miles: nf.miles, minutes: nf.minutes, meters: nr.distance });
              $('#tdest').textContent = r.label.split(',')[0]; $('#trustw').innerHTML = trustBanner(trip.fare, trip.pay); box.innerHTML = ''; notify('Drop-off updated · new locked price ' + money(nf.total)); }; }); $('#ede').focus(); };
        chatBox($('#chat'), $('#chatb'), trip.id, 'rider');
        if (trip.driverKid) import('./cloud.js').then(c => c.driverCard(trip.driverKid)).then(cd => { trip.card = cd; if (!cd || !$('#dcard')) return;
          $('#dcard').innerHTML = `${cd.photo ? `<div class="pickid"><img class="dphoto lg" alt="Photo of your driver ${esc(cd.name)}" src="${esc(cd.photo)}"><div><b>${esc(cd.name)}</b><div>${esc(cd.car || trip.driver.car || '')}</div><span class="plate">${esc(cd.plate || trip.driver.plate)}</span><div class="fine">Match the face, car and plate before you get in.</div></div></div>` : ''}${cd.tlc_verified ? `<div class="vbadge">✓ TLC license &amp; FHV plate active in NYC TLC records</div>` : '<div class="fine">TLC record check not on file</div>'}<div class="fine">${cd.approved ? ic('check', 'sm') + ' Documents checked by Rocapulco dispatch' : 'Driver documents pending dispatch review'}${cd.wav ? ' · Wheelchair accessible' : ''}</div>${licRow('TLC driver license #', cd.tlc_driver_license)}${licRow('TLC vehicle license #', cd.tlc_vehicle_license)}${TLC_BASE ? licRow('TLC Base #', TLC_BASE) : ''}${cd.pay_handle ? licRow(PAYMENTS[cd.pay_kind] + ' (verified)', cd.pay_handle) : ''}`; }).catch(() => {});
        $('#cx').onclick = () => { const s = cancelStatus({ matchedAt: trip.matchedAt, now: Date.now(), promisedEtaSec: trip.promised, currentEtaSec: trip.eta }); bus.publish('trip/' + trip.id, { type: 'cancel', by: 'rider', late: !s.free }); import('./cloud.js').then(c => c.cancelRide(trip.id)).catch(() => {}); trip.state = 'cancelled'; carMk?.remove(); plan(); };
        $('#ns').onclick = noShow;
        tick = setInterval(() => {
          if (!trip || !$('#cxs')) return;
          const now = Date.now(), s = cancelStatus({ matchedAt: trip.matchedAt, now, promisedEtaSec: trip.promised, currentEtaSec: trip.eta });
          if (trip.state === 'accepted' || trip.state === 'arrived') $('#cxs').innerHTML = s.free ? (s.late ? 'Driver is running late — cancelling is free.' : `Free cancellation for <b id="cxt">${Math.floor(s.leftMs / 60000)}:${String(Math.floor(s.leftMs / 1000) % 60).padStart(2, '0')}</b>`) : 'Free-cancel window ended. (There are never cancellation fees — the app takes no payments — but late cancels are noted for drivers.)';
          if ($('#cxfee')) $('#cxfee').textContent = s.free ? 'Free — no fees, ever' : 'No fee — late cancels are noted for drivers';
          if (trip.state === 'accepted' && trip.promised != null && noShowAllowed({ matchedAt: trip.matchedAt, now, promisedEtaSec: trip.promised * NOSHOW_SCALE, arrived: false, graceSec: NOSHOW_GRACE })) $('#ns').hidden = false;
          if (trip.state === 'accepted' && now - trip.lastLoc > 60000) reassign('Lost contact with your driver');
        }, 1000);
      }
      if (!trip.driver || (m.driver && (m.driver.id || m.driver) !== trip.driver.id && m.type !== 'loc' && m.type !== 'chat')) return;
      if (m.type === 'loc' && carMk) {
        trip.lastLoc = Date.now(); animateTo(carMk, [m.lat, m.lng]);
        if (trip.state === 'accepted') { trip.eta = smooth(trip.eta, m.eta); if (trip.promised == null) trip.promised = m.eta; if ($('#eta')) $('#eta').textContent = fmtMin(trip.eta); }
        if (trip.state === 'in_progress' && $('#eta')) $('#eta').textContent = fmtMin(m.eta);
        map.panTo([m.lat, m.lng], { animate: true });
      }
      if (m.type === 'arrived') { const at = Date.now(); navigator.vibrate?.(20); requestAnimationFrame(() => $('#st')?.classList.add('sweep')); const wt = setInterval(() => { if (!trip || trip.state !== 'arrived' || !$('#st')) return clearInterval(wt); const sec = Math.floor((Date.now() - at) / 1000), left = Math.max(0, RIDER_WAIT_S - sec);
          $('#st').textContent = left ? `Your driver is here — free wait ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left` : 'Your driver is here — please head out now'; }, 1000); cleanup.push(() => clearInterval(wt)); trip.state = 'arrived'; $('#st').textContent = 'Your driver has arrived'; if ($('#eta')) $('#eta').textContent = 'Here'; $('#ns') && ($('#ns').hidden = true); navigator.vibrate?.(300); notify('Your driver has arrived'); }
      if (m.type === 'start') { trip.state = 'in_progress'; clearInterval(tick); $('#st').textContent = 'On the way to ' + dest.label.split(',')[0]; $('#cx')?.remove(); $('#ns')?.remove(); $('#cxs') && ($('#cxs').textContent = ''); }
      if (m.type === 'edit' && m.fare != null && trip.fare !== m.fare) Object.assign(trip, { fare: m.fare, lines: m.lines });
      if (m.type === 'cancel' && m.by === 'driver' && m.reason === 'rider_no_show') { const t = trip; trip = null; clearInterval(tick); carMk?.remove();
        sheet.innerHTML = `<h2 id="rns">Your driver couldn't find you</h2><p class="muted">They waited ${Math.round((m.waited || RIDER_WAIT_S) / 60)} min at ${esc(t.pickup.label?.split(',')[0] || 'the pickup')} and cancelled. <b>You are not charged.</b></p><button class="btn gold" id="again">Book again</button>${callBtn()}`; $('#again').onclick = plan; return; }
      if (m.type === 'cancel' && m.by === 'driver') reassign('Your driver cancelled — you are not charged');
      if (m.type === 'complete') { trip.state = 'completed'; clearInterval(tick); receipt(m); }
      if (m.type === 'paid' && trip.state === 'completed') trip.onPaid?.(m);
    }
    function noShow() {
      const r = { id: 'r-' + uid(), trip: trip.id, kind: 'driver_no_show', driver: trip.driver.name, plate: trip.driver.plate, at: new Date().toISOString(), rider: me.name };
      bus.publish('trip/' + trip.id, { type: 'cancel', by: 'rider', reason: 'driver_no_show' });
      bus.publish('reports/' + r.id, r); store.set('reports', [r, ...store.get('reports', [])]);
      clearInterval(tick); carMk?.remove(); const t = trip; trip = null;
      sheet.innerHTML = `<h2 id="nsdone">Sorry about that — reported</h2><div class="card"><div class="row"><span>Charge</span><b>$0.00</b></div><div class="row"><span>Driver</span><span>${esc(r.driver)} · ${esc(r.plate)}</span></div><div class="row"><span>Report #</span><span>${esc(r.id)}</span></div></div><p class="fine">No payment was ever taken, so there is nothing to refund. The report was sent to the dispatcher and saved on this device.</p><button class="btn" id="again">Find another driver now</button><button class="btn alt" id="bk">Back</button>`;
      $('#again').onclick = () => { trip = t; trip.driverKid = null; trip.excl.push(t.driver.id); bus.publish('trip/' + trip.id, { type: 'request', trip: pub(trip) }); dispatch('Finding you another driver…'); };
      $('#bk').onclick = plan;
    }
    function receipt(m) {
      const rec = { flat: trip.pickup.lat, flng: trip.pickup.lng, dlat: dest.lat, dlng: dest.lng, card: trip.card || null, id: trip.id, date: new Date().toISOString(), from: trip.pickup.label, to: dest.label, fare: m.fare, pay: trip.pay, vclass: trip.vclass || 'sedan', lines: m.lines || trip.lines, miles: +(m.meters / 1609.344).toFixed(2), minutes: Math.round((m.seconds || 0) / 60), driver: trip.driver.name, car: trip.driver.car, plate: trip.driver.plate, thumb: rt?.coords?.length ? rt.coords.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 80)) === 0 || i === a.length - 1) : null };
      try { learn.record({ pickup: trip.pickup, dest, waitSec: trip.matchedAt ? (trip.matchedAt - trip.ts) / 1000 : null, rideSec: m.seconds }); } catch {}
      const h = store.get('history_rider', []); h.unshift(rec); store.set('history_rider', h.slice(0, 100));
      const save = () => store.set('history_rider', [rec, ...store.get('history_rider', []).filter(r => r.id !== rec.id)]);
      sheet.innerHTML = `<h2 id="done">You've arrived</h2>${trustBanner(m.fare, rec.pay)}${receiptCard(rec)}<p class="paidst" id="paidst">${ic('clock', 'sm')} Waiting for your driver to mark this paid</p>${payLink(rec.pay, m.fare, rec.card)}<div class="two eq"><button class="btn alt" id="rdl">${ic('arrow', 'sm')}Download receipt</button><button class="btn alt" id="rsh">${ic('share', 'sm')}Share receipt</button></div>
      <h3>Rate your ride</h3><div class="stars">${[1, 2, 3, 4, 5].map(i => `<button data-s="${i}" aria-label="${i} star${i > 1 ? 's' : ''}">${ic('star')}</button>`).join('')}</div><div class="tags" id="tags" hidden>${RATE_TAGS.map(t => `<button class="ds-chip" aria-pressed="false">${t}</button>`).join('')}</div><div id="rateact"></div><div id="inst"></div><button class="btn gold" id="fin">Done</button><button class="btn alt" id="prob">${ic('alert')}Report a problem</button><div id="probf"></div>${callBtn()}`;
      sheet.querySelectorAll('.stars button').forEach(b => b.onclick = () => { const s = +b.dataset.s; sheet.querySelectorAll('.stars button').forEach(x => x.classList.toggle('on', +x.dataset.s <= s)); bus.publish('trip/' + rec.id, { type: 'rate', stars: s, driver: trip?.driver?.id }); rec.stars = s; save(); $('#tags').hidden = false; rateAct(s, rec); });
      const drvId = trip.driver.id;
      sheet.querySelectorAll('#tags button').forEach(b => b.onclick = () => { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); rec.tags = [...sheet.querySelectorAll('#tags [aria-pressed=true]')].map(x => x.textContent); bus.publish('trip/' + rec.id, { type: 'tags', tags: rec.tags, driver: drvId }); save(); });
      $('#prob').onclick = () => problemForm($('#probf'), rec);
      wireReceipt(rec);
      trip.onPaid = (m) => { rec.paid = { method: m.method, at: new Date().toISOString() }; save(); if ($('#paidst')) $('#paidst').innerHTML = `${ic('check', 'sm')} Driver confirmed payment received · ${esc(PAYMENTS[m.method] || m.method)}`; $('#paidst')?.classList.add('ok'); };
      installCard();
      $('#fin').onclick = () => { carMk?.remove(); line?.remove(); pinD?.remove(); pinD = line = null; dest = null; trip = null; plan(); };
    }
    function receiptText(rec) { return [`Rocapulco Supreme — receipt`, `Booking #${rec.id}`, new Date(rec.date).toLocaleString(), `From: ${rec.from}`, `To: ${rec.to}`, ...(rec.lines || []).map(l => `${l[0]}: ${money(l[1])}`), `Total (locked at booking): ${money(rec.fare)}`, `Paid with: ${PAYMENTS[rec.pay] || ''}${rec.paid ? ' — confirmed by driver' : ''}`, `Driver: ${rec.driver} · ${rec.car || ''} · plate ${rec.plate || ''}`, `TLC driver license #: ${rec.card?.tlc_driver_license || ''}`, `TLC vehicle license #: ${rec.card?.tlc_vehicle_license || ''}`, `Dispatching base #: ${TLC_BASE}`, `Vehicle affiliated base #: ${rec.card?.affiliated_base || TLC_BASE}`, `Rate schedule v${RATE_SCHEDULE.version}: no surge, no fees (rates.html)`, `Complaints: Report a problem, dispatch ${DISPATCH_PHONE}, or call 311 (NYC TLC)`, `Website: https://ace9x.github.io/rocapulco-supreme-web/`, `Dispatch: ${DISPATCH_PHONE}`].join('\n'); }
    // 4–5 stars: invite them to share (their referral link) and leave a public review; 1–3: open the private problem report
    function rateAct(s, rec) {
      const box = $('#rateact'); if (!box) return;
      if (s <= 3) { box.innerHTML = `<p class="muted" id="sorry">Sorry it wasn't great. Tell us what happened — dispatch reads every report.</p>`; if (!$('#probf').childElementCount) problemForm($('#probf'), rec); $('#probf').scrollIntoView({ block: 'center' }); return; }
      const msg = `I ride with Rocapulco Supreme in Queens — upfront prices, JFK $75 flat. Book here: ${refLink()}`;
      box.innerHTML = `<div class="card shareask" id="shareask"><b>Glad you enjoyed it!</b><p class="muted">Share Rocapulco with a friend — your code <b id="myref">${myRef()}</b> is in the link so dispatch knows you sent them.</p>
        <div class="two eq"><a class="btn alt" id="smsref" href="sms:?&body=${encodeURIComponent(msg)}">${ic('share', 'sm')}Text a friend</a><button class="btn alt" id="cpref">Copy link</button></div>
        ${GOOGLE_REVIEW_URL ? `<a class="btn alt" id="grev" href="${esc(GOOGLE_REVIEW_URL)}" target="_blank" rel="noopener">${ic('star', 'sm')}Review us on Google</a>` : ''}</div>`;
      $('#cpref').onclick = async () => { try { await navigator.clipboard.writeText(refLink()); notify('Link copied'); } catch { notify(refLink()); } };
    }
    function installCard() {
      const box = $('#inst'); if (!box || matchMedia('(display-mode: standalone)').matches || navigator.standalone || store.get('install_dismissed')) return;
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      if (!installEvt && !ios) return;
      box.innerHTML = `<div class="card instc" id="instc"><b>${ic('plus', 'sm')} Add Rocapulco to your home screen</b><p class="muted">${ios ? 'Tap the Share button, then <b>Add to Home Screen</b>. Your trips and saved places come with it.' : 'One tap next time — no app store, works offline for your saved places.'}</p>
        <div class="two eq">${ios ? '' : '<button class="btn alt" id="instb">Install app</button>'}<button class="btn link" id="instx">Not now</button></div></div>`;
      $('#instb') && ($('#instb').onclick = async () => { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => null); installEvt = null; box.innerHTML = r?.outcome === 'accepted' ? '<p class="muted">Installed ✓</p>' : ''; });
      $('#instx').onclick = () => { store.set('install_dismissed', true); box.innerHTML = ''; };
    }
    function wireReceipt(rec) {
      $('#rdl') && ($('#rdl').onclick = () => { const html = `<!doctype html><meta charset="utf-8"><title>Rocapulco receipt ${esc(rec.id)}</title><body style="font:15px/1.6 system-ui;max-width:520px;margin:24px auto;padding:0 16px"><h1 style="font-family:Georgia,serif">Rocapulco Supreme</h1><pre style="white-space:pre-wrap;font:inherit">${esc(receiptText(rec))}</pre></body>`;
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = `rocapulco-receipt-${rec.id}.html`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
      $('#rsh') && ($('#rsh').onclick = async () => { const t = receiptText(rec) + `\n\nRide with Rocapulco: ${refLink()}`; try { if (navigator.share) await navigator.share({ title: 'Rocapulco receipt', text: t }); else { await navigator.clipboard.writeText(t); notify('Receipt copied'); } } catch {} });
      const pl = $('#paylink[data-copy]'); if (pl) pl.onclick = async () => { try { await navigator.clipboard.writeText(pl.dataset.copy); notify('Copied ' + pl.dataset.copy + ' — paste it in your bank\'s Zelle'); } catch {} };
    }
    function tlcReceiptRows(rec) { return `${licRow('Dispatching base #', TLC_BASE)}${licRow('Vehicle affiliated base #', rec.card?.affiliated_base || TLC_BASE)}${licRow('TLC vehicle license #', rec.card?.tlc_vehicle_license)}${licRow('TLC driver license #', rec.card?.tlc_driver_license)}<div class="row"><span>No surge · no fees</span><span>Rate schedule v${RATE_SCHEDULE.version} · <a href="rates.html" target="_blank" rel="noopener">rates</a></span></div><div class="row"><span>Complaints</span><span>NYC TLC: call 311 · Dispatch ${DISPATCH_PHONE}</span></div><div class="row"><span>Contact</span><span>${DISPATCH_PHONE} · ace9x.github.io/rocapulco-supreme-web</span></div>`; }
    function receiptCard(rec) {
      return `<div class="card rcpt" id="rcpt"><div class="rc-top">${routeThumb(rec.thumb)}<div class="grow"><div class="fine">Booking #${esc(rec.id)}</div><div class="rc-tot" id="rfare">${money(rec.fare)}</div><div class="muted">${esc(VCLASS[rec.vclass || 'sedan'].name)} · ${rec.miles ?? '–'} mi${rec.minutes ? ' · ' + rec.minutes + ' min' : ''}</div></div></div>
      <div class="rc-drv"><div class="ds-avatar">${esc(initials(rec.driver))}</div><div class="grow"><b>${esc(rec.driver)}</b><div class="muted">${esc(rec.car || '')}</div></div><span class="plate">${esc(rec.plate || '')}</span></div>
      <div class="rc-lines">${(rec.lines || []).map(l => `<div class="row"><span>${esc(l[0])}</span><span>${money(l[1])}</span></div>`).join('')}<div class="row tot"><span>Total · locked at booking</span><b>${money(rec.fare)}</b></div><div class="row"><span>Paid with</span><b id="rpay">${PAYMENTS[rec.pay] || '—'}</b></div></div>
      <div class="rc-route"><div class="row"><span>From</span><span class="ell">${esc(rec.from || '')}</span></div><div class="row"><span>To</span><span class="ell">${esc(rec.to || '')}</span></div><div class="row"><span>Car service</span><span>Rocapulco Supreme · ${tlcLine()}</span></div>${tlcReceiptRows(rec)}${rec.paid ? `<div class="row"><span>Payment</span><span>${ic('check', 'sm')} Confirmed by driver</span></div>` : ''}<div class="row"><span>When</span><span>${new Date(rec.date).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div></div></div>`;
    }
    function problemForm(box, rec) {
      if (box.innerHTML) { box.innerHTML = ''; return; }
      const KINDS = { charged_more: 'Driver asked for more than the screen showed', paid_twice: 'I was asked to pay twice', route: 'Took a long or wrong route', safety: 'Safety concern', lost_item: 'Left something in the car', other: 'Something else' };
      box.innerHTML = `<form class="card probf" id="pf2"><div class="fine">Booking #${esc(rec.id)} · ${esc(rec.driver)} · ${esc(rec.plate || '')} · ${money(rec.fare)}</div>${Object.entries(KINDS).map(([k, v], i) => `<label class="tog"><input type="radio" name="k" value="${k}" ${i ? '' : 'checked'}> ${v}</label>`).join('')}<textarea id="ptx" maxlength="500" placeholder="What happened? (optional)"></textarea><button class="btn gold" id="psend">Send to dispatch</button></form>`;
      $('#pf2').onsubmit = async (e) => { e.preventDefault(); const k = new FormData(e.target).get('k');
        const r = { id: 'r-' + uid(), trip: rec.id, kind: 'trip_problem', reason: k, text: $('#ptx').value.trim().slice(0, 500), driver: rec.driver, plate: rec.plate, fare: rec.fare, at: new Date().toISOString(), rider: me.name };
        box.innerHTML = '<p class="muted">Sending…</p>';
        let ticket = null; try { ticket = await (await import('./cloud.js')).fileComplaint(rec.id, k, r.text, rec.driver, rec.plate); r.ticket = ticket; } catch (er) { console.warn('complaint not saved on server', er.message); }
        bus.publish('reports/' + r.id, r); store.set('reports', [r, ...store.get('reports', [])]);
        box.innerHTML = `<p class="nosurge" id="probok">${ic('check')} Sent to dispatch · ${ticket ? 'ticket <b id="ticket">' + esc(ticket) + '</b>' : 'report #' + esc(r.id) + ' (saved on this device; call dispatch if urgent)'}. A real person follows up${me.phone ? ' at ' + esc(me.phone) : ''}.</p>`; };
    }
    function tripDetail(rec) {
      sheet.innerHTML = `<div class="hi"><a href="#" id="bk3" class="back">${ic('back')}Your trips</a></div><h2>Receipt</h2>${receiptCard(rec)}<div class="two eq"><button class="btn alt" id="rdl">${ic('arrow', 'sm')}Download receipt</button><button class="btn alt" id="rsh">${ic('share', 'sm')}Share receipt</button></div><button class="btn alt" id="prob">${ic('alert')}Report a problem</button><div id="probf"></div>${callBtn()}`;
      $('#bk3').onclick = (e) => { e.preventDefault(); history(); }; wireReceipt(rec); $('#prob').onclick = () => problemForm($('#probf'), rec);
    }
    function history() {
      const h = store.get('history_rider', []);
      sheet.innerHTML = `${tabs('rider')}<h2>Your trips</h2>${h.length ? h.map((r, i) => `<div class="card hist trip" role="button" tabindex="0" data-h="${i}"><div class="rte"><span class="dot a"></span><span class="ln"></span><span class="dot b"></span></div><div class="grow"><div class="ell">${esc((r.from || '').split(',')[0])}</div><div class="ell"><b>${esc(r.to.split(',')[0])}</b></div><div class="muted">${new Date(r.date).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${esc(r.driver)}${r.stars ? ` · ${r.stars}${ic('star', 'sm')}` : ''}</div></div><div class="amt"><b>${money(r.fare)}</b><span class="fine">${esc(PAYMENTS[r.pay] || '')}</span></div></div>${r.dlat != null ? `<div class="two eq rbk"><button class="btn alt sm" data-rb="${i}">${ic('history', 'sm')}Rebook</button>${r.flat != null ? `<button class="btn alt sm" data-rv="${i}">${ic('arrow', 'sm')}Reverse trip</button>` : ''}</div>` : ''}`).join('') : `<div class="empty">${ic('history')}<p class="muted">No trips yet. Your rides will show here.</p></div>`}<button class="btn" id="bk">Back</button>`;
      $('#bk').onclick = plan;
      sheet.querySelectorAll('[data-h]').forEach(el => el.onclick = () => tripDetail(h[+el.dataset.h]));
      // Rebook = same pickup + destination; Reverse = the way back. Fare is re-quoted live, never copied.
      const again = (r, back) => { const A = { lat: r.flat, lng: r.flng, label: r.from }, B = { lat: r.dlat, lng: r.dlng, label: r.to };
        const [p, d] = back ? [B, A] : [A, B]; rt = null; fare = null; if (p.lat != null) pickup = { ...p }; plan(); if (p.lat != null) setPickup(p, p.label, false); setDest(d, true); };
      sheet.querySelectorAll('[data-rb]').forEach(b => b.onclick = (e) => { e.stopPropagation(); again(h[+b.dataset.rb], false); });
      sheet.querySelectorAll('[data-rv]').forEach(b => b.onclick = (e) => { e.stopPropagation(); again(h[+b.dataset.rv], true); });
    }
    plan();
  });
}

// ===== DRIVER =====
function driver() {
  profileForm('driver', (me) => {
    let online = false, status = 'offline', loc = null, simulate = store.get('simgps', false), trip = null, rt = null, phase = null, simM = 0, lastStep = null, offer = null, rerouting = false;
    let meMk, line, watchId, gpsMode = null, lastPub = null, home = store.get('home', null), homeMode = store.get('homeMode', false);
    let docs = null; const cloudP = import('./cloud.js'); (SANDBOX ? Promise.resolve(null) : cloudP.then(c => c.myDocs())).then(d => { docs = d; if ($('#docs')) idle();
      const bad = DOCS.map(([k, n]) => [n, docState(d?.[k])]).filter(([, st]) => st[0] !== 'ok');
      const key = 'docnag_' + new Date().toDateString(); if (d && bad.length && !store.get(key)) { store.set(key, true); notify('Document reminder: ' + bad.map(([n, st]) => n + ' — ' + st[1].toLowerCase()).join('; ')); } }).catch(() => {});
    const peers = new Map(); let zone = null, zoneAt = 0; const info = () => { const z = status === 'available' ? zoneOf(loc) : null; if (z !== zone) { zone = z; zoneAt = Date.now(); } return infoX(); };
    const infoX = () => ({ zone, zoneAt, wav: !!docs?.wav, id: me.id, name: me.name, car: me.car, plate: me.plate, phone: me.phone, status, lat: loc?.lat, lng: loc?.lng, rating: avgRating(), ts: Date.now() });
    const drvRef = () => 'D' + (String(me.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-7) || me.id.slice(-5).toUpperCase());
    const avgRating = () => { const r = store.get('ratings', []); return r.length ? +(r.reduce((a, b) => a + b, 0) / r.length).toFixed(2) : 5.0; };
    // Off shift = no tracking: offline sends one "offline" message with no coordinates, and the GPS watch is stopped.
    const stopGPS = () => { if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; } gpsMode = null; };
    const presence = (force) => { if (!online && !trip) { if (force && lastPub?.status !== 'offline') { lastPub = { status: 'offline', ts: Date.now() }; bus.publish('drivers/' + me.id, { id: me.id, name: me.name, status: 'offline', ts: Date.now() }); } return; }
      if (!loc) return;
      // battery/data friendly: publish only when moved >25 m, status changed, or every 15 s
      if (!force && lastPub && lastPub.status === status && haversine(lastPub, loc) < 25 && Date.now() - lastPub.ts < 15000) return;
      lastPub = { lat: loc.lat, lng: loc.lng, status, ts: Date.now() }; bus.publish('drivers/' + me.id, info()); };
    every(() => presence(), 5000);
    vsub('drivers/+', (d, _t, v) => { if (d.id === me.id || !(v?.staff && STAFF.includes(v.role))) return; peers.set(d.id, d); });
    vsub('offer/' + me.id, async (m, _t, v) => {
      const t0 = m?.trip; if (!t0?.id) return;
      const viaDispatch = v?.staff && DISPATCHERS.includes(v.role), viaRider = v?.rider && v.tid === t0.id;
      if (!viaDispatch && !viaRider) return rejected('offer unsigned', m);
      if (!(await bookingOk(t0))) return rejected('offer without matching server booking', m);
      if (t0.wav && !docs?.wav) return bus.publish('trip/' + t0.id, { type: 'decline', driver: me.id, why: 'not_wav' });
      tripPubs.set(t0.id, t0.riderPub);
      if (status !== 'available' || offer) return bus.publish('trip/' + m.trip.id, { type: 'decline', driver: me.id, why: 'busy' });
      if (homeMode && home && !homeFilterOk({ driver: loc, dest: m.trip.dest, home })) { bus.publish('trip/' + m.trip.id, { type: 'decline', driver: me.id, why: 'heading_home' }); skipped++; $('#hskip') && ($('#hskip').textContent = skipped + ' skipped (not toward home)'); return; }
      showOffer(m.trip); });
    let skipped = 0;
    const setLoc = (p) => {
      loc = p; meMk ? animateTo(meMk, [p.lat, p.lng], 800) : (meMk = L.marker(p, { icon: carIcon(), zIndexOffset: 1000 }).addTo(layer));
      if (trip && rt) onMove();
    };
    // Battery-friendly GPS: low-power (network/wifi, 30 s cache) while waiting; high-accuracy only during a trip.
    async function startGPS() {
      const want = trip ? 'high' : 'low';
      if (watchId != null && gpsMode === want) return;
      if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
      gpsMode = want;
      if (!simulate && navigator.geolocation) watchId = navigator.geolocation.watchPosition(p => { if (p.coords.accuracy > 100 && loc) return; setLoc({ lat: p.coords.latitude, lng: p.coords.longitude }); }, () => {}, want === 'high' ? { enableHighAccuracy: true, maximumAge: 2000 } : { enableHighAccuracy: false, maximumAge: 30000 });
      if (!loc) { const p = await getPos(); setLoc(p || QUEENS); map.setView(loc, 15); }
    }
    cleanup.push(() => { if (watchId != null) navigator.geolocation.clearWatch(watchId); if (online) { online = false; status = 'offline'; presence(true); } stopGPS(); });
    every(() => { if (simulate && trip && rt && (phase === 'pickup' || phase === 'trip')) { simM = Math.min(rt.distance, simM + 15 * SPEED); setLoc(pointAlong(rt.coords, rt.cum, simM)); } }, 1000);

    function idle() {
      const e = earnings();
      sheet.innerHTML = `${tabs('driver')}<div class="hi">${esc(me.name)} · ${esc(me.car)} · ${esc(me.plate)}</div>
      <button class="btn big ${online ? 'alt' : ''}" id="tg">${online ? 'Go offline' : 'Go online'}</button><div id="gate"></div>
      ${(() => { const ph = passengerHours(store.get('history_driver', [])); return `<div class="card hrs ${ph.blocked ? 'blocked' : ph.warn ? 'warn' : ''}" id="hrs"><div class="row"><span>Passenger hours · last 24 h</span><b>${ph.dayH.toFixed(1)} / 10</b></div><div class="bar"><i style="width:${Math.min(100, ph.dayH * 10)}%"></i></div><div class="row"><span>This week (Mon–Sun)</span><b>${ph.weekH.toFixed(1)} / 60</b></div>${ph.why ? `<p class="fine">${esc(ph.why)}</p>` : ph.warn ? '<p class="fine">Close to the TLC limit — plan your last ride.</p>' : ''}</div>`; })()}
      <div class="card dq" id="dq" ${online ? '' : 'hidden'}></div>
      ${store.get('first_shift_done') ? '' : `<details class="card fshift" id="fshift" open><summary><b>${ic('check', 'sm')} First shift checklist</b></summary><ol><li>Go online when you're ready; a ride offer rings with the pickup, drop-off and your 70% take.</li><li>Accept, then tap <b>Navigate</b> to open Google Maps or Waze.</li><li>At pickup ask the rider for their <b>4-digit PIN</b> before you start.</li><li>Fare is locked upfront — collect exactly what the app shows, then tap <b>Mark as paid</b>.</li><li>Problem or emergency: call 911 first, then dispatch ${DISPATCH_PHONE}.</li></ol><button class="btn alt sm" id="fsdone">Got it</button></details>`}
      ${docsCard()}
      <p id="dst" class="muted">${online ? '<i class="live"></i>Online — waiting for ride requests near you' : '<i class="off"></i>Offline'}</p>
      <div class="grid"><div class="card stat"><span>Your take today (70%)</span><b id="etoday">${money(split(e.today).driver)}</b></div><div class="card stat"><span>Trips today</span><b>${e.n}</b></div><div class="card stat"><span>Your take this week</span><b id="eweek">${money(split(e.week).driver)}</b></div><div class="card stat"><span>Rating</span><b>${ic('star', 'sm')} ${avgRating()}</b></div></div>
      <div class="card split" id="esplit"><div class="row"><span>Fares collected today</span><span>${money(e.today)}</span></div><div class="row"><span>You keep (70%)</span><b>${money(split(e.today).driver)}</b></div><div class="row"><span>Rocapulco (30%)</span><span>${money(split(e.today).company)}</span></div></div>
      <div class="card"><label class="tog"><input type="checkbox" id="hm" ${homeMode ? 'checked' : ''}> <b>Heading home</b> — only rides that end closer to home. No daily limit.</label>
      <div class="muted">${home ? 'Home set' : 'No home set'} · <a href="#" id="sethome">Set home to my current spot</a> · <span id="hskip"></span></div></div>
      ${(() => { const ps = learn.popularPickups(loc || QUEENS, { hour: new Date().getHours(), radiusKm: 6 }); return ps.length ? `<div class="card"><div class="lbl">${ic('spark')}Busy pickup spots around this hour</div>${ps.map(p => `<div class="row"><span>${ic('pin', 'sm')} ${esc(p.label)}</span><span class="muted">${p.count} rides</span></div>`).join('')}<p class="fine">Learned on this device from completed trips (anonymized).</p></div>` : ''; })()}
      ${callBtn()}<p class="fine">Declining a ride never hurts you — there is no acceptance rate. GPS: ${simulate ? 'simulated' : 'power-saver while waiting, high-accuracy on trips'}.</p>
      <label class="tog"><input type="checkbox" id="sim" ${simulate ? 'checked' : ''}> Simulate GPS (moves the car along the route — for testing indoors)</label>
      <label class="tog"><input type="checkbox" id="vo" ${store.get('voice', true) ? 'checked' : ''}> Voice directions</label>
      <details class="card qrc" id="qrc"><summary><b>${ic('share', 'sm')} Seatback QR card</b> <span class="muted">riders scan to book you again</span></summary><div id="qrbox" class="qrbox"></div>
        <p class="fine">Code <b>${esc(drvRef())}</b> — rides booked from this card show “Referred · ${esc(drvRef())}” to dispatch.</p><button class="btn alt" id="qrprint">Print card</button></details>
      <a href="#" id="eh" class="btn link">Trip log</a>`;
      wireDocs();
      const drawQ = () => { const el = $('#dq'); if (!el) return; if (!online || status !== 'available') { el.hidden = true; return; } const z = zoneOf(loc);
        if (!z) { el.hidden = false; el.innerHTML = `<span class="muted">${ic('pin', 'sm')} Not in a queue zone — rides come by distance.</span>`; return; }
        const q = queueOf([...peers.values(), { id: me.id, zone, zoneAt, status, ts: Date.now() }], z), pos = q.findIndex(d => d.id === me.id) + 1;
        el.hidden = false; el.innerHTML = `<b>${esc(z)} queue</b> <span class="ds-badge flat" id="qpos">#${pos} of ${q.length}</span><div class="fine">${ZONES.find(x => x.k === z)?.air ? 'Airport pickups go to the first car in line.' : 'First in line is offered nearby rides first when cars are equally close.'}</div>`; };
      drawQ(); every(drawQ, 5000);
      $('#fsdone') && ($('#fsdone').onclick = () => { store.set('first_shift_done', true); $('#fshift').remove(); });
      $('#qrc').ontoggle = async () => { if (!$('#qrc').open || $('#qrbox').childElementCount) return; const { default: qr } = await import('./vendor/qrcode.js'); const q = qr(0, 'M'); q.addData(refLink(drvRef()) + '&nosplash=1'); q.make();
        $('#qrbox').innerHTML = q.createSvgTag({ cellSize: 5, margin: 3, scalable: true }); $('#qrbox svg').setAttribute('aria-label', 'QR code: ' + refLink(drvRef())); };
      $('#qrprint').onclick = () => { const svg = $('#qrbox').innerHTML; const w = open('', '_blank'); if (!w) return notify('Allow pop-ups to print');
        w.document.write(`<!doctype html><title>Rocapulco QR card</title><body style="font:16px system-ui;text-align:center;padding:24px"><h1 style="font-family:Georgia,serif;margin:0">Rocapulco Supreme</h1><p>Scan to book your next ride — upfront prices, JFK $75 flat</p><div style="width:260px;margin:12px auto">${svg}</div><p><b>${esc(me.name.split(' ')[0])}</b> · ${esc(me.plate)} · code ${esc(drvRef())}</p><p>Dispatch ${DISPATCH_PHONE}</p>`); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); };
      $('#tg').onclick = async () => {
        if (!online) { const ph = passengerHours(store.get('history_driver', [])); if (ph.blocked) { $('#gate').innerHTML = `<div class="card blocked" id="blocked"><b>${ic('alert')} Rest required</b><p>${esc(ph.why)}</p></div>`; return; }
          if (!store.get('loc_consent')) { $('#gate').innerHTML = `<div class="card" id="locc"><b>${ic('pin', 'sm')} Share your location while online?</b><p class="muted">While you're online, dispatch and nearby riders who book see your car's position so we can send you rides. It stops the moment you go offline.</p><div class="two eq"><button class="btn gold" id="locyes">Share and go online</button><button class="btn alt" id="locno">Not now</button></div></div>`;
            $('#locyes').onclick = () => { store.set('loc_consent', { at: new Date().toISOString() }); $('#gate').innerHTML = ''; $('#tg').click(); }; $('#locno').onclick = () => { $('#gate').innerHTML = ''; }; return; }
          $('#tg').disabled = true; let rd = null; try { rd = SANDBOX ? { ok: true, problems: [] } : await (await cloudP).driverReady(); } catch (e) { rd = { ok: false, problems: ['could not check documents: ' + e.message] }; } $('#tg') && ($('#tg').disabled = false);
          if (!rd.ok) { $('#gate').innerHTML = `<div class="card blocked" id="blocked"><b>${ic('alert')} You can't go online yet</b><ul>${rd.problems.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="fine">Update your documents below. Dispatch reviews every change.</p></div>`; return; } }
        online = !online; status = online ? 'available' : 'offline'; if (online) await startGPS(); else stopGPS(); presence(true); idle(); };
      $('#sim').onchange = (e) => { simulate = e.target.checked; store.set('simgps', simulate); if (simulate && watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; } else if (!simulate) startGPS(); };
      $('#vo').onchange = (e) => store.set('voice', e.target.checked);
      $('#hm').onchange = (e) => { if (e.target.checked && !home) { e.target.checked = false; notify('Set your home first'); return; } homeMode = e.target.checked; store.set('homeMode', homeMode); };
      $('#sethome').onclick = (e) => { e.preventDefault(); if (!loc) return notify('Waiting for GPS…'); home = { lat: loc.lat, lng: loc.lng }; store.set('home', home); notify('Home saved on this device (never shared).'); idle(); };
      $('#eh').onclick = (e) => { e.preventDefault(); const h = store.get('history_driver', []); sheet.innerHTML = `${tabs('driver')}<h2>Trip log</h2>${h.map(r => `<div class="card hist"><div><b>${esc(r.to.split(',')[0])}</b><div class="muted">${new Date(r.date).toLocaleString()} · ${esc(r.rider)}</div></div><b>${money(r.fare)}</b></div>`).join('') || '<p class="muted">No trips yet.</p>'}<button class="btn" id="bk">Back</button>`; $('#bk').onclick = idle; };
      if (online || trip) startGPS(); else stopGPS();
    }
    const DOCS = [['dmv_exp', 'DMV driver license'], ['tlc_exp', 'TLC driver license'], ['reg_exp', 'Vehicle registration'], ['ins_exp', 'Insurance']];
    const docState = (d) => { if (!d) return ['missing', 'Missing']; const days = Math.floor((new Date(d + 'T23:59:59') - Date.now()) / 864e5); return days < 0 ? ['expired', 'Expired'] : days <= 30 ? ['soon', `Expires in ${days} day${days === 1 ? '' : 's'}`] : ['ok', 'Valid to ' + new Date(d + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })]; };
    const SICON = { missing: 'x', expired: 'x', soon: 'alert', ok: 'check' };
    function docsCard() {
      const d = docs || {}, rs = { pending: 'Waiting for dispatch review', approved: 'Approved by dispatch', needs_doc: 'Dispatch needs a document', declined: 'Declined' }[d.review_status] || 'Not submitted';
      return `<details class="card docs" id="docs" ${DOCS.some(([k]) => docState(d[k])[0] !== 'ok') ? 'open' : ''}><summary><b>Documents &amp; licenses</b> <span class="ds-badge ${d.review_status === 'approved' ? 'flat' : 'up'}">${esc(rs)}</span></summary>
        ${d.review_note ? `<p class="fine">Dispatch: ${esc(d.review_note)}</p>` : ''}
        <div class="chips">${DOCS.map(([k, n]) => { const [st, lab] = docState(d[k]); return `<span class="dchip ${st}" data-doc="${k}">${ic(SICON[st], 'sm')}${n}: ${esc(lab)}</span>`; }).join('')}</div>
        <form id="docf" class="docf"><label>TLC driver license #<input name="tlc_driver_license" value="${esc(d.tlc_driver_license || '')}" inputmode="numeric" maxlength="20"></label>
        <label>TLC vehicle (FHV) license #<input name="tlc_vehicle_license" value="${esc(d.tlc_vehicle_license || '')}" maxlength="20"></label><label>Plate<input name="plate" value="${esc(d.plate || me.plate || '')}" maxlength="12"></label>
        ${DOCS.map(([k, n]) => `<label>${n} expires<input type="date" name="${k}" value="${esc(d[k] || '')}"></label>`).join('')}
        <label class="tog"><input type="checkbox" name="wav" ${d.wav ? 'checked' : ''}> Wheelchair-accessible vehicle (ramp or lift)</label>
        <label>Payment handle for riders<span class="two eq"><select name="pay_kind"><option value="">None</option><option value="zelle" ${d.pay_kind === 'zelle' ? 'selected' : ''}>Zelle</option><option value="venmo" ${d.pay_kind === 'venmo' ? 'selected' : ''}>Venmo</option></select><input name="pay_handle" value="${esc(d.pay_handle || '')}" placeholder="@handle, email or phone" maxlength="60"></span></label>
        <p class="fine">${d.pay_handle ? (d.handle_verified ? ic('check', 'sm') + ' Handle verified by dispatch — riders see it on your card.' : 'Handle not verified yet — riders won\'t see it until dispatch checks it.') : 'Riders only see a handle after dispatch verifies it.'}</p>
        <button class="btn" id="docsave">Save documents</button><span id="docmsg" class="fine"></span></form>
        <div class="card" id="vfy"><b>Verification</b><p class="fine">Riders see your photo, car and plate at pickup. Your TLC numbers are checked against NYC TLC public records (NYC Open Data). Rocapulco stores only the photo, never face scans.</p>
        <div class="tlcl">${d.photo ? `<img class="dphoto" alt="Your photo" src="${esc(d.photo)}">` : '<span class="dchip bad">no photo yet</span>'}<label class="btn sm alt">Take / choose photo<input type="file" id="phin" accept="image/*" capture="user" hidden></label></div>
        <label>Car (year make model color)<input id="carin" value="${esc(d.car || me.car || '')}" maxlength="40" placeholder="2022 Toyota Camry, black"></label><button class="btn sm" id="carsave">Save car</button>
        <div id="tlcres">${tlcLineD(d.tlc_check)}</div><button class="btn sm gold" id="tlcgo">Check my TLC records</button><span id="vmsg" class="fine"></span></div></details>`;
    }
    function tlcLineD(t) { return t ? `<span class="dchip ${t.driver_active ? 'ok' : 'x'}">TLC driver ${t.driver_active ? 'active' : 'not found active'}</span> <span class="dchip ${t.vehicle_active ? 'ok' : 'x'}">FHV vehicle ${t.vehicle_active ? 'active' : t.plate_match === false ? 'plate mismatch' : 'not found active'}</span>` : '<span class="dchip missing">TLC records not checked</span>'; }
    function wireVerify() { const pin = $('#phin'); if (!pin) return; const vm = (t) => { $('#vmsg').textContent = t; };
      pin.onchange = async () => { const f = pin.files[0]; if (!f) return; vm('Saving photo…'); try { const c = await cloudP; await c.saveDriverPhoto(await c.photoToJpeg(f), null); docs = await c.myDocs(); idle(); notify('Photo saved — dispatch will review it'); } catch (e) { vm('Could not save photo: ' + e.message); } };
      $('#carsave').onclick = async () => { try { const c = await cloudP; await c.saveDriverPhoto(null, $('#carin').value); docs = await c.myDocs(); vm('Car saved'); } catch (e) { vm(e.message); } };
      $('#tlcgo').onclick = async () => { vm('Checking NYC TLC records…'); try { const c = await cloudP; await c.tlcVerify(); docs = await c.myDocs(); idle(); } catch (e) { vm('TLC check: ' + e.message); } };
      if (!SANDBOX) (async () => { try { const xs = await (await cloudP).expiringDocs(30); if (xs.length && $('#vfy')) $('#vfy').insertAdjacentHTML('afterbegin', `<p class="err">${xs.map(x => `${esc(x.doc)} ${x.days_left < 0 ? 'expired' : 'expires in ' + x.days_left + ' days'}`).join(' · ')} — renew and update it here.</p>`); } catch {} })(); }
    function wireDocs() { const f = $('#docf'); wireVerify(); if (!f) return; f.onsubmit = async (e) => { e.preventDefault(); const p = Object.fromEntries(new FormData(f)); p.wav = !!f.elements.wav.checked;
      $('#docmsg').textContent = 'Saving…'; try { docs = await (await cloudP).saveDocs(p); presence(true); idle(); notify('Documents saved — dispatch will review'); } catch (er) { $('#docmsg').textContent = 'Could not save: ' + er.message; } }; }
    function earnings() {
      const h = store.get('history_driver', []), d0 = new Date().setHours(0, 0, 0, 0), w0 = d0 - 6 * 864e5;
      const t = h.filter(r => +new Date(r.date) >= d0);
      return { today: t.reduce((a, r) => a + r.fare, 0), n: t.length, week: h.filter(r => +new Date(r.date) >= w0).reduce((a, r) => a + r.fare, 0) };
    }
    function showOffer(t) {
      offer = t; navigator.vibrate?.([200, 100, 200]); speak('New ride request');
      const d = haversine(loc, t.pickup) * 1.3; let left = 15;
      const econ = (pm) => offerEconomics({ fare: t.fare, tripMeters: t.meters || t.miles * 1609.344, pickupMeters: pm });
      const e0 = econ(d);
      sheet.innerHTML = `<h2>New ride request</h2><div class="card offer"><div class="fare"><div class="price" id="ofare">${money(t.fare)}</div><div class="permi" id="opm">$${e0.perTripMile.toFixed(2)}/mi</div></div><div class="muted" id="otake">You keep <b>${money(e0.driverTake)}</b> (70%) · rider pays ${PAYMENTS[t.pay || 'cash']}</div>
      <div class="muted" id="oeco">${t.miles} mi trip · ${t.minutes} min · pickup ~${e0.pickupMiles} mi · $${e0.perTotalMile.toFixed(2)}/mi incl. pickup</div>
      <p><span class="dot a"></span> <b>Pickup:</b> ${esc(t.pickup.label)}${t.pickup.note ? `<br><i>“${esc(t.pickup.note)}”</i>` : ''}</p><p><span class="dot b"></span> <b>Drop-off:</b> ${esc(t.dest.label)}</p>
      <p class="muted">${t.vclass === 'suv' ? '<span class="ds-badge">SUV requested</span> ' : ''}Rider: ${esc(t.rider.name)}${t.scheduledFor ? ` · scheduled ${new Date(t.scheduledFor).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</p>
      ${homeMode && home ? `<p class="muted">${homeFilterOk({ driver: loc, dest: t.dest, home }) ? ic('home') + ' Ends closer to home' : ''}</p>` : ''}</div>
      <p class="fine">Upfront fare, no surge — what you see is what the rider pays. Declining is free, no penalty.</p>
      <div class="two"><button class="btn alt" id="dec">Decline</button><button class="btn" id="acc">Accept (<span id="cd">15</span>)</button></div>`;
      const pp = L.marker(t.pickup, { icon: pinA }).addTo(layer), pd = L.marker(t.dest, { icon: pinB }).addTo(layer); map.fitBounds([[loc.lat, loc.lng], [t.pickup.lat, t.pickup.lng], [t.dest.lat, t.dest.lng]], { padding: [60, 60] });
      route(loc, t.pickup).then(r => { if (offer !== t || !$('#oeco')) return; const e = econ(r.distance); $('#oeco').textContent = `${t.miles} mi trip · ${t.minutes} min · pickup ${e.pickupMiles} mi (${fmtMin(r.duration)}) · $${e.perTotalMile.toFixed(2)}/mi incl. pickup`; });
      const h = setInterval(() => { left--; if ($('#cd')) $('#cd').textContent = left; if (left <= 0) decline(); }, 1000);
      const decline = () => { clearInterval(h); pp.remove(); pd.remove(); offer = null; bus.publish('trip/' + t.id, { type: 'decline', driver: me.id }); idle(); };
      $('#dec').onclick = decline;
      $('#acc').onclick = async () => { clearInterval(h); pp.remove(); pd.remove(); offer = null; trip = t; status = 'busy'; startGPS();
        vsub('trip/' + t.id, (m, _t, v) => { if (!(v?.rider && v.tid === t.id && !v.selfCert) && !(v?.staff && DISPATCHERS.includes(v.role))) return; if (trip && m.type === 'cancel' && m.by === 'rider') { speak('Rider cancelled'); endTrip(); sheet.innerHTML = '<h2>Rider cancelled the trip</h2><button class="btn" id="bk">OK</button>'; $('#bk').onclick = idle; } if (m.type === 'edit' && trip) { Object.assign(trip, { dest: m.dest, fare: m.fare, lines: m.lines, miles: m.miles, minutes: m.minutes }); speak('Rider changed the drop-off'); notify('Drop-off changed to ' + m.dest.label.split(',')[0] + ' · new fare ' + money(m.fare)); if (phase === 'trip') navTo('trip'); } if (m.type === 'rate' && m.driver === me.id) { const r = store.get('ratings', []); r.push(m.stars); store.set('ratings', r.slice(-200)); } if (m.type === 'timeout' && m.driver === me.id && trip && phase === null) endTrip(); if (m.type === 'reassign' && m.driver === me.id && trip) { endTrip(); sheet.innerHTML = '<h2>Trip was reassigned</h2><p class="muted">The rider lost contact with you and was matched with another driver.</p><button class="btn" id="bk">OK</button>'; $('#bk').onclick = idle; } });
        bus.publish('trip/' + t.id, { type: 'accept', driver: info() }); cloudP.then(c => c.rideEvent(t.id, 'accept', { fare: t.fare, base: TLC_BASE })).catch(e => console.warn('ride record', e.message)); presence(true); await navTo('pickup'); };
    }
    async function navTo(p) {
      phase = p; const target = p === 'pickup' ? trip.pickup : trip.dest;
      rt = await route(p === 'pickup' ? loc : trip.pickup, target); simM = 0; lastStep = null;
      line?.remove(); line = L.polyline(rt.latlngs, { color: p === 'pickup' ? '#2563eb' : '#111', weight: 6 }).addTo(layer); L.marker(target, { icon: p === 'pickup' ? pinA : pinB }).addTo(line._map ? layer : layer);
      map.fitBounds(line.getBounds(), { padding: [40, 40] });
      sheet.innerHTML = `<div class="nav"><div class="turn" id="turn">Starting navigation…</div><div class="muted" id="tdist"></div></div>
      <div class="card"><b>${p === 'pickup' ? 'Pick up ' + esc(trip.rider.name) : 'Drop off at ' + esc(trip.dest.label.split(',')[0])}</b><div class="muted">${esc(target.label)}</div>${p === 'pickup' && trip.pickup.note ? `<div class="note">“${esc(trip.pickup.note)}”</div>` : ''}<div id="rem" class="muted"></div></div>
      <div class="two eq"><span id="callr"><button class="btn alt" disabled>${ic('phone')}Call rider</button></span><button class="btn alt" id="chatb">Message</button></div><div id="chat"></div>
      <a class="btn alt" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}&travelmode=driving">Open in Google Maps</a>
      <button class="btn" id="act">${p === 'pickup' ? "I've arrived" : 'Complete trip'}</button>${p === 'pickup' ? '<button class="btn link" id="dcx">Cancel trip</button>' : ''}`;
      $('#act').onclick = p === 'pickup' ? arrived : complete;
      chatBox($('#chat'), $('#chatb'), trip.id, 'driver');
      { const tid = trip.id; const getC = (n = 0) => cloudP.then(c => c.riderContact(tid)).then(rc => { if (!rc && n < 4) return wait(1500).then(() => getC(n + 1)); if (rc?.rider_phone && $('#callr') && trip?.id === tid) $('#callr').innerHTML = `<a class="btn alt" id="callrider" href="tel:${esc(rc.rider_phone)}">${ic('phone')}Call rider</a>`; else if ($('#callr')) $('#callr').innerHTML = '<span class="fine">Rider phone unavailable — use Message or dispatch</span>'; }).catch(() => {}); getC(); }
      if ($('#dcx')) $('#dcx').onclick = () => { bus.publish('trip/' + trip.id, { type: 'cancel', by: 'driver' }); ev('cancel_driver'); endTrip(); idle(); };
      onMove();
    }
    function onMove() {
      if (!rt || !loc || !$('#turn')) return;
      const pr = progress(rt, loc);
      if (Date.now() - (onMove.t || 0) > 1800) onMove.t = Date.now(), bus.publish('trip/' + trip.id, { type: 'loc', lat: loc.lat, lng: loc.lng, eta: pr.eta, remain: pr.remain });
      $('#turn').textContent = (pr.remain < 40 ? 'You have arrived' : pr.next.text);
      $('#tdist').textContent = pr.remain < 40 ? '' : 'in ' + fmtDist(pr.toNext);
      $('#rem').textContent = `${fmtDist(pr.remain)} · ${fmtMin(pr.eta)} remaining`;
      if (lastStep !== pr.next) { lastStep = pr.next; speak(pr.next.text); }
      map.panTo([loc.lat, loc.lng]);
      if (pr.offRoute > 80 && !rerouting && !simulate) { rerouting = true; route(loc, phase === 'pickup' ? trip.pickup : trip.dest).then(r => { rt = r; line?.setLatLngs(r.latlngs); lastStep = null; setTimeout(() => rerouting = false, 10000); }); }
    }
    const ev = (type, data) => { const id = trip?.id; if (id) cloudP.then(c => c.rideEvent(id, type, data)).catch(e => console.warn('ride record', e.message)); };
    function arrived() { phase = 'waiting'; bus.publish('trip/' + trip.id, { type: 'arrived', driver: me.id }); ev('arrived'); speak('Arrived. Waiting for rider.');
      sheet.innerHTML = `<h2>Waiting for ${esc(trip.rider.name)}</h2><p class="muted">The rider has been notified you're here.</p>${trip.wav ? `<p class="ds-badge up">${ic('user', 'sm')}Wheelchair-accessible ride — deploy ramp/lift</p>` : ''}
      <label class="pinin">Ask the rider for their 4-digit ride PIN<input id="pinin" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="••••"></label><p class="err" id="pinerr" hidden>That PIN doesn't match. Check you have the right rider.</p>
      <p class="wait" id="wait">${ic('clock', 'sm')} Waiting <b id="wt">0:00</b> · free wait ${Math.round(RIDER_WAIT_S / 60) || 1} min</p>
      <button class="btn" id="start" ${trip.pinHash ? 'disabled' : ''}>Start trip</button><button class="btn link" id="dcx" disabled>Rider no-show — available after the free wait</button>`;
      const at = Date.now(), wt = setInterval(() => { if (!$('#wt')) return clearInterval(wt); const sec = Math.floor((Date.now() - at) / 1000); $('#wt').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
        if (sec >= RIDER_WAIT_S && $('#dcx').disabled) { $('#dcx').disabled = false; $('#dcx').textContent = 'Rider no-show — cancel (no charge)'; $('#wait').classList.add('over'); } }, 1000); cleanup.push(() => clearInterval(wt));
      $('#pinin').oninput = (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); $('#start').disabled = e.target.value.length !== 4 && !!trip.pinHash; $('#pinerr').hidden = true; };
      $('#start').onclick = async () => { if (trip.pinHash && (await sha(trip.id + ':' + $('#pinin').value)) !== trip.pinHash) { $('#pinerr').hidden = false; navigator.vibrate?.(200); return; }
        trip.startedAt = Date.now(); bus.publish('trip/' + trip.id, { type: 'start', driver: me.id }); ev('start'); navTo('trip'); };
      $('#dcx').onclick = () => { if ((Date.now() - at) / 1000 < RIDER_WAIT_S) return; bus.publish('trip/' + trip.id, { type: 'cancel', by: 'driver', reason: 'rider_no_show', waited: Math.round((Date.now() - at) / 1000) }); ev('cancel_driver', { reason: 'rider_no_show', waited_s: Math.round((Date.now() - at) / 1000) }); notify('Cancelled as rider no-show. No charge to the rider.'); endTrip(); idle(); };
    }
    function complete() {
      const f = { total: trip.fare, lines: trip.lines }; // upfront fare is locked — no surprises
      bus.publish('trip/' + trip.id, { type: 'complete', driver: me.id, fare: f.total, lines: f.lines, meters: rt.distance, seconds: rt.duration }); ((tid) => cloudP.then(c => c.rideEvent(tid, 'complete', { fare: f.total }).catch(() => c.rideEvent(tid, 'complete', {}))).catch(e => console.warn('ride record', e.message)))(trip.id); // server never records more than the binding quote
      const done = { id: trip.id, pay: trip.pay || 'cash', fare: f.total };
      try { learn.record({ pickup: trip.pickup, dest: trip.dest, waitSec: null, rideSec: rt.duration }); } catch {}
      const h = store.get('history_driver', []); h.unshift({ id: trip.id, startAt: trip.startedAt || null, endAt: Date.now(), date: new Date().toISOString(), fare: f.total, to: trip.dest.label, rider: trip.rider.name }); store.set('history_driver', h.slice(0, 500));
      speak('Trip complete. Collect ' + f.total.toFixed(2) + ' dollars.');
      sheet.innerHTML = `<h2 id="tdone">Trip complete</h2><div class="card fare"><div>Collect exactly · <b>${PAYMENTS[trip.pay || 'cash']}</b>${trip.pay && trip.pay !== 'cash' ? '<div class="fine">Rider chose ' + PAYMENTS[trip.pay] + ' — do not ask for cash.</div>' : ''}</div><div class="price">${money(f.total)}</div></div><div class="card"><div class="row"><span>You keep (70%)</span><b>${money(split(f.total).driver)}</b></div><div class="row"><span>Rocapulco (30%)</span><span>${money(split(f.total).company)}</span></div></div><p class="fine">Collect payment directly (cash, your card reader, Zelle or Venmo). Tolls extra.</p><button class="btn steel big" id="mpaid">${ic('check')}Mark as paid · ${PAYMENTS[done.pay]}</button><button class="btn alt" id="bk">Back online</button>`;
      endTrip(); $('#bk').onclick = idle;
      $('#mpaid').onclick = () => { bus.publish('trip/' + done.id, { type: 'paid', driver: me.id, method: done.pay, fare: done.fare }); cloudP.then(c => c.rideEvent(done.id, 'paid', { method: done.pay })).catch(e => console.warn('ride record', e.message));
        const h2 = store.get('history_driver', []); if (h2[0]?.id === done.id) { h2[0].paid = true; store.set('history_driver', h2); } $('#mpaid').outerHTML = `<p class="nosurge" id="paidok">${ic('check')} Marked paid · ${money(done.fare)} by ${PAYMENTS[done.pay]}</p>`; };
    }
    function endTrip() { trip = null; rt = null; phase = null; line?.remove(); layer.eachLayer(l => { if (l !== meMk) l.remove(); }); status = online ? 'available' : 'offline'; presence(true); online ? startGPS() : stopGPS(); }
    idle();
  });
}

// ===== DISPATCHER =====
// Phone booking: the dispatcher books for a caller. The ride gets its own rider key (held by this dispatch device) and a server booking,
// so drivers verify it exactly like an app booking. The caller's PIN is read out by phone.
function phoneBooking(onBooked) {
  let pu = null, de = null, q = null; const recent = store.get('phone_recent', {});
  const quote = async () => { q = null; $('#phgo').disabled = true; if (!pu || !de) return; $('#phq').textContent = 'Pricing…';
    const rt = await route(pu, de), v = $('#phcls').value; q = { rt, f: estimateFare({ meters: rt.distance, seconds: rt.duration, dropoff: de.label, vclass: v }), v };
    $('#phq').innerHTML = `Quote to read to the caller: <b id="phfare">${money(q.f.total)}</b> ${VCLASS[v].name}${q.f.flat ? ' · airport flat rate' : ''} · ${q.f.miles} mi${rt.real ? '' : ' (approx.)'}`; $('#phgo').disabled = false; };
  autocomplete($('#phpu'), $('#phpul'), () => QUEENS, r => { pu = r; $('#phpu').value = r.label; quote(); });
  autocomplete($('#phde'), $('#phdel'), () => pu || QUEENS, r => { de = r; $('#phde').value = r.label; quote(); });
  $('#phcls').onchange = quote;
  $('#phphone').oninput = (e) => { const k = e.target.value.replace(/\D/g, '').slice(-10), r = recent[k]; $('#phrec').innerHTML = r ? `<span class="fine">Recent for this caller:</span>${r.map((x, i) => `<button type="button" class="ds-chip" data-rr="${i}">${esc(x.pu.label.split(',')[0])} → ${esc(x.de.label.split(',')[0])}</button>`).join('')}` : '';
    if (r && !$('#phname').value) $('#phname').value = r[0].name || '';
    $('#phrec').querySelectorAll('[data-rr]').forEach(b => b.onclick = () => { const x = r[+b.dataset.rr]; pu = x.pu; de = x.de; $('#phpu').value = pu.label; $('#phde').value = de.label; quote(); }); };
  $('#phf').onsubmit = async (e) => { e.preventDefault(); const phone = $('#phphone').value.trim(), name = $('#phname').value.trim();
    if (!q || !name || phone.replace(/\D/g, '').length < 10) { $('#phok').innerHTML = '<p class="err">Caller name, a 10-digit phone, pickup and drop-off are required.</p>'; return; }
    $('#phgo').disabled = true; const pin = newPin(), id = 't-' + uid();
    const trip = { id, phoneBooking: true, pin, vclass: q.v, pay: $('#phpay').value, rider: { id: 'phone-' + uid(), name, phone }, pickup: { ...pu, note: $('#phnote').value.trim() }, dest: de, fare: q.f.total, lines: q.f.lines, miles: q.f.miles, minutes: q.f.minutes, meters: q.rt.distance, ts: Date.now(), consent: { v: 'phone', at: new Date().toISOString() }, wav: false };
    trip.pinHash = await sha(id + ':' + pin); const rk = await newKeyPair(); riderKeys.set(id, rk); tripPubs.set(id, rk.pub); trip.riderPub = rk.pub;
    let ok = SANDBOX; if (!SANDBOX) try { await (await import('./cloud.js')).bookRide(trip); ok = true; } catch (er) { $('#phok').innerHTML = `<p class="err">Server booking failed: ${esc(er.message)}</p>`; $('#phgo').disabled = false; return; }
    const pubT = { pinHash: trip.pinHash, wav: false, riderPub: trip.riderPub, consent: trip.consent, vclass: trip.vclass, pay: trip.pay, id, phoneBooking: true, rider: { id: trip.rider.id, name: name.split(/\s+/)[0], phone4: phone.replace(/\D/g, '').slice(-4) }, pickup: trip.pickup, dest: de, fare: trip.fare, lines: trip.lines, miles: trip.miles, minutes: trip.minutes, meters: trip.meters, ts: trip.ts };
    bus.publish('trip/' + id, { type: 'request', trip: pubT }, { asRider: true }); onBooked?.(pubT);
    const k = phone.replace(/\D/g, '').slice(-10); recent[k] = [{ name, pu, de }, ...(recent[k] || []).filter(x => x.de.label !== de.label)].slice(0, 4); store.set('phone_recent', recent);
    $('#phok').innerHTML = `<div class="card ok" id="phdone">${ic('check', 'sm')} Booked ${esc(name)} · ${money(trip.fare)}. <b>Read the caller their ride PIN: <span id="phpin">${pin}</span></b> — the driver needs it to start. Offering it to the first car in line now; watch it under <b>New</b>.</div>`;
    pu = de = q = null; ['#phpu', '#phde', '#phnote'].forEach(x => $(x).value = ''); $('#phq').textContent = ''; };
}
// TLC trip records (35 RCNY 59B-19): the server builds B00639_yyyymmdd-yyyymmdd.csv monthly (2nd, 6 AM NY);
// The owner uploads it on TLC UP (or SFTP) and signs the affirmation there. Due the last day of the following month.
async function tlcReportsPanel(box) {
  if (!box) return; const c = await import('./cloud.js'), t = await import('./tlc.js');
  const draw = async (msg = '') => { let xs; try { xs = await c.tlcReports(); } catch (e) { box.innerHTML = `<p class="err">TLC reports: ${esc(e.message)}</p>`; return; }
    const today = new Date().toISOString().slice(0, 10);
    box.innerHTML = `<p class="fine">Monthly trip-record files in TLC's CSV format. Upload each on <a href="https://www.nyc.gov/site/tlc/tlc-online/fhv-trip-record-submission.page" target="_blank" rel="noopener">TLC UP</a> by the due date and sign the affirmation there (no trips = "No Vehicles Dispatched"). Submitting in the first 14 days of the month gets an early-rejection email.</p>${msg}
    ${xs.length ? xs.map(x => `<div class="row tlcf"><div class="grow"><b>${esc(x.filename)}</b><div class="fine">${x.row_count} trips${x.late_rows ? ` (incl. ${x.late_rows} late from earlier months)` : ''} · ${x.cancelled_count} cancelled (not reported) · due ${esc(x.due_date)}${x.submitted_at ? ' · ✓ submitted ' + esc(new Date(x.submitted_at).toLocaleDateString()) : x.due_date < today ? ' · <b class="err">OVERDUE</b>' : ''}${x.problems?.length ? ` · <b class="err">${x.problems.length} incomplete</b>` : ''}</div></div><button class="btn sm alt" data-dl="${x.id}" data-fn="${esc(x.filename)}">Download CSV</button>${x.submitted_at ? '' : `<button class="btn sm" data-sub="${x.id}">Mark uploaded</button>`}</div>`).join('') : '<p class="muted">No files yet. The first one is built automatically on the 2nd of next month.</p>'}
    <div class="two eq"><input type="date" id="tlcs" aria-label="Period start"><input type="date" id="tlce" aria-label="Period end"></div><button class="btn sm gold" id="tlcgen">Build file now (last month if blank)</button>`;
    box.querySelectorAll('[data-dl]').forEach(b => b.onclick = async () => { try { const csv = await c.tlcCsv(+b.dataset.dl), v = t.validateTlcCsv(csv);
      if (!v.ok) { if (!confirm(`This file has ${v.errors.length} row problem(s), e.g. row ${v.errors[0].row}: ${v.errors[0].problems.join(', ')}. TLC fines incomplete records. Download anyway?`)) return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = b.dataset.fn; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } catch (e) { notify('Download failed: ' + e.message); } });
    box.querySelectorAll('[data-sub]').forEach(b => b.onclick = async () => { const n = prompt('Uploaded on TLC UP? Add the confirmation email date or note:'); if (n == null) return; try { await c.tlcMarkSubmitted(+b.dataset.sub, n); draw(); } catch (e) { notify(e.message); } });
    $('#tlcgen').onclick = async () => { try { const f = await c.tlcGenerate($('#tlcs').value || null, $('#tlce').value || null); draw(`<p class="ok">Built ${esc(f.filename)} · ${f.row_count} trips</p>`); } catch (e) { draw(`<p class="err">${esc(e.message)}</p>`); } }; };
  draw();
}
function admin() {
  const drivers = new Map(), mk = new Map(), trips = new Map(), reports = [];
  let qtab = 'new';
  sheet.innerHTML = `${tabs('admin')}<h2>Dispatch Center</h2><div id="ownr"></div>
  <div class="qtabs" role="tablist" id="qtabs"><button role="tab" data-q="new" aria-selected="true">New <b id="qn">0</b></button><button role="tab" data-q="assigned" aria-selected="false">Assigned <b id="qa">0</b></button><button role="tab" data-q="ontrip" aria-selected="false">On trip <b id="qo">0</b></button></div>
  <div id="open" class="queue"></div>
  <details class="card phb" id="phb"><summary><b>${ic('phone', 'sm')} Phone booking</b> <span class="muted">caller on ${DISPATCH_PHONE}</span></summary><form id="phf" autocomplete="off">
    <div class="two eq"><input id="phphone" type="tel" placeholder="Caller phone" maxlength="20" required><input id="phname" placeholder="Caller name" maxlength="60" required></div><div id="phrec" class="pop"></div>
    <input id="phpu" placeholder="Pickup address" required><ul id="phpul" class="sugg"></ul><input id="phde" placeholder="Drop-off address" required><ul id="phdel" class="sugg"></ul>
    <div class="two eq"><select id="phcls"><option value="sedan">Black Sedan</option><option value="suv">Black SUV</option></select><select id="phpay">${Object.entries(PAYMENTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
    <input id="phnote" placeholder="Note for driver (optional)" maxlength="120"><div id="phq" class="fine"></div><button class="btn gold" id="phgo" disabled>Book &amp; send to queue</button><div id="phok"></div></form></details>
  <div class="lbl">${ic('flag')}Queues · JFK, LGA and zones (first in line first)</div><div id="zq" class="zq"></div>
  <div class="lbl">${ic('car')}Drivers · location freshness</div><div id="dfresh" class="dfresh"></div>
  <div class="grid three"><div class="card stat"><span>Online drivers</span><b id="nd">0</b></div><div class="card stat"><span>Active trips</span><b id="nt">0</b></div><div class="card stat"><span>Waiting riders</span><b id="nw">0</b></div></div>
  <div id="rp"></div><h3>All trips</h3><div id="tl"></div><h3>Driver review</h3><div id="rev"><p class="muted">Loading…</p></div><h3>TLC records check</h3><div id="tlco"><p class="muted">Loading…</p></div><h3>TLC Reports</h3><div id="tlcr" class="card"><p class="muted">Loading…</p></div><h3>Server bookings</h3><div id="sbk"><p class="muted">Connecting to server…</p></div>${callBtn(`Dispatch line ${DISPATCH_PHONE}`)}<p class="fine">Tap a driver to assign the ride in one tap. Demo drivers shown with a dashed outline.</p>`;
  // Phone bookings have no rider app, so this dispatch device runs the cascade: queue head for airport pickups, else closest car; 18 s per offer.
  const cascade = (tid) => { const t = trips.get(tid); if (!t || !['requested', 'reassigning', 'offered'].includes(t.state) || t.driver) return;
    const ex = t.excl || (t.excl = []), cand = avail().filter(d => !ex.includes(d.id) && d.lat != null), pz = ZONES.find(z => z.air && haversine(t.pickup, z) <= z.r);
    const q = pz ? queueOf(cand, pz.k) : [], d = q[0] || cand.sort((a, b) => haversine(a, t.pickup) - haversine(b, t.pickup))[0];
    if (!d) { t.state = 'requested'; t.assigned = null; t.note = 'No car free — retrying'; draw(); return setTimeout(() => cascade(tid), 10000); }
    ex.push(d.id); t.state = 'offered'; t.offerTo = d.id; t.note = null; assignTo(tid, d.id); t.offerAt = Date.now(); const at = t.offerAt;
    setTimeout(() => { const x = trips.get(tid); if (x && x.state === 'offered' && x.offerAt === at) { (x.declines ||= []).push(`${d.name}: no answer`); cascade(tid); } }, 18000); };
  if (SANDBOX) { if ($('#tlcr')) $('#tlcr').innerHTML = '<p class="muted">Sandbox: TLC reports never reach the server.</p>'; if ($('#tlco')) $('#tlco').innerHTML = '<p class="muted">Sandbox: TLC records check needs a real dispatcher login.</p>'; } else tlcReportsPanel($('#tlcr'));
  if (!SANDBOX && staff?.taxiRole === 'owner') import('./owner.js').then(o => o.mountOwner($('#ownr'), staff)).catch(() => {});
  if (!SANDBOX) import('./cloud.js').then(c => c.mountOverrides($('#tlco'))).catch(() => {});
  phoneBooking((pt) => { trips.set(pt.id, { id: pt.id, full: pt, phone: true, pickup: pt.pickup, pay: pt.pay, rider: pt.rider.name + ' (phone)', to: pt.dest.label.split(',')[0], fare: pt.fare, ts: pt.ts, state: 'requested' }); draw(); cascade(pt.id); });
  sheet.querySelectorAll('#qtabs [data-q]').forEach(b => b.onclick = () => { qtab = b.dataset.q; sheet.querySelectorAll('#qtabs [data-q]').forEach(x => x.setAttribute('aria-selected', String(x === b))); draw(); });
  if (SANDBOX) { $('#rev').innerHTML = '<p class="muted">Sandbox: driver review and server bookings need a real dispatcher login.</p>'; $('#sbk').innerHTML = ''; } else   import('./cloud.js').then(c => c.mountReview($('#rev')).then(f => every(() => document.contains($('#rev')) && f(), 60000))).catch(e => { if ($('#rev')) $('#rev').innerHTML = '<p class="muted">Review list unavailable.</p>'; });
  if (!SANDBOX) import('./cloud.js').then(c => c.mountDispatch($('#sbk'))).catch(e => { if ($('#sbk')) $('#sbk').innerHTML = '<p class="muted">Server offline — live relay view above still works.</p>'; });
  let earned = 0; const rmk = new Map();
  const ridePin = (t) => icon(`<b>${esc(initials(t.rider))}</b><span class="rp-f">${money(t.fare || 0).replace('.00', '')}</span>`, 'pin a ride');
  cleanup.push(() => rmk.forEach(m => m.remove()));
  function assignTo(tid, did) {
    const t = trips.get(tid), d = drivers.get(did); if (!t || !d) return;
    bus.publish('trip/' + tid, { type: 'assign', driver: d.id, name: d.name });
    bus.publish('offer/' + d.id, { trip: t.full });
    t.assigned = d.name; notify(`Assigned ${d.name} to ${t.rider}`); draw();
  }
  const avail = () => { const now = Date.now(); return [...drivers.values()].filter(d => d.status === 'available' && now - d.ts < 30000); };
  const draw = () => {
    const now = Date.now(), on = [...drivers.values()].filter(d => d.status !== 'offline' && now - d.ts < 300000); // kept 5 min, grey after 60 s
    mk.forEach((m, id) => { const d = drivers.get(id); if (!d || !m.el) return; const age = now - d.ts, stale = age > 60000;
      m.el.classList.toggle('stale', stale); let tag = m.el.querySelector('.fresh'); if (!tag) { tag = document.createElement('span'); tag.className = 'fresh'; m.el.appendChild(tag); }
      tag.textContent = (stale ? '! ' : '') + ago(age); m.setTooltipContent(`${d.name} · ${d.status} · updated ${ago(age)}`); });
    if ($('#dfresh')) $('#dfresh').innerHTML = on.length ? [...on].sort((a, b) => b.ts - a.ts).map(d => { const age = now - d.ts; return `<div class="row ${age > 60000 ? 'stale' : ''}" data-fd="${esc(d.id)}"><span>${age > 60000 ? ic('alert', 'sm') : '<i class="live"></i>'}${esc(d.name)} · ${age > 60000 ? '<b class="stalet">Stale — not assignable</b>' : esc(d.status)}</span><span class="muted">updated ${ago(age)}</span></div>`; }).join('') : '<p class="muted">No drivers online.</p>';
    $('#nd') && ($('#nd').textContent = on.length);
    mk.forEach((m, id) => { if (!on.find(d => d.id === id)) { m.remove(); mk.delete(id); } });
    const list = [...trips.values()].sort((a, b) => b.ts - a.ts).slice(0, 30);
    const open = list.filter(t => ['requested', 'offered', 'reassigning', 'scheduled, dispatching'].includes(t.state));
    open.filter(t => !t.assigned && !t.late && now - t.ts > 180000).forEach(t => { t.late = true; notify(`${t.rider} has waited over 3 minutes with no driver — assign or call them`); speak('Rider waiting over three minutes'); });
    const qNew = open.filter(t => !t.assigned), qAs = list.filter(t => t.assigned && open.includes(t) || t.state === 'driver en route' || t.state === 'driver arrived'), qOn = list.filter(t => t.state === 'in trip');
    $('#qn') && ($('#qn').textContent = qNew.length); $('#qa') && ($('#qa').textContent = qAs.length); $('#qo') && ($('#qo').textContent = qOn.length);
    rmk.forEach((m, id) => { if (!open.find(t => t.id === id)) { m.remove(); rmk.delete(id); } });
    open.forEach(t => { if (t.pickup?.lat != null && !rmk.has(t.id)) rmk.set(t.id, L.marker([t.pickup.lat, t.pickup.lng], { icon: ridePin(t), zIndexOffset: 800 }).bindTooltip(`${t.rider} → ${t.to} · waiting`).addTo(layer)); });
    const shown = { new: qNew, assigned: qAs, ontrip: qOn }[qtab];
    const etaOf = (d, p) => (haversine(d, p) * 1.4) / 8 + 60;
    $('#nt') && ($('#nt').textContent = list.filter(t => !['completed', 'cancelled', 'cancelled — driver no-show'].includes(t.state)).length);
    $('#nw') && ($('#nw').textContent = open.length);
    $('#nf') && ($('#nf').textContent = money(earned)); $('#nc') && ($('#nc').textContent = money(split(earned).company));
    const av = avail();
    if ($('#open')) {
      $('#open').innerHTML = shown.length ? shown.map(t => { const canAssign = qtab !== 'ontrip' && open.includes(t);
        return `<div class="card assign ${!t.assigned && now - t.ts > 180000 ? 'late' : ''}" data-t="${esc(t.id)}" draggable="false"><div class="qrow"><div class="grow"><b>${esc(t.rider)}</b> → ${esc(t.to)}${t.state === 'offered' && t.offerAt ? ` <span class="ds-badge flat ocd">offer ${Math.max(0, 18 - Math.round((now - t.offerAt) / 1000))}s · ${esc(t.assigned || '')}</span>` : ''}${t.note ? ` <span class="ds-badge flat">${esc(t.note)}</span>` : ''}${t.declines?.length ? `<div class="fine dcl">Passed: ${t.declines.map(esc).join(' · ')}</div>` : ''}<div class="muted">${t.ref ? `<span class="ds-badge flat" title="First ride from a referral link">Referred · ${esc(t.ref)}</span> ` : ''}${esc(t.state)}${t.assigned ? ' · assigned to ' + esc(t.assigned) : ''}${t.driver ? ' · ' + esc(t.driver) : ''} · waiting ${ago(now - t.ts).replace(' ago', '')}</div></div><div class="qfare">${money(t.fare || 0)}<span class="fine">${PAYMENTS[t.pay || 'cash']}</span></div></div>
        ${canAssign ? `<div class="drvs">${av.length ? av.map(d => ({ d, e: etaOf(d, t.pickup) })).sort((a, b) => a.e - b.e).slice(0, 3).map(({ d, e }, k) => `<button class="btn assignb" data-a="${esc(d.id)}"><span class="ell">Assign ${esc(d.name)}</span><b>${fmtMin(e)}</b>${k ? '' : '<small>nearest</small>'}</button>`).join('') : '<span class="muted">' + ic('alert', 'sm') + ' No available drivers online</span>'}</div>` : ''}</div>`; }).join('') : `<p class="muted">${{ new: 'No riders waiting.', assigned: 'Nothing assigned right now.', ontrip: 'No rides in progress.' }[qtab]}</p>`;
      $('#open').querySelectorAll('[data-a]').forEach(b => b.onclick = () => assignTo(b.closest('[data-t]').dataset.t, b.dataset.a));
      // drag-to-assign: drag a waiting ride onto a driver row, or a driver row onto a ride
      $('#open').querySelectorAll('.card.assign').forEach(c => { const tid = c.dataset.t; if (!open.includes(trips.get(tid))) return;
        c.draggable = true; c.ondragstart = (e) => { e.dataTransfer.setData('text/plain', 't:' + tid); c.classList.add('dragging'); }; c.ondragend = () => c.classList.remove('dragging');
        c.ondragover = (e) => { e.preventDefault(); c.classList.add('drop'); }; c.ondragleave = () => c.classList.remove('drop');
        c.ondrop = (e) => { e.preventDefault(); c.classList.remove('drop'); const v = e.dataTransfer.getData('text/plain'); if (v.startsWith('d:')) assignTo(tid, v.slice(2)); }; });
    }
    if ($('#dfresh')) $('#dfresh').querySelectorAll('[data-fd]').forEach(r => { const d = drivers.get(r.dataset.fd); if (!d || !av.includes(d)) return;
      r.draggable = true; r.classList.add('dragok'); r.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'd:' + d.id);
      r.ondragover = (e) => { e.preventDefault(); r.classList.add('drop'); }; r.ondragleave = () => r.classList.remove('drop');
      r.ondrop = (e) => { e.preventDefault(); r.classList.remove('drop'); const v = e.dataTransfer.getData('text/plain'); if (v.startsWith('t:')) assignTo(v.slice(2), d.id); }; });
    $('#rp') && ($('#rp').innerHTML = reports.map(r => `<div class="card hist rep"><div><b>${ic('alert')} ${r.kind === 'driver_no_show' ? 'Driver no-show' : 'Trip problem'}${r.reason ? ' · ' + esc(r.reason.replace('_', ' ')) : ''}${r.fare ? ' · ' + money(r.fare) : ''}</b><div class="muted">${esc(r.rider)} · ${esc(r.driver)} ${esc(r.plate)} · ${new Date(r.at).toLocaleTimeString()}</div></div><span class="muted">#${esc(r.id)}</span></div>`).join(''));
    if ($('#zq')) { const live = [...drivers.values()]; const zs = ZONES.map(z => [z, queueOf(live, z.k, now)]).filter(([z, q]) => q.length || z.air);
      $('#zq').innerHTML = zs.map(([z, q]) => `<div class="row" data-zone="${esc(z.k)}"><span><b>${esc(z.k)}</b>${z.air ? ' ' + ic('plane', 'sm') : ''}</span><span class="muted">${q.length ? q.map((d, i) => `${i + 1}. ${esc(d.name)}`).join(' · ') : 'no cars waiting'}</span></div>`).join(''); }
    $('#tl') && ($('#tl').innerHTML = list.map(t => `<div class="card hist"><div><b>${esc(t.rider)} → ${esc(t.to)}</b><div class="muted">${esc(t.state)}${t.driver ? ' · ' + esc(t.driver) : ''} · ${new Date(t.ts).toLocaleTimeString()}</div></div><b>${money(t.fare || 0)}</b></div>`).join(''));
  };
  vsub('drivers/+', (d, _t, v) => { if (!isSim(d) && !(v?.staff && STAFF.includes(v.role))) return rejected('presence', d);
    const prev = drivers.get(d.id); if (prev && !isSim(d) && prev.kid && prev.kid !== v.kid) return rejected('presence id reuse', d); if (v) d.kid = v.kid; drivers.set(d.id, d); if (d.status === 'offline') return draw(); if (!mk.has(d.id)) mk.set(d.id, L.marker([d.lat, d.lng], { icon: carIcon(d) }).bindTooltip(`${d.name} · ${d.status}`).addTo(layer)); else { animateTo(mk.get(d.id), [d.lat, d.lng]); mk.get(d.id).setTooltipContent(`${d.name} · ${d.status}`); } draw(); });
  vsub('reports/+', (r, _t, v) => { if (!isSim(r) && !(v?.rider && !v.selfCert && v.tid === r.trip) && !v?.staff) return rejected('report', r); reports.unshift(r); draw(); });
  vsub('trip/+', async (m, topic, v) => {
    const id = topic.split('/')[1];
    if (!isSim(m)) {
      if (m.type === 'request') { if (!(v?.rider && v.tid === id && m.trip?.id === id) || !(await bookingOk(m.trip))) return rejected('request', m); tripPubs.set(id, m.trip.riderPub); }
      else { const fromStaff = ['accept', 'arrived', 'start', 'complete', 'decline', 'assign'].includes(m.type) || (m.type === 'cancel' && m.by === 'driver');
        if (fromStaff ? !(v?.staff && STAFF.includes(v.role)) : !(v?.rider && v.tid === id && !v.selfCert)) return; }
    }
    if (m.type === 'request' && !trips.has(id)) trips.set(id, { ref: m.trip.ref || null, id, full: m.trip, pickup: m.trip.pickup, pay: m.trip.pay, rider: m.trip.rider.name, to: m.trip.dest.label.split(',')[0], fare: m.trip.fare, ts: m.trip.ts, state: m.trip.scheduledFor ? 'scheduled, dispatching' : 'requested' });
    const t = trips.get(id); if (!t) return;
    const st = { accept: 'driver en route', arrived: 'driver arrived', start: 'in trip', complete: 'completed', cancel: m.reason === 'driver_no_show' ? 'cancelled — driver no-show' : m.reason === 'rider_no_show' ? 'cancelled — rider no-show' : m.by === 'driver' ? 'reassigning' : 'cancelled', reassign: 'reassigning', request: t.state === 'reassigning' ? 'requested' : null }[m.type];
    if (m.type === 'decline') { const dn = drivers.get(m.driver)?.name || 'Driver'; (t.declines ||= []).push(`${dn}: ${{ busy: 'busy', not_wav: 'not wheelchair-accessible', heading_home: 'heading home' }[m.why] || 'declined'}`); if (t.phone && t.state === 'offered' && m.driver === t.offerTo) { cascade(id); return; } }
    if (t.phone && m.type === 'cancel' && m.by === 'driver' && m.reason !== 'rider_no_show') { t.driver = null; t.state = 'reassigning'; setTimeout(() => cascade(id), 500); }
    if (st) t.state = st; if (m.type === 'accept') { t.driver = m.driver.name; t.assigned = null; } if (m.type === 'complete') { t.fare = m.fare; earned += m.fare; } draw();
  });
  every(draw, 5000);
}

let staff = null; // set by the staff gate in the driver / dispatch apps
async function router() { reset(); let r = location.hash.replace('#/', '').split('?')[0];
  if (APP === 'rider') { if (r === 'driver' || r === 'admin') { location.replace(new URL(r === 'driver' ? 'driver/' : 'dispatch/', import.meta.url).href); return; } if (r && r !== 'rider') r = ''; if (!r && DL.get('to')) r = 'rider'; }
  else { r = APP === 'driver' ? 'driver' : 'admin';
    if (!staff && SANDBOX) { staff = { role: APP === 'driver' ? 'driver' : 'dispatcher', name: 'Sandbox', sandbox: true }; }
    if (!staff) { document.body.dataset.view = 'gate'; const c = await import('./cloud.js'); staff = await c.staffGate(sheet, { app: APP, allowed: APP === 'driver' ? ['driver', 'dispatcher', 'owner'] : ['dispatcher', 'owner'] });
      try { signer = await c.staffSigner(); } catch (e) { sheet.innerHTML = `<h2>Secure sign-in failed</h2><p class="muted">Couldn't set up this device's signing key (${esc(e.message)}). Check your connection and reload. Dispatch: ${DISPATCH_PHONE}</p><button class="btn" id="reld">Reload</button>`; $('#reld').onclick = () => location.reload(); staff = null; return; }
      reset(); } }
  document.body.dataset.view = r || 'home'; ({ rider, driver, admin }[r] || home)(); setTimeout(() => map.invalidateSize(), 50); }
// Draggable bottom sheet on phones: peek 120px / half / full, spring-ish release.
(function sheetDrag() {
  const snaps = () => [120, innerHeight * .5, innerHeight * .88]; let y0 = null, h0 = 0, moved = false;
  sheet.addEventListener('pointerdown', (e) => { if (innerWidth >= 800 || e.clientY - sheet.getBoundingClientRect().top > 28) return; y0 = e.clientY; h0 = sheet.getBoundingClientRect().height; moved = false; sheet.setPointerCapture(e.pointerId); sheet.style.transition = 'none'; });
  sheet.addEventListener('pointermove', (e) => { if (y0 == null) return; const h = Math.max(100, Math.min(innerHeight * .92, h0 + (y0 - e.clientY))); if (Math.abs(y0 - e.clientY) > 4) moved = true; sheet.style.maxHeight = sheet.style.height = h + 'px'; });
  sheet.addEventListener('pointerup', () => { if (y0 == null) return; y0 = null; const h = sheet.getBoundingClientRect().height, s = snaps().reduce((a, b) => Math.abs(b - h) < Math.abs(a - h) ? b : a);
    sheet.style.transition = 'height .4s cubic-bezier(.32,.72,0,1),max-height .4s cubic-bezier(.32,.72,0,1)'; sheet.style.maxHeight = sheet.style.height = s + 'px'; sheet.dataset.snap = s === 120 ? 'peek' : s > innerHeight * .7 ? 'full' : 'half'; if (!moved) { sheet.style.height = ''; sheet.style.maxHeight = ''; delete sheet.dataset.snap; } });
  addEventListener('hashchange', () => { sheet.style.height = ''; sheet.style.maxHeight = ''; delete sheet.dataset.snap; });
})();
if (APP === 'rider') { const h = document.querySelector('header'); if (h && !$('#lang')) { const b = document.createElement('button'); b.id = 'lang'; b.className = 'net langb'; b.textContent = lang() === 'es' ? 'EN' : 'ES'; b.setAttribute('aria-label', lang() === 'es' ? 'Switch to English' : 'Cambiar a español'); b.onclick = () => setLang(lang() === 'es' ? 'en' : 'es'); h.insertBefore(b, $('#net')); }
  initI18n([sheet, document.body]); }
if (SANDBOX) { const b = document.createElement('div'); b.id = 'sbxban'; b.className = 'demoban';
  b.innerHTML = `<b>SANDBOX</b> — test only, not connected to real rides · open <a href="${sandboxUrl('')}#/rider" target="_blank">rider</a> · <a href="${sandboxUrl('driver/')}" target="_blank">driver</a> · <a href="${sandboxUrl('dispatch/')}" target="_blank">dispatch</a> (same browser)`; document.body.prepend(b); }
addEventListener('hashchange', router); splash(); router();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register(new URL('sw.js', import.meta.url).href);
window.__qc = { bus, NS, raw: rawPublish, sim: (t, m) => bus.publish(t, { ...m, _sim: SIM_SECRET }, { localOnly: true }) };
