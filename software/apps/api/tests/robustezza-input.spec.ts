/**
 * Robustezza degli input (fuzz test del 1° dicembre 2026, ADR-039).
 * Un carattere U+0000 o un corpo troppo grande sono errori del client:
 * la risposta deve essere 400 o 413 con codice stabile, mai 500.
 */
import { INestApplication } from '@nestjs/common';
import { createServer, containsNul } from '../src/composition/bootstrap';
import { Application } from '../src/composition/application';
import { MemoryStorageFactory } from '../src/infrastructure/persistence';

const password = 'TestPassword2026!';
type Session = { cookie: string; csrf: string };

describe('Robustezza degli input', () => {
  let server: INestApplication;
  let url: string;
  const now = Date.parse('2026-12-01T08:00:00Z');
  const call = (path: string, method = 'GET', body?: unknown, session?: Session, raw?: string) => fetch(`${url}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(session ? { cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  let patient: Session;

  beforeAll(async () => {
    server = await createServer(new Application(new MemoryStorageFactory(), () => now), true);
    await server.listen(0, '127.0.0.1');
    url = (await server.getUrl()).replace('[::1]', '127.0.0.1');
    await call('/api/auth/register', 'POST', { email: 'nul@example.test', password, name: 'Paziente Nul', role: 'PATIENT' });
    const response = await call('/api/auth/login', 'POST', { email: 'nul@example.test', password });
    patient = { cookie: response.headers.get('set-cookie')!.split(';')[0], csrf: (await response.json() as any).csrfToken };
  });
  afterAll(async () => { await server.close(); });

  it('riconosce U+0000 in stringhe, chiavi e strutture annidate', () => {
    expect(containsNul('pane\u0000burro')).toBe(true);
    expect(containsNul({ a: [{ b: 'x\u0000' }] })).toBe(true);
    expect(containsNul({ ['k\u0000']: 1 })).toBe(true);
    expect(containsNul({ a: ['testo normale', 70, null, true] })).toBe(false);
  });

  it('rifiuta U+0000 nel corpo e nei parametri con 400, non 500', async () => {
    const cases: Array<[string, string, unknown]> = [
      ['/api/diary', 'POST', { operationId: 'op-nul-0001', consumptionTime: new Date(now - 60_000).toISOString(), actualConsumption: 'pane\u0000burro' }],
      ['/api/profile', 'PATCH', { name: 'Lu\u0000ca' }],
      ['/api/diary/entries/%00', 'PATCH', { actualConsumption: 'x' }],
      ['/api/progress/measurements/%00', 'DELETE', undefined],
      ['/api/patients/invitations/%00/accept', 'POST', {}],
      ['/api/diary/x?from=%00', 'GET', undefined],
    ];
    for (const [path, method, body] of cases) {
      const response = await call(path, method, body, patient);
      expect([path, response.status]).toEqual([path, 400]);
      expect((await response.json() as any).code).toBe('ValidationError');
    }
  });

  it('risponde 413 a un corpo oltre il limite e 400 a un JSON malformato', async () => {
    const big = await call('/api/diary', 'POST', undefined, patient, JSON.stringify({ actualConsumption: 'x'.repeat(150_000) }));
    expect(big.status).toBe(413);
    expect((await big.json() as any).code).toBe('PayloadTooLarge');
    const broken = await call('/api/diary', 'POST', undefined, patient, '{"actualConsumption":');
    expect(broken.status).toBe(400);
  });

  it('lascia passare i testi normali, anche con emoji e accenti', async () => {
    const response = await call('/api/diary', 'POST', { operationId: 'op-ok-0001', consumptionTime: new Date(now - 60_000).toISOString(), actualConsumption: 'Caffè e brioche 🥐' }, patient);
    expect(response.status).toBe(201);
  });
});
