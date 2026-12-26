import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const src = resolve(root, 'src');
// An embedding app names its own extensions file; its pages then import the console's React, not a second copy.
const extensions = process.env.FS_WEB_EXTENSIONS;
// Vitest evaluates every module again for each test file, so tests take the messages as one module per
// language. They compile into a folder of their own: a dev server or a build may be reading the other.
const messages = process.env.VITEST
  ? { outdir: './.vite/paraglide', outputStructure: 'locale-modules' as const }
  : { outdir: './src/paraglide', outputStructure: 'message-modules' as const };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Outside tests, the same options as the `i18n` script, which type-check runs before the
    // compiler exists.
    paraglideVitePlugin({
      project: './project.inlang',
      ...messages,
      strategy: ['baseLocale'],
      emitReadme: false,
      emitPrettierIgnore: false,
    }),
  ],
  resolve: {
    alias: [
      ...(extensions
        ? [{ find: /^@\/app\/extensions(\.ts)?$/, replacement: resolve(extensions) }]
        : []),
      { find: '@/paraglide', replacement: resolve(root, messages.outdir) },
      { find: '@', replacement: src },
    ],
    dedupe: extensions ? ['react', 'react-dom', 'react-router-dom'] : [],
  },
  // In development the console and the API are two ports; in production the API serves dist.
  server: {
    port: 5182,
    proxy: {
      '/v1': process.env.FS_REPORT_SCHEDULE_API ?? 'http://localhost:5181',
    },
  },
});
