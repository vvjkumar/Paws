import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run build:demo` builds a self-contained demo that stores data in the
// browser (no server). The normal build talks to the Express API.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'demo' ? './' : '/',
  define: { __DEMO__: JSON.stringify(mode === 'demo') },
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': 'http://localhost:3000' },
  },
}));
