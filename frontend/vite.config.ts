import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: false,
    // Hashed file names -> safe to cache for a year on CloudFront.
    assetsDir: 'assets',
  },
});
