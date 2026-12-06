/**
 * Processus principal Electron : démarre le serveur local (Fastify + SQLite)
 * dans le même processus, puis ouvre la fenêtre de caisse sur /pos.
 */
import { join } from 'node:path';
import { app, BrowserWindow, dialog, session } from 'electron';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import { buildServer } from '@restokasa/server';
import { APP_NAME, DEFAULT_SERVER_PORT } from '@restokasa/shared';
import { isAllowedUrl } from './network-guard';

const PORT = Number(process.env['RESTOKASA_PORT'] ?? DEFAULT_SERVER_PORT);
const STATION_ID = process.env['RESTOKASA_STATION'] ?? 'P1';

let server: Awaited<ReturnType<typeof buildServer>> | undefined;
let database: DatabaseHandle | undefined;

async function startServer(): Promise<void> {
  const dbPath = process.env['RESTOKASA_DB'] ?? join(app.getPath('userData'), 'restokasa.db');
  database = openDatabase(dbPath, {
    migrationsFolder: join(__dirname, 'drizzle'),
    nativeBinding: join(__dirname, 'native', 'better_sqlite3.node'),
  });
  // En développement, base vide → données de démo (l'assistant de démarrage arrive en E12)
  if (!app.isPackaged) await seedDemo(database.db);
  server = await buildServer({
    db: database.db,
    stationId: STATION_ID,
    version: app.getVersion(),
    webDir: join(__dirname, 'web'),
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
