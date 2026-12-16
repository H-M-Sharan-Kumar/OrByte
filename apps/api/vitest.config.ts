import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { globals: true, include: ['src/**/*.spec.ts'], setupFiles: ['dotenv/config'] },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
