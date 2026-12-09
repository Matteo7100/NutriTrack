/**
 * Popolazione dimostrativa, solo su esecuzione esplicita di db:seed.
 * Conserva i tre account originali per la demo manuale e aggiunge sei scenari.
 * Usa esclusivamente i servizi applicativi: nessuna scrittura diretta nelle tabelle.
 * Ogni scenario viene popolato SOLO se il suo paziente non esiste ancora; un secondo
 * avvio non modifica profili, password, consensi, associazioni o dati già presenti.
 * La transazione unica evita scenari incompleti se una delle operazioni fallisce.
 * Dati e menu sono fittizi, destinati alla dimostrazione del software.
 */
import 'dotenv/config';
import { Application } from './application';
import { PostgresStorageFactory } from '../infrastructure/persistence';
import type { StorageFactory } from '../infrastructure/storage-factory';
import type { FoodItem, MealPlanVersion, PlanContent } from '../modules/meal-planning/public';
import type { Principal, Role } from '../shared/contracts';

const DEMO_PASSWORD = 'DemoNutriTrack2026!';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NUTRITIONISTS = {
  rossi: { email: 'nutri@example.test', name: 'Dott.ssa Rossi' },
  bianchi: { email: 'bianchi@example.test', name: 'Dott. Marco Bianchi' },
  verdi: { email: 'verdi@example.test', name: 'Dott.ssa Chiara Verdi' },
} as const;
type NutritionistKey = keyof typeof NUTRITIONISTS;
type MenuStyle = 'mediterranean' | 'maintenance' | 'vegetarian' | 'active';
type MeasurementSample = readonly [daysAgo: number, weightKg: number, armCm: number, torsoCm: number];
interface Scenario {
  key: string;
  email: string;
  name: string;
  description: string;
  birthDate: string;
  heightCm: number;
  nutritionist: NutritionistKey;
  associationDaysAgo: number;
  pending?: boolean;
  transfer?: { daysAgo: number; to: NutritionistKey };
  shareDiary: boolean;
  menu: MenuStyle;
  publications: { daysAgo: number; revision: 1 | 2 }[];
  diaryDays: number[];
  measurements: readonly MeasurementSample[];
  exceptions: { daysAgo: number; mealIndex: number; kind: 'pizza' | 'dessert' }[];
  lateDiaryDay?: number;
}

// Le date sono espresse in giorni prima dell'avvio: lo storico rimane recente
// anche su un database creato in futuro. Si registrano solo giornate già concluse.
const SCENARIOS: readonly Scenario[] = [
  {
    key: 'giulia', email: 'giulia.rossi@example.test', name: 'Giulia Rossi',
    description: 'Percorso regolare, due versioni del piano e diario condiviso',
    birthDate: '1994-05-18', heightCm: 166,
    nutritionist: 'rossi', associationDaysAgo: 45, shareDiary: true, menu: 'mediterranean',
    publications: [{ daysAgo: 42, revision: 1 }, { daysAgo: 14, revision: 2 }],
    diaryDays: [40, 35, 28, 21, 15, 14, 10, 7, 6, 5, 4, 3, 2, 1],
    measurements: [
      [42, 78.4, 30.8, 95.4], [35, 78.0, 30.7, 95.1], [28, 77.7, 30.6, 94.8],
      [21, 77.9, 30.6, 94.9], [14, 77.2, 30.4, 94.4], [7, 76.8, 30.3, 94.0], [1, 76.6, 30.2, 93.8],
    ],
    exceptions: [{ daysAgo: 6, mealIndex: 4, kind: 'pizza' }], lateDiaryDay: 15,
  },
  {
    key: 'marco', email: 'marco.serra@example.test', name: 'Marco Serra',
    description: 'Mantenimento con piccole oscillazioni e diario privato',
    birthDate: '1987-09-22', heightCm: 180,
    nutritionist: 'bianchi', associationDaysAgo: 35, shareDiary: false, menu: 'maintenance',
    publications: [{ daysAgo: 34, revision: 1 }],
    diaryDays: [28, 21, 14, 10, 7, 6, 5, 4, 3, 2, 1],
    measurements: [
      [28, 76.2, 32.4, 99.0], [21, 76.4, 32.4, 99.1], [14, 76.1, 32.3, 98.9],
      [7, 76.3, 32.4, 99.0], [1, 76.2, 32.4, 99.0],
    ],
    exceptions: [{ daysAgo: 2, mealIndex: 4, kind: 'dessert' }],
  },
  {
    key: 'elena', email: 'elena.conti@example.test', name: 'Elena Conti',
    description: 'Menu vegetariano, alternative e aggiornamento del piano',
    birthDate: '1998-02-11', heightCm: 168,
    nutritionist: 'verdi', associationDaysAgo: 43, shareDiary: true, menu: 'vegetarian',
    publications: [{ daysAgo: 42, revision: 1 }, { daysAgo: 12, revision: 2 }],
    diaryDays: [35, 28, 21, 14, 13, 12, 7, 6, 5, 4, 3, 2, 1],
    measurements: [
      [42, 64.5, 27.8, 87.6], [35, 64.4, 27.8, 87.6], [28, 64.6, 27.8, 87.7],
      [21, 64.3, 27.7, 87.5], [14, 64.4, 27.8, 87.6], [7, 64.2, 27.7, 87.4], [1, 64.3, 27.7, 87.5],
    ],
    exceptions: [{ daysAgo: 4, mealIndex: 4, kind: 'pizza' }],
  },
  {
    key: 'luca', email: 'luca.ferri@example.test', name: 'Luca Ferri',
    description: 'Associazione recente, primo piano e misure iniziali',
    birthDate: '1996-07-03', heightCm: 178,
    nutritionist: 'rossi', associationDaysAgo: 5, shareDiary: false, menu: 'active',
    publications: [{ daysAgo: 4, revision: 1 }], diaryDays: [3, 2, 1],
    measurements: [[4, 82.3, 33.2, 101.0], [1, 82.2, 33.2, 101.0]], exceptions: [],
  },
  {
    key: 'sara', email: 'sara.galli@example.test', name: 'Sara Galli',
    description: 'Cambio nutrizionista, consenso non trasferito e qualche pasto libero',
    birthDate: '1991-11-09', heightCm: 172,
    nutritionist: 'bianchi', associationDaysAgo: 43, shareDiary: false,
    transfer: { daysAgo: 8, to: 'verdi' }, menu: 'mediterranean',
    publications: [{ daysAgo: 42, revision: 1 }, { daysAgo: 7, revision: 2 }],
    // Alcuni giorni non sono compilati: il seed non inventa un diario perfetto.
    diaryDays: [40, 35, 28, 21, 14, 10, 9, 7, 6, 5, 3, 1],
    measurements: [
      [42, 70.2, 29.5, 92.4], [35, 70.0, 29.5, 92.3], [28, 70.3, 29.5, 92.5],
      [21, 70.1, 29.4, 92.3], [14, 70.0, 29.4, 92.2], [7, 70.2, 29.4, 92.3], [1, 69.9, 29.3, 92.1],
    ],
    exceptions: [
      { daysAgo: 21, mealIndex: 4, kind: 'pizza' },
      { daysAgo: 5, mealIndex: 4, kind: 'pizza' },
      { daysAgo: 1, mealIndex: 4, kind: 'dessert' },
    ],
  },
  {
    key: 'davide', email: 'davide.riva@example.test', name: 'Davide Riva',
    description: 'Invito pendente, nessun piano e registrazioni personali',
    birthDate: '1993-03-26', heightCm: 183,
    nutritionist: 'bianchi', associationDaysAgo: 3, pending: true, shareDiary: false,
    menu: 'maintenance', publications: [], diaryDays: [3, 2, 1],
    measurements: [[3, 86.1, 34.0, 103.2], [1, 86.0, 34.0, 103.2]], exceptions: [],
  },
];

const food = (name: string, quantity: number, unit = 'g'): FoodItem => ({ food: name, quantity, unit });
const option = (...foods: FoodItem[]) => ({ foods });
const meal = (name: string, ...options: PlanContent['meals'][number]['options']): PlanContent['meals'][number] => ({ name, options });

/** Cinque pasti con due alternative complete; crudo/cotto è indicato dove conta. */
function menu(style: MenuStyle, revision: 1 | 2): PlanContent {
  const vegetarian = style === 'vegetarian';
  const generous = style === 'active';
  const grain = generous ? 100 : style === 'maintenance' ? 90 : revision === 1 ? 80 : 75;
  return { meals: [
    meal('Colazione',
      option(food('Yogurt bianco naturale', generous ? 200 : 170), food('Fiocchi di avena', generous ? 60 : 40), food('Banana', 120)),
      option(food('Latte parzialmente scremato', 200, 'ml'), food('Pane integrale', generous ? 80 : 60), food('Confettura di albicocche', 20))),
    meal('Spuntino mattina',
      option(food('Mela', 150), food('Mandorle', 15)),
      option(food('Pera', 150), food('Noci', 15))),
    meal('Pranzo',
      option(food('Pasta integrale (peso a crudo)', grain), food(vegetarian ? 'Lenticchie cotte' : 'Ceci cotti', 120),
        food(revision === 1 ? 'Pomodori' : 'Zucchine', 200), food('Olio extravergine di oliva', 10)),
      option(food(revision === 1 ? 'Riso integrale (peso a crudo)' : 'Farro (peso a crudo)', grain),
        food(vegetarian ? 'Ceci cotti' : 'Petto di pollo', 130),
        food('Spinaci cotti', 200), food('Olio extravergine di oliva', 10))),
    meal('Merenda',
      option(food('Yogurt bianco naturale', 125), food('Frutta di stagione', 150)),
      option(food('Pane integrale', 40), food('Ricotta vaccina', 60))),
    meal('Cena',
      option(food(vegetarian ? 'Tofu al naturale' : revision === 1 ? 'Merluzzo' : 'Orata', vegetarian ? 160 : 150),
        food('Patate', generous ? 300 : 220), food('Carote e zucchine', 200), food('Olio extravergine di oliva', 10)),
      option(food('Uova', 2, 'pz'), food('Pane integrale', generous ? 80 : 60),
        food('Insalata mista', 200), food('Olio extravergine di oliva', 10))),
  ] };
}

function consumption(content: PlanContent, dayIndex: number, mealIndex: number): string {
  const selectedMeal = content.meals[mealIndex];
  const selectedOption = selectedMeal.options[(dayIndex + mealIndex) % selectedMeal.options.length];
  const foods = selectedOption.foods.map(item => `${item.food} ${item.quantity} ${item.unit}`).join('; ');
  return `${selectedMeal.name}: ${foods}.`;
}

interface SeedResult {
  createdAccounts: number;
  scenarios: { patient: string; scenario: string; status: 'creato' | 'già presente, invariato' }[];
}

/**
 * Il clock dedicato permette di pubblicare vere versioni storiche attraverso
 * publish(), senza aggirare i vincoli del dominio o alterare il clock del server.
 * La factory può essere Memory o PostgreSQL; il seed non avvia il server.
 */
export async function seed(storage: StorageFactory, referenceTime = Date.now()): Promise<SeedResult> {
  if (!Number.isFinite(referenceTime)) throw new Error('Istante di riferimento del seed non valido.');
  const midnight = Math.floor(referenceTime / DAY) * DAY;
  const at = (daysAgo: number, hour: number, minute = 0) => midnight - daysAgo * DAY + hour * HOUR + minute * 60 * 1000;
  let now = at(50, 5);
  const app = new Application(storage, () => now);
  return app.persistence.run(async () => {
    const result: SeedResult = { createdAccounts: 0, scenarios: [] };
    async function account(email: string, name: string, role: Role): Promise<Principal> {
      const existing = await app.identity.findUserByEmail(email);
      if (existing) {
        if (existing.role !== role) throw new Error(`Seed: ${email} esiste con ruolo ${existing.role}, atteso ${role}.`);
        return existing;
      }
      const created = await app.identity.provision(email, DEMO_PASSWORD, name, role);
      result.createdAccounts++;
      return created;
    }

    // Il percorso originale di invito/accettazione resta disponibile su questi due pazienti.
    await account('patient@example.test', 'Patient Demo', 'PATIENT');
    await account('unassigned@example.test', 'Patient non associato', 'PATIENT');
    const nutritionists = {} as Record<NutritionistKey, Principal>;
    for (const key of Object.keys(NUTRITIONISTS) as NutritionistKey[]) {
      const definition = NUTRITIONISTS[key];
      nutritionists[key] = await account(definition.email, definition.name, 'NUTRITIONIST');
    }

    for (const scenario of SCENARIOS) {
      const existing = await app.identity.findUserByEmail(scenario.email);
      if (existing) {
        result.scenarios.push({ patient: scenario.email, scenario: scenario.description, status: 'già presente, invariato' });
        continue;
      }
      now = at(scenario.associationDaysAgo + 1, 5);
      const patient = await account(scenario.email, scenario.name, 'PATIENT');
      await app.identity.updateProfile(patient, { birthDate: scenario.birthDate, heightCm: scenario.heightCm });
      let nutritionist = nutritionists[scenario.nutritionist];
      let baseVersionId: string | null = null;
      const publishedVersions: MealPlanVersion[] = [];
      const events: { time: number; run: () => Promise<unknown> }[] = [];

      events.push({ time: at(scenario.associationDaysAgo, 5), run: async () => {
        const invitation = await app.patients.invite(nutritionist, patient.email);
        if (!scenario.pending) await app.patients.accept(patient, invitation.id);
      } });
      if (scenario.shareDiary || scenario.transfer) {
        events.push({ time: at(scenario.associationDaysAgo, 6), run: () => app.diary.setSharing(patient, true) });
      }
      if (scenario.transfer) {
        const transfer = scenario.transfer;
        events.push({
          time: at(transfer.daysAgo, 5),
          run: async () => {
            // Chiude l'associazione e il piano precedente.
            await app.endAssociation(patient, patient.id);

            nutritionist = nutritionists[transfer.to];

            const invitation = await app.patients.invite(
              nutritionist,
              patient.email,
            );
            await app.acceptInvitation(patient, invitation.id);

            // Il nuovo nutrizionista parte senza il vecchio piano come base.
            baseVersionId = null;

            // Il consenso precedente non viene trasferito.
          },
        });
      }
      for (const publication of scenario.publications) {
        events.push({ time: at(publication.daysAgo, 6), run: async () => {
          const version = await app.plans.publish(nutritionist, patient.id, baseVersionId, menu(scenario.menu, publication.revision));
          baseVersionId = version.id;
          publishedVersions.push(version);
        } });
      }

      // UTC: colazione 07, spuntino 10, pranzo 12, merenda 16, cena 19.
      // Il testo normale viene SEMPRE dagli alimenti della versione valida al consumo.
      const mealHours = [7, 10, 12, 16, 19];
      scenario.diaryDays.forEach((daysAgo, dayIndex) => {
        mealHours.forEach((hour, mealIndex) => {
          const consumptionTime = at(daysAgo, hour);
          const delayed = daysAgo === scenario.lateDiaryDay && mealIndex === 2;
          // Un pranzo di Giulia viene sincronizzato dopo il cambio piano, mantenendo v1.
          const createdAt = delayed ? at(1, 21) : consumptionTime + 15 * 60 * 1000;
          events.push({ time: createdAt, run: async () => {
            // Le pubblicazioni sono consecutive: l'ultima iniziata al consumo
            // fornisce il menu. Si riusano gli snapshot restituiti da publish,
            // evitando di caricare due volte tutte le relazioni per ogni pasto.
            const version = publishedVersions.slice().reverse().find(item => item.validFrom <= consumptionTime);
            if (!version && scenario.publications.length) throw new Error(`Seed: piano assente al consumo per ${patient.email}.`);
            let actualConsumption = consumption(version?.content ?? menu(scenario.menu, 1), dayIndex, mealIndex);
            const exception = scenario.exceptions.find(item => item.daysAgo === daysAgo && item.mealIndex === mealIndex);
            if (exception?.kind === 'pizza') {
              actualConsumption = 'Cena: pasto libero fuori piano, pizza margherita (1 pizza) e insalata mista 100 g; cena fuori con amici.';
            } else if (exception?.kind === 'dessert') {
              actualConsumption += ' Extra fuori piano: gelato artigianale 100 g dopo cena.';
            }
            if (!version) actualConsumption += ' Registrazione personale precedente al primo piano nutrizionale.';
            if (delayed) actualConsumption += ' Registrato offline e inviato in ritardo.';
            const entry = await app.diary.record(patient, {
              operationId: `seed-v2-${scenario.key}-d${daysAgo}-meal${mealIndex}`,
              consumptionTime: new Date(consumptionTime).toISOString(), actualConsumption,
            });
            // Il collegamento ufficiale resta risolto dal servizio del diario.
            if (
              !('mealPlanVersionId' in entry) ||
              entry.mealPlanVersionId !== (version?.id ?? null)
            ) {
              throw new Error(
                `Seed: registrazione eliminata o versione del diario incoerente per ${patient.email}.`,
              );
            }            return entry;
          } });
        });
      });

      for (const [daysAgo, weightKg, armCm, torsoCm] of scenario.measurements) {
        const timestamp = new Date(at(daysAgo, 6, 30)).toISOString();
        events.push({ time: at(daysAgo, 6, 45), run: async () => {
          const operation = `seed-v2-${scenario.key}-d${daysAgo}`;
          await app.progress.record(patient, { operationId: `${operation}-weight`, timestamp, type: 'WEIGHT', unit: 'KG', value: weightKg });
          await app.progress.record(patient, { operationId: `${operation}-arm`, timestamp, type: 'ARM_CIRCUMFERENCE', unit: 'CM', value: armCm });
          await app.progress.record(patient, { operationId: `${operation}-torso`, timestamp, type: 'TORSO_CIRCUMFERENCE', unit: 'CM', value: torsoCm });
        } });
      }

      for (const event of events.sort((left, right) => left.time - right.time)) {
        if (event.time > referenceTime) throw new Error('Seed: uno scenario contiene un evento futuro.');
        now = event.time;
        await event.run();
      }
      result.scenarios.push({ patient: scenario.email, scenario: scenario.description, status: 'creato' });
    }
    return result;
  });
}

if (require.main === module) {
  const storage = new PostgresStorageFactory();

  void seed(storage)
    .then(result => {
      console.log(`Seed completato: ${result.createdAccounts} nuovi account.`);

      const accounts = [
        ...Object.values(NUTRITIONISTS).map(n => ({
          Nome: n.name,
          Email: n.email,
          Ruolo: 'nutri',
        })),
        {
          Nome: 'Patient Demo',
          Email: 'patient@example.test',
          Ruolo: 'patient',
        },
        {
          Nome: 'Patient non associato',
          Email: 'unassigned@example.test',
          Ruolo: 'patient',
        },
        ...SCENARIOS.map(s => ({
          Nome: s.name,
          Email: s.email,
          Ruolo: 'patient',
        })),
      ].map(account => ({
        ...account,
        'Password iniziale': DEMO_PASSWORD,
      }));

      console.log('\nACCOUNT DEMO — DATI DI ACCESSO');
      console.table(accounts);

      console.log(
        'Gli account già esistenti conservano la propria password: ' +
        'se è stata cambiata, usa quella nuova.',
      );

      console.log('\nSCENARI');
      console.table(result.scenarios);
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => storage.close());
}
