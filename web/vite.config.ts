import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        // viem et React dans des fichiers séparés : meilleur cache navigateur entre deux déploiements.
        manualChunks: { viem: ['viem'], react: ['react', 'react-dom'] },
      },
    },
  },
});
