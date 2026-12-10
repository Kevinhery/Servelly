import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const SERVER = `http://localhost:${process.env['RESTOKASA_PORT'] ?? 4310}`;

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
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: { include: ['src/**/*.test.ts'] },
});
