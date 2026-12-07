import { defineConfig } from 'drizzle-kit';

// Migrations SQL versionnées — jamais de `push` en production (CLAUDE.md §2)
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
});
