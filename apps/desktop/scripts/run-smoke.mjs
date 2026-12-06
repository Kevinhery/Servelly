// Lance le test de fumée avec le runtime Node embarqué dans Electron
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const electron = createRequire(import.meta.url)('electron');
execFileSync(electron, [join(here, '..', '.cache', 'smoke.cjs')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: 'inherit',
});
