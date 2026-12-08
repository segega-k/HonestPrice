import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@contract': fileURLToPath(new URL('../shared/contract.ts', import.meta.url)) },
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    // all /api calls go to the NestJS backend
    proxy: { '/api': 'http://localhost:3000' },
  },
});
