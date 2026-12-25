import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vite's root is `web`. The build lands in `dist/`, which Express serves.
export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022', sourcemap: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
});
