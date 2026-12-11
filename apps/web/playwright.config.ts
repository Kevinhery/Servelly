import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4319;
/** E12 — second serveur, base vide */
export const WIZARD_PORT = 4321;
/** E17 — serveur Servelly en ligne (portail du titulaire), base vide */
/** F17.12 — administrateur d'essai du serveur en ligne lancé pour Playwright */
export const E2E_ADMIN = { email: 'admin-e2e@servelly.test', password: 'console-e2e-2026' };
export const CLOUD_PORT = 4322;
const here = fileURLToPath(new URL('.', import.meta.url));

// Les parcours UI tournent contre le vrai serveur local qui sert l'interface compilée
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /closing\.spec\.ts/,
    },
    // E5 — clôtures : après tous les autres parcours (le Z ferme la journée de tout le monde)
    {
      name: 'closing',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /closing\.spec\.ts/,
      dependencies: ['chromium'],
    },
  ],
  webServer: [
    {
      command: 'pnpm build && pnpm --filter @restokasa/server exec tsx src/main.ts',
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: String(PORT),
        RESTOKASA_SEED_DEMO: '1',
        RESTOKASA_DB: join(tmpdir(), `restokasa-e2e-${Date.now()}.db`),
        RESTOKASA_WEB_DIR: join(here, 'dist'),
      },
    },
    // E12 — poste principal neuf (base vide) pour l'assistant de premier démarrage.
    // Démarré après le premier, une fois l'interface compilée.
    {
      command: 'pnpm --filter @restokasa/server exec tsx src/main.ts',
      url: `http://localhost:${WIZARD_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(WIZARD_PORT),
        RESTOKASA_DB: join(tmpdir(), `restokasa-e2e-wizard-${Date.now()}.db`),
        RESTOKASA_WEB_DIR: join(here, 'dist'),
      },
    },
    // E17 — serveur en ligne qui sert le portail et la console compilés ; F17.12 —
    // administrateur d'essai et clé de coupons jetable créés avant le démarrage
    {
      command:
        'pnpm --filter @restokasa/cloud exec tsx src/e2e-admin.ts && pnpm --filter @restokasa/cloud exec tsx src/main.ts',
      url: `http://localhost:${CLOUD_PORT}/v1/health`,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        PORT: String(CLOUD_PORT),
        DATA_DIR: join(tmpdir(), `servelly-cloud-e2e-${Date.now()}`),
        PORTAL_DIR: join(here, 'dist'),
        SERVELLY_COUPON_KEY: join(tmpdir(), `servelly-e2e-coupon-${Date.now()}.pem`),
        E2E_ADMIN_EMAIL: E2E_ADMIN.email,
        E2E_ADMIN_PASSWORD: E2E_ADMIN.password,
      },
    },
  ],
});
