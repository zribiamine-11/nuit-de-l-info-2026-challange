import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Keep the browser's Host header: the API checks that Origin matches it (CSRF).
      '/api': { target: 'http://localhost:3001', changeOrigin: false },
    },
  },
})
