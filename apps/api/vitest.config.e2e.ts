import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// e2e tests need a running PostgreSQL (docker compose up -d postgres) and a migrated schema.
export default defineConfig({
  test: { globals: true, include: ['test/**/*.e2e-spec.ts'], fileParallelism: false, setupFiles: ['dotenv/config'] },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
