import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4319;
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
  webServer: {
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
});
