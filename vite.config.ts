import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.json';

export default defineConfig({
  plugins: [
    react(),
    crx({ manifest }),
  ],
  build: {
    outDir: 'dist',
    // Chrome discards a `<link rel="modulepreload" crossorigin>` for a
    // chrome-extension:// asset as a "cross-world extension resource
    // mismatch", then warns that the preload went unused. All assets are
    // local to the extension, so the preload buys nothing — drop it.
    modulePreload: false,
    rollupOptions: {
      input: {
        sidepanel: 'index.html',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    hmr: {
      port: 5173,
    },
  },
});
