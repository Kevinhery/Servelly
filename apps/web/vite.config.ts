import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const SERVER = `http://localhost:${process.env['RESTOKASA_PORT'] ?? 4310}`;
// E17 — serveur Servelly en ligne (portail du titulaire)
const CLOUD = `http://localhost:${process.env['SERVELLY_CLOUD_PORT'] ?? 4320}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Chemins relatifs : l'app est servie par le serveur local (Electron, poste principal)
  base: '/',
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': SERVER,
      // E11 — page légère du menu QR, servie par le serveur local
      '/m/': SERVER,
      '/ws': { target: SERVER.replace('http', 'ws'), ws: true },
      '/v1': CLOUD,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Trois pages : la caisse (index.html), le portail du client (portal.html, E17)
    // et la console du propriétaire de Servelly (admin.html)
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        portal: fileURLToPath(new URL('./portal.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
        site: fileURLToPath(new URL('./site.html', import.meta.url)),
      },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
