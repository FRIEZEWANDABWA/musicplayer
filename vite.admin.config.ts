import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [react()],
  root: resolve(__dirname, 'src/admin-ui'),
  base: './',
  build: {
    outDir: resolve(__dirname, 'out/admin'),
    emptyOutDir: true
  },
  server: {
    port: 5176,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3840', changeOrigin: true },
      '/health': { target: 'http://127.0.0.1:3840', changeOrigin: true }
    }
  }
})
