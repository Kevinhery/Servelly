import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveLaunchEntry } from './launch-entry';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'servelly-launch-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const state = (s: object) => writeFileSync(join(dir, 'update-state.json'), JSON.stringify(s));
const version = (v: string) => {
  mkdirSync(join(dir, 'versions', v), { recursive: true });
  writeFileSync(join(dir, 'versions', v, 'main.cjs'), '');
};

describe('E14 lanceur : version à démarrer', () => {
  it('sans mise à jour : la version embarquée', () => {
    expect(resolveLaunchEntry(dir, '1.0.0', 'C:/app')).toEqual({
      entry: join('C:/app', 'main.cjs'),
      version: '1.0.0',
    });
  });

  it('mise à jour USB plus récente et complète : elle démarre', () => {
    version('1.1.0');
    state({ current: '1.1.0', previous: '1.0.0', status: 'ok' });
    expect(resolveLaunchEntry(dir, '1.0.0', 'C:/app').version).toBe('1.1.0');
  });

  it('installation coupée : la version précédente', () => {
    version('1.1.0');
    state({ current: '1.2.0', previous: '1.1.0', status: 'installing' });
    expect(resolveLaunchEntry(dir, '1.0.0', 'C:/app').version).toBe('1.1.0');
  });

  it('nouvel installateur plus récent que la mise à jour USB : la version embarquée', () => {
    version('1.1.0');
    state({ current: '1.1.0', previous: '1.0.0', status: 'ok' });
    expect(resolveLaunchEntry(dir, '1.2.0', 'C:/app').version).toBe('1.2.0');
  });

  it('dossier de version absent ou état illisible : la version embarquée', () => {
    state({ current: '1.5.0', status: 'ok' });
    expect(resolveLaunchEntry(dir, '1.0.0', 'C:/app').version).toBe('1.0.0');
    writeFileSync(join(dir, 'update-state.json'), '{pas du json');
    expect(resolveLaunchEntry(dir, '1.0.0', 'C:/app').version).toBe('1.0.0');
  });
});
