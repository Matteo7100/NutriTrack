// Fuzz test di robustezza (lezione 09) sulle rotte di scrittura, con l'app avviata.
// Uso: node apps/web/tests/fuzz-input.mjs  (FUZZ_N, FUZZ_SEED, APP_URL facoltative).
// Oracolo: nessuna risposta 5xx, corpo d'errore {code, message}, server ancora vivo.
const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const N = Number(process.env.FUZZ_N || 1500);
let seed = Number(process.env.FUZZ_SEED || 20261201);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

function client() {
  let cookie = '', csrf = '';
  return async function call(path, method = 'GET', body, raw = false) {
    const headers = { 'Content-Type': 'application/json', Origin: base };
    if (cookie) headers.Cookie = cookie;
    if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
    const r = await fetch(base + '/api' + path, { method, headers, body: raw ? body : body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    if (json && json.csrfToken) csrf = json.csrfToken;
    return { status: r.status, body: json };
  };
}
const run = Date.now(), PW = 'FuzzNutriTrack-2026!';
async function account(label, role) {
  const call = client(); const email = `${label}-${run}@example.test`;
  await call('/auth/register', 'POST', { name: label, email, password: PW, role });
  const l = await call('/auth/login', 'POST', { email, password: PW });
  return { call, email, id: l.body.user.id };
}
const nutri = await account('fuzz-nutri', 'NUTRITIONIST');
const pat = await account('fuzz-paz', 'PATIENT');
await nutri.call('/patients/invitations', 'POST', { email: pat.email });
const inv = (await pat.call('/patients/invitations')).body[0];
await pat.call(`/patients/invitations/${inv.id}/accept`, 'POST');

// Generatore di valori: tipi sbagliati, stringhe estreme, date al limite, numeri speciali.
const strings = ['', ' ', 'a', 'x'.repeat(4000), 'x'.repeat(4001), 'x'.repeat(70000), '\u0000', '😀'.repeat(50), '<script>alert(1)</script>',
  "'; DROP TABLE \"Account\"; --", '2026-13-40T25:61:00Z', '2026-02-30T10:00:00+01:00', '1999-12-31T23:59:59Z', '2000-01-01T00:00:00Z',
  '2100-01-01T00:00:00Z', new Date(Date.now() - 60000).toISOString(), 'NaN', '-1', '1e309', 'null', '{}', '../../etc/passwd'];
const numbers = [0, -1, 1, 0.5, 4.99, 5, 100, 100.01, 500, 500.0001, 1e308, -1e308, Number.MAX_SAFE_INTEGER, 2 ** 53 + 1];
function value(depth = 0) {
  const k = rnd();
  if (k < 0.3) return pick(strings);
  if (k < 0.5) return pick(numbers);
  if (k < 0.58) return pick([true, false, null]);
  if (k < 0.7 && depth < 3) return Array.from({ length: Math.floor(rnd() * 4) }, () => value(depth + 1));
  if (k < 0.85 && depth < 3) return object(depth + 1);
  return undefined;
}
const keys = ['operationId', 'consumptionTime', 'actualConsumption', 'timestamp', 'type', 'value', 'unit', 'mealPlanVersionId',
  'baseVersionId', 'content', 'meals', 'name', 'options', 'foods', 'food', 'quantity', 'birthDate', 'heightCm', 'email', 'currentPassword', '__proto__', 'constructor'];
function object(depth = 0) {
  const o = {};
  for (let i = Math.floor(rnd() * 6); i > 0; i--) o[pick(keys)] = value(depth);
  return o;
}
// Mutazioni di payload validi: più vicini alle regole, quindi più interessanti.
function validDiary() { return { operationId: crypto.randomUUID(), consumptionTime: new Date(Date.now() - 3600_000).toISOString(), actualConsumption: 'Pasto' }; }
function validProgress() { return { operationId: crypto.randomUUID(), timestamp: new Date(Date.now() - 3600_000).toISOString(), type: 'WEIGHT', value: 70, unit: 'KG' }; }
function validPlan() { return { baseVersionId: null, content: { meals: [{ name: 'Colazione', options: [{ foods: [{ food: 'Avena', quantity: 80, unit: 'g' }] }] }] } }; }
function mutate(o) {
  const copy = structuredClone(o);
  const flat = (x, path = []) => typeof x === 'object' && x !== null ? Object.entries(x).flatMap(([k, v]) => [[...path, k], ...flat(v, [...path, k])]) : [];
  const paths = flat(copy); if (!paths.length) return copy;
  const p = pick(paths); let t = copy; for (const k of p.slice(0, -1)) t = t[k];
  if (rnd() < 0.2) delete t[p.at(-1)]; else t[p.at(-1)] = value();
  return copy;
}
const targets = [
  () => ['/diary', 'POST', rnd() < 0.6 ? mutate(validDiary()) : object(), pat.call],
  () => ['/progress', 'POST', rnd() < 0.6 ? mutate(validProgress()) : object(), pat.call],
  () => [`/plans/${pat.id}`, 'POST', rnd() < 0.6 ? mutate(validPlan()) : object(), nutri.call],
  () => ['/profile', 'PATCH', object(), pat.call],
  () => ['/sharing', 'PUT', rnd() < 0.5 ? { enabled: value() } : object(), pat.call],
  () => [`/diary/entries/${pick(['x', crypto.randomUUID(), '%00', '..'])}`, 'PATCH', object(), pat.call],
  () => ['/diary', 'POST', pick(['{', '[]', 'null', '"x"', '{"a":', '\u0000']), pat.call, true],
];
const stats = {}; const failures = [];
for (let i = 0; i < N; i++) {
  const [path, method, body, call, raw] = pick(targets)();
  let r;
  try { r = await call(path, method, body, raw); }
  catch (e) { failures.push({ i, path, error: String(e) }); continue; }
  stats[r.status] = (stats[r.status] || 0) + 1;
  const okShape = r.status < 400 || (r.body && typeof r.body.code === 'string' && typeof r.body.message === 'string');
  if (r.status >= 500 || !okShape) failures.push({ i, path, method, status: r.status, body: JSON.stringify(body)?.slice(0, 200), resp: r.body });
}
const live = await fetch(base + '/api/health/live').then(r => r.status);
console.log(JSON.stringify({ requests: N, statusCounts: stats, failures: failures.length, liveAfter: live, sample: failures.slice(0, 5) }, null, 1));
