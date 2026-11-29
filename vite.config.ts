import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Dev-server-only middleware so local development can load a `.portfolio` file from the workspace
 * with one click. Completely inactive in production builds (`vite build`).
 */
function devLocalPortfolioPlugin(): Plugin {
  return {
    name: 'dev-local-portfolio',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/local-portfolio', (_req, res) => {
        const files = readdirSync(process.cwd()).filter((f) => f.endsWith('.portfolio'));
        if (files.length === 0) {
          res.statusCode = 404;
          res.end('No .portfolio file found in workspace root');
          return;
        }
        const fileName = files[0];
        const buf = readFileSync(resolve(process.cwd(), fileName));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Portfolio-Filename', encodeURIComponent(fileName));
        res.end(buf);
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    devLocalPortfolioPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Portfolio Dashboard',
        short_name: 'Portfolio',
        description: 'Mobile-first Portfolio Performance Viewer & Custom Dashboards',
        theme_color: '#0f172a',
        background_color: '#020617',
        display: 'standalone',
        orientation: 'portrait-primary',
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
  },
});
