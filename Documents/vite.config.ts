import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  base: '/OfficeSuite/Documents/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'Docs',
        short_name: 'Docs',
        description: 'Open and edit .docx files, fully offline.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2b579a',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        file_handlers: [
          {
            action: '.',
            accept: {
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
                ['.docx'],
            },
          },
          {
            action: '.',
            accept: {
              'application/pdf': ['.pdf'],
            },
            // Per-file-type icon (File Handling API extension) so Windows can
            // show a red variant for PDFs instead of the app's default blue
            // icon — support for this is inconsistent across browsers/OS
            // versions, so the default icons above remain the fallback.
            icons: [
              { src: 'icons/icon-pdf-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'icons/icon-pdf-512.png', sizes: '512x512', type: 'image/png' },
              {
                src: 'icons/icon-pdf-maskable-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'maskable',
              },
            ],
          } as unknown as { action: string; accept: Record<string, string[]> },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff2}'],
        // pdf-lib + pdfjs-dist push the main bundle and the pdf.js worker
        // past Workbox's 2 MiB default — both need to be precached for the
        // app to stay usable offline, which is a hard requirement here.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: {
        enabled: true,
      },
    }),
  ],
})
