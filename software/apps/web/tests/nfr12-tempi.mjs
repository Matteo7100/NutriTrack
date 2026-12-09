// NFR-12: tempi di risposta su un dataset dimostrativo (10 pazienti, 20 versioni ciascuno, 1000 pasti).
// Uso, con l'app avviata: node apps/web/tests/nfr12-tempi.mjs  (crea account nuovi con email univoche).
const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const PW = 'MisuraNfr12-2026!';
const run = Date.now();

function client() {
  let cookie = '', csrf = '';
  async function call(path, method = 'GET', body) {
    const headers = { 'Content-Type': 'application/json', Origin: base };
    if (cookie) headers.Cookie = cookie;
    if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
    const t0 = performance.now();
    const r = await fetch(base + '/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const ms = performance.now() - t0;
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    if (json && json.csrfToken) csrf = json.csrfToken;
    return { status: r.status, body: json, ms };
  }
  return { call };
}
async function account(label, role) {
  const c = client(); const email = `${label}-${run}@example.test`;
  const reg = await c.call('/auth/register', 'POST', { name: label, email, password: PW, role });
  if (reg.status !== 201) throw new Error(`register ${label} ${reg.status} ${JSON.stringify(reg.body)}`);
  const l = await c.call('/auth/login', 'POST', { email, password: PW });
  return { c, email, id: l.body.user.id };
}
const plan = (q) => ({ meals: [{ name: 'Colazione', options: [{ foods: [{ food: 'Avena', quantity: q, unit: 'g' }] }] },
  { name: 'Pranzo', options: [{ foods: [{ food: 'Riso', quantity: 70, unit: 'g' }, { food: 'Pollo', quantity: 120, unit: 'g' }] }, { foods: [{ food: 'Pasta', quantity: 80, unit: 'g' }] }] }] });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const nutri = await account('nfr12-nutri', 'NUTRITIONIST');
const patients = [];
for (let i = 0; i < 10; i++) patients.push(await account(`nfr12-paz${i}`, 'PATIENT'));
for (const p of patients) {
  await nutri.c.call('/patients/invitations', 'POST', { email: p.email });
  const inv = (await p.c.call('/patients/invitations')).body.find(x => x.nutritionistEmail === nutri.email);
  await p.c.call(`/patients/invitations/${inv.id}/accept`, 'POST');
  await p.c.call('/sharing', 'PUT', { enabled: true });
  let baseId = null;
  for (let v = 0; v < 20; v++) {
    const r = await nutri.c.call('/plans/' + p.id, 'POST', { baseVersionId: baseId, content: plan(60 + v) });
    if (r.status !== 201) throw new Error('publish ' + r.status + JSON.stringify(r.body));
    baseId = r.body.id; await sleep(2);
  }
  const now = Date.now();
  for (let e = 0; e < 100; e++) {
    const r = await p.c.call('/diary', 'POST', { operationId: crypto.randomUUID(), consumptionTime: new Date(now - (e + 1) * 3_600_000).toISOString(), actualConsumption: `Pasto ${e} di prova per NFR-12` });
    if (r.status !== 201) throw new Error('diary ' + r.status);
  }
}
console.log('dataset pronto: 10 pazienti, 200 versioni, 1000 pasti');

// 200 richieste miste, come nell'uso reale delle due dashboard.
const samples = [];
for (let i = 0; i < 200; i++) {
  const p = patients[i % 10];
  const kind = i % 5;
  let r;
  if (kind === 0) r = await p.c.call('/plans/' + p.id);
  else if (kind === 1) r = await nutri.c.call(`/plans/${p.id}/history`);
  else if (kind === 2) r = await nutri.c.call('/diary/' + p.id);
  else if (kind === 3) r = await p.c.call('/diary', 'POST', { operationId: crypto.randomUUID(), consumptionTime: new Date(Date.now() - 1000).toISOString(), actualConsumption: 'Spuntino misurato' });
  else r = await nutri.c.call('/progress/' + p.id);
  if (r.status >= 300) throw new Error(`richiesta ${i} -> ${r.status}`);
  samples.push({ kind: ['GET plan', 'GET history', 'GET diary', 'POST diary', 'GET progress'][kind], ms: r.ms });
}
const sorted = samples.map(s => s.ms).sort((a, b) => a - b);
const pct = (q) => sorted[Math.ceil(q * sorted.length) - 1];
const byKind = {};
for (const s of samples) (byKind[s.kind] ||= []).push(s.ms);
console.log(JSON.stringify({
  requests: samples.length, p50: pct(0.5).toFixed(1), p95: pct(0.95).toFixed(1), max: sorted.at(-1).toFixed(1),
  under500: samples.filter(s => s.ms < 500).length,
  perKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => { v.sort((a, b) => a - b); return [k, { p95: v[Math.ceil(0.95 * v.length) - 1].toFixed(1), max: v.at(-1).toFixed(1) }]; })),
}, null, 1));
