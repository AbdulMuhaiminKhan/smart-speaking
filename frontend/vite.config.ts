import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

const mediapipe = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8')).version as string

// The demo site is written into docs/ for GitHub Pages, next to the written docs.
const OUT = '../docs'
const pages: Plugin = {
  name: 'github-pages',
  transformIndexHtml: (html) =>
    html.replace('href="/favicon.svg"', 'href="/smart-speaking/favicon.svg"').replace(
      '<title>SmartSpeaking</title>',
      `<title>SmartSpeaking: read your talk back like a score</title>
    <meta name="description" content="A speaking coach that marks pace, pauses, filler words and voice at the moment they happened. Try the demo in your browser." />
    <meta property="og:title" content="SmartSpeaking" />
    <meta property="og:description" content="Record a talk. Read it back like a score." />
    <meta property="og:image" content="https://abdulmuhaiminkhan.github.io/smart-speaking/preview.png" />
    <meta name="twitter:card" content="summary_large_image" />`,
    ),
  closeBundle() {
    for (const f of ['favicon.svg', 'pcm-worklet.js']) copyFileSync(`public/${f}`, `${OUT}/${f}`)
    copyFileSync(`${OUT}/index.html`, `${OUT}/404.html`) // so links into the app work
  },
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'demo' ? [pages] : [])],
  define: { __MEDIAPIPE__: JSON.stringify(mediapipe) },
  ...(mode === 'demo' && {
    base: '/smart-speaking/',
    publicDir: false as const,
    build: {
      outDir: OUT,
      emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: 'app/app.js', chunkFileNames: 'app/[name].js', assetFileNames: 'app/[name][extname]' } },
    },
  }),
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://localhost:8000', changeOrigin: true, ws: true },
    },
  },
}))
