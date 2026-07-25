import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const resolvePackage = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'LifeOS',
        short_name: 'LifeOS',
        description:
          'Persönliches, lokal-first Betriebssystem für Wissen, Planung, Gesundheit, Finanzen und Projekte.',
        lang: 'de',
        theme_color: '#5b6ee1',
        background_color: '#0f1117',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        categories: ['productivity', 'lifestyle', 'utilities'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        shortcuts: [
          { name: 'Heute', url: '/today', description: 'Tagesübersicht' },
          { name: 'Aufgaben', url: '/tasks', description: 'Offene Aufgaben' },
          { name: 'Suche', url: '/search', description: 'Globale Suche' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // The app shell is precached so the PWA opens offline. Data lives in
        // IndexedDB, so there is no API response worth caching here — and
        // caching user data in the service worker would be a privacy problem.
        navigateFallbackDenylist: [/^\/oauth\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
      devOptions: {
        enabled: false,
        type: 'module',
      },
    }),
  ],

  resolve: {
    alias: {
      '@': resolvePackage('./src'),
    },
  },

  // Workspace packages ship TypeScript source; Vite must transform them
  // rather than treat them as pre-built dependencies.
  optimizeDeps: {
    exclude: [
      '@lifeos/core',
      '@lifeos/schemas',
      '@lifeos/ui',
      '@lifeos/connectors',
      '@lifeos/sync',
      '@lifeos/security',
      '@lifeos/agents',
    ],
  },

  server: {
    port: 5173,
    strictPort: false,
    host: true,
  },

  preview: {
    port: 4173,
  },

  build: {
    target: 'es2022',
    sourcemap: mode !== 'production',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          query: ['@tanstack/react-query'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },

  // Tauri expects a fixed port and no obfuscated errors during development.
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
}));
