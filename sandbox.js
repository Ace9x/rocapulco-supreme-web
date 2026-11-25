// Shared sandbox detector for the web apps and the Supabase client.
// Sandbox is on only when all three are true, matching the original app.js gate:
//   - sandbox=1 in the query or the hash
//   - transport=local in the query (on-device BroadcastChannel only)
//   - ns starts with "sbx" in the query
// Keep this rule in one place so cloud.js cannot drift from the UI flag.
export function inSandbox(search = (typeof location !== 'undefined' ? location.search : ''), hash = (typeof location !== 'undefined' ? location.hash : '')) {
  const Q = new URLSearchParams(search);
  const DL = new URLSearchParams([...Q, ...new URLSearchParams(hash.split('?')[1] || '')]);
  const NS0 = (Q.get('ns') || 'nyc').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'nyc';
  const NS = Q.get('transport') === 'local' || NS0 === 'nyc' ? NS0 : 'nyc';
  return DL.get('sandbox') === '1' && Q.get('transport') === 'local' && /^sbx/.test(NS);
}
