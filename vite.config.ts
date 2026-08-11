import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react()],
  // GitHub Pages serves a project site from /<repo>/, but `vite dev` and any
  // LAN testing serve from the root.
  base: command === 'build' ? '/Spin-That-Wheel/' : '/',
}))
