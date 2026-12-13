/**
 * Processus principal Electron : démarre le serveur local (Fastify + SQLite)
 * dans le même processus, puis ouvre la fenêtre de caisse sur /pos.
 */
import { join } from 'node:path';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { app, BrowserWindow, dialog, safeStorage, session } from 'electron';
import {
  databaseKeyFromRecoveryCode,
  encryptDatabaseFile,
  isPlainDatabaseFile,
  openDatabase,
  replaceDatabaseFile,
  writeBackupFile,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import {
  INTERNET_DRIVE,
  buildServer,
  renewSyncEpoch,
  resolveStationConfig,
} from '@restokasa/server';
import { APP_NAME, DEFAULT_SERVER_PORT } from '@restokasa/shared';
import { isAllowedUrl } from './network-guard';
import { openRecoveryStore } from './secrets';
import {
  canRollback,
  installUpdate,
  peekUpdateManifest,
  readUpdateState,
  rollbackUpdate,
  schedulePendingRestore,
  takePendingRestore,
} from './update';

/** E14 — version qui tourne (le lanceur la donne quand une mise à jour USB est active) */
const VERSION = process.env['SERVELLY_RUNNING_VERSION'] ?? app.getVersion();
const PORT = Number(process.env['RESTOKASA_PORT'] ?? DEFAULT_SERVER_PORT);
const STATION_ID = process.env['RESTOKASA_STATION'] ?? 'P1';

let server: Awaited<ReturnType<typeof buildServer>> | undefined;
let database: DatabaseHandle | undefined;

/** Nom d'une sauvegarde (même format que le serveur : servelly-AAAAMMJJTHHMMSSZ-motif.svbak) */
const backupName = (reason: string) =>
  `servelly-${new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')}-${reason}.svbak`;

/** Lecteurs autres que celui des données (clé USB) — même règle que les sauvegardes */
function removableDrives(dataDir: string): string[] {
  if (process.platform !== 'win32') return [];
  const own = dataDir.slice(0, 3).toUpperCase();
  return [...'DEFGHIJKLMNOPQRSTUVWXYZ']
    .map((l) => `${l}:\\`)
    .filter((r) => r !== own && existsSync(r));
}

async function startServer(): Promise<void> {
  const dataDir = app.getPath('userData');
  const dbPath = process.env['RESTOKASA_DB'] ?? join(dataDir, 'restokasa.db');
  const backupDir = join(dataDir, 'backups');
  // Mises à jour par Internet : paquets téléchargés (vérifiés à l'installation)
  const downloadsDir = join(dataDir, 'downloads');
  const downloadedFile = (version: string) =>
    join(downloadsDir, `servelly-${version.replace(/[^0-9A-Za-z.-]/g, '_')}.svupd`);
  const listDownloads = () => {
    let names: string[];
    try {
      names = readdirSync(downloadsDir).filter((n) => n.endsWith('.svupd'));
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      const m = peekUpdateManifest(join(downloadsDir, name));
      return m ? [{ drive: INTERNET_DRIVE, name, version: m.version }] : [];
    });
  };
  const nativeBinding = join(__dirname, 'native', 'better_sqlite3.node');
  const migrationsFolder = join(__dirname, 'drizzle');

  // E12 (règle 2) — clé de la base tirée du code de secours, protégé par Windows
  const recovery = openRecoveryStore(dataDir, safeStorage);
  const key = recovery.code ? databaseKeyFromRecoveryCode(recovery.code) : undefined;
  // E12 (règle 6) — mise à jour qui a échoué : la sauvegarde d'avant reprend sa place
  const pendingRestore = takePendingRestore(dataDir);
  if (pendingRestore && existsSync(pendingRestore)) {
    replaceDatabaseFile(pendingRestore, dbPath, { ...(key ? { key } : {}), nativeBinding });
  }
  if (key && isPlainDatabaseFile(dbPath)) {
    // Base d'avant E12 : sauvegarde chiffrée d'abord, puis chiffrement sur place
    const plain = openDatabase(dbPath, { migrationsFolder, nativeBinding, migrate: false });
    try {
      mkdirSync(backupDir, { recursive: true });
      writeBackupFile(plain.sqlite, join(backupDir, backupName('encrypt')), { key, nativeBinding });
    } finally {
      plain.close();
    }
    encryptDatabaseFile(dbPath, key, nativeBinding);
  } else if (!key && existsSync(dbPath)) {
    console.warn('Protection de Windows indisponible : la base reste non chiffrée.');
  }
  database = openDatabase(dbPath, { migrationsFolder, nativeBinding, ...(key ? { key } : {}) });
  // E7 — rôle du poste : enregistré, sinon déduit (base existante = principal),
  // sinon premier démarrage (écran « Poste principal / Poste secondaire »)
  const config = resolveStationConfig(database.db, STATION_ID);
  const db = database.db;
  server = await buildServer({
    db,
    stationId: config?.stationId ?? 'SETUP',
    version: VERSION,
    webDir: join(__dirname, 'web'),
    role: config?.role ?? null,
    ...(config?.role === 'secondary' && config.principalUrl && config.token
      ? { sync: { principalUrl: config.principalUrl, token: config.token } }
      : {}),
    ...(config?.role === 'principal' ? { announce: { name: APP_NAME, port: PORT } } : {}),
    // E12 — sauvegardes (poste principal), clé USB, restauration guidée
    backup: {
      dir: backupDir,
      ...(key ? { key } : {}),
      nativeBinding,
      recovery,
      restore: async (file, backupKey, typedCode) => {
        await server?.close();
        database?.close();
        replaceDatabaseFile(file, dbPath, {
          ...(backupKey ? { key: backupKey } : {}),
          nativeBinding,
        });
        // Sauvegarde d'un autre PC : le code retapé devient celui de ce poste
        if (typedCode) recovery.replace(typedCode);
        const restored = openDatabase(dbPath, {
          migrationsFolder,
          nativeBinding,
          ...(backupKey ? { key: backupKey } : {}),
        });
        renewSyncEpoch(restored.db);
        restored.close();
        app.relaunch();
        app.exit(0);
      },
    },
    // E12 (règle 6) — mise à jour par clé USB, retour arrière automatique ou sous 7 jours
    update: {
      status: () => {
        const st = readUpdateState(dataDir, VERSION);
        return {
          version: VERSION,
          previous: st.previous,
          canRollback: canRollback(st),
          status: st.status,
          lastError: st.lastError ?? null,
        };
      },
      // Mises à jour par Internet : le dernier paquet téléchargé, gardé à part
      downloads: {
        has: (version) => existsSync(downloadedFile(version)),
        save: (version, data) => {
          mkdirSync(downloadsDir, { recursive: true });
          const file = downloadedFile(version);
          writeFileSync(`${file}.part`, data);
          renameSync(`${file}.part`, file);
          // Un seul paquet gardé : le plus récent
          for (const n of readdirSync(downloadsDir))
            if (join(downloadsDir, n) !== file) rmSync(join(downloadsDir, n), { force: true });
        },
      },
      packages: () => [
        ...listDownloads(),
        ...removableDrives(dataDir).flatMap((drive) =>
          [drive, join(drive, 'Servelly')].flatMap((folder) => {
            let names: string[];
            try {
              names = readdirSync(folder).filter((n) => n.endsWith('.svupd'));
            } catch {
              return [];
            }
            return names.flatMap((name) => {
              const m = peekUpdateManifest(join(folder, name));
              return m ? [{ drive, name, version: m.version }] : [];
            });
          }),
        ),
      ],
      install: async (drive, name) => {
        const file = (
          drive === INTERNET_DRIVE
            ? [join(downloadsDir, name)]
            : [join(drive, 'Servelly', name), join(drive, name)]
        ).find((p) => existsSync(p));
        if (!file) throw new Error('bad_file');
        const opts = { ...(key ? { key } : {}), nativeBinding };
        const result = await installUpdate(dataDir, VERSION, readFileSync(file), {
          backup: () => {
            const dest = join(backupDir, backupName('update'));
            writeBackupFile(database?.sqlite as DatabaseHandle['sqlite'], dest, opts);
            return dest;
          },
          migrate: (dir) => {
            const folder = join(dir, 'drizzle');
            if (!existsSync(folder)) return;
            openDatabase(dbPath, { ...opts, migrationsFolder: folder }).close();
          },
          healthCheck: () => {
            const check = openDatabase(dbPath, { ...opts, migrate: false });
            try {
              return (
                check.sqlite.pragma('integrity_check', { simple: true }) === 'ok' &&
                verifyAuditChain(check.db).ok
              );
            } finally {
              check.close();
            }
          },
          restoreBackup: (backupFile) => schedulePendingRestore(dataDir, backupFile),
        });
        return result.ok
          ? { ok: true as const, version: result.version }
          : { ok: false as const, version: result.version, error: result.error };
      },
      rollback: () => rollbackUpdate(dataDir, VERSION).current,
      restart: () => {
        app.relaunch();
        app.exit(0);
      },
    },
    onConfigured: async () => {
      // E12 — poste principal neuf : l'assistant de premier démarrage s'ouvre au redémarrage
      app.relaunch();
      app.exit(0);
    },
  });
  await server.listen({ host: '0.0.0.0', port: PORT });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: APP_NAME,
    backgroundColor: '#FBF9F4',
    icon: join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Aucune fenêtre externe, aucune navigation hors du réseau local
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedUrl(url)) event.preventDefault();
  });
  void win.loadURL(`http://localhost:${PORT}/pos`);
}

// Dossier de données à part (essais : base vide, sauvegardes et code de secours séparés)
const customDataDir = process.env['RESTOKASA_DATA_DIR'];
if (customDataDir) app.setPath('userData', customDataDir);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    // Bloque toute requête vers Internet (NF1.1)
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed = isAllowedUrl(details.url);
      if (!allowed) console.warn(`Requête bloquée (hors réseau local) : ${details.url}`);
      callback({ cancel: !allowed });
    });
    try {
      await startServer();
    } catch (err) {
      dialog.showErrorBox(
        'Servelly',
        `Le serveur local n'a pas pu démarrer (port ${PORT}).\n\n${String(err)}`,
      );
      app.quit();
      return;
    }
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', () => {
    void server?.close();
    database?.close();
  });
}
