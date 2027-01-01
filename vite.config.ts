import solid from '@solidjs/vite-plugin'
import { defineConfig } from 'vite'

const api = process.env.GRAMPS_API ?? 'http://127.0.0.1:5055'

export default defineConfig({
  plugins: [solid()],
  server: {
    proxy: { '/api': { target: api, changeOrigin: true } },
  },
})
