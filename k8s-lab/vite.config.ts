import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/k8s-lab/',
  plugins: [react()],
  build: {
    outDir: '../public/k8s-lab',
    emptyOutDir: true,
  },
});
