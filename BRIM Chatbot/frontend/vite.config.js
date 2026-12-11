import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  // Set VITE_BASE_PATH when the build is served from a subdirectory, e.g. /brim-tech/vaibhav/.
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  css: {
    postcss: {
      plugins: []
    }
  },
  server: {
    port: 5173,
    host: true
  }
})
