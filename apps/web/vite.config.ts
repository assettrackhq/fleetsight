import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const src = fileURLToPath(new URL('./src', import.meta.url));
// An embedding app names its own extensions file; its pages then import the console's React, not a second copy.
const extensions = process.env.FS_WEB_EXTENSIONS;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // The same options as the `i18n` script, which type-check runs before the compiler exists.
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/paraglide',
      strategy: ['baseLocale'],
      outputStructure: 'message-modules',
      emitReadme: false,
      emitPrettierIgnore: false,
    }),
  ],
  resolve: extensions
    ? {
        alias: [
          { find: /^@\/app\/extensions(\.ts)?$/, replacement: resolve(extensions) },
          { find: '@', replacement: src },
        ],
        dedupe: ['react', 'react-dom', 'react-router-dom'],
      }
    : { alias: { '@': src } },
  // In development the console and the API are two ports; in production the API serves dist.
  server: { port: 5182, proxy: { '/v1': 'http://localhost:5181' } },
});
