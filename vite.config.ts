import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// Optional local HTTPS (phones only allow camera access on secure origins).
// Create .cert/key.pem + .cert/cert.pem (self-signed) to enable it for dev and preview.
const https =
  existsSync('.cert/key.pem') && existsSync('.cert/cert.pem')
    ? { key: readFileSync('.cert/key.pem'), cert: readFileSync('.cert/cert.pem') }
    : undefined;

export default defineConfig({
  root: '.',
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    target: 'es2022',
    rollupOptions: {
      input: 'index.html',
    },
  },
  server: { port: 5173, https },
  preview: { port: 4173, https },
});
