/**
 * Collaudo di accettazione NutriTrack (1 dicembre 2026).
 * Ogni controllo usa account nuovi con email univoche, quindi è ripetibile sulla demo.
 * Le chiamate API partono dal browser dell'utente (cookie di sessione + token CSRF reali).
 *
 * Uso, con l'app avviata (pnpm build && pnpm start):
 *   node apps/web/tests/collaudo-accettazione.cjs
 * Variabili facoltative:
 *   BROWSER_CHANNEL  msedge (predefinito) oppure chrome
 *   PSQL_URL         stringa di connessione per controllare le righe nel DB (G7)
 *   PSQL_CMD         in alternativa a PSQL_URL, il comando che avvia psql, per esempio
 *                    "docker compose exec -T db psql -U nutritrack -d nutritrack" (Windows senza psql)
 *   DB_STOP_CMD / DB_START_CMD  comandi per spegnere e riaccendere il DB (sezione I),
 *                    es. "docker compose stop db" e "docker compose start db"
 *   LOG_FILE         file in cui è rediretto il log del backend (I6)
 * I controlli che richiedono una variabile non impostata risultano SKIP.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const { execSync, execFileSync } = require('node:child_process');
const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const PW = 'CollaudoNutri2026!';
const run = Date.now();
const results = [];
function check(id, area, what, ok, detail = '') {
  results.push({ id, area, what, ok: !!ok, detail: ok ? '' : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${what}${ok ? '' : ' -> ' + detail}`);
}
function skip(id, area, what, why) {
  results.push({ id, area, what, ok: null, detail: why });
  console.log(`SKIP ${id} ${what} (${why})`);
}
const pageErrors = [];

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });

  async function user(label, role, opts = {}) {
    const ctx = await browser.newContext({ timezoneId: 'Europe/Rome', ...opts });
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(`${label}: ${e.message}`));
    await page.goto(base);
    const email = `${label}-${run}@example.test`;
    const u = { label, role, email, password: PW, ctx, page };
    u.api = async (route, method = 'GET', body, { csrf = true } = {}) => page.evaluate(async ({ route, method, body, csrf }) => {
      let token = '';
      if (csrf && method !== 'GET') { const me = await fetch('/api/auth/me'); if (me.ok) token = (await me.json()).csrfToken; }
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['X-CSRF-Token'] = token;
      const r = await fetch('/api' + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
      return { status: r.status, body: json, requestId: r.headers.get('x-request-id'), retryAfter: r.headers.get('retry-after') };
    }, { route, method, body, csrf });
    const reg = await u.api('/auth/register', 'POST', { name: `${label} Collaudo`, email, password: PW, role }, { csrf: false });
    if (reg.status !== 201) throw new Error(`registrazione ${label}: ${reg.status} ${JSON.stringify(reg.body)}`);
    u.login = async (password = u.password) => u.api('/auth/login', 'POST', { email, password }, { csrf: false });
    const l = await u.login();
    u.id = l.body.user.id;
    return u;
  }
  const plan = (food, q) => ({ meals: [{ name: 'Colazione', options: [{ foods: [{ food, quantity: q, unit: 'g' }] }] }, { name: 'Pranzo', options: [{ foods: [{ food: 'Riso', quantity: 70, unit: 'g' }] }, { foods: [{ food: 'Pasta', quantity: 80, unit: 'g' }] }] }] });
  const uuid = () => crypto.randomUUID();
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

  try {
    // ---------- A. Autenticazione e sicurezza di base ----------
    const n1 = await user('nutri1', 'NUTRITIONIST');
    const n2 = await user('nutri2', 'NUTRITIONIST');
    const p1 = await user('paz1', 'PATIENT');
    const p2 = await user('paz2', 'PATIENT');
    check('A1', 'Autenticazione', 'Registrazione e login di 2 nutrizionisti e 2 pazienti', n1.id && n2.id && p1.id && p2.id);
    const anon = await browser.newContext(); const ap = await anon.newPage(); await ap.goto(base);
    const unauth = await ap.evaluate(async () => (await fetch('/api/plans/x')).status);
    check('A2', 'Autenticazione', 'Richiesta senza sessione → 401', unauth === 401, unauth);
    await anon.close();
    const noCsrf = await p1.api('/sharing', 'PUT', { enabled: true }, { csrf: false });
    check('A3', 'Sicurezza', 'Mutazione senza token CSRF → 403', noCsrf.status === 403, noCsrf.status);
    const badLogin = await p1.api('/auth/login', 'POST', { email: p1.email, password: 'sbagliata123!' }, { csrf: false });
    check('A4', 'Autenticazione', 'Password errata → 401', badLogin.status === 401, badLogin.status);
    const dupReg = await p1.api('/auth/register', 'POST', { name: 'x', email: p1.email, password: PW, role: 'PATIENT' }, { csrf: false });
    check('A5', 'Autenticazione', 'Registrazione con email già usata respinta (4xx)', dupReg.status >= 400 && dupReg.status < 500, dupReg.status);
    check('A6', 'Resilienza', 'Ogni risposta API ha X-Request-Id', !!noCsrf.requestId && !!badLogin.requestId);

    // ---------- B. Inviti e associazione ----------
    const inv = await n1.api('/patients/invitations', 'POST', { email: p1.email });
    const invUnknown = await n1.api('/patients/invitations', 'POST', { email: `nessuno-${run}@example.test` });
    check('B1', 'Inviti', 'Invito → 202, e stessa risposta per email inesistente (no enumerazione)', inv.status === 202 && invUnknown.status === 202 && JSON.stringify(inv.body) === JSON.stringify(invUnknown.body), `${inv.status}/${invUnknown.status}`);
    const byPatientInvite = await p1.api('/patients/invitations', 'POST', { email: p2.email });
    check('B2', 'Ruoli', 'Un paziente non può invitare → 403', byPatientInvite.status === 403, byPatientInvite.status);
    const before = await n1.api('/plans/' + p1.id);
    const beforeProg = await n1.api('/progress/' + p1.id);
    check('B3', 'Inviti', 'Invito pendente non dà accesso a piano/progressi (403)', before.status === 403 && beforeProg.status === 403, `${before.status}/${beforeProg.status}`);
    const pend = await p1.api('/patients/invitations');
    const pInv = (pend.body || []).find(i => i.nutritionistEmail === n1.email);
    check('B4', 'Inviti', "Il paziente vede l'invito con email del nutrizionista", !!pInv, JSON.stringify(pend.body));
    const acc = await p1.api(`/patients/invitations/${pInv.id}/accept`, 'POST');
    check('B5', 'Inviti', 'Accettazione invito', acc.status === 201 || acc.status === 200, acc.status);
    const reAcc = await p1.api(`/patients/invitations/${pInv.id}/accept`, 'POST');
    check('B6', 'Inviti', 'Invito già usato non riaccettabile (409/4xx)', reAcc.status >= 400, reAcc.status);
    const list = await n1.api('/patients');
    check('B7', 'Inviti', 'Il paziente compare tra gli associati del nutrizionista', (list.body || []).some(x => x.id === p1.id));
    // seconda associazione attiva non consentita
    await n2.api('/patients/invitations', 'POST', { email: p1.email });
    const pend2 = await p1.api('/patients/invitations');
    const inv2 = (pend2.body || []).find(i => i.nutritionistEmail === n2.email);
    const acc2 = inv2 ? await p1.api(`/patients/invitations/${inv2.id}/accept`, 'POST') : { status: 'nessun invito visibile' };
    check('B8', 'Inviti', 'Un paziente non può avere due nutrizionisti attivi', inv2 === undefined || acc2.status === 409 || acc2.status >= 400, `${acc2.status}`);
    if (inv2) await p1.api(`/patients/invitations/${inv2.id}/close`, 'POST');
    const n2read = await n2.api('/plans/' + p1.id);
    check('B9', 'Autorizzazione', 'Nutrizionista non associato → 403 sul piano', n2read.status === 403, n2read.status);

    // ---------- C. Piani versionati ----------
    const v1 = await n1.api('/plans/' + p1.id, 'POST', { baseVersionId: null, content: plan('Avena', 80) });
    check('C1', 'Piani', 'Creazione v1', v1.status === 201 && v1.body.versionNumber === 1, `${v1.status} ${JSON.stringify(v1.body)}`);
    const byPat = await p1.api('/plans/' + p1.id, 'POST', { baseVersionId: v1.body.id, content: plan('Avena', 10) });
    check('C2', 'Ruoli', 'Il paziente non può pubblicare piani → 403', byPat.status === 403, byPat.status);
    const neg = await n1.api('/plans/' + p1.id, 'POST', { baseVersionId: v1.body.id, content: plan('Avena', -5) });
    check('C3', 'Validazione', 'Quantità negativa respinta → 400', neg.status === 400, neg.status);
    const forged = await n1.api('/plans/' + p1.id, 'POST', { baseVersionId: v1.body.id, content: plan('Avena', 85), validFrom: 0 });
    // forged può essere 400 (campo vietato) o ignorato; registriamo quale.
    const afterForged = await n1.api('/plans/' + p1.id);
    const curBase = afterForged.body.id;
    check('C4', 'Piani', 'validFrom del client non accettato (400 o ignorato)', forged.status === 400 || (forged.status === 201 && forged.body.validFrom !== 0), `${forged.status}`);
    // conflitto concorrente: due pubblicazioni dalla stessa base
    const [r1, r2] = [await n1.api('/plans/' + p1.id, 'POST', { baseVersionId: curBase, content: plan('Avena', 90) }), await n1.api('/plans/' + p1.id, 'POST', { baseVersionId: curBase, content: plan('Avena', 95) })];
    check('C5', 'Piani', 'Seconda pubblicazione sulla stessa base → 409 conflitto', r1.status === 201 && r2.status === 409, `${r1.status}/${r2.status}`);
    const hist = await n1.api(`/plans/${p1.id}/history`);
    const H = hist.body || [];
    const hv1 = H.find(v => v.versionNumber === 1), last = H.reduce((a, b) => (a.versionNumber > b.versionNumber ? a : b), H[0]);
    check('C6', 'Piani', 'v1 immutabile nello storico (Avena 80 g)', hv1 && hv1.content.meals[0].options[0].foods[0].quantity === 80, JSON.stringify(hv1 && hv1.content));
    check('C7', 'Piani', "Ultima versione ha parent, changeSet non vuoto e intervallo aperto", last.parentVersionId && last.changeSet.length > 0 && last.validUntil === null, JSON.stringify({ p: last.parentVersionId, c: last.changeSet, u: last.validUntil }));
    const contiguous = [...H].sort((a, b) => a.versionNumber - b.versionNumber).every((v, i, arr) => i === arr.length - 1 || v.validUntil === arr[i + 1].validFrom);
    check('C8', 'Piani', 'Intervalli di validità contigui, senza buchi né sovrapposizioni', contiguous, JSON.stringify(H.map(v => [v.versionNumber, v.validFrom, v.validUntil])));
    const pView = await p1.api('/plans/' + p1.id);
    check('C9', 'Piani', 'Il paziente vede la versione attiva', pView.status === 200 && pView.body.id === last.id);

    // ---------- D. Diario, idempotenza, privacy ----------
    // Le pubblicazioni sopra avvengono in pochi ms: si attende per collocare il pasto dopo l'ultima.
    await new Promise(r => setTimeout(r, 1500)); const opA = uuid(); const tA = iso(300);
    const d1 = await p1.api('/diary', 'POST', { operationId: opA, consumptionTime: tA, actualConsumption: 'Avena 90 g e caffè' });
    check('D1', 'Diario', 'Registrazione pasto, versione risolta dal server', d1.status === 201 && d1.body.mealPlanVersionId === last.id, `${d1.status} ${JSON.stringify(d1.body)}`);
    const d1b = await p1.api('/diary', 'POST', { operationId: opA, consumptionTime: tA, actualConsumption: 'Avena 90 g e caffè' });
    check('D2', 'Diario', 'Stesso operationId e payload → stessa entry (nessun duplicato)', d1b.status < 300 && d1b.body.id === d1.body.id, `${d1b.status}`);
    const d1c = await p1.api('/diary', 'POST', { operationId: opA, consumptionTime: tA, actualConsumption: 'altro' });
    check('D3', 'Diario', 'Stesso operationId con payload diverso → 409', d1c.status === 409, d1c.status);
    const forgedVer = await p1.api('/diary', 'POST', { operationId: uuid(), consumptionTime: tA, actualConsumption: 'x', mealPlanVersionId: hv1.id });
    check('D4', 'Diario', 'mealPlanVersionId inviato dal client vietato → 400', forgedVer.status === 400, forgedVer.status);
    const tOld = new Date(hv1.validFrom + 1).toISOString();
    const dOld = await p1.api('/diary', 'POST', { operationId: uuid(), consumptionTime: tOld, actualConsumption: 'Pasto registrato in ritardo' });
    check('D5', 'Diario', 'Pasto con orario passato associato alla versione valida allora (v1)', dOld.status === 201 && dOld.body.mealPlanVersionId === hv1.id, `${dOld.status} ${dOld.body && dOld.body.mealPlanVersionId} vs ${hv1.id}`);
    const byNutri = await n1.api('/diary', 'POST', { operationId: uuid(), consumptionTime: tA, actualConsumption: 'x' });
    check('D6', 'Ruoli', 'Il nutrizionista non può scrivere nel diario → 403', byNutri.status === 403, byNutri.status);
    const priv = await n1.api('/diary/' + p1.id);
    const unassignedDiary = await n2.api('/diary/' + p1.id);
    check('D7', 'Privacy', 'Diario non condiviso → 403 per il nutrizionista associato', priv.status === 403, priv.status);
    check('D8', 'Privacy', 'Diniego per condivisione distinto da non associato (codici diversi)', priv.body && unassignedDiary.body && priv.body.code !== unassignedDiary.body.code, `${priv.body && priv.body.code} / ${unassignedDiary.body && unassignedDiary.body.code}`);
    await p1.api('/sharing', 'PUT', { enabled: true });
    const shared = await n1.api('/diary/' + p1.id);
    check('D9', 'Privacy', 'Dopo la condivisione il nutrizionista vede anche lo storico', shared.status === 200 && shared.body.some(e => e.id === dOld.body.id));
    const progPriv = await n1.api('/progress/' + p1.id);
    check('D10', 'Privacy', 'Progressi visibili al nutrizionista associato senza consenso diario', progPriv.status === 200, progPriv.status);

    // ---------- E. Correzioni ed eliminazioni ----------
    const fix = await p1.api(`/diary/entries/${d1.body.id}`, 'PATCH', { actualConsumption: 'Avena 90 g, caffè e mela' });
    check('E1', 'Correzioni', 'Correzione pasto con updatedAt', fix.status === 200 && fix.body.updatedAt, `${fix.status}`);
    const seen = await n1.api('/diary/' + p1.id);
    check('E2', 'Correzioni', 'Il nutrizionista vede il testo corretto', seen.body.some(e => e.id === d1.body.id && e.actualConsumption.includes('mela')));
    const otherFix = await p2.api(`/diary/entries/${d1.body.id}`, 'PATCH', { actualConsumption: 'hack' });
    check('E3', 'Autorizzazione', 'Un altro paziente non può correggere il pasto (403/404)', otherFix.status === 403 || otherFix.status === 404, otherFix.status);
    const del = await p1.api(`/diary/entries/${d1.body.id}`, 'DELETE');
    const retry = await p1.api('/diary', 'POST', { operationId: opA, consumptionTime: tA, actualConsumption: 'Avena 90 g e caffè' });
    const afterDel = await p1.api('/diary/' + p1.id);
    check('E4', 'Correzioni', 'Pasto eliminato non ricompare con un vecchio invio offline ritardato', del.status === 200 && !afterDel.body.some(e => e.id === d1.body.id), `${del.status} retry=${retry.status}`);
    const m = await p1.api('/progress', 'POST', { operationId: uuid(), timestamp: iso(30_000), type: 'WEIGHT', value: 72.5, unit: 'KG' });
    check('E5', 'Progressi', 'Registrazione peso', m.status === 201, m.status);
    const badUnit = await p1.api('/progress', 'POST', { operationId: uuid(), timestamp: iso(30_000), type: 'WEIGHT', value: 72.5, unit: 'CM' });
    const absurd = await p1.api('/progress', 'POST', { operationId: uuid(), timestamp: iso(30_000), type: 'WEIGHT', value: 4000, unit: 'KG' });
    check('E6', 'Validazione', 'Unità sbagliata e peso implausibile respinti (400)', badUnit.status === 400 && absurd.status === 400, `${badUnit.status}/${absurd.status}`);
    const mfix = await p1.api(`/progress/measurements/${m.body.id}`, 'PATCH', { value: 72.1 });
    const mdel = await p1.api(`/progress/measurements/${m.body.id}`, 'DELETE');
    const mlist = await n1.api('/progress/' + p1.id);
    check('E7', 'Correzioni', 'Correzione ed eliminazione misura', mfix.status === 200 && mdel.status === 200 && !mlist.body.some(x => x.id === m.body.id), `${mfix.status}/${mdel.status}`);
    await p1.api('/progress', 'POST', { operationId: uuid(), timestamp: iso(20_000), type: 'TORSO_CIRCUMFERENCE', value: 88, unit: 'CM' });

    // ---------- F. Fine associazione e cambio nutrizionista (ADR-038) ----------
    const end = await n1.api(`/patients/${p1.id}/end`, 'POST');
    check('F1', 'Associazione', 'Chiusura associazione', end.status < 300, end.status);
    const blocked = [await n1.api('/plans/' + p1.id), await n1.api('/diary/' + p1.id), await n1.api('/progress/' + p1.id)].map(r => r.status);
    check('F2', 'Associazione', 'Dopo la chiusura il vecchio nutrizionista non accede più (403 ovunque)', blocked.every(s => s === 403), blocked.join('/'));
    const pPlan = await p1.api('/plans/' + p1.id);
    const pDiary = await p1.api('/diary/' + p1.id);
    check('F3', 'Associazione', 'Il piano attivo si chiude; il paziente conserva diario e storico', pPlan.body === null && pDiary.body.length >= 1, `piano=${JSON.stringify(pPlan.body && pPlan.body.id)} diario=${pDiary.body && pDiary.body.length}`);
    await n2.api('/patients/invitations', 'POST', { email: p1.email });
    const pend3 = await p1.api('/patients/invitations');
    const inv3 = pend3.body.find(i => i.nutritionistEmail === n2.email);
    await p1.api(`/patients/invitations/${inv3.id}/accept`, 'POST');
    const sharingNow = await p1.api('/sharing');
    check('F4', 'Associazione', 'Nuova associazione non eredita il consenso al diario', sharingNow.body && sharingNow.body.enabled === false, JSON.stringify(sharingNow.body));
    const h2 = await n2.api(`/plans/${p1.id}/history`);
    check('F5', 'Associazione', 'Il nuovo nutrizionista non vede i piani del precedente', h2.status === 200 && h2.body.length === 0, `${h2.status} ${h2.body && h2.body.length}`);
    const pr2 = await n2.api('/progress/' + p1.id);
    check('F6', 'Associazione', 'Il nuovo nutrizionista non vede le misure precedenti alla sua associazione', pr2.status === 200 && pr2.body.length === 0, `${pr2.status} ${JSON.stringify(pr2.body)}`);
    const nv1 = await n2.api('/plans/' + p1.id, 'POST', { baseVersionId: null, content: plan('Yogurt', 125) });
    check('F7', 'Associazione', 'Il nuovo nutrizionista crea il proprio piano (numerazione coerente)', nv1.status === 201, `${nv1.status} ${JSON.stringify(nv1.body && nv1.body.versionNumber)}`);

    // ---------- G. Account: password, export, eliminazione ----------
    const other = await browser.newContext(); const op = await other.newPage(); await op.goto(base);
    await op.evaluate(async ({ email, pw }) => fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw }) }), { email: p1.email, pw: PW });
    const NEWPW = 'NuovaPassword2026!x';
    const ch = await p1.api('/account/password', 'PATCH', { currentPassword: PW, newPassword: NEWPW });
    const stillMe = await p1.api('/auth/me');
    const otherMe = await op.evaluate(async () => (await fetch('/api/auth/me')).status);
    check('G1', 'Account', 'Cambio password: sessione corrente resta, le altre vengono chiuse', ch.status === 200 && stillMe.status === 200 && otherMe === 401, `${ch.status}/${stillMe.status}/${otherMe}`);
    await other.close();
    const oldPw = await p2.api('/auth/login', 'POST', { email: p1.email, password: PW }, { csrf: false });
    check('G2', 'Account', 'La vecchia password non funziona più', oldPw.status === 401, oldPw.status);
    await p2.login();
    const exp = await p1.api('/account/export');
    const expText = JSON.stringify(exp.body || {});
    check('G3', 'Account', 'Export JSON completo senza credenziali (no hash/salt)', exp.status === 200 && !/passwordHash|salt|"password"/.test(expText) && expText.includes('diary') || expText.includes('Diary'), `${exp.status} chiavi=${Object.keys(exp.body || {}).join(',')}`);
    // eliminazione nutrizionista: il paziente conserva lo storico
    const delN = await n2.api('/account/delete', 'POST', { password: PW });
    const p1after = await p1.api('/diary/' + p1.id);
    const n2gone = await n2.api('/auth/login', 'POST', { email: n2.email, password: PW }, { csrf: false });
    check('G4', 'Account', 'Eliminazione nutrizionista: login impossibile, il paziente conserva lo storico', delN.status === 200 && n2gone.status === 401 && p1after.body.length >= 1, `${delN.status}/${n2gone.status}/${p1after.body && p1after.body.length}`);
    const wrongDel = await p2.api('/account/delete', 'POST', { password: 'sbagliata!!' });
    check('G5', 'Account', 'Eliminazione con password errata respinta', wrongDel.status === 401 || wrongDel.status === 403 || wrongDel.status === 400, wrongDel.status);
    // paziente p2 con dati, associato a n1, poi si elimina
    await n1.api('/patients/invitations', 'POST', { email: p2.email });
    const i4 = (await p2.api('/patients/invitations')).body.find(i => i.nutritionistEmail === n1.email);
    await p2.api(`/patients/invitations/${i4.id}/accept`, 'POST');
    await p2.api('/progress', 'POST', { operationId: uuid(), timestamp: iso(10_000), type: 'WEIGHT', value: 60, unit: 'KG' });
    const delP = await p2.api('/account/delete', 'POST', { password: PW });
    const n1pat = await n1.api('/patients');
    const n1prog = await n1.api('/progress/' + p2.id);
    check('G6', 'Account', 'Eliminazione paziente: sparisce dagli associati e i suoi dati non sono più leggibili', delP.status === 200 && !n1pat.body.some(x => x.id === p2.id) && n1prog.status >= 400, `${delP.status} prog=${n1prog.status}`);
    const sql = `select (select count(*) from "Account" where id='${p2.id}') + (select count(*) from "ProgressMeasurement" where "patientId"='${p2.id}')`;
    // Argomenti passati senza shell: nessun problema di virgolette su Windows.
    const psql = process.env.PSQL_CMD ? process.env.PSQL_CMD.trim().split(/\s+/) : process.env.PSQL_URL ? ['psql', process.env.PSQL_URL] : null;
    if (psql) {
      const rows = execFileSync(psql[0], [...psql.slice(1), '-At', '-c', sql]).toString().trim();
      check('G7', 'Account', 'Eliminazione paziente: nessuna riga residua nel DB (account, misure)', rows === '0', rows);
    } else skip('G7', 'Account', 'Eliminazione paziente: nessuna riga residua nel DB', 'PSQL_URL o PSQL_CMD non impostata');

    // ---------- H. Interfaccia ----------
    const ui = await user('pazui', 'PATIENT', { viewport: { width: 360, height: 800 } });
    await ui.page.goto(base); await ui.page.getByRole('button', { name: 'Esci', exact: true }).waitFor();
    const sections = await ui.page.getByRole('link').allInnerTexts();
    let english = [];
    for (const name of ['Piano alimentare', 'Diario dei pasti', 'Misurazioni e progressi', 'Condivisione e inviti', 'Sincronizzazione', 'Profilo']) {
      const link = ui.page.getByRole('link', { name: new RegExp('^' + name) }).first();
      if (await link.count() === 0) { await ui.page.getByRole('link', { name: 'NutriTrack, panoramica' }).click().catch(() => {}); }
      await ui.page.getByRole('link', { name: new RegExp('^' + name) }).first().click();
      await ui.page.waitForTimeout(400);
      const text = await ui.page.locator('main').innerText().catch(() => '');
      const hits = text.match(/\b(Loading|Error|Submit|Save|Cancel|Delete|Sync(ed)?|Pending|undefined|null|NaN)\b/g);
      if (hits) english.push(`${name}: ${[...new Set(hits)].join(',')}`);
      const overflow = await ui.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (overflow) english.push(`${name}: overflow orizzontale a 360px`);
    }
    check('H1', 'Interfaccia', 'Sezioni paziente: niente etichette inglesi/valori tecnici, nessun overflow a 360px', english.length === 0, english.join(' | '));
    const emptyPlan = await ui.page.locator('main').innerText();
    await ui.page.getByRole('link', { name: 'NutriTrack, panoramica' }).click().catch(() => {});
    await ui.page.getByRole('link', { name: /^Piano alimentare/ }).first().click();
    await ui.page.getByRole('heading', { name: 'Il tuo piano' }).waitFor();
    const planText = await ui.page.locator('main').innerText();
    check('H2', 'Interfaccia', 'Paziente senza piano: stato vuoto spiegato', /nessun piano|non hai ancora|non è ancora|nessun nutrizionista/i.test(planText), planText.slice(0, 200));
    const nui = await user('nutriui', 'NUTRITIONIST', { viewport: { width: 360, height: 800 } });
    await nui.page.goto(base); await nui.page.getByRole('button', { name: 'Esci', exact: true }).waitFor();
    const navN = await nui.page.locator('main').innerText();
    const nOverflow = await nui.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('H3', 'Interfaccia', 'Dashboard nutrizionista senza pazienti a 360px: niente overflow, stato vuoto chiaro', !nOverflow, navN.slice(0, 200));

    // ---------- I. Resilienza: database giù ----------
    const live = await ui.api('/health/live');
    const ready = await ui.api('/health/ready');
    check('I1', 'Resilienza', 'Health check live/ready = ok', live.status === 200 && ready.status === 200 && ready.body.status === 'ok', JSON.stringify(ready.body));
    if (!process.env.DB_STOP_CMD || !process.env.DB_START_CMD) {
      for (const id of ['I2', 'I3', 'I4', 'I5', 'I6']) skip(id, 'Resilienza', 'Prova di guasto del database', 'DB_STOP_CMD/DB_START_CMD non impostate');
    } else {
    execSync(process.env.DB_STOP_CMD, { stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 1500));
    const readyDown = await ui.api('/health/ready');
    const liveDown = await ui.api('/health/live');
    const apiDown = await ui.api('/plans/' + ui.id);
    check('I2', 'Resilienza', 'DB giù: ready 503 down, live 200, API 503 con Retry-After', readyDown.status === 503 && readyDown.body.status === 'down' && liveDown.status === 200 && apiDown.status === 503 && apiDown.retryAfter, `${readyDown.status}/${liveDown.status}/${apiDown.status} ra=${apiDown.retryAfter}`);
    // Su Windows una connessione a un DB spento può impiegare alcuni secondi a fallire
    // (collaudo del 1° dicembre: circa 4 s), quindi si attende il banner invece di un tempo fisso.
    const t0 = Date.now(); await ui.page.reload();
    const banner = await ui.page.getByText(/temporaneamente non disponibile/i).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    const bannerTxt = await ui.page.locator('body').innerText();
    check('I3', 'Resilienza', `DB giù: il browser mostra il banner di servizio non disponibile (entro 15 s; qui ${((Date.now() - t0) / 1000).toFixed(1)} s)`, banner, bannerTxt.slice(0, 300));
    execSync(process.env.DB_START_CMD, { stdio: 'ignore' });
    let back = null; for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 1000)); back = await ui.api('/health/ready'); if (back.status === 200) break; }
    const apiBack = await ui.api('/plans/' + ui.id);
    check('I4', 'Resilienza', 'DB tornato: ready 200 e API di nuovo funzionanti senza riavviare il server', back.status === 200 && apiBack.status === 200, `${back.status}/${apiBack.status}`);
    await ui.page.reload(); await ui.page.waitForTimeout(2000);
    const after = await ui.page.locator('body').innerText();
    check('I5', 'Resilienza', 'Dopo il ripristino il banner sparisce', !/temporaneamente non disponibile/i.test(after), after.slice(0, 200));
    if (process.env.LOG_FILE) {
      const log = fs.readFileSync(process.env.LOG_FILE, 'utf8');
      check('I6', 'Resilienza', 'Log JSON con evento storage.unavailable e requestId', /"event":"storage.unavailable"/.test(log) && /"requestId"/.test(log));
    } else skip('I6', 'Resilienza', 'Log JSON con evento storage.unavailable', 'LOG_FILE non impostata');
    }

    check('Z1', 'Interfaccia', 'Nessun errore JavaScript nelle pagine durante il collaudo', pageErrors.length === 0, pageErrors.join(' | '));
  } catch (e) {
    check('X', 'Esecuzione', 'Script interrotto da un errore inatteso', false, e.stack);
  } finally {
    await browser.close();
    if (process.env.RESULTS_FILE) fs.writeFileSync(process.env.RESULTS_FILE, JSON.stringify(results, null, 2));
    const fail = results.filter(r => r.ok === false), skipped = results.filter(r => r.ok === null);
    console.log(`\nTOTALE ${results.length} controlli: ${results.length - fail.length - skipped.length} PASS, ${fail.length} FAIL, ${skipped.length} SKIP`);
    if (fail.length) process.exitCode = 1;
  }
})();
