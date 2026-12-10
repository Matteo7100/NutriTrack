# NutriTrack

A web application developed for the Software Engineering project. Nutritionists and patients can manage versioned meal plans, food diaries, progress measurements, and data sharing. Patients can record meals and measurements offline and synchronize them when connectivity returns.

## Requirements
Docker runs the local PostgreSQL database. The NestJS backend runs separately with Node.js, and the React frontend runs in the browser.
- **Node.js 24.x**
- **pnpm 11.19.0**: install with `npm install --global pnpm@11.19.0`
- **Docker with Compose**, running before database setup
- **Microsoft Edge**, required only for the automated browser test

After cloning, run all project commands from the `software` directory. On Windows PowerShell, use `pnpm.cmd` instead of `pnpm`.

## Installation and startup

```shell
git clone https://github.com/Matteo7100/NutriTrack.git
cd NutriTrack/software

pnpm install:all
```

Before the first run, copy `software/apps/api/.env.example` to `software/apps/api/.env` (paths relative to the repository root). Keep both files. If `.env` already exists, preserve your current configuration.

```shell
if (-not (Test-Path 'apps/api/.env')) {
    Copy-Item 'apps/api/.env.example' 'apps/api/.env'
}
```

The application reads its configuration from `.env`. The default settings already match the Docker database, so no changes are needed for the local setup.

If `.env` already exists, skip this step to keep your current settings.

Start the database, apply migrations, and load demo data:

```shell
docker compose up -d --wait db
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

Build and start the application:

```shell
pnpm build
pnpm start
```

Open **http://127.0.0.1:3000** and keep the terminal running. The backend also serves the compiled frontend.

## Demo accounts

The shared password for new accounts created by the seed is **`DemoNutriTrack2026!`**.

| Email | Role and purpose |
|---|---|
| `nutri@example.test` | Nutritionist: invitations and meal plan management |
| `patient@example.test` | Patient: complete manual testing workflow |
| `unassigned@example.test` | Patient without an active association |
| `giulia.rossi@example.test` | Rossi’s patient with meal plans, history, and a shared diary |

The seed includes additional scenarios with private diaries, nutritionist changes, and pending invitations. On a fresh database, `patient@example.test` must receive and accept the nutritionist’s invitation.

The seed **does not reset existing data**, changed passwords, or sharing preferences. New accounts can also be created from the login screen.

## Tests

Run type checking and backend/frontend tests:

```shell
pnpm check
```

Run the test suites separately:

```shell
pnpm --dir apps/api test
pnpm --dir apps/web test
```

PostgreSQL integration tests are skipped unless `TEST_DATABASE_URL` is set. To include them, with the database running and migrations applied, use PowerShell:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://nutritrack:nutritrack_local@localhost:15432/nutritrack?schema=public'
pnpm.cmd check
Remove-Item Env:TEST_DATABASE_URL
```

On macOS/Linux:

```bash
TEST_DATABASE_URL='postgresql://nutritrack:nutritrack_local@localhost:15432/nutritrack?schema=public' pnpm check
```

For the **automated browser smoke test**, keep the compiled application running and execute the following command in a second terminal opened in `NutriTrack/software`:

```shell
pnpm --dir software/apps/web test:browser
```

This requires Microsoft Edge and the demo seed. It checks registration, profile updates, associations, meal plans, privacy, photos, and offline synchronization. It modifies demo data and saves screenshots to `software/docs/evidence`.

## Manual testing workflow

Use two separate browser sessions, such as a regular window and an InPrivate window.

1. Log in as the nutritionist, invite the patient, and accept the invitation from the patient’s session.
2. Publish a meal plan, view it as the patient, and record a meal.
3. Verify that the diary is private; enable sharing and access it as the nutritionist.
4. Record measurements and publish a new meal plan version, checking that previous versions remain available.
5. To test offline support, load the patient’s data online, select **Network → Offline** in browser DevTools, and record meals or measurements. Reload the page, restore connectivity, and verify that queued operations are confirmed.

Use the compiled application on port `3000` for offline testing. A meal synchronized after a plan change must remain linked to the plan version valid at consumption time.

## Useful commands

| Operation | Command |
|---|---|
| Run backend from source | `pnpm dev:api` |
| Run Vite frontend in another terminal | `pnpm dev:web` |
| Browse the database | `pnpm --dir software/apps/api exec prisma studio` |
| Stop the application | `Ctrl+C` |
| Stop the database while preserving data | `docker compose stop db` |

For subsequent starts, run `docker compose up -d --wait db` followed by `pnpm start`. Rebuild after changing the source code.

Email password recovery requires `PUBLIC_APP_URL`, `RESEND_API_KEY`, and `PASSWORD_RESET_FROM` in `software/apps/api/.env`, followed by a backend restart.

## Repository structure

- `software/apps/api`: NestJS backend, application modules, Prisma, and Jest tests.
- `software/apps/web`: React/Vite frontend, local storage, and Vitest/Playwright tests.
- `software/package.json`: shared installation, build, and test commands.
- `software/compose.yaml`: local PostgreSQL configuration.
- `RASD_deliverable.pdf` and `DD_deliverable.pdf`: project deliverables.
