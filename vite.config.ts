import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // GitHub Pages serves a project site from /<repo>/, but `vite dev` and any
  // LAN testing serve from the root. Keyed off mode rather than command so
  // `vite preview` matches the build it is previewing instead of hosting the
  // bundle at a path its own HTML doesn't point to.
  base: mode === 'production' ? '/Spin-That-Wheel/' : '/',
}))
